use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use gloo_net::http::Request;
use leptos::prelude::*;
use loro::{ExportMode, LoroDoc, LoroText};

use crate::{
    i18n::use_i18n,
    live::use_live_sync,
    models::{
        is_safe_avatar_url, locale_flag_emoji, resolve_fresh_jwt, sleep_ms, AuthConfigResponse,
        LocaleDescriptor, ScratchpadStateView, ScratchpadSummary, ScratchpadWorkspaceResponse,
    },
    ui::{select_opt, ExoSelect},
};

fn doc_from_snapshot_bytes(bytes: &[u8]) -> LoroDoc {
    if bytes.is_empty() {
        let doc = LoroDoc::new();
        let _ = doc.get_text("title");
        let _ = doc.get_text("body");
        doc.commit();
        doc
    } else {
        LoroDoc::from_snapshot(bytes).unwrap_or_else(|_| {
            let doc = LoroDoc::new();
            let _ = doc.get_text("title");
            let _ = doc.get_text("body");
            doc.commit();
            doc
        })
    }
}

fn apply_char_diff(text: &LoroText, next_str: &str) -> bool {
    let cur_str = text.to_string();
    if cur_str == next_str {
        return false;
    }
    let old_chars: Vec<char> = cur_str.chars().collect();
    let new_chars: Vec<char> = next_str.chars().collect();
    let mut prefix = 0_usize;
    while prefix < old_chars.len()
        && prefix < new_chars.len()
        && old_chars[prefix] == new_chars[prefix]
    {
        prefix += 1;
    }
    let mut suffix = 0_usize;
    while suffix < (old_chars.len() - prefix)
        && suffix < (new_chars.len() - prefix)
        && old_chars[old_chars.len() - 1 - suffix] == new_chars[new_chars.len() - 1 - suffix]
    {
        suffix += 1;
    }
    let del_len = old_chars.len() - prefix - suffix;
    let ins_str: String = new_chars[prefix..(new_chars.len() - suffix)]
        .iter()
        .collect();
    if del_len > 0 {
        let _ = text.delete(prefix, del_len);
    }
    if !ins_str.is_empty() {
        let _ = text.insert(prefix, &ins_str);
    }
    true
}

#[cfg(not(feature = "ssr"))]
fn preserve_selection_after_remote_edit(
    body_ref: NodeRef<leptos::html::Textarea>,
    old_text: &str,
    new_text: &str,
    next_value_setter: impl FnOnce(String),
) {
    let sel = body_ref.get_untracked().and_then(|el| {
        let s = el.selection_start().ok().flatten()?;
        let e = el.selection_end().ok().flatten()?;
        Some((s, e))
    });
    next_value_setter(new_text.to_string());
    if let (Some(el), Some((s, e))) = (body_ref.get_untracked(), sel) {
        let old_u16: Vec<u16> = old_text.encode_utf16().collect();
        let new_u16: Vec<u16> = new_text.encode_utf16().collect();
        let mut prefix = 0_usize;
        while prefix < old_u16.len()
            && prefix < new_u16.len()
            && old_u16[prefix] == new_u16[prefix]
        {
            prefix += 1;
        }
        let delta = new_u16.len() as isize - old_u16.len() as isize;
        let map_pos = |pos: u32| -> u32 {
            let p = pos as usize;
            if p <= prefix {
                pos
            } else {
                ((p as isize + delta).clamp(0, new_u16.len() as isize)) as u32
            }
        };
        let ns = map_pos(s);
        let ne = map_pos(e);
        let _ = el.set_value(new_text);
        let _ = el.set_selection_range(ns, ne);
    }
}

#[cfg(feature = "ssr")]
fn preserve_selection_after_remote_edit(
    _body_ref: NodeRef<leptos::html::Textarea>,
    _old_text: &str,
    new_text: &str,
    next_value_setter: impl FnOnce(String),
) {
    next_value_setter(new_text.to_string());
}

