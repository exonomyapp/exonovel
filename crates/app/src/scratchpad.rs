use std::collections::BTreeMap;

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use leptos::prelude::*;
use loro::{ExportMode, LoroDoc, LoroText};

use crate::{
    i18n::use_i18n,
    live::use_live_sync,
    models::{
        authed_get, authed_post, format_document_header_title, is_safe_avatar_url,
        locale_flag_emoji, pick_distinct_collaborator_color, resolve_fresh_jwt, use_alive_guard,
        use_owner_scope, AuthConfigResponse, DebounceTimer, LocaleDescriptor, OwnerScope,
        ScratchpadCursorPayload, ScratchpadStateView, ScratchpadSummary,
        ScratchpadWorkspaceResponse, OWNER_CURSOR_COLOR,
    },
    presence::{
        measure_body_cursor_boxes, measure_title_cursor_boxes, spawn_scratchpad_presence_ws,
        DocumentOccupancyBar, LoroCursorOverlay, MeasuredCursorBox, PresenceClientHandle,
        RemoteCursorVisual,
    },
    session::SessionController,
    ui::{
        select_opt, CertificateOwnerIcon, ChevronToggleIcon, EnvelopeClosedIcon, ExoSelect,
        UsersIcon,
    },
};

#[cfg(not(feature = "ssr"))]
fn next_presence_client_id() -> String {
    let now = js_sys::Date::now() as u64;
    let rand = (js_sys::Math::random() * 1_000_000.0) as u64;
    format!("web-{now:x}-{rand:x}")
}

#[cfg(feature = "ssr")]
fn next_presence_client_id() -> String {
    "ssr-client".to_string()
}

#[cfg(not(feature = "ssr"))]
fn now_ms_safe() -> i64 {
    js_sys::Date::now() as i64
}

#[cfg(feature = "ssr")]
fn now_ms_safe() -> i64 {
    0
}

#[cfg(not(feature = "ssr"))]
fn random_color_seed() -> u64 {
    let hi = (js_sys::Math::random() * 4_294_967_295.0) as u64;
    let lo = (js_sys::Date::now() as u64) & 0xffff_ffff;
    (hi << 32) ^ lo
}

