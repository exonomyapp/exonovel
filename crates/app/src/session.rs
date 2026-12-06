use leptos::prelude::*;

use crate::{
    i18n::use_i18n,
    models::{
        active_persona_for_user, is_safe_avatar_url, unpinned_authed_post, DearWorldCache,
        EpochSessionModel, RememberDeviceResponse, VerifiedUser,
    },
};

/// App-level coordinator for the SessionPhase FSM, `identity_epoch`, and root-shell public Dear World cache
/// (ADR 001-005 & 001-006). Live above account-keyed view boundaries so tenant switches stay deterministic.
#[derive(Clone, Copy)]
pub struct SessionController {
    pub model: RwSignal<EpochSessionModel>,
    pub dear_world: RwSignal<DearWorldCache>,
}

impl SessionController {
    pub fn new() -> Self {
        Self {
            model: RwSignal::new(EpochSessionModel::new()),
            dear_world: RwSignal::new(DearWorldCache::default()),
        }
    }

    pub fn phase(&self) -> crate::models::SessionPhase {
        self.model
            .try_get_untracked()
            .map(|m| m.phase)
            .unwrap_or(crate::models::SessionPhase::Bootstrapping)
    }

    pub fn is_epoch_current(&self, captured_epoch: u64) -> bool {
        self.model
            .try_get_untracked()
            .is_some_and(|m| m.is_epoch_current(captured_epoch))
    }

    pub fn bump_epoch(&self) -> u64 {
        let mut next = 0_u64;
        self.model.try_update(|m| {
            next = m.bump_epoch();
        });
        next
    }

    pub fn set_authenticated(
        &self,
        owner_did: String,
        active_persona_did: String,
        slot_id: String,
    ) {
        self.model.try_update(|m| {
            m.set_authenticated(owner_did, active_persona_did, slot_id);
        });
    }

    pub fn begin_account_switch(&self, target_slot_id: &str) -> Result<u64, String> {
        let mut res = Err("Session store disposed.".to_string());
        self.model.try_update(|m| {
            res = m.begin_account_switch(target_slot_id);
        });
        res
    }

    pub fn commit_account_switch(
        &self,
        captured_epoch: u64,
        owner_did: String,
        active_persona_did: String,
        slot_id: String,
        accounts: Vec<crate::models::RememberedAccountView>,
    ) -> bool {
        let mut committed = false;
        self.model.try_update(|m| {
            committed = m.commit_account_switch(
                captured_epoch,
                owner_did,
                active_persona_did,
                slot_id,
                accounts,
            );
        });
        committed
    }

    pub fn recover_failed_switch(
        &self,
        captured_epoch: u64,
        fallback_phase: crate::models::SessionPhase,
    ) -> bool {
        let mut recovered = false;
        self.model.try_update(|m| {
            recovered = m.recover_failed_switch(captured_epoch, fallback_phase);
        });
        recovered
    }

    pub fn begin_add_account(&self) -> u64 {
        let mut next = 0_u64;
        self.model.try_update(|m| {
            next = m.begin_add_account();
        });
        next
    }

    pub fn complete_add_account(
        &self,
        captured_epoch: u64,
        owner_did: String,
        active_persona_did: String,
        remembered: RememberDeviceResponse,
    ) -> bool {
        let mut ok = false;
        self.model.try_update(|m| {
            ok = m.complete_add_account(
                captured_epoch,
                owner_did,
                active_persona_did,
                remembered,
            );
        });
        ok
    }

    pub fn switch_persona(&self, new_persona_did: String) {
        self.model.try_update(|m| {
            let _ = m.switch_persona(new_persona_did);
        });
    }

    pub fn sign_out(&self) -> u64 {
        let mut next = 0_u64;
        self.model.try_update(|m| {
            next = m.sign_out();
        });
        next
    }

    pub fn cancel_add_account(
        &self,
        owner_did: Option<String>,
        active_persona_did: Option<String>,
    ) -> u64 {
        let mut next = 0_u64;
        self.model.try_update(|m| {
            next = m.cancel_add_account(owner_did, active_persona_did);
        });
        next
    }
}

/// Issues `POST /api/auth/remember-device` synchronously within the login/bootstrap handshake
/// so `device_accounts`, `active_slot_id`, and dual cookies match before rendering the workspace.
pub async fn remember_device_account_sync(
    jwt: &str,
    activate_primary: bool,
) -> Option<RememberDeviceResponse> {
    let trimmed = jwt.trim();
    if trimmed.is_empty() || trimmed == "cookie-session" {
        return None;
    }
    let req = unpinned_authed_post("/api/auth/remember-device", Some(trimmed))
        .json(&serde_json::json!({ "activatePrimary": activate_primary }))
        .ok()?;
    let resp = req.send().await.ok()?;
    if !resp.ok() {
        return None;
    }
    resp.json::<RememberDeviceResponse>().await.ok()
}