#[component]
pub fn ScratchpadEditor(
    auth_config: ReadSignal<Option<AuthConfigResponse>>,
    initial_jwt: ReadSignal<Option<String>>,
    self_did: String,
    pinned_codes: Vec<String>,
    selected_format: ReadSignal<String>,
    active_scratchpad_id: RwSignal<Option<String>>,
    on_toast: impl Fn(String) + Copy + Send + Sync + 'static,
) -> impl IntoView {
    let i18n = use_i18n();
    let live = use_live_sync();

    let pinned_sv = StoredValue::new(pinned_codes);
    let self_did_sv = StoredValue::new(self_did);

    let (loading, set_loading) = signal(true);
    let (scratchpads, set_scratchpads) = signal::<Vec<ScratchpadSummary>>(Vec::new());
    let (state_view, set_state_view) = signal(ScratchpadStateView::default());
    let (title_val, set_title_val) = signal(String::new());
    let (body_val, set_body_val) = signal(String::new());
    let (snapshot_bytes, set_snapshot_bytes) = signal::<Vec<u8>>(Vec::new());
    let (sync_base_snapshot, set_sync_base_snapshot) = signal::<Option<Vec<u8>>>(None);
    let (syncing, set_syncing) = signal(false);
    let (flush_seq, set_flush_seq) = signal(0_u64);
    let (remote_typing, set_remote_typing) = signal::<Option<String>>(None);
    let (remote_typing_seq, set_remote_typing_seq) = signal(0_u64);

    // Top-right Collaborators chip dropdown + inside-menu invite composer
    let (collab_menu_open, set_collab_menu_open) = signal(false);
    let (selected_candidate_did, set_selected_candidate_did) = signal::<Option<String>>(None);
    let (invite_note, set_invite_note) = signal(String::new());
    let (sending_invite, set_sending_invite) = signal(false);
    let (creating_work, set_creating_work) = signal(false);

    let body_ref = NodeRef::<leptos::html::Textarea>::new();

    let apply_loaded_workspace = move |ws: ScratchpadWorkspaceResponse| {
        let active_snap = B64.decode(ws.active.snapshot_b64.trim()).unwrap_or_default();
        let doc = doc_from_snapshot_bytes(&active_snap);
        let doc_title = doc.get_text("title").to_string();
        let doc_body = doc.get_text("body").to_string();
        let resolved_title = if !doc_title.is_empty() {
            doc_title
        } else {
            ws.active.title.clone()
        };
        let resolved_body = if !doc_body.is_empty() {
            doc_body
        } else {
            ws.active.body.clone()
        };
        if !ws.active.input_locale.is_empty() {
            i18n.input_locale.set(ws.active.input_locale.clone());
        }
        set_scratchpads.set(ws.scratchpads);
        set_title_val.set(resolved_title);
        let old_body = body_val.get_untracked();
        if old_body != resolved_body {
            preserve_selection_after_remote_edit(body_ref, &old_body, &resolved_body, |next| {
                set_body_val.set(next);
            });
        }
        set_snapshot_bytes.set(active_snap);
        set_sync_base_snapshot.set(None);
        set_state_view.set(ws.active);
        set_loading.set(false);
    };

    let fetch_scratchpad = move |pad_id: Option<String>| {
        leptos::task::spawn_local(async move {
            let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                set_loading.set(false);
                return;
            };
            let url = match pad_id {
                Some(id) if !id.trim().is_empty() => format!("/api/scratchpad?id={id}"),
                _ => "/api/scratchpad".to_string(),
            };
            if let Ok(resp) = Request::get(&url)
                .header("Authorization", &format!("Bearer {jwt}"))
                .send()
                .await
            {
                if resp.ok() {
                    if let Ok(ws) = resp.json::<ScratchpadWorkspaceResponse>().await {
                        apply_loaded_workspace(ws);
                        return;
                    }
                }
            }
            set_loading.set(false);
        });
    };

    // Initial load & react when external notification acceptance selects a specific scratchpad
    Effect::new(move |_| {
        let req_id = active_scratchpad_id.get();
        fetch_scratchpad(req_id);
    });

    // Live SSE handler: import remote Loro deltas cleanly without losing local selection
    Effect::new(move |_| {
        let _seq = live.pulse_seq.get();
        let Some(ev) = live.last_event.get() else {
            return;
        };
        if ev.entity_kind != "scratchpad" {
            return;
        }
        let current_id = state_view.get_untracked().scratchpad_id;
        if current_id.is_empty() || ev.entity_id != current_id {
            return;
        }

        if ev.op == "loro_delta" {
            let editor_did = ev
                .payload
                .get("editorDid")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if !editor_did.is_empty() && self_did_sv.with_value(|d| d == editor_did) {
                return;
            }
            let editor_name = ev
                .payload
                .get("editorName")
                .and_then(|v| v.as_str())
                .unwrap_or("Collaborator")
                .to_string();

            set_remote_typing.set(Some(editor_name));
            let next_rseq = remote_typing_seq.get_untracked() + 1;
            set_remote_typing_seq.set(next_rseq);
            leptos::task::spawn_local(async move {
                sleep_ms(1800).await;
                if remote_typing_seq.get_untracked() == next_rseq {
                    set_remote_typing.set(None);
                }
            });

            if let Some(in_loc) = ev.payload.get("inputLocale").and_then(|v| v.as_str()) {
                if !in_loc.is_empty() {
                    i18n.input_locale.set(in_loc.to_string());
                }
            }

            let update_b64 = ev
                .payload
                .get("updateB64")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if update_b64.is_empty() {
                fetch_scratchpad(Some(current_id));
                return;
            }
            if let Ok(delta_bytes) = B64.decode(update_b64) {
                let doc = doc_from_snapshot_bytes(&snapshot_bytes.get_untracked());
                if doc.import(&delta_bytes).is_ok() {
                    let next_title = doc.get_text("title").to_string();
                    let next_body = doc.get_text("body").to_string();
                    let next_snap = doc.export(ExportMode::Snapshot).unwrap_or_default();
                    set_snapshot_bytes.set(next_snap);
                    set_title_val.set(next_title);
                    let old_body = body_val.get_untracked();
                    if old_body != next_body {
                        preserve_selection_after_remote_edit(
                            body_ref,
                            &old_body,
                            &next_body,
                            |s| set_body_val.set(s),
                        );
                    }
                } else {
                    fetch_scratchpad(Some(current_id));
                }
            }
        } else {
            // collaborator_invited / collaborator_accepted / work_created
            fetch_scratchpad(Some(current_id));
        }
    });

    let schedule_loro_edit = move |new_title: Option<String>, new_body: Option<String>| {
        let cur_state = state_view.get_untracked();
        if cur_state.scratchpad_id.is_empty() {
            return;
        }
        let prev_snap = snapshot_bytes.get_untracked();
        if sync_base_snapshot.get_untracked().is_none() {
            set_sync_base_snapshot.set(Some(prev_snap.clone()));
        }
        let doc = doc_from_snapshot_bytes(&prev_snap);
        let mut changed = false;
        if let Some(t) = new_title {
            set_title_val.set(t.clone());
            changed |= apply_char_diff(&doc.get_text("title"), &t);
        }
        if let Some(b) = new_body {
            set_body_val.set(b.clone());
            changed |= apply_char_diff(&doc.get_text("body"), &b);
        }
        if !changed {
            return;
        }
        doc.commit();
        let next_snap = doc.export(ExportMode::Snapshot).unwrap_or_default();
        set_snapshot_bytes.set(next_snap);

        let next_seq = flush_seq.get_untracked() + 1;
        set_flush_seq.set(next_seq);
        let target_pad_id = cur_state.scratchpad_id;
        leptos::task::spawn_local(async move {
            sleep_ms(160).await;
            if flush_seq.get_untracked() != next_seq {
                return;
            }
            let base_opt = sync_base_snapshot.get_untracked();
            set_sync_base_snapshot.set(None);
            let current_doc = doc_from_snapshot_bytes(&snapshot_bytes.get_untracked());
            let delta = match base_opt {
                Some(base_snap) => {
                    let base_vv = doc_from_snapshot_bytes(&base_snap).oplog_vv();
                    current_doc
                        .export(ExportMode::updates(&base_vv))
                        .unwrap_or_default()
                }
                None => Vec::new(),
            };
            if delta.is_empty() {
                return;
            }
            let update_b64 = B64.encode(&delta);

            set_syncing.set(true);
            let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                set_syncing.set(false);
                return;
            };
            let loc = i18n.input_locale.get_untracked();
            if let Ok(req) = Request::post("/api/scratchpad/loro-sync")
                .header("Authorization", &format!("Bearer {jwt}"))
                .json(&serde_json::json!({
                    "scratchpadId": target_pad_id,
                    "updateB64": update_b64,
                    "inputLocale": loc,
                }))
            {
                let _ = req.send().await;
            }
            set_syncing.set(false);
        });
    };

    let send_collab_invite = move |target_did: String| {
        let pad_id = state_view.get_untracked().scratchpad_id;
        if pad_id.is_empty() || sending_invite.get_untracked() {
            return;
        }
        let note_val = invite_note.get_untracked().trim().to_string();
        set_sending_invite.set(true);
        leptos::task::spawn_local(async move {
            let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                set_sending_invite.set(false);
                return;
            };
            if let Ok(req) = Request::post("/api/scratchpad/invite")
                .header("Authorization", &format!("Bearer {jwt}"))
                .json(&serde_json::json!({
                    "scratchpadId": pad_id,
                    "targetDid": target_did,
                    "note": note_val,
                }))
            {
                if let Ok(resp) = req.send().await {
                    if resp.ok() {
                        if let Ok(ws) = resp.json::<ScratchpadWorkspaceResponse>().await {
                            apply_loaded_workspace(ws);
                            set_selected_candidate_did.set(None);
                            set_invite_note.set(String::new());
                            set_collab_menu_open.set(false);
                            on_toast("Scratchpad invitation sent".to_string());
                        }
                    }
                }
            }
            set_sending_invite.set(false);
        });
    };

    let create_work_from_scratchpad = move || {
        let sp = state_view.get_untracked();
        if !sp.is_owner || sp.scratchpad_id.is_empty() || creating_work.get_untracked() {
            return;
        }
        let pad_id = sp.scratchpad_id;
        let fmt = selected_format.get_untracked();
        set_creating_work.set(true);
        leptos::task::spawn_local(async move {
            let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                set_creating_work.set(false);
                return;
            };
            if let Ok(req) = Request::post("/api/scratchpad/create-work")
                .header("Authorization", &format!("Bearer {jwt}"))
                .json(&serde_json::json!({
                    "scratchpadId": pad_id,
                    "format": fmt,
                }))
            {
                if let Ok(resp) = req.send().await {
                    if resp.ok() {
                        if let Ok(val) = resp.json::<serde_json::Value>().await {
                            if let Some(ws_val) = val.get("workspace") {
                                if let Ok(ws) =
                                    serde_json::from_value::<ScratchpadWorkspaceResponse>(ws_val.clone())
                                {
                                    apply_loaded_workspace(ws);
                                }
                            }
                            let title = val
                                .get("title")
                                .and_then(|t| t.as_str())
                                .unwrap_or("Collaborative Work");
                            on_toast(format!("Work created: {title}"));
                        }
                    }
                }
            }
            set_creating_work.set(false);
        });
    };

    let locale_options = Signal::derive(move || {
        let catalog = i18n.catalog.get();
        let filtered: Vec<LocaleDescriptor> = pinned_sv.with_value(|pinned| {
            if pinned.is_empty() {
                catalog.clone()
            } else {
                let subset: Vec<LocaleDescriptor> = catalog
                    .iter()
                    .filter(|l| pinned.contains(&l.code) || l.code == i18n.input_locale.get())
                    .cloned()
                    .collect();
                if subset.is_empty() {
                    catalog.clone()
                } else {
                    subset
                }
            }
        });
        filtered
            .into_iter()
            .map(|loc| {
                select_opt(
                    loc.code.clone(),
                    format!("{} {}", locale_flag_emoji(&loc.code), loc.native_name),
                )
            })
            .collect()
    });

    view! {
        <section class="exo-desk-section exo-scratch-sheet">
            <Show when=move || collab_menu_open.get()>
                <div
                    class="exo-nav-backdrop"
                    on:click=move |_| {
                        set_collab_menu_open.set(false);
                        set_selected_candidate_did.set(None);
                    }
                />
            </Show>

            <div class="exo-scratch-top">
                <div class="exo-scratch-top-left">
                    <span class="exo-eyebrow" style="margin: 0;">
                        {move || i18n.tr("desk_scratchpad_eyebrow", "Scratchpad")}
                    </span>

                    <Show when=move || { scratchpads.get().len() > 1 }>
                        <ExoSelect
                            value=Signal::derive(move || state_view.get().scratchpad_id)
                            options=Signal::derive(move || {
                                scratchpads
                                    .get()
                                    .into_iter()
                                    .map(|s| {
                                        let label = if s.title.trim().is_empty() {
                                            format!("{} · {}", s.owner_name, i18n.tr_untracked("desk_scratchpad_eyebrow", "Scratchpad"))
                                        } else {
                                            format!("{} · {}", s.owner_name, s.title)
                                        };
                                        select_opt(s.scratchpad_id, label)
                                    })
                                    .collect()
                            })
                            aria_label=Signal::derive(move || i18n.tr("scratchpad_switcher_label", "Active scratchpad"))
                            class_extra="exo-select-compact".to_string()
                            on_change=Callback::new(move |next_id: String| {
                                active_scratchpad_id.set(Some(next_id));
                            })
                        />
                    </Show>

                    <div class="exo-scratch-lang-inline">
                        <ExoSelect
                            value=Signal::derive(move || i18n.input_locale.get())
                            options=locale_options
                            aria_label=Signal::derive(move || i18n.tr("input_lang_aria", "Writing Input Language"))
                            class_extra="exo-select-compact".to_string()
                            on_change=Callback::new(move |next_loc: String| {
                                i18n.input_locale.set(next_loc);
                            })
                        />
                        <span class="exo-scratch-dir-tag">
                            {move || i18n.input_dir().to_uppercase()}
                        </span>
                    </div>
                </div>

                <div class="exo-collab-chip-wrap">
                    <button
                        type="button"
                        class="exo-collab-chip-btn"
                        aria-expanded=move || if collab_menu_open.get() { "true" } else { "false" }
                        on:click=move |_| {
                            set_collab_menu_open.update(|v| *v = !*v);
                            if !collab_menu_open.get_untracked() {
                                set_selected_candidate_did.set(None);
                            }
                        }
                    >
                        <span class="exo-collab-chip-dot" />
                        <span>{move || i18n.tr("scratchpad_collab_chip", "Collaborators")}</span>
                        <span class="exo-collab-chip-count tabular-nums">
                            {move || state_view.get().collaborators.len()}
                        </span>
                        <span class="exo-user-chip-caret" aria-hidden="true">"▾"</span>
                    </button>

                    <Show when=move || collab_menu_open.get()>
                        <div class="exo-collab-menu" role="menu">
                            {move || {
                                let cands = state_view.get().candidates;
                                if cands.is_empty() {
                                    view! {
                                        <p class="exo-sub" style="margin: 6px 8px; font-size: 13px;">
                                            {move || i18n.tr("scratchpad_no_candidates", "No other writers available to invite yet.")}
                                        </p>
                                    }.into_any()
                                } else {
                                    let sel_did = selected_candidate_did.get();
                                    cands.into_iter().map(|cand| {
                                        let did = cand.did_peer.clone();
                                        let did_click = did.clone();
                                        let did_send = did.clone();
                                        let did_submit = did.clone();
                                        let is_selected = sel_did.as_deref() == Some(did.as_str());
                                        let cand_name = cand.display_name.clone();
                                        let cand_init = cand_name.chars().next().unwrap_or('W').to_uppercase().to_string();
                                        let cand_av = cand.avatar_thumb_url.clone();
                                        let cand_status = cand.scratchpad_status.clone();
                                        let in_collabs = cand.in_collaborators;
                                        view! {
                                            <div class=if is_selected { "exo-collab-item exo-collab-item-selected" } else { "exo-collab-item" }>
                                                <button
                                                    type="button"
                                                    class="exo-collab-item-btn"
                                                    on:click=move |_| {
                                                        if selected_candidate_did.get_untracked().as_deref() == Some(did_click.as_str()) {
                                                            set_selected_candidate_did.set(None);
                                                        } else {
                                                            set_selected_candidate_did.set(Some(did_click.clone()));
                                                            set_invite_note.set(String::new());
                                                        }
                                                    }
                                                >
                                                    <div style="display: flex; align-items: center; gap: 9px; min-width: 0;">
                                                        {if is_safe_avatar_url(&cand_av) {
                                                            view! { <img src=cand_av alt=cand_name.clone() class="exo-avatar-xs" /> }.into_any()
                                                        } else {
                                                            view! { <span class="exo-avatar-xs">{cand_init}</span> }.into_any()
                                                        }}
                                                        <span class="exo-collab-cand-name">{cand_name}</span>
                                                    </div>
                                                    <div style="display: flex; align-items: center; gap: 6px; flex-shrink: 0;">
                                                        {(cand_status == "invited").then(|| view! {
                                                            <span class="exo-scratch-status-tag exo-scratch-status-invited">
                                                                {move || i18n.tr("scratchpad_status_invited", "invited")}
                                                            </span>
                                                        })}
                                                        {(cand_status == "active").then(|| view! {
                                                            <span class="exo-scratch-status-tag exo-scratch-status-active">
                                                                {move || i18n.tr("scratchpad_status_active", "active")}
                                                            </span>
                                                        })}
                                                        {(cand_status.is_empty() && in_collabs).then(|| view! {
                                                            <span class="exo-scratch-status-tag">
                                                                {move || i18n.tr("scratchpad_in_collabs_badge", "In Collaborators")}
                                                            </span>
                                                        })}
                                                    </div>
                                                </button>

                                                {is_selected.then(|| view! {
                                                    <form
                                                        class="exo-collab-inline-form"
                                                        on:submit=move |ev| {
                                                            ev.prevent_default();
                                                            send_collab_invite(did_submit.clone());
                                                        }
                                                    >
                                                        <textarea
                                                            class="exo-input exo-collab-note-input"
                                                            rows="2"
                                                            dir=move || i18n.input_dir()
                                                            placeholder=move || i18n.tr("scratchpad_invite_note_ph", "Add a short note for this invite...")
                                                            prop:value=move || invite_note.get()
                                                            on:input=move |ev| set_invite_note.set(event_target_value(&ev))
                                                        />
                                                        <div class="exo-collab-inline-actions">
                                                            <button
                                                                type="button"
                                                                class="exo-btn"
                                                                style="min-height: 32px; font-size: 13px; padding: 0 10px;"
                                                                on:click=move |_| set_selected_candidate_did.set(None)
                                                            >
                                                                {move || i18n.tr("scratchpad_cancel_btn", "Cancel")}
                                                            </button>
                                                            <button
                                                                type="button"
                                                                class="exo-btn exo-btn-primary"
                                                                style="min-height: 32px; font-size: 13px; padding: 0 12px;"
                                                                disabled=move || sending_invite.get()
                                                                on:click=move |_| send_collab_invite(did_send.clone())
                                                            >
                                                                {move || i18n.tr("scratchpad_send_invite_btn", "Send Invite")}
                                                            </button>
                                                        </div>
                                                    </form>
                                                })}
                                            </div>
                                        }
                                    }).collect_view().into_any()
                                }
                            }}
                        </div>
                    </Show>
                </div>
            </div>

            {move || {
                if loading.get() {
                    return view! {
                        <p class="exo-sub" style="margin: 18px 0;">"..."</p>
                    }.into_any();
                }
                let sp = state_view.get();
                let sp_id_anim = sp.scratchpad_id.clone();
                let is_owner = sp.is_owner;
                let promoted_work_title = sp.promoted_work_title.clone();
                let collabs = sp.collaborators.clone();

                view! {
                    <div class=move || format!("exo-scratch-canvas {}", live.anim_class("scratchpad", &sp_id_anim))>
                        <input
                            type="text"
                            class="exo-scratch-title-input"
                            dir=move || i18n.input_dir()
                            placeholder=move || i18n.tr("scratchpad_title_ph", "Working title or prompt...")
                            prop:value=move || title_val.get()
                            on:input=move |ev| schedule_loro_edit(Some(event_target_value(&ev)), None)
                        />

                        <textarea
                            node_ref=body_ref
                            class="exo-scratch-body-input"
                            dir=move || i18n.input_dir()
                            placeholder=move || i18n.tr("scratchpad_body_ph", "Write freely here — your edits sync live via Loro...")
                            prop:value=move || body_val.get()
                            on:input=move |ev| schedule_loro_edit(None, Some(event_target_value(&ev)))
                        />

                        <footer class="exo-scratch-footer">
                            <div class="exo-scratch-footer-collabs">
                                {collabs.into_iter().map(|c| {
                                    let c_init = c.display_name.chars().next().unwrap_or('W').to_uppercase().to_string();
                                    let status_key = match c.status.as_str() {
                                        "owner" => "scratchpad_status_owner",
                                        "active" => "scratchpad_status_active",
                                        _ => "scratchpad_status_invited",
                                    };
                                    let status_fb = match c.status.as_str() {
                                        "owner" => "owner",
                                        "active" => "active",
                                        _ => "invited",
                                    };
                                    let status_cls = match c.status.as_str() {
                                        "owner" => "exo-scratch-status-tag exo-scratch-status-owner",
                                        "active" => "exo-scratch-status-tag exo-scratch-status-active",
                                        _ => "exo-scratch-status-tag exo-scratch-status-invited",
                                    };
                                    view! {
                                        <span class="exo-scratch-collab-pill">
                                            {if is_safe_avatar_url(&c.avatar_thumb_url) {
                                                view! { <img src=c.avatar_thumb_url alt=c.display_name.clone() class="exo-avatar-xs" /> }.into_any()
                                            } else {
                                                view! { <span class="exo-avatar-xs">{c_init}</span> }.into_any()
                                            }}
                                            <span>{c.display_name}</span>
                                            <span class=status_cls>{move || i18n.tr(status_key, status_fb)}</span>
                                        </span>
                                    }
                                }).collect_view()}
                            </div>

                            <div class="exo-scratch-footer-actions">
                                <span class="exo-scratch-sync-label">
                                    {move || {
                                        if let Some(name) = remote_typing.get() {
                                            format!("{name} {}", i18n.tr("scratchpad_editing_suffix", "is editing"))
                                        } else if syncing.get() {
                                            i18n.tr("scratchpad_syncing_label", "Syncing Loro...")
                                        } else {
                                            i18n.tr("scratchpad_synced_label", "Loro synced")
                                        }
                                    }}
                                </span>

                                {if let Some(w_title) = promoted_work_title {
                                    view! {
                                        <span class="exo-scratch-work-badge">
                                            {move || i18n.tr("scratchpad_work_created_badge", "Work")}
                                            ": "
                                            {w_title}
                                        </span>
                                    }.into_any()
                                } else if is_owner {
                                    view! {
                                        <button
                                            type="button"
                                            class="exo-btn exo-btn-primary exo-scratch-work-btn"
                                            disabled=move || creating_work.get()
                                            on:click=move |_| create_work_from_scratchpad()
                                        >
                                            {move || i18n.tr("scratchpad_create_work_btn", "Create Work")}
                                        </button>
                                    }.into_any()
                                } else {
                                    view! { <span /> }.into_any()
                                }}
                            </div>
                        </footer>
                    </div>
                }.into_any()
            }}
        </section>
    }
}