#[cfg(feature = "ssr")]
fn random_color_seed() -> u64 {
    0
}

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
    let sel = body_ref.try_get_untracked().flatten().and_then(|el| {
        let s = el.selection_start().ok().flatten()?;
        let e = el.selection_end().ok().flatten()?;
        Some((s, e))
    });
    next_value_setter(new_text.to_string());
    if let (Some(el), Some((s, e))) = (body_ref.try_get_untracked().flatten(), sel) {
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

#[cfg(not(feature = "ssr"))]
fn read_textarea_selection(body_ref: NodeRef<leptos::html::Textarea>) -> (usize, usize) {
    body_ref
        .try_get_untracked()
        .flatten()
        .and_then(|el| {
            let s = el.selection_start().ok().flatten()? as usize;
            let e = el.selection_end().ok().flatten()? as usize;
            Some((s, e))
        })
        .unwrap_or((0, 0))
}

#[cfg(feature = "ssr")]
fn read_textarea_selection(_body_ref: NodeRef<leptos::html::Textarea>) -> (usize, usize) {
    (0, 0)
}

#[cfg(not(feature = "ssr"))]
fn read_input_selection(title_ref: NodeRef<leptos::html::Input>) -> (usize, usize) {
    title_ref
        .try_get_untracked()
        .flatten()
        .and_then(|el| {
            let s = el.selection_start().ok().flatten()? as usize;
            let e = el.selection_end().ok().flatten()? as usize;
            Some((s, e))
        })
        .unwrap_or((0, 0))
}

#[cfg(feature = "ssr")]
fn read_input_selection(_title_ref: NodeRef<leptos::html::Input>) -> (usize, usize) {
    (0, 0)
}

#[component]
pub fn ScratchpadEditor(
    auth_config: ReadSignal<Option<AuthConfigResponse>>,
    initial_jwt: ReadSignal<Option<String>>,
    #[prop(into)] self_did: Signal<String>,
    #[prop(into)] active_persona_did: Signal<String>,
    #[prop(into)] author_display_name: Signal<String>,
    #[prop(into)] author_avatar_url: Signal<String>,
    #[prop(into)] pinned_codes: Signal<Vec<String>>,
    selected_format: ReadSignal<String>,
    active_scratchpad_id: RwSignal<Option<String>>,
    on_toast: impl Fn(String) + Copy + Send + Sync + 'static,
    #[prop(optional)] initial_collabs_collapsed: bool,
    #[prop(optional)] on_toggle_collabs_collapsed: Option<Callback<bool>>,
) -> impl IntoView {
    let i18n = use_i18n();
    let live = use_live_sync();
    let alive = use_alive_guard();
    let scope = use_owner_scope();
    let pad_fetch_scope = OwnerScope::child_of(scope);
    let cursor_decay_timer = DebounceTimer::new(scope);
    let local_typing_timer = DebounceTimer::new(scope);
    let loro_flush_timer = DebounceTimer::new(scope);
    let session_ctrl = use_context::<SessionController>();

    let author_name_resolved = move || {
        let raw = author_display_name.try_get_untracked().unwrap_or_default();
        if raw.trim().is_empty() {
            "Writer".to_string()
        } else {
            raw
        }
    };
    let self_identity_key = move || {
        let sd = self_did.try_get_untracked().unwrap_or_default();
        let pd = active_persona_did.try_get_untracked().unwrap_or_default();
        if pd.is_empty() {
            sd
        } else {
            format!("{sd}:{pd}")
        }
    };
    let current_epoch = move || -> u64 {
        session_ctrl
            .and_then(|sc| sc.model.try_get_untracked())
            .map(|m| m.identity_epoch)
            .unwrap_or(0)
    };
    let is_epoch_current = move |captured_epoch: u64| -> bool {
        session_ctrl.is_none_or(|sc| sc.is_epoch_current(captured_epoch))
    };

    let (loading, set_loading) = signal(true);
    let (scratchpads, set_scratchpads) = signal::<Vec<ScratchpadSummary>>(Vec::new());
    let (state_view, set_state_view) = signal(ScratchpadStateView::default());
    let (title_val, set_title_val) = signal(String::new());
    let (body_val, set_body_val) = signal(String::new());
    let (snapshot_bytes, set_snapshot_bytes) = signal::<Vec<u8>>(Vec::new());
    let (sync_base_snapshot, set_sync_base_snapshot) = signal::<Option<Vec<u8>>>(None);
    let (syncing, set_syncing) = signal(false);
    let (local_typing_active, set_local_typing_active) = signal(false);
    let (remote_typing_active, set_remote_typing_active) = signal(false);
    let remote_typing_dids = RwSignal::new(BTreeMap::<String, u64>::new());
    let (remote_typing_seq, set_remote_typing_seq) = signal(0_u64);
    let last_field_sv = StoredValue::new("body");

    // Collapsible Collaborators panel + inside-menu invite composer
    let (collab_panel_collapsed, set_collab_panel_collapsed) = signal(initial_collabs_collapsed);
    let (collab_menu_open, set_collab_menu_open) = signal(false);
    let (selected_candidate_did, set_selected_candidate_did) = signal::<Option<String>>(None);
    let (invite_note, set_invite_note) = signal(String::new());
    let (invite_readers, set_invite_readers) = signal(true);
    let (invite_collab, set_invite_collab) = signal(true);
    let (sending_invite, set_sending_invite) = signal(false);
    let (creating_work, set_creating_work) = signal(false);
    let (create_menu_open, set_create_menu_open) = signal(false);

    let title_ref = NodeRef::<leptos::html::Input>::new();
    let title_mirror_ref = NodeRef::<leptos::html::Div>::new();
    let body_ref = NodeRef::<leptos::html::Textarea>::new();
    let mirror_ref = NodeRef::<leptos::html::Div>::new();

    // Per-document member color registry: owner = green, collaborators = distinct random non-green
    let collab_colors = RwSignal::new(BTreeMap::<String, String>::new());
    let last_color_pad_id = StoredValue::new(String::new());

    let ensure_member_color = move |did_peer: &str, owner_did: &str, preferred_hex: Option<&str>| -> String {
        if did_peer.is_empty() {
            return OWNER_CURSOR_COLOR.to_string();
        }
        if !owner_did.is_empty() && did_peer == owner_did {
            let _ = collab_colors.try_update(|m| {
                m.insert(did_peer.to_string(), OWNER_CURSOR_COLOR.to_string());
            });
            return OWNER_CURSOR_COLOR.to_string();
        }
        let mut chosen = String::new();
        let _ = collab_colors.try_update(|m| {
            let used_by_others: Vec<String> = m
                .iter()
                .filter(|(k, _)| k.as_str() != did_peer)
                .map(|(_, v)| v.clone())
                .collect();
            let pref_ok = preferred_hex
                .map(str::trim)
                .filter(|h| h.starts_with('#') && h.len() == 7)
                .filter(|h| !h.eq_ignore_ascii_case(OWNER_CURSOR_COLOR))
                .filter(|h| !used_by_others.iter().any(|u| u.eq_ignore_ascii_case(h)));
            if let Some(p) = pref_ok {
                chosen = p.to_string();
                m.insert(did_peer.to_string(), chosen.clone());
            } else if let Some(existing) = m.get(did_peer) {
                let collides = existing.eq_ignore_ascii_case(OWNER_CURSOR_COLOR)
                    || used_by_others
                        .iter()
                        .any(|u| u.eq_ignore_ascii_case(existing));
                if !collides {
                    chosen = existing.clone();
                    return;
                }
                let picked = pick_distinct_collaborator_color(&used_by_others, random_color_seed());
                chosen = picked.clone();
                m.insert(did_peer.to_string(), picked);
            } else {
                let picked = pick_distinct_collaborator_color(&used_by_others, random_color_seed());
                chosen = picked.clone();
                m.insert(did_peer.to_string(), picked);
            }
        });
        if chosen.is_empty() {
            pick_distinct_collaborator_color(&[], random_color_seed())
        } else {
            chosen
        }
    };

    // Live collaborator EphemeralStore presence & measured visual overlay boxes.
    // Constructed once under ScratchpadEditor's component Owner (zero allocations in effects).
    let presence = PresenceClientHandle::new(next_presence_client_id(), scope);
    let presence_sv = StoredValue::new(presence.clone());
    let active_ws_pad_id = StoredValue::new(String::new());
    let (title_cursor_boxes, set_title_cursor_boxes) = signal::<Vec<MeasuredCursorBox>>(Vec::new());
    let (cursor_boxes, set_cursor_boxes) = signal::<Vec<MeasuredCursorBox>>(Vec::new());
    let remote_cursors_sig = RwSignal::new(Vec::<RemoteCursorVisual>::new());
    let join_leave_notice_read = presence.join_leave_notice.read_only();

    {
        let presence_cleanup = presence.clone();
        on_cleanup(move || {
            presence_cleanup.close_and_clear("");
        });
    }

    // Mirror remote cursors cleanly with owner-green / distinct collaborator colors
    Effect::new(move |_| {
        let mut next_cursors = presence_sv
            .try_with_value(|h| h.remote_cursors.try_get().unwrap_or_default())
            .unwrap_or_default();
        let owner_did = state_view
            .try_get_untracked()
            .map(|s| s.owner_did)
            .unwrap_or_default();
        for c in &mut next_cursors {
            c.color = ensure_member_color(&c.did_peer, &owner_did, Some(&c.color));
        }
        let _ = remote_cursors_sig.try_set(next_cursors);
    });

    // Manage WebSocket presence room connection strictly when active scratchpad_id changes
    let active_pad_id_memo = Memo::new(move |_| {
        state_view
            .try_get()
            .map(|s| s.scratchpad_id)
            .unwrap_or_default()
    });
    {
        let presence_ws = presence.clone();
        Effect::new(move |_| {
            let Some(pad_id) = active_pad_id_memo.try_get() else {
                return;
            };
            if pad_id.is_empty() {
                return;
            }
            if active_ws_pad_id.try_get_value().as_deref() == Some(pad_id.as_str()) {
                return;
            }
            let _ = active_ws_pad_id.try_set_value(pad_id.clone());
            let (room_gen, room_scope) = presence_ws.enter_room();
            let _ = remote_cursors_sig.try_set(Vec::new());

            let id_key = self_identity_key();
            let joined_lbl = i18n.tr_untracked("scratchpad_joined_notice", "joined the document");
            let left_lbl = i18n.tr_untracked("scratchpad_left_notice", "left the document");
            spawn_scratchpad_presence_ws(
                alive,
                room_gen,
                room_scope,
                pad_id,
                id_key,
                joined_lbl,
                left_lbl,
                auth_config,
                initial_jwt,
                snapshot_bytes,
                presence_ws.clone(),
            );
        });
    }

    // Re-measure remote cursor pixel coordinates for both Title and Body whenever text or cursors change
    let refresh_overlay_boxes = move || {
        let cursors = remote_cursors_sig.try_get_untracked().unwrap_or_default();
        let title_txt = title_val.try_get_untracked().unwrap_or_default();
        let t_boxes = measure_title_cursor_boxes(title_ref, title_mirror_ref, &title_txt, &cursors);
        let _ = set_title_cursor_boxes.try_set(t_boxes);
        let body_txt = body_val.try_get_untracked().unwrap_or_default();
        let b_boxes = measure_body_cursor_boxes(body_ref, mirror_ref, &body_txt, &cursors);
        let _ = set_cursor_boxes.try_set(b_boxes);
    };

    Effect::new(move |_| {
        let _ = title_ref.try_get();
        let _ = title_mirror_ref.try_get();
        let title_txt = title_val.try_get().unwrap_or_default();
        let cursors = remote_cursors_sig.try_get().unwrap_or_default();
        let boxes = measure_title_cursor_boxes(title_ref, title_mirror_ref, &title_txt, &cursors);
        let _ = set_title_cursor_boxes.try_set(boxes);
    });

    Effect::new(move |_| {
        let _ = body_ref.try_get();
        let _ = mirror_ref.try_get();
        let body_txt = body_val.try_get().unwrap_or_default();
        let cursors = remote_cursors_sig.try_get().unwrap_or_default();
        let boxes = measure_body_cursor_boxes(body_ref, mirror_ref, &body_txt, &cursors);
        let _ = set_cursor_boxes.try_set(boxes);
    });

    let schedule_remote_cursor_decay = move || {
        leptos::task::spawn_local(async move {
            if !cursor_decay_timer.wait_ms(2450).await || !alive.is_alive() {
                return;
            }
            let snap = snapshot_bytes.try_get_untracked().unwrap_or_default();
            let doc = doc_from_snapshot_bytes(&snap);
            let _ = presence_sv.try_with_value(|h| {
                h.reproject_cursors(&doc, &self_identity_key(), now_ms_safe());
            });
        });
    };

    let publish_local_cursor = move |field: &'static str, is_typing: bool| {
        let _ = last_field_sv.try_set_value(field);
        let sp = state_view.try_get_untracked().unwrap_or_default();
        if sp.scratchpad_id.is_empty() {
            return;
        }
        let cur_did = self_did.try_get_untracked().unwrap_or_default();
        let cur_persona = active_persona_did.try_get_untracked().unwrap_or_default();
        let cur_name = author_name_resolved();
        let cur_avatar = author_avatar_url.try_get_untracked().unwrap_or_default();
        let color = ensure_member_color(&cur_did, &sp.owner_did, None);
        let snap = snapshot_bytes.try_get_untracked().unwrap_or_default();
        let doc = doc_from_snapshot_bytes(&snap);
        let (anchor, head) = if field == "title" {
            read_input_selection(title_ref)
        } else {
            read_textarea_selection(body_ref)
        };
        let _ = presence_sv.try_with_value(|h| {
            h.publish_local_cursor(
                alive,
                &sp.scratchpad_id,
                auth_config,
                initial_jwt,
                &doc,
                &cur_did,
                &cur_persona,
                &cur_name,
                &cur_avatar,
                &color,
                field,
                anchor,
                head,
                is_typing && sp.can_edit,
            );
        });
    };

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
            let _ = i18n.input_locale.try_set(ws.active.input_locale.clone());
        }
        let next_pad_id = ws.active.scratchpad_id.clone();
        if last_color_pad_id.try_get_value().as_deref() != Some(next_pad_id.as_str()) {
            let _ = last_color_pad_id.try_set_value(next_pad_id);
            let _ = collab_colors.try_update(|m| m.clear());
        }
        let owner_did = ws.active.owner_did.clone();
        let _ = ensure_member_color(&owner_did, &owner_did, Some(OWNER_CURSOR_COLOR));
        for member in &ws.active.collaborators {
            if member.did_peer != owner_did {
                let _ = ensure_member_color(&member.did_peer, &owner_did, None);
            }
        }
        let _ = set_scratchpads.try_set(ws.scratchpads);
        let _ = set_title_val.try_set(resolved_title);
        let old_body = body_val.try_get_untracked().unwrap_or_default();
        if old_body != resolved_body {
            preserve_selection_after_remote_edit(body_ref, &old_body, &resolved_body, |next| {
                let _ = set_body_val.try_set(next);
            });
        }
        let _ = set_snapshot_bytes.try_set(active_snap);
        let _ = set_sync_base_snapshot.try_set(None);
        let _ = set_state_view.try_set(ws.active);
        let _ = set_loading.try_set(false);
        let _ = presence_sv.try_with_value(|h| {
            h.reproject_cursors(&doc, &self_identity_key(), now_ms_safe());
        });
    };

    let fetch_scratchpad = move |pad_id: Option<String>| {
        let captured_epoch = current_epoch();
        pad_fetch_scope.abort_and_reset();
        let fetch_signal = pad_fetch_scope.abort_signal();
        leptos::task::spawn_local(async move {
            if !alive.is_alive() || !pad_fetch_scope.is_alive() || !is_epoch_current(captured_epoch)
            {
                return;
            }
            let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                if alive.is_alive() && is_epoch_current(captured_epoch) {
                    let _ = set_loading.try_set(false);
                }
                return;
            };
            if !alive.is_alive() || !pad_fetch_scope.is_alive() || !is_epoch_current(captured_epoch)
            {
                return;
            }
            let url = match pad_id {
                Some(id) if !id.trim().is_empty() => format!("/api/scratchpad?id={id}"),
                _ => "/api/scratchpad".to_string(),
            };
            if let Ok(resp) = authed_get(&url, Some(&jwt))
                .abort_signal(fetch_signal.as_ref())
                .send()
                .await
            {
                if !alive.is_alive()
                    || !pad_fetch_scope.is_alive()
                    || !is_epoch_current(captured_epoch)
                {
                    return;
                }
                if resp.ok() {
                    if let Ok(ws) = resp.json::<ScratchpadWorkspaceResponse>().await {
                        if alive.is_alive() && is_epoch_current(captured_epoch) {
                            apply_loaded_workspace(ws);
                        }
                        return;
                    }
                }
            }
            if alive.is_alive() && is_epoch_current(captured_epoch) {
                let _ = set_loading.try_set(false);
            }
        });
    };

    // Initial load & react when external notification acceptance selects a specific document
    Effect::new(move |_| {
        let Some(req_id) = active_scratchpad_id.try_get() else {
            return;
        };
        fetch_scratchpad(req_id);
    });

    // Persona switch invariant: keep open Loro document intact & re-publish active Persona presence
    let active_persona_memo = Memo::new(move |_| active_persona_did.try_get().unwrap_or_default());
    let prev_persona_sv =
        StoredValue::new(active_persona_did.try_get_untracked().unwrap_or_default());
    Effect::new(move |_| {
        let Some(next_persona) = active_persona_memo.try_get() else {
            return;
        };
        if prev_persona_sv.try_get_value().as_deref() == Some(next_persona.as_str()) {
            return;
        }
        let _ = prev_persona_sv.try_set_value(next_persona);
        let next_key = self_identity_key();
        let sp = state_view.try_get_untracked().unwrap_or_default();
        if !sp.scratchpad_id.is_empty() {
            let snap = snapshot_bytes.try_get_untracked().unwrap_or_default();
            let doc = doc_from_snapshot_bytes(&snap);
            let _ = presence_sv.try_with_value(|h| {
                h.reproject_cursors(&doc, &next_key, now_ms_safe());
            });
            publish_local_cursor(last_field_sv.try_get_value().unwrap_or("body"), false);
        }
    });

    // Wake-up / reconnect / tab-focus catch-up reconciliation (zero manual reload)
    Effect::new(move |_| {
        let seq = live.resync_seq.try_get().unwrap_or(0);
        if seq > 0 {
            fetch_scratchpad(active_scratchpad_id.try_get_untracked().flatten());
        }
    });

    // Live SSE handler: import remote Loro deltas, presence cursors & participant updates seamlessly
    Effect::new(move |_| {
        let Some(_seq) = live.pulse_seq.try_get() else {
            return;
        };
        let Some(ev) = live.last_event.try_get().flatten() else {
            return;
        };
        if ev.entity_kind != "scratchpad" {
            return;
        }
        let cur_state = state_view.try_get_untracked().unwrap_or_default();
        let current_id = cur_state.scratchpad_id;
        let owner_did = cur_state.owner_did;
        if current_id.is_empty() || ev.entity_id != current_id {
            return;
        }

        let my_client_id = presence_sv
            .try_with_value(|h| h.local_client_id.clone())
            .unwrap_or_default();

        if ev.op == "loro_delta" {
            let sender_client_id = ev
                .payload
                .get("senderClientId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let editor_did = ev
                .payload
                .get("editorDid")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();

            if !sender_client_id.is_empty() {
                if sender_client_id == my_client_id {
                    return;
                }
            } else if !editor_did.is_empty()
                && self_did.try_get_untracked().as_deref() == Some(editor_did.as_str())
            {
                return;
            }

            let next_rseq = remote_typing_seq.try_get_untracked().unwrap_or(0) + 1;
            let _ = set_remote_typing_seq.try_set(next_rseq);
            if !editor_did.is_empty() {
                let ed_ins = editor_did.clone();
                let _ = remote_typing_dids.try_update(|m| {
                    m.insert(ed_ins, next_rseq);
                });
            }
            let _ = set_remote_typing_active.try_set(true);

            let ed_clear = editor_did.clone();
            leptos::task::spawn_local(async move {
                if !scope.sleep_ms(1800).await || !alive.is_alive() {
                    return;
                }
                if !ed_clear.is_empty() {
                    let _ = remote_typing_dids.try_update(|m| {
                        if m.get(&ed_clear).copied() == Some(next_rseq) {
                            m.remove(&ed_clear);
                        }
                    });
                }
                if remote_typing_seq.try_get_untracked() == Some(next_rseq) {
                    let still_typing = remote_typing_dids
                        .try_with_untracked(|m| !m.is_empty())
                        .unwrap_or(false);
                    let _ = set_remote_typing_active.try_set(still_typing);
                }
            });

            if let Some(in_loc) = ev.payload.get("inputLocale").and_then(|v| v.as_str()) {
                if !in_loc.is_empty() {
                    let _ = i18n.input_locale.try_set(in_loc.to_string());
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
                let snap = snapshot_bytes.try_get_untracked().unwrap_or_default();
                let doc = doc_from_snapshot_bytes(&snap);
                if doc.import(&delta_bytes).is_ok() {
                    let next_title = doc.get_text("title").to_string();
                    let next_body = doc.get_text("body").to_string();
                    let next_snap = doc.export(ExportMode::Snapshot).unwrap_or_default();
                    let _ = set_snapshot_bytes.try_set(next_snap);
                    let _ = set_title_val.try_set(next_title);
                    let old_body = body_val.try_get_untracked().unwrap_or_default();
                    if old_body != next_body {
                        preserve_selection_after_remote_edit(
                            body_ref,
                            &old_body,
                            &next_body,
                            |s| {
                                let _ = set_body_val.try_set(s);
                            },
                        );
                    }
                    let cursor_opt = ev.payload.get("cursor").and_then(|cursor_val| {
                        serde_json::from_value::<ScratchpadCursorPayload>(cursor_val.clone()).ok()
                    });
                    if let Some(mut cp) = cursor_opt {
                        cp.color =
                            ensure_member_color(&cp.did_peer, &owner_did, Some(&cp.color));
                        let was_typing = cp.is_typing;
                        let _ = presence_sv.try_with_value(|h| {
                            h.apply_remote_cursor_payload(
                                &cp,
                                &doc,
                                &self_identity_key(),
                                now_ms_safe(),
                            );
                        });
                        if was_typing {
                            schedule_remote_cursor_decay();
                        }
                        return;
                    }
                    let _ = presence_sv.try_with_value(|h| {
                        h.reproject_cursors(&doc, &self_identity_key(), now_ms_safe());
                    });
                } else {
                    fetch_scratchpad(Some(current_id));
                }
            }
        } else if ev.op == "presence_cursor" {
            let leave_cid = ev
                .payload
                .get("leaveClientId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let did_peer = ev
                .payload
                .get("didPeer")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let snap = snapshot_bytes.try_get_untracked().unwrap_or_default();
            let doc = doc_from_snapshot_bytes(&snap);
            if !leave_cid.is_empty() {
                if leave_cid != my_client_id {
                    let _ = presence_sv.try_with_value(|h| {
                        h.remove_remote_cursor_by_client(
                            did_peer,
                            leave_cid,
                            &doc,
                            &self_identity_key(),
                            now_ms_safe(),
                        );
                    });
                }
                return;
            }
            if let Some(cursor_val) = ev.payload.get("cursor") {
                if let Ok(mut cp) =
                    serde_json::from_value::<ScratchpadCursorPayload>(cursor_val.clone())
                {
                    if cp.client_id != my_client_id {
                        cp.color =
                            ensure_member_color(&cp.did_peer, &owner_did, Some(&cp.color));
                        let was_typing = cp.is_typing;
                        let _ = presence_sv.try_with_value(|h| {
                            h.apply_remote_cursor_payload(
                                &cp,
                                &doc,
                                &self_identity_key(),
                                now_ms_safe(),
                            );
                        });
                        if was_typing {
                            schedule_remote_cursor_decay();
                        }
                    }
                }
            }
        } else {
            // collaborator_invited / collaborator_accepted / work_created
            fetch_scratchpad(Some(current_id));
        }
    });

    let schedule_loro_edit = move |new_title: Option<String>, new_body: Option<String>| {
        let cur_state = state_view.try_get_untracked().unwrap_or_default();
        if cur_state.scratchpad_id.is_empty() || cur_state.is_read_only() {
            return;
        }
        let prev_snap = snapshot_bytes.try_get_untracked().unwrap_or_default();
        if sync_base_snapshot.try_get_untracked().flatten().is_none() {
            let _ = set_sync_base_snapshot.try_set(Some(prev_snap.clone()));
        }
        let doc = doc_from_snapshot_bytes(&prev_snap);
        let mut changed = false;
        let field_name = if new_title.is_some() { "title" } else { "body" };
        let _ = last_field_sv.try_set_value(field_name);
        if let Some(t) = new_title {
            let _ = set_title_val.try_set(t.clone());
            changed |= apply_char_diff(&doc.get_text("title"), &t);
        }
        if let Some(b) = new_body {
            let _ = set_body_val.try_set(b.clone());
            changed |= apply_char_diff(&doc.get_text("body"), &b);
        }
        if !changed {
            let typing_now = local_typing_active.try_get_untracked().unwrap_or(false);
            publish_local_cursor(field_name, typing_now);
            return;
        }
        doc.commit();
        let next_snap = doc.export(ExportMode::Snapshot).unwrap_or_default();
        let _ = set_snapshot_bytes.try_set(next_snap);

        let _ = set_local_typing_active.try_set(true);
        leptos::task::spawn_local(async move {
            if !local_typing_timer.wait_ms(1600).await || !alive.is_alive() {
                return;
            }
            let _ = set_local_typing_active.try_set(false);
            publish_local_cursor(last_field_sv.try_get_value().unwrap_or("body"), false);
        });

        publish_local_cursor(field_name, true);
        let _ = presence_sv.try_with_value(|h| {
            h.reproject_cursors(&doc, &self_identity_key(), now_ms_safe());
        });

        let captured_epoch = current_epoch();
        let target_pad_id = cur_state.scratchpad_id;
        let owner_did = cur_state.owner_did;
        let expected_did = self_did.try_get_untracked().unwrap_or_default();
        let cur_persona = active_persona_did.try_get_untracked().unwrap_or_default();
        let cur_name = author_name_resolved();
        let cur_avatar = author_avatar_url.try_get_untracked().unwrap_or_default();
        let flush_color = ensure_member_color(&expected_did, &owner_did, None);
        let flush_field = field_name;
        let conflict_msg = i18n.tr_untracked(
            "scratchpad_tenant_conflict",
            "Account changed while syncing; reload or switch back to retry.",
        );
        leptos::task::spawn_local(async move {
            if !loro_flush_timer.wait_ms(160).await
                || !alive.is_alive()
                || !is_epoch_current(captured_epoch)
            {
                return;
            }
            let base_opt = sync_base_snapshot.try_get_untracked().flatten();
            let _ = set_sync_base_snapshot.try_set(None);
            let snap_now = snapshot_bytes.try_get_untracked().unwrap_or_default();
            let current_doc = doc_from_snapshot_bytes(&snap_now);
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

            let sender_cid = presence_sv
                .try_with_value(|h| h.local_client_id.clone())
                .unwrap_or_default();
            let (anchor_u16, head_u16) = if flush_field == "title" {
                read_input_selection(title_ref)
            } else {
                read_textarea_selection(body_ref)
            };
            let typing_now = local_typing_active.try_get_untracked().unwrap_or(true);
            let cursor_payload = presence_sv
                .try_with_value(|h| {
                    h.build_local_cursor_payload(
                        &current_doc,
                        &expected_did,
                        &cur_persona,
                        &cur_name,
                        &cur_avatar,
                        &flush_color,
                        flush_field,
                        anchor_u16,
                        head_u16,
                        typing_now,
                    )
                })
                .flatten();

            let _ = set_syncing.try_set(true);
            let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                if alive.is_alive() && is_epoch_current(captured_epoch) {
                    let _ = set_syncing.try_set(false);
                }
                return;
            };
            if !alive.is_alive() || !scope.is_alive() || !is_epoch_current(captured_epoch) {
                return;
            }
            let loc = i18n
                .input_locale
                .try_get_untracked()
                .unwrap_or_else(|| "en".to_string());
            if let Ok(req) = authed_post("/api/scratchpad/loro-sync", Some(&jwt))
                .abort_signal(scope.abort_signal().as_ref())
                .json(&serde_json::json!({
                    "scratchpadId": target_pad_id,
                    "updateB64": update_b64,
                    "inputLocale": loc,
                    "expectedDid": expected_did,
                    "senderClientId": sender_cid,
                    "cursor": cursor_payload,
                }))
            {
                if let Ok(resp) = req.send().await {
                    if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                        return;
                    }
                    if resp.status() == 409 {
                        let _ = set_syncing.try_set(false);
                        on_toast(conflict_msg);
                        return;
                    }
                }
            }
            if alive.is_alive() && is_epoch_current(captured_epoch) {
                let _ = set_syncing.try_set(false);
            }
        });
    };

    let send_collab_invite = {
        let alive = alive.clone();
        move |target_did: String| {
            let pad_id = state_view
                .try_get_untracked()
                .map(|s| s.scratchpad_id)
                .unwrap_or_default();
            let as_collab = invite_collab.try_get_untracked().unwrap_or(false);
            let as_reader = invite_readers.try_get_untracked().unwrap_or(false) || as_collab;
            if pad_id.is_empty()
                || sending_invite.try_get_untracked().unwrap_or(false)
                || (!as_collab && !as_reader)
            {
                return;
            }
            let note_val = invite_note
                .try_get_untracked()
                .unwrap_or_default()
                .trim()
                .to_string();
            let toast_ok = i18n.tr_untracked(
                "scratchpad_invite_sent_toast",
                "Document invitation sent",
            );
            let captured_epoch = current_epoch();
            let _ = set_sending_invite.try_set(true);
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    if alive.is_alive() && is_epoch_current(captured_epoch) {
                        let _ = set_sending_invite.try_set(false);
                    }
                    return;
                };
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                if let Ok(req) = authed_post("/api/scratchpad/invite", Some(&jwt)).json(
                    &serde_json::json!({
                        "scratchpadId": pad_id,
                        "targetDid": target_did,
                        "note": note_val,
                        "asReader": as_reader,
                        "asCollaborator": as_collab,
                    }),
                ) {
                    if let Ok(resp) = req.send().await {
                        if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                            return;
                        }
                        if resp.ok() {
                            if let Ok(ws) = resp.json::<ScratchpadWorkspaceResponse>().await {
                                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                                    return;
                                }
                                apply_loaded_workspace(ws);
                                let _ = set_selected_candidate_did.try_set(None);
                                let _ = set_invite_note.try_set(String::new());
                                let _ = set_collab_menu_open.try_set(false);
                                on_toast(toast_ok);
                            }
                        }
                    }
                }
                if alive.is_alive() && is_epoch_current(captured_epoch) {
                    let _ = set_sending_invite.try_set(false);
                }
            });
        }
    };

    let create_work_from_scratchpad = {
        let alive = alive.clone();
        move |fmt_override: Option<&'static str>| {
            let sp = state_view.try_get_untracked().unwrap_or_default();
            if !sp.is_owner
                || sp.scratchpad_id.is_empty()
                || creating_work.try_get_untracked().unwrap_or(false)
            {
                return;
            }
            let pad_id = sp.scratchpad_id;
            let fmt = fmt_override
                .map(str::to_string)
                .unwrap_or_else(|| selected_format.try_get_untracked().unwrap_or_else(|| "novel".to_string()));
            let captured_epoch = current_epoch();
            let _ = set_creating_work.try_set(true);
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    if alive.is_alive() && is_epoch_current(captured_epoch) {
                        let _ = set_creating_work.try_set(false);
                    }
                    return;
                };
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                if let Ok(req) = authed_post("/api/scratchpad/create-work", Some(&jwt)).json(
                    &serde_json::json!({
                        "scratchpadId": pad_id,
                        "format": fmt,
                    }),
                ) {
                    if let Ok(resp) = req.send().await {
                        if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                            return;
                        }
                        if resp.ok() {
                            if let Ok(val) = resp.json::<serde_json::Value>().await {
                                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                                    return;
                                }
                                if let Some(ws_val) = val.get("workspace") {
                                    if let Ok(ws) = serde_json::from_value::<
                                        ScratchpadWorkspaceResponse,
                                    >(ws_val.clone())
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
                if alive.is_alive() && is_epoch_current(captured_epoch) {
                    let _ = set_creating_work.try_set(false);
                }
            });
        }
    };

    let locale_options = Signal::derive(move || {
        let catalog = i18n.catalog.get();
        let pinned = pinned_codes.get();
        let filtered: Vec<LocaleDescriptor> = if pinned.is_empty() {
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
        };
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
        <div class="exo-scratch-block">
            <div class="exo-scratch-outer-head">
                <span class="exo-eyebrow" style="margin: 0;">
                    {move || i18n.tr("desk_scratchpad_eyebrow", "Scratchpad")}
                </span>

                <Show when=move || { !scratchpads.try_get().unwrap_or_default().is_empty() }>
                    <ExoSelect
                        value=Signal::derive(move || state_view.try_get().unwrap_or_default().scratchpad_id)
                        options=Signal::derive(move || {
                            let reading_prefix = i18n.tr("scratchpad_reading_prefix", "Reading");
                            let writing_with_prefix =
                                i18n.tr("scratchpad_writing_with_prefix", "Writing w/");
                            let fallback_title = i18n.tr("desk_scratchpad_eyebrow", "Scratchpad");
                            scratchpads
                                .try_get()
                                .unwrap_or_default()
                                .into_iter()
                                .map(|s| {
                                    let base_title = if s.title.trim().is_empty() {
                                        fallback_title.clone()
                                    } else {
                                        s.title.clone()
                                    };
                                    let label = if s.is_owner {
                                        format!("{} · {}", s.owner_name, base_title)
                                    } else {
                                        format_document_header_title(
                                            &base_title,
                                            false,
                                            s.my_status != "reader" && s.my_status != "invited",
                                            &s.owner_name,
                                            &reading_prefix,
                                            &writing_with_prefix,
                                        )
                                    };
                                    select_opt(s.scratchpad_id, label)
                                })
                                .collect()
                        })
                        aria_label=Signal::derive(move || i18n.tr("scratchpad_switcher_label", "Active scratchpad"))
                        class_extra="exo-select-compact".to_string()
                        on_change=Callback::new(move |next_id: String| {
                            let _ = active_scratchpad_id.try_set(Some(next_id));
                        })
                    />
                </Show>
            </div>

            <section class="exo-desk-section exo-scratch-sheet">
                <Show when=move || collab_menu_open.try_get().unwrap_or(false) || create_menu_open.try_get().unwrap_or(false)>
                    <div
                        class="exo-nav-backdrop"
                        on:click=move |_| {
                            let _ = set_collab_menu_open.try_set(false);
                            let _ = set_create_menu_open.try_set(false);
                            let _ = set_selected_candidate_did.try_set(None);
                        }
                    />
                </Show>

                <Show
                    when=move || !loading.try_get().unwrap_or(false)
                    fallback=|| view! { <p class="exo-sub" style="margin: 18px 0;">"..."</p> }
                >
                    <div class=move || {
                        let sp_id = state_view.try_get().unwrap_or_default().scratchpad_id;
                        format!("exo-scratch-canvas {}", live.anim_class("scratchpad", &sp_id))
                    }>
                        <DocumentOccupancyBar
                            cursors=remote_cursors_sig.read_only()
                            join_leave_notice=join_leave_notice_read
                        />

                        <Show when=move || !state_view.try_get().unwrap_or_default().is_owner>
                            <div class="exo-scratch-doc-role-head">
                                <span class="exo-scratch-doc-role-title">
                                    {move || {
                                        let sp = state_view.try_get().unwrap_or_default();
                                        let list = scratchpads.try_get().unwrap_or_default();
                                        let owner_name = list
                                            .iter()
                                            .find(|s| s.scratchpad_id == sp.scratchpad_id)
                                            .map(|s| s.owner_name.clone())
                                            .filter(|n| !n.trim().is_empty())
                                            .or_else(|| {
                                                sp.collaborators
                                                    .iter()
                                                    .find(|c| {
                                                        c.did_peer == sp.owner_did
                                                            || c.status == "owner"
                                                    })
                                                    .map(|c| c.display_name.clone())
                                            })
                                            .unwrap_or_default();
                                        let cur_t = title_val.try_get().unwrap_or_default();
                                        let base_title = if cur_t.trim().is_empty() {
                                            i18n.tr("desk_scratchpad_eyebrow", "Scratchpad")
                                        } else {
                                            cur_t
                                        };
                                        format_document_header_title(
                                            &base_title,
                                            false,
                                            sp.can_edit,
                                            &owner_name,
                                            &i18n.tr("scratchpad_reading_prefix", "Reading"),
                                            &i18n.tr(
                                                "scratchpad_writing_with_prefix",
                                                "Writing w/",
                                            ),
                                        )
                                    }}
                                </span>
                                <Show when=move || state_view.try_get().unwrap_or_default().is_read_only()>
                                    <span class="exo-scratch-readonly-badge">
                                        {move || i18n.tr("scratchpad_readonly_badge", "Read-only")}
                                    </span>
                                </Show>
                            </div>
                        </Show>

                        <div class="exo-scratch-title-wrap">
                            <div
                                node_ref=title_mirror_ref
                                class="exo-scratch-title-mirror"
                                dir=move || i18n.input_dir()
                                aria-hidden="true"
                            />
                            <LoroCursorOverlay boxes=title_cursor_boxes />
                            <input
                                node_ref=title_ref
                                type="text"
                                class="exo-scratch-title-input"
                                class:exo-scratch-readonly=move || state_view.try_get().unwrap_or_default().is_read_only()
                                prop:read_only=move || state_view.try_get().unwrap_or_default().is_read_only()
                                dir=move || i18n.input_dir()
                                placeholder=move || i18n.tr("scratchpad_title_ph", "Working title or prompt...")
                                prop:value=move || title_val.try_get().unwrap_or_default()
                                on:input=move |ev| schedule_loro_edit(Some(event_target_value(&ev)), None)
                                on:keyup=move |_| publish_local_cursor("title", local_typing_active.try_get_untracked().unwrap_or(false))
                                on:mouseup=move |_| publish_local_cursor("title", local_typing_active.try_get_untracked().unwrap_or(false))
                                on:select=move |_| publish_local_cursor("title", local_typing_active.try_get_untracked().unwrap_or(false))
                                on:focus=move |_| publish_local_cursor("title", local_typing_active.try_get_untracked().unwrap_or(false))
                                on:scroll=move |_| refresh_overlay_boxes()
                            />
                        </div>

                        <div class="exo-scratch-body-wrap">
                            <div
                                node_ref=mirror_ref
                                class="exo-scratch-mirror"
                                dir=move || i18n.input_dir()
                                aria-hidden="true"
                            />
                            <LoroCursorOverlay boxes=cursor_boxes />
                            <textarea
                                node_ref=body_ref
                                class="exo-scratch-body-input"
                                class:exo-scratch-readonly=move || state_view.try_get().unwrap_or_default().is_read_only()
                                prop:read_only=move || state_view.try_get().unwrap_or_default().is_read_only()
                                dir=move || i18n.input_dir()
                                placeholder=move || i18n.tr("scratchpad_body_ph", "Write freely here — your edits sync live via Loro...")
                                prop:value=move || body_val.try_get().unwrap_or_default()
                                on:input=move |ev| {
                                    schedule_loro_edit(None, Some(event_target_value(&ev)));
                                }
                                on:keyup=move |_| publish_local_cursor("body", local_typing_active.try_get_untracked().unwrap_or(false))
                                on:mouseup=move |_| publish_local_cursor("body", local_typing_active.try_get_untracked().unwrap_or(false))
                                on:select=move |_| publish_local_cursor("body", local_typing_active.try_get_untracked().unwrap_or(false))
                                on:focus=move |_| publish_local_cursor("body", local_typing_active.try_get_untracked().unwrap_or(false))
                                on:scroll=move |_| refresh_overlay_boxes()
                            />
                        </div>

                        <footer class="exo-scratch-footer">
                            <div class="exo-scratch-util-row">
                                <div class="exo-scratch-lang-led">
                                    <div class="exo-scratch-lang-inline">
                                        <ExoSelect
                                            value=Signal::derive(move || i18n.input_locale.try_get().unwrap_or_else(|| "en".to_string()))
                                            options=locale_options
                                            aria_label=Signal::derive(move || i18n.tr("input_lang_aria", "Writing Input Language"))
                                            class_extra="exo-select-compact".to_string()
                                            menu_direction="up".to_string()
                                            render_flag_from_value=true
                                            on_change=Callback::new(move |next_loc: String| {
                                                let _ = i18n.input_locale.try_set(next_loc);
                                            })
                                        />
                                        <span class="exo-scratch-dir-tag">
                                            {move || i18n.input_dir().to_uppercase()}
                                        </span>
                                    </div>

                                    <span
                                        class=move || {
                                            if syncing.try_get().unwrap_or(false)
                                                || local_typing_active.try_get().unwrap_or(false)
                                                || remote_typing_active.try_get().unwrap_or(false)
                                            {
                                                "exo-sync-led exo-sync-led-active"
                                            } else {
                                                "exo-sync-led"
                                            }
                                        }
                                        style=move || {
                                            let sp_owner = state_view.try_get().unwrap_or_default().owner_did;
                                            let cur_did = self_did.try_get().unwrap_or_default();
                                            let active_did = if local_typing_active.try_get().unwrap_or(false)
                                                || syncing.try_get().unwrap_or(false)
                                            {
                                                Some(cur_did)
                                            } else if let Some(rd) = remote_typing_dids
                                                .try_get()
                                                .unwrap_or_default()
                                                .keys()
                                                .next()
                                                .cloned()
                                            {
                                                Some(rd)
                                            } else {
                                                remote_cursors_sig
                                                    .try_get()
                                                    .unwrap_or_default()
                                                    .into_iter()
                                                    .find(|rc| rc.is_typing)
                                                    .map(|rc| rc.did_peer)
                                            };
                                            match active_did {
                                                Some(did) if did != sp_owner => collab_colors
                                                    .try_get()
                                                    .unwrap_or_default()
                                                    .get(&did)
                                                    .map(|col| format!(
                                                        "--exo-led-color: {col}; --exo-led-ring-border: {col}; --exo-led-ring: {col}33;"
                                                    ))
                                                    .unwrap_or_default(),
                                                _ => String::new(),
                                            }
                                        }
                                        role="status"
                                        aria-label=move || {
                                            if syncing.try_get().unwrap_or(false)
                                                || local_typing_active.try_get().unwrap_or(false)
                                                || remote_typing_active.try_get().unwrap_or(false)
                                            {
                                                i18n.tr("scratchpad_sync_active_aria", "Synchronizing changes")
                                            } else {
                                                i18n.tr("scratchpad_sync_idle_aria", "Synchronized")
                                            }
                                        }
                                        title=move || {
                                            if syncing.try_get().unwrap_or(false)
                                                || local_typing_active.try_get().unwrap_or(false)
                                                || remote_typing_active.try_get().unwrap_or(false)
                                            {
                                                i18n.tr("scratchpad_sync_active_aria", "Synchronizing changes")
                                            } else {
                                                i18n.tr("scratchpad_sync_idle_aria", "Synchronized")
                                            }
                                        }
                                    />
                                </div>

                                <div class="exo-scratch-util-right">
                                    {move || {
                                        let sp = state_view.try_get().unwrap_or_default();
                                        if let Some(w_title) = sp.promoted_work_title {
                                            view! {
                                                <span class="exo-scratch-work-badge">
                                                    {move || i18n.tr("scratchpad_work_created_badge", "Work")}
                                                    ": "
                                                    {w_title}
                                                </span>
                                            }.into_any()
                                        } else if sp.is_owner {
                                            let create_formats = [
                                                ("novel", "format_novel_title", "Novels"),
                                                ("article", "format_article_title", "Articles & Nonfiction"),
                                                ("short", "format_short_title", "Short Stories"),
                                                ("screenplay", "format_screenplay_title", "Screenplays & Scripts"),
                                                ("poetry", "format_poetry_title", "Poetry"),
                                            ];
                                            view! {
                                                <div
                                                    class="exo-split-btn-wrap"
                                                    role="group"
                                                    aria-label=move || i18n.tr("scratchpad_create_btn", "Create")
                                                    on:keydown=move |ev: web_sys::KeyboardEvent| {
                                                        if ev.key() == "Escape" {
                                                            let _ = set_create_menu_open.try_set(false);
                                                        }
                                                    }
                                                >
                                                    <button
                                                        type="button"
                                                        class="exo-btn exo-btn-primary exo-split-main"
                                                        disabled=move || creating_work.try_get().unwrap_or(false)
                                                        on:click=move |_| {
                                                            let _ = set_create_menu_open.try_set(false);
                                                            create_work_from_scratchpad(None);
                                                        }
                                                    >
                                                        {move || i18n.tr("scratchpad_create_btn", "Create")}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        class="exo-btn exo-btn-primary exo-split-caret"
                                                        aria-haspopup="menu"
                                                        aria-controls="exo-scratch-create-menu"
                                                        aria-expanded=move || if create_menu_open.try_get().unwrap_or(false) { "true" } else { "false" }
                                                        aria-label=move || i18n.tr("scratchpad_create_menu_aria", "Choose work format to create")
                                                        disabled=move || creating_work.try_get().unwrap_or(false)
                                                        on:click=move |_| {
                                                            let _ = set_collab_menu_open.try_set(false);
                                                            let _ = set_create_menu_open.try_update(|v| *v = !*v);
                                                        }
                                                    >
                                                        <span aria-hidden="true">"▾"</span>
                                                    </button>

                                                    <Show when=move || create_menu_open.try_get().unwrap_or(false)>
                                                        <div id="exo-scratch-create-menu" class="exo-split-menu" role="menu">
                                                            {create_formats.into_iter().map(|(fmt_id, fmt_key, fmt_fb)| {
                                                                view! {
                                                                    <button
                                                                        type="button"
                                                                        role="menuitem"
                                                                        class="exo-split-menu-item"
                                                                        disabled=move || creating_work.try_get().unwrap_or(false)
                                                                        on:click=move |_| {
                                                                            let _ = set_create_menu_open.try_set(false);
                                                                            create_work_from_scratchpad(Some(fmt_id));
                                                                        }
                                                                    >
                                                                        {move || i18n.tr(fmt_key, fmt_fb)}
                                                                    </button>
                                                                }
                                                            }).collect_view()}
                                                        </div>
                                                    </Show>
                                                </div>
                                            }.into_any()
                                        } else {
                                            view! { <span /> }.into_any()
                                        }
                                    }}

                                    <button
                                        type="button"
                                        class="exo-collab-panel-toggle"
                                        aria-expanded=move || if !collab_panel_collapsed.try_get().unwrap_or(false) { "true" } else { "false" }
                                        aria-controls="exo-scratch-collabs-panel"
                                        aria-label=move || i18n.tr("scratchpad_collabs_toggle_aria", "Toggle members panel")
                                        on:click=move |_| {
                                            let next = !collab_panel_collapsed.try_get_untracked().unwrap_or(false);
                                            let _ = set_collab_panel_collapsed.try_set(next);
                                            let _ = set_create_menu_open.try_set(false);
                                            if next {
                                                let _ = set_collab_menu_open.try_set(false);
                                                let _ = set_selected_candidate_did.try_set(None);
                                            }
                                            if let Some(cb) = on_toggle_collabs_collapsed {
                                                cb.run(next);
                                            }
                                        }
                                    >
                                        <UsersIcon />
                                        <span>{move || i18n.tr("scratchpad_collab_chip", "Members")}</span>
                                        <span class="exo-collab-chip-count tabular-nums">
                                            {move || {
                                                let sp = state_view.try_get().unwrap_or_default();
                                                sp.collaborators.len() + sp.readers.len()
                                            }}
                                        </span>
                                        <ChevronToggleIcon expanded=Signal::derive(move || !collab_panel_collapsed.try_get().unwrap_or(false)) />
                                    </button>
                                </div>
                            </div>

                            <Show when=move || !collab_panel_collapsed.try_get().unwrap_or(false)>
                                <div id="exo-scratch-collabs-panel" class="exo-collab-panel">
                                    <div class="exo-collab-panel-lists">
                                        <p class="exo-scratch-footer-collabs">
                                            {move || {
                                                let sp_now = state_view.try_get().unwrap_or_default();
                                                let sp_owner_did = sp_now.owner_did;
                                                sp_now
                                                    .collaborators
                                                    .into_iter()
                                                    .map(|c| {
                                                        let c_did_cls = c.did_peer.clone();
                                                        let c_did_st = c.did_peer.clone();
                                                        let owner_did_st = sp_owner_did.clone();
                                                        let c_name_alt = c.display_name.clone();
                                                        let c_init = c
                                                            .display_name
                                                            .chars()
                                                            .next()
                                                            .unwrap_or('W')
                                                            .to_uppercase()
                                                            .to_string();
                                                        let is_owner_role = c.status == "owner";
                                                        let is_invited = c.status == "invited";
                                                        view! {
                                                            <span class="exo-scratch-collab-pill">
                                                                {if is_safe_avatar_url(&c.avatar_thumb_url) {
                                                                    view! { <img src=c.avatar_thumb_url alt=c_name_alt class="exo-avatar-inline" /> }.into_any()
                                                                } else {
                                                                    view! { <span class="exo-avatar-inline">{c_init}</span> }.into_any()
                                                                }}
                                                                <span>{c.display_name}</span>
                                                                {is_owner_role.then(|| view! {
                                                                    <span
                                                                        class="exo-role-icon"
                                                                        title=move || i18n.tr("scratchpad_owner_title", "Owner / Manager")
                                                                        aria-label=move || i18n.tr("scratchpad_owner_title", "Owner / Manager")
                                                                    >
                                                                        <CertificateOwnerIcon />
                                                                    </span>
                                                                })}
                                                                {if is_invited {
                                                                    view! {
                                                                        <span
                                                                            class="exo-invite-icon"
                                                                            title=move || i18n.tr("scratchpad_invited_title", "Invited")
                                                                            aria-label=move || i18n.tr("scratchpad_invited_title", "Invited")
                                                                        >
                                                                            <EnvelopeClosedIcon />
                                                                        </span>
                                                                    }.into_any()
                                                                } else {
                                                                    view! {
                                                                        <span
                                                                            class=move || {
                                                                                let is_self_sync = self_did.get() == c_did_cls
                                                                                    && (syncing.get() || local_typing_active.get());
                                                                                let is_remote_delta = remote_typing_dids
                                                                                    .get()
                                                                                    .contains_key(&c_did_cls);
                                                                                let is_remote_cursor = remote_cursors_sig
                                                                                    .get()
                                                                                    .iter()
                                                                                    .any(|rc| rc.did_peer == c_did_cls && rc.is_typing);
                                                                                if is_self_sync || is_remote_delta || is_remote_cursor {
                                                                                    "exo-sync-led exo-sync-led-active"
                                                                                } else {
                                                                                    "exo-sync-led"
                                                                                }
                                                                            }
                                                                            style=move || {
                                                                                if is_owner_role || c_did_st == owner_did_st {
                                                                                    String::new()
                                                                                } else if let Some(col) = collab_colors.get().get(&c_did_st) {
                                                                                    format!(
                                                                                        "--exo-led-color: {col}; --exo-led-ring-border: {col}; --exo-led-ring: {col}33;"
                                                                                    )
                                                                                } else {
                                                                                    String::new()
                                                                                }
                                                                            }
                                                                            aria-hidden="true"
                                                                        />
                                                                    }.into_any()
                                                                }}
                                                            </span>
                                                        }
                                                    })
                                                    .collect_view()
                                            }}
                                        </p>

                                        <Show when=move || !state_view.try_get().unwrap_or_default().readers.is_empty()>
                                            <p
                                                class="exo-scratch-footer-readers"
                                                aria-label=move || i18n.tr("scratchpad_readers_label", "Readers")
                                            >
                                                <span class="exo-scratch-readers-label">
                                                    {move || i18n.tr("scratchpad_readers_label", "Readers")}
                                                </span>
                                                {move || {
                                                    state_view
                                                        .try_get()
                                                        .unwrap_or_default()
                                                        .readers
                                                        .into_iter()
                                                        .map(|r| {
                                                            let r_init = r
                                                                .display_name
                                                                .chars()
                                                                .next()
                                                                .unwrap_or('R')
                                                                .to_uppercase()
                                                                .to_string();
                                                            let r_title = if r.status == "invited" {
                                                                format!(
                                                                    "{} ({})",
                                                                    r.display_name,
                                                                    i18n.tr_untracked("scratchpad_status_invited", "invited")
                                                                )
                                                            } else {
                                                                r.display_name.clone()
                                                            };
                                                            let av_cls = if r.status == "invited" {
                                                                "exo-avatar-inline exo-reader-avatar-invited"
                                                            } else {
                                                                "exo-avatar-inline"
                                                            };
                                                            if is_safe_avatar_url(&r.avatar_thumb_url) {
                                                                view! {
                                                                    <img
                                                                        src=r.avatar_thumb_url
                                                                        alt=r.display_name
                                                                        title=r_title
                                                                        class=av_cls
                                                                    />
                                                                }.into_any()
                                                            } else {
                                                                view! {
                                                                    <span
                                                                        class=av_cls
                                                                        title=r_title.clone()
                                                                        aria-label=r_title
                                                                    >
                                                                        {r_init}
                                                                    </span>
                                                                }.into_any()
                                                            }
                                                        })
                                                        .collect_view()
                                                }}
                                            </p>
                                        </Show>
                                    </div>

                                    <Show when=move || state_view.try_get().unwrap_or_default().can_edit>
                                    <div class="exo-collab-chip-wrap">
                                        <button
                                            type="button"
                                            class="exo-collab-chip-btn"
                                            aria-expanded=move || if collab_menu_open.try_get().unwrap_or(false) { "true" } else { "false" }
                                            on:click=move |_| {
                                                let _ = set_create_menu_open.try_set(false);
                                                let _ = set_collab_menu_open.try_update(|v| *v = !*v);
                                                if !collab_menu_open.try_get_untracked().unwrap_or(false) {
                                                    let _ = set_selected_candidate_did.try_set(None);
                                                }
                                            }
                                        >
                                            <img
                                                src="/exonovel-symbol.png"
                                                alt=""
                                                aria-hidden="true"
                                                class="exo-brand-mark-icon"
                                            />
                                            <span>{move || i18n.tr("scratchpad_invite_trigger", "Invite...")}</span>
                                            <span class="exo-collab-chip-count tabular-nums">
                                                {move || state_view.try_get().unwrap_or_default().candidates.len()}
                                            </span>
                                            <span class="exo-user-chip-caret" aria-hidden="true">"▾"</span>
                                        </button>

                                        <Show when=move || collab_menu_open.try_get().unwrap_or(false)>
                                            <div class="exo-collab-menu" role="menu">
                                                {move || {
                                                    let cands = state_view.try_get().unwrap_or_default().candidates;
                                                    if cands.is_empty() {
                                                        view! {
                                                            <p class="exo-sub" style="margin: 6px 8px; font-size: 13px;">
                                                                {move || i18n.tr("scratchpad_no_candidates", "No other writers available to invite yet.")}
                                                            </p>
                                                        }.into_any()
                                                    } else {
                                                        let sel_did = selected_candidate_did.try_get().flatten();
                                                        cands.into_iter().map(|cand| {
                                                            let did = cand.did_peer.clone();
                                                            let did_click = did.clone();
                                                            let did_send = did.clone();
                                                            let did_submit = did.clone();
                                                            let is_selected = sel_did.as_deref() == Some(did.as_str());
                                                            let cand_name = cand.display_name.clone();
                                                            let cand_name_alt = cand_name.clone();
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
                                                                            if selected_candidate_did.try_get_untracked().flatten().as_deref() == Some(did_click.as_str()) {
                                                                                let _ = set_selected_candidate_did.try_set(None);
                                                                            } else {
                                                                                let _ = set_selected_candidate_did.try_set(Some(did_click.clone()));
                                                                                let _ = set_invite_note.try_set(String::new());
                                                                                let _ = set_invite_readers.try_set(true);
                                                                                let _ = set_invite_collab.try_set(true);
                                                                            }
                                                                        }
                                                                    >
                                                                        <div style="display: flex; align-items: center; gap: 8px; min-width: 0;">
                                                                            {if is_safe_avatar_url(&cand_av) {
                                                                                view! { <img src=cand_av alt=cand_name_alt class="exo-avatar-inline" /> }.into_any()
                                                                            } else {
                                                                                view! { <span class="exo-avatar-inline">{cand_init}</span> }.into_any()
                                                                            }}
                                                                            <span class="exo-collab-cand-name">{cand_name}</span>
                                                                        </div>
                                                                        <div style="display: flex; align-items: center; gap: 6px; flex-shrink: 0;">
                                                                            {(cand_status == "invited").then(|| view! {
                                                                                <span
                                                                                    class="exo-invite-icon"
                                                                                    title=move || i18n.tr("scratchpad_invited_title", "Invited")
                                                                                    aria-label=move || i18n.tr("scratchpad_invited_title", "Invited")
                                                                                >
                                                                                    <EnvelopeClosedIcon />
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
                                                                                prop:value=move || invite_note.try_get().unwrap_or_default()
                                                                                on:input=move |ev| {
                                                                                    let _ = set_invite_note.try_set(event_target_value(&ev));
                                                                                }
                                                                            />
                                                                            <div class="exo-collab-inline-actions">
                                                                                <button
                                                                                    type="button"
                                                                                    class="exo-btn exo-collab-cancel-btn"
                                                                                    on:click=move |_| {
                                                                                        let _ = set_selected_candidate_did.try_set(None);
                                                                                    }
                                                                                >
                                                                                    {move || i18n.tr("scratchpad_cancel_btn", "Cancel")}
                                                                                </button>

                                                                                <div class="exo-collab-role-checks">
                                                                                    <label class=move || {
                                                                                        if invite_collab.try_get().unwrap_or(false) {
                                                                                            "exo-collab-role-chk exo-collab-role-chk-locked"
                                                                                        } else {
                                                                                            "exo-collab-role-chk"
                                                                                        }
                                                                                    }>
                                                                                        <input
                                                                                            type="checkbox"
                                                                                            prop:checked=move || invite_readers.try_get().unwrap_or(false) || invite_collab.try_get().unwrap_or(false)
                                                                                            disabled=move || invite_collab.try_get().unwrap_or(false)
                                                                                            on:change=move |ev| {
                                                                                                if !invite_collab.try_get_untracked().unwrap_or(false) {
                                                                                                    let _ = set_invite_readers.try_set(event_target_checked(&ev));
                                                                                                }
                                                                                            }
                                                                                        />
                                                                                        <span>{move || i18n.tr("scratchpad_readers_chk", "Readers")}</span>
                                                                                    </label>
                                                                                    <label class="exo-collab-role-chk">
                                                                                        <input
                                                                                            type="checkbox"
                                                                                            prop:checked=move || invite_collab.try_get().unwrap_or(false)
                                                                                            on:change=move |ev| {
                                                                                                let checked = event_target_checked(&ev);
                                                                                                let _ = set_invite_collab.try_set(checked);
                                                                                                if checked {
                                                                                                    let _ = set_invite_readers.try_set(true);
                                                                                                }
                                                                                            }
                                                                                        />
                                                                                        <span>{move || i18n.tr("scratchpad_collab_chk", "Collaborators")}</span>
                                                                                    </label>
                                                                                </div>

                                                                                <button
                                                                                    type="button"
                                                                                    class="exo-btn exo-btn-primary exo-collab-invite-btn"
                                                                                    disabled=move || sending_invite.try_get().unwrap_or(false) || (!invite_readers.try_get().unwrap_or(false) && !invite_collab.try_get().unwrap_or(false))
                                                                                    on:click=move |_| send_collab_invite(did_send.clone())
                                                                                >
                                                                                    {move || i18n.tr("scratchpad_invite_btn", "Invite")}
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
                                    </Show>
                                </div>
                            </Show>
                        </footer>
                    </div>
                </Show>
            </section>
        </div>
    }
}