/// Brand-adjacent `@<Persona>` workspace switcher placed immediately right of the ExoNovel mark.
/// Strictly isolated from root account switching inside `.exo-user-chip` (ADR 001 & 001-006).
#[component]
pub fn BrandPersonaMenu(
    current_user: ReadSignal<Option<VerifiedUser>>,
    persona_menu_open: RwSignal<bool>,
    on_before_open: Callback<()>,
    on_select_persona: Callback<(String, String)>,
    on_manage_personas: Callback<()>,
) -> impl IntoView {
    let i18n = use_i18n();
    let persona_render_key = Memo::new(move |_| {
        current_user.try_get().flatten().map(|u| {
            let active_p = active_persona_for_user(&u);
            (
                u.did_peer,
                u.auth_user_id,
                active_p.persona_did,
                active_p.display_name,
                active_p.avatar_thumb_url,
                active_p.avatar_url,
                u.personas
                    .into_iter()
                    .map(|p| (p.persona_did, p.display_name, p.handle, p.avatar_thumb_url, p.avatar_url))
                    .collect::<Vec<_>>(),
            )
        })
    });

    view! {
        {move || {
            let (_did, _uid, active_did, active_raw, active_thumb, active_full, personas) =
                persona_render_key.try_get().flatten()?;
            let raw_name = active_raw.trim().to_string();
            let active_label = if raw_name.is_empty() {
                i18n.tr("default_persona_label", "Default Persona")
            } else {
                raw_name
            };
            let active_avatar = if !active_thumb.is_empty() {
                active_thumb
            } else {
                active_full
            };
            let active_init = active_label
                .chars()
                .next()
                .unwrap_or('P')
                .to_uppercase()
                .to_string();
            let has_multiple = personas.len() > 1;
            let active_label_aria = active_label.clone();

            Some(view! {
                <div class="exo-brand-persona-wrap">
                    <button
                        type="button"
                        class="exo-brand-persona-trigger"
                        aria-haspopup="menu"
                        aria-expanded=move || if persona_menu_open.try_get().unwrap_or(false) { "true" } else { "false" }
                        aria-label=move || {
                            format!(
                                "{}: @{}",
                                i18n.tr("persona_menu_aria", "Active writing persona"),
                                active_label_aria
                            )
                        }
                        on:click=move |_| {
                            on_before_open.run(());
                            let _ = persona_menu_open.try_update(|v| *v = !*v);
                        }
                    >
                        <span class="exo-brand-persona-sep" aria-hidden="true">"/"</span>
                        {if is_safe_avatar_url(&active_avatar) {
                            view! {
                                <img
                                    src=active_avatar.clone()
                                    alt=""
                                    aria-hidden="true"
                                    class="exo-persona-trigger-avatar"
                                />
                            }
                            .into_any()
                        } else {
                            view! {
                                <span class="exo-persona-trigger-avatar" aria-hidden="true">
                                    {active_init.clone()}
                                </span>
                            }
                            .into_any()
                        }}
                        <span class="exo-brand-persona-name">
                            {format!("@{active_label}")}
                        </span>
                        <span class="exo-user-chip-caret" aria-hidden="true">"▾"</span>
                    </button>

                    <Show when=move || persona_menu_open.try_get().unwrap_or(false)>
                        <div class="exo-persona-menu" role="menu">
                            <div class="exo-chip-menu-label">
                                {move || if has_multiple {
                                    i18n.tr("switch_persona", "Switch Persona")
                                } else {
                                    i18n.tr("persona_active_label", "Active Persona")
                                }}
                            </div>

                            {personas
                                .clone()
                                .into_iter()
                                .map(|(p_did, p_name_raw, p_handle_raw, p_thumb, p_full)| {
                                    let p_did_click = p_did.clone();
                                    let is_cur = p_did == active_did;
                                    let p_raw = p_name_raw.trim().to_string();
                                    let p_empty = p_raw.is_empty();
                                    let p_label = if p_empty {
                                        i18n.tr_untracked("default_persona_label", "Default Persona")
                                    } else {
                                        p_raw.clone()
                                    };
                                    let p_label_click = p_label.clone();
                                    let p_handle = p_handle_raw.trim().trim_start_matches('@').to_string();
                                    let p_avatar = if !p_thumb.is_empty() {
                                        p_thumb
                                    } else {
                                        p_full
                                    };
                                    let p_init = p_label
                                        .chars()
                                        .next()
                                        .unwrap_or('P')
                                        .to_uppercase()
                                        .to_string();
                                    view! {
                                        <button
                                            type="button"
                                            role="menuitem"
                                            class=if is_cur {
                                                "exo-chip-menu-item exo-chip-menu-item-active"
                                            } else {
                                                "exo-chip-menu-item"
                                            }
                                            on:click=move |_| {
                                                let _ = persona_menu_open.try_set(false);
                                                if !is_cur {
                                                    on_select_persona.run((
                                                        p_did_click.clone(),
                                                        p_label_click.clone(),
                                                    ));
                                                }
                                            }
                                        >
                                            <span style="display: inline-flex; align-items: center; gap: 8px; min-width: 0;">
                                                {if is_safe_avatar_url(&p_avatar) {
                                                    view! {
                                                        <img
                                                            src=p_avatar
                                                            alt=p_label.clone()
                                                            class="exo-avatar-inline"
                                                        />
                                                    }
                                                    .into_any()
                                                } else {
                                                    view! {
                                                        <span class="exo-avatar-inline">{p_init}</span>
                                                    }
                                                    .into_any()
                                                }}
                                                <span style="display: flex; flex-direction: column; min-width: 0;">
                                                    <span style="font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
                                                        {format!("@{p_label}")}
                                                    </span>
                                                    {(!p_handle.is_empty()).then(|| view! {
                                                        <span class="exo-sub" style="font-size: 11px; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
                                                            {format!("@{p_handle}")}
                                                        </span>
                                                    })}
                                                </span>
                                            </span>
                                            {is_cur.then(|| view! {
                                                <span class="exo-acct-current-check" title=i18n.tr("persona_current_badge", "Current")>"✓"</span>
                                            })}
                                        </button>
                                    }
                                })
                                .collect_view()}

                            <div class="exo-chip-menu-divider" />
                            <button
                                type="button"
                                role="menuitem"
                                class="exo-chip-menu-item"
                                on:click=move |_| {
                                    let _ = persona_menu_open.try_set(false);
                                    on_manage_personas.run(());
                                }
                            >
                                <span>{move || i18n.tr("persona_manage_btn", "Manage Personas...")}</span>
                            </button>
                        </div>
                    </Show>
                </div>
            })
        }}
    }
}
