use leptos::prelude::*;

use crate::{
    connected_apps_ui::ConnectedAppsPreferencesPanel,
    i18n::use_i18n,
    live::use_live_sync,
    models::{
        authed_delete, authed_get, authed_post, authed_put, detect_browser_timezone,
        display_name_for_user, format_account_role, is_safe_avatar_url,
        locale_flag_emoji, resolve_fresh_jwt, save_profile_patch, upload_avatar_file,
        use_alive_guard, use_owner_scope,
        ActiveTab, AliveGuard, AllowlistEntry, AllowlistResponse, AuthConfigResponse, CopyIcon,
        IdentitiesResponse, IdentityRecord, LocaleFlag, NotificationDevice,
        NotificationPreferences, NotificationPrefsResponse, OwnerScope, PreferencesSection,
        ProfilePatchResponse, SystemAdminEntry, SystemAdminsResponse, VerifiedUser,
    },
    session::SessionController,
    ui::{
        normalize_split_nav_width, select_opt, use_split_resize, DynamicNavGroup,
        DynamicNavItem, ExoFileButton, ExoReactiveSplitNav, ExoSelect, ExoSplitPage,
        SplitNavIcon,
    },
};

#[cfg(not(feature = "ssr"))]
fn request_browser_notification_permission(
    alive: AliveGuard,
    on_result: impl Fn(String) + 'static,
) {
    if let Ok(promise) = web_sys::Notification::request_permission() {
        wasm_bindgen_futures::spawn_local(async move {
            if !alive.is_alive() {
                return;
            }
            match wasm_bindgen_futures::JsFuture::from(promise).await {
                Ok(val) => {
                    if !alive.is_alive() {
                        return;
                    }
                    let st = val.as_string().unwrap_or_else(|| "default".to_string());
                    on_result(st);
                }
                Err(_) => {
                    if alive.is_alive() {
                        on_result("denied".to_string());
                    }
                }
            }
        });
    }
}

#[cfg(feature = "ssr")]
fn request_browser_notification_permission(
    _alive: AliveGuard,
    _on_result: impl Fn(String) + 'static,
) {
}

#[component]
pub fn PreferencesView(
    auth_config: ReadSignal<Option<AuthConfigResponse>>,
    initial_jwt: ReadSignal<Option<String>>,
    current_user: ReadSignal<Option<VerifiedUser>>,
    return_tab: ReadSignal<ActiveTab>,
    on_copy_did: impl Fn(String) + Copy + Send + Sync + 'static,
    on_toast: impl Fn(String) + Copy + Send + Sync + 'static,
    on_open_profile_plans: impl Fn() + Copy + Send + Sync + 'static,
    on_profile_updated: impl Fn(ProfilePatchResponse) + Copy + Send + Sync + 'static,
    on_back: impl Fn() + Copy + Send + Sync + 'static,
    #[prop(optional)] initial_section: Option<RwSignal<Option<PreferencesSection>>>,
) -> impl IntoView {
    let live = use_live_sync();
    let i18n = use_i18n();
    let alive = use_alive_guard();
    let scope = use_owner_scope();
    let fetch_scope = OwnerScope::child_of(scope);
    let session_ctrl = use_context::<SessionController>();

    let init_user = current_user.get_untracked().unwrap_or_default();
    let prof = init_user.profile.clone().unwrap_or_default();
    let user_did = Memo::new(move |_| {
        current_user
            .get()
            .and_then(|u| u.did_peer.or_else(|| u.profile.map(|p| p.did_peer)))
            .unwrap_or_default()
    });
    let is_admin = Memo::new(move |_| current_user.get().is_some_and(|u| u.is_admin));
    let current_epoch = move || -> u64 {
        session_ctrl
            .and_then(|sc| sc.model.try_get_untracked())
            .map(|m| m.identity_epoch)
            .unwrap_or(0)
    };
    let is_epoch_current = move |captured_epoch: u64| -> bool {
        session_ctrl.is_none_or(|sc| sc.is_epoch_current(captured_epoch))
    };

    let (active_section, set_active_section) = signal(
        initial_section
            .and_then(|s| s.get_untracked())
            .unwrap_or(PreferencesSection::Account),
    );
    if let Some(ext_sig) = initial_section {
        Effect::new(move |_| {
            if let Some(sec) = ext_sig.get() {
                set_active_section.set(sec);
                ext_sig.set(None);
            }
        });
    }

    // Account & Appearance Signals
    let (display_name, set_display_name) = signal(if prof.display_name.is_empty() {
        display_name_for_user(&init_user)
    } else {
        prof.display_name.clone()
    });
    let (pen_name, set_pen_name) = signal(prof.pen_name.clone());
    let (bio, set_bio) = signal(prof.bio.clone());
    let (avatar_url, set_avatar_url) = signal(prof.avatar_url.clone());
    let (avatar_thumb_url, set_avatar_thumb_url) = signal(prof.avatar_thumb_url.clone());
    let (avatar_asset_id, set_avatar_asset_id) = signal(prof.avatar_asset_id.clone());
    let (website, set_website) = signal(prof.website.clone());
    let (location, set_location) = signal(prof.location.clone());
    let (timezone, set_timezone) = signal(if prof.timezone.is_empty() {
        detect_browser_timezone()
    } else {
        prof.timezone.clone()
    });
    let (preferred_format, set_preferred_format) = signal(if prof.preferred_format.is_empty() {
        "novel".to_string()
    } else {
        prof.preferred_format.clone()
    });
    let (ui_loc, set_ui_loc) = signal(if prof.ui_locale.is_empty() {
        i18n.ui_locale.get_untracked()
    } else {
        prof.ui_locale.clone()
    });
    let (in_loc, set_in_loc) = signal(if prof.default_input_locale.is_empty() {
        i18n.input_locale.get_untracked()
    } else {
        prof.default_input_locale.clone()
    });
    let (pinned_ui_locs, set_pinned_ui_locs) = signal(prof.preferred_ui_locales.clone());
    let (pinned_in_locs, set_pinned_in_locs) = signal(prof.preferred_input_locales.clone());
    let (presence_status, set_presence_status) = signal(if prof.presence_status.trim().is_empty() {
        "Writing".to_string()
    } else {
        prof.presence_status.clone()
    });
    let (show_presence_status, set_show_presence_status) = signal(prof.show_presence_status);
    let (presence_statuses, set_presence_statuses) = signal(if prof.presence_statuses.is_empty() {
        vec![
            "Writing".to_string(),
            "Working".to_string(),
            "Away".to_string(),
            "Offline".to_string(),
        ]
    } else {
        prof.presence_statuses.clone()
    });
    let (new_presence_status, set_new_presence_status) = signal(String::new());
    let (profile_msg, set_profile_msg) = signal::<Option<String>>(None);
    let (saving_profile, set_saving_profile) = signal(false);

    // Notification Channels & Devices
    let (notif_prefs, set_notif_prefs) = signal(NotificationPreferences::default());
    let (devices, set_devices) = signal::<Vec<NotificationDevice>>(Vec::new());
    let (email_configured, set_email_configured) = signal(false);
    let (dev_platform, set_dev_platform) = signal("android".to_string());
    let (dev_transport, set_dev_transport) = signal("unifiedpush".to_string());
    let (dev_token, set_dev_token) = signal(String::new());
    let (dev_label, set_dev_label) = signal("My Primary Device".to_string());

    // System Admins, Docs Allowlist & Identities Directory
    let (sys_admins, set_sys_admins) = signal::<Vec<SystemAdminEntry>>(Vec::new());
    let (sys_admin_input, set_sys_admin_input) = signal(String::new());
    let (sys_admin_note, set_sys_admin_note) = signal(String::new());
    let (sys_admin_msg, set_sys_admin_msg) = signal::<Option<String>>(None);
    let (entries, set_entries) = signal::<Vec<AllowlistEntry>>(Vec::new());
    let (identities, set_identities) = signal::<Vec<IdentityRecord>>(Vec::new());
    let (grant_did, set_grant_did) = signal(String::new());
    let (grant_status, set_grant_status) = signal("reader".to_string());
    let (new_note, set_new_note) = signal(String::new());
    let (admin_msg, set_admin_msg) = signal::<Option<String>>(None);

    let (expanded_did, set_expanded_did) = signal::<Option<String>>(None);
    let (edit_display_name, set_edit_display_name) = signal(String::new());
    let (edit_pen_name, set_edit_pen_name) = signal(String::new());
    let (edit_website, set_edit_website) = signal(String::new());
    let (edit_location, set_edit_location) = signal(String::new());
    let (edit_format, set_edit_format) = signal("novel".to_string());
    let (edit_account_role, set_edit_account_role) = signal("user".to_string());
    let (edit_account_status, set_edit_account_status) = signal("active".to_string());
    let (edit_bio, set_edit_bio) = signal(String::new());
    let (edit_msg, set_edit_msg) = signal::<Option<String>>(None);

    let alive_w = alive.clone();
    let alive_c = alive.clone();
    let resize = use_split_resize(
        prof.preferences_nav_width,
        prof.preferences_nav_collapsed,
        Callback::new(move |new_w: i32| {
            let captured_epoch = current_epoch();
            let auth_url = auth_config
                .try_get_untracked()
                .flatten()
                .and_then(|c| c.auth_url);
            let fallback_jwt = initial_jwt.try_get_untracked().flatten();
            let alive = alive_w.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                if let Ok(updated) = save_profile_patch(
                    auth_url.as_deref(),
                    fallback_jwt.as_deref(),
                    serde_json::json!({ "preferencesNavWidth": new_w }),
                )
                .await
                {
                    if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                        return;
                    }
                    on_profile_updated(updated);
                }
            });
        }),
        Callback::new(move |collapsed: bool| {
            let captured_epoch = current_epoch();
            let auth_url = auth_config
                .try_get_untracked()
                .flatten()
                .and_then(|c| c.auth_url);
            let fallback_jwt = initial_jwt.try_get_untracked().flatten();
            let alive = alive_c.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                if let Ok(updated) = save_profile_patch(
                    auth_url.as_deref(),
                    fallback_jwt.as_deref(),
                    serde_json::json!({ "preferencesNavCollapsed": collapsed }),
                )
                .await
                {
                    if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                        return;
                    }
                    on_profile_updated(updated);
                }
            });
        }),
    );

    let reload_channels_and_admin = {
        let alive = alive.clone();
        move || {
            let captured_epoch = current_epoch();
            let admin_flag = is_admin.try_get_untracked().unwrap_or(false);
            fetch_scope.abort_and_reset();
            let fetch_sig = fetch_scope.abort_signal();
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    return;
                };
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                if let Ok(resp) = authed_get("/api/notifications/preferences", Some(&jwt))
                    .abort_signal(fetch_sig.as_ref())
                    .send()
                    .await
                {
                    if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                        return;
                    }
                    if resp.ok() {
                        if let Ok(data) = resp.json::<NotificationPrefsResponse>().await {
                            if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                                return;
                            }
                            let _ = set_notif_prefs.try_set(data.preferences);
                            let _ = set_devices.try_set(data.devices);
                            let _ = set_email_configured.try_set(data.email_configured);
                        }
                    }
                }
                if admin_flag {
                    if let Ok(resp) = authed_get("/api/admin/system-admins", Some(&jwt))
                        .abort_signal(fetch_sig.as_ref())
                        .send()
                        .await
                    {
                        if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                            return;
                        }
                        if resp.ok() {
                            if let Ok(data) = resp.json::<SystemAdminsResponse>().await {
                                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                                    return;
                                }
                                let _ = set_sys_admins.try_set(data.entries);
                            }
                        }
                    }
                    if let Ok(resp) = authed_get("/api/admin/allowlist", Some(&jwt))
                        .abort_signal(fetch_sig.as_ref())
                        .send()
                        .await
                    {
                        if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                            return;
                        }
                        if resp.ok() {
                            if let Ok(data) = resp.json::<AllowlistResponse>().await {
                                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                                    return;
                                }
                                let _ = set_entries.try_set(data.entries);
                            }
                        }
                    }
                    if let Ok(resp) = authed_get("/api/admin/identities", Some(&jwt))
                        .abort_signal(fetch_sig.as_ref())
                        .send()
                        .await
                    {
                        if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                            return;
                        }
                        if resp.ok() {
                            if let Ok(data) = resp.json::<IdentitiesResponse>().await {
                                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                                    return;
                                }
                                let _ = set_identities.try_set(data.identities);
                            }
                        }
                    }
                } else {
                    let _ = set_sys_admins.try_set(Vec::new());
                    let _ = set_entries.try_set(Vec::new());
                    let _ = set_identities.try_set(Vec::new());
                }
            });
        }
    };

    let last_did = StoredValue::new(
        current_user
            .get_untracked()
            .and_then(|u| u.did_peer.or_else(|| u.profile.map(|p| p.did_peer))),
    );
    let initial_loaded = StoredValue::new(false);
    Effect::new(move |_| {
        let next_user = current_user.try_get().flatten();
        let next_did = next_user.as_ref().and_then(|u| {
            u.did_peer
                .clone()
                .or_else(|| u.profile.as_ref().map(|p| p.did_peer.clone()))
        });
        let Some(prev_did) = last_did.try_get_value() else {
            return;
        };
        if !initial_loaded.try_get_value().unwrap_or(true) {
            let _ = initial_loaded.try_set_value(true);
            let _ = last_did.try_set_value(next_did.clone());
            if next_did.is_some() {
                reload_channels_and_admin();
            }
            return;
        }
        if next_did != prev_did {
            let _ = last_did.try_set_value(next_did.clone());
            let _ = set_sys_admins.try_set(Vec::new());
            let _ = set_entries.try_set(Vec::new());
            let _ = set_identities.try_set(Vec::new());
            let _ = set_notif_prefs.try_set(NotificationPreferences::default());
            let _ = set_devices.try_set(Vec::new());
            let _ = set_email_configured.try_set(false);
            let _ = set_expanded_did.try_set(None);
            let _ = set_profile_msg.try_set(None);
            let _ = set_sys_admin_msg.try_set(None);
            let _ = set_admin_msg.try_set(None);
            let _ = set_edit_msg.try_set(None);
            if let Some(u) = next_user {
                let p = u.profile.clone().unwrap_or_default();
                let disp = if p.display_name.is_empty() {
                    display_name_for_user(&u)
                } else {
                    p.display_name.clone()
                };
                let _ = set_display_name.try_set(disp);
                let _ = set_pen_name.try_set(p.pen_name.clone());
                let _ = set_bio.try_set(p.bio.clone());
                let _ = set_avatar_url.try_set(p.avatar_url.clone());
                let _ = set_avatar_thumb_url.try_set(p.avatar_thumb_url.clone());
                let _ = set_avatar_asset_id.try_set(p.avatar_asset_id.clone());
                let _ = set_website.try_set(p.website.clone());
                let _ = set_location.try_set(p.location.clone());
                let _ = set_timezone.try_set(if p.timezone.is_empty() {
                    detect_browser_timezone()
                } else {
                    p.timezone.clone()
                });
                let _ = set_preferred_format.try_set(if p.preferred_format.is_empty() {
                    "novel".to_string()
                } else {
                    p.preferred_format.clone()
                });
                let _ = set_ui_loc.try_set(if p.ui_locale.is_empty() {
                    i18n.ui_locale.try_get_untracked().unwrap_or_else(|| "en".to_string())
                } else {
                    p.ui_locale.clone()
                });
                let _ = set_in_loc.try_set(if p.default_input_locale.is_empty() {
                    i18n.input_locale.try_get_untracked().unwrap_or_else(|| "en".to_string())
                } else {
                    p.default_input_locale.clone()
                });
                let _ = set_pinned_ui_locs.try_set(p.preferred_ui_locales.clone());
                let _ = set_pinned_in_locs.try_set(p.preferred_input_locales.clone());
                let _ = set_presence_status.try_set(if p.presence_status.trim().is_empty() {
                    "Writing".to_string()
                } else {
                    p.presence_status.clone()
                });
                let _ = set_show_presence_status.try_set(p.show_presence_status);
                let _ = set_presence_statuses.try_set(if p.presence_statuses.is_empty() {
                    vec![
                        "Writing".to_string(),
                        "Working".to_string(),
                        "Away".to_string(),
                        "Offline".to_string(),
                    ]
                } else {
                    p.presence_statuses.clone()
                });
                if !u.is_admin
                    && active_section.try_get_untracked()
                        == Some(PreferencesSection::AdminDocsAndMaturity)
                {
                    let _ = set_active_section.try_set(PreferencesSection::Account);
                }
                if !resize.dragging.try_get_untracked().unwrap_or(false) {
                    let _ = resize
                        .width
                        .try_set(normalize_split_nav_width(p.preferences_nav_width));
                    let _ = resize.collapsed.try_set(p.preferences_nav_collapsed);
                }
                if next_did.is_some() {
                    reload_channels_and_admin();
                }
            }
        }
    });

    Effect::new(move |_| {
        let _seq = live.pulse_seq.get();
        if current_user.get_untracked().is_some()
            && live.matches_kind(&[
                "notification_prefs",
                "notification_device",
                "system_admin",
                "allowlist",
                "identity",
                "system",
            ])
        {
            reload_channels_and_admin();
        }
    });

    let handle_avatar_data_url = {
        let alive = alive.clone();
        move |data_url: String| {
            let captured_epoch = current_epoch();
            let auth_url = auth_config
                .try_get_untracked()
                .flatten()
                .and_then(|c| c.auth_url);
            let fallback_jwt = initial_jwt.try_get_untracked().flatten();
            let target_did = user_did.try_get_untracked().unwrap_or_default();
            let _ = set_profile_msg.try_set(Some(i18n.tr_untracked(
                "preferences_msg_avatar_processing",
                "Processing avatar derivatives...",
            )));
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                match upload_avatar_file(
                    auth_url.as_deref(),
                    fallback_jwt.as_deref(),
                    data_url,
                    Some(target_did),
                )
                .await
                {
                    Ok(uploaded) => {
                        if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                            return;
                        }
                        let _ = set_avatar_asset_id.try_set(uploaded.asset_id);
                        let _ = set_avatar_url.try_set(uploaded.medium_url);
                        let _ = set_avatar_thumb_url.try_set(uploaded.thumb_url);
                        if let Ok(updated) = save_profile_patch(
                            auth_url.as_deref(),
                            fallback_jwt.as_deref(),
                            serde_json::json!({}),
                        )
                        .await
                        {
                            if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                                return;
                            }
                            on_profile_updated(updated);
                        }
                        let _ = set_profile_msg.try_set(Some(i18n.tr_untracked(
                            "preferences_msg_avatar_saved",
                            "Avatar saved.",
                        )));
                    }
                    Err(e) => {
                        if alive.is_alive() && is_epoch_current(captured_epoch) {
                            let _ = set_profile_msg.try_set(Some(e));
                        }
                    }
                }
            });
        }
    };

    let save_preferences_profile = {
        let alive = alive.clone();
        move || {
            let captured_epoch = current_epoch();
            let _ = set_saving_profile.try_set(true);
            let _ = set_profile_msg.try_set(None);
            let auth_url = auth_config
                .try_get_untracked()
                .flatten()
                .and_then(|c| c.auth_url);
            let fallback_jwt = initial_jwt.try_get_untracked().flatten();
            let next_ui = ui_loc.try_get_untracked().unwrap_or_default();
            let next_in = in_loc.try_get_untracked().unwrap_or_default();
            let next_pinned_ui = pinned_ui_locs.try_get_untracked().unwrap_or_default();
            let next_pinned_in = pinned_in_locs.try_get_untracked().unwrap_or_default();
            let patch = serde_json::json!({
                "displayName": display_name.try_get_untracked().unwrap_or_default(),
                "penName": pen_name.try_get_untracked().unwrap_or_default(),
                "bio": bio.try_get_untracked().unwrap_or_default(),
                "avatarAssetId": avatar_asset_id.try_get_untracked().unwrap_or_default(),
                "avatarUrl": avatar_url.try_get_untracked().unwrap_or_default(),
                "avatarThumbUrl": avatar_thumb_url.try_get_untracked().unwrap_or_default(),
                "website": website.try_get_untracked().unwrap_or_default(),
                "location": location.try_get_untracked().unwrap_or_default(),
                "timezone": timezone.try_get_untracked().unwrap_or_default(),
                "preferredFormat": preferred_format.try_get_untracked().unwrap_or_default(),
                "uiLocale": next_ui,
                "defaultInputLocale": next_in,
                "preferredUiLocales": next_pinned_ui,
                "preferredInputLocales": next_pinned_in,
                "presenceStatus": presence_status.try_get_untracked().unwrap_or_default(),
                "showPresenceStatus": show_presence_status.try_get_untracked().unwrap_or(true),
                "presenceStatuses": presence_statuses.try_get_untracked().unwrap_or_default(),
            });
            let _ = i18n.ui_locale.try_set(next_ui);
            let _ = i18n.input_locale.try_set(next_in);
            let _ = i18n.pinned_ui_locales.try_set(next_pinned_ui);

            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                match save_profile_patch(auth_url.as_deref(), fallback_jwt.as_deref(), patch)
                    .await
                {
                    Ok(updated) => {
                        if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                            return;
                        }
                        on_profile_updated(updated);
                        let _ = set_profile_msg.try_set(Some(i18n.tr_untracked(
                            "preferences_msg_saved",
                            "Preferences saved.",
                        )));
                        on_toast(i18n.tr_untracked("preferences_toast_saved", "Preferences saved"));
                    }
                    Err(e) => {
                        if alive.is_alive() && is_epoch_current(captured_epoch) {
                            let _ = set_profile_msg.try_set(Some(e));
                        }
                    }
                }
                let _ = set_saving_profile.try_set(false);
            });
        }
    };

    let save_notif_channels = {
        let alive = alive.clone();
        move || {
            let captured_epoch = current_epoch();
            let p = notif_prefs.try_get_untracked().unwrap_or_default();
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    return;
                };
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                if let Ok(req) = authed_put("/api/notifications/preferences", Some(&jwt))
                    .json(&serde_json::json!({
                        "inAppEnabled": p.in_app_enabled,
                        "webPushEnabled": p.web_push_enabled,
                        "nativePushEnabled": p.native_push_enabled,
                        "emailEnabled": p.email_enabled,
                        "emailDigestMode": p.email_digest_mode,
                        "notifyGroupInvites": p.notify_group_invites,
                        "notifySecuritySignins": p.notify_security_signins,
                        "notifyMaturityReleases": p.notify_maturity_releases,
                        "notifyMaturityUnblocked": p.notify_maturity_unblocked,
                    }))
                {
                    if let Ok(resp) = req.send().await {
                        if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                            return;
                        }
                        if resp.ok() {
                            on_toast(i18n.tr_untracked(
                                "preferences_toast_notif_saved",
                                "Notification channels updated",
                            ));
                        }
                    }
                }
            });
        }
    };

    let register_device = {
        let alive = alive.clone();
        move |ev: web_sys::SubmitEvent| {
            ev.prevent_default();
            let captured_epoch = current_epoch();
            let platform = dev_platform.try_get_untracked().unwrap_or_default();
            let transport = dev_transport.try_get_untracked().unwrap_or_default();
            let tok = dev_token.try_get_untracked().unwrap_or_default();
            let label = dev_label.try_get_untracked().unwrap_or_default();
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    return;
                };
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                if let Ok(req) = authed_post("/api/notifications/devices", Some(&jwt))
                    .json(&serde_json::json!({
                        "platform": platform,
                        "transport": transport,
                        "endpointOrToken": tok,
                        "deviceLabel": label,
                    }))
                {
                    if let Ok(resp) = req.send().await {
                        if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                            return;
                        }
                        if resp.ok() {
                            let _ = set_dev_token.try_set(String::new());
                            reload_channels_and_admin();
                            on_toast(i18n.tr_untracked(
                                "preferences_toast_device_reg",
                                "Push device registered",
                            ));
                        }
                    }
                }
            });
        }
    };

    let send_test_notification = {
        let alive = alive.clone();
        move |_| {
            let captured_epoch = current_epoch();
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    return;
                };
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                if let Ok(resp) = authed_post("/api/notifications/test", Some(&jwt))
                    .send()
                    .await
                {
                    if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                        return;
                    }
                    if resp.ok() {
                        on_toast(i18n.tr_untracked(
                            "preferences_toast_test_sent",
                            "Test notification & email dispatched",
                        ));
                    } else {
                        let msg = resp.text().await.unwrap_or_default();
                        if alive.is_alive() && is_epoch_current(captured_epoch) {
                            let _ = set_profile_msg.try_set(Some(msg));
                        }
                    }
                }
            });
        }
    };

    // Admin Allowlist CRUD handlers
    let add_reader = {
        let alive = alive.clone();
        move |ev: web_sys::SubmitEvent| {
            ev.prevent_default();
            let captured_epoch = current_epoch();
            let val = grant_did
                .try_get_untracked()
                .unwrap_or_default()
                .trim()
                .to_string();
            if val.is_empty() {
                return;
            }
            let status = grant_status.try_get_untracked().unwrap_or_default();
            let note = new_note
                .try_get_untracked()
                .unwrap_or_default()
                .trim()
                .to_string();
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    return;
                };
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                let payload = if val.starts_with("did:peer:") {
                    serde_json::json!({ "didPeer": val, "status": status, "note": note })
                } else {
                    serde_json::json!({ "email": val, "status": status, "note": note })
                };
                if let Ok(req) = authed_post("/api/admin/allowlist", Some(&jwt)).json(&payload) {
                    if let Ok(resp) = req.send().await {
                        if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                            return;
                        }
                        if resp.ok() {
                            let _ = set_grant_did.try_set(String::new());
                            let _ = set_new_note.try_set(String::new());
                            let _ = set_admin_msg.try_set(Some("Allowlist updated.".to_string()));
                            reload_channels_and_admin();
                        }
                    }
                }
            });
        }
    };

    let update_entry_status = {
        let alive = alive.clone();
        move |did_opt: Option<String>, email: String, next_status: String| {
            let captured_epoch = current_epoch();
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    return;
                };
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                if let Ok(req) = authed_post("/api/admin/allowlist", Some(&jwt))
                    .json(&serde_json::json!({
                        "didPeer": did_opt,
                        "email": email,
                        "status": next_status,
                    }))
                {
                    if let Ok(resp) = req.send().await {
                        if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                            return;
                        }
                        if resp.ok() {
                            reload_channels_and_admin();
                            on_toast("Allowlist tier updated".to_string());
                        }
                    }
                }
            });
        }
    };

    let remove_entry = {
        let alive = alive.clone();
        move |did_opt: Option<String>, email: String| {
            let captured_epoch = current_epoch();
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    return;
                };
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                let query = if let Some(d) = did_opt.filter(|s| !s.is_empty()) {
                    let enc = js_sys::encode_uri_component(&d).as_string().unwrap_or(d);
                    format!("didPeer={enc}")
                } else {
                    let enc = js_sys::encode_uri_component(&email)
                        .as_string()
                        .unwrap_or(email);
                    format!("email={enc}")
                };
                let url = format!("/api/admin/allowlist?{query}");
                if let Ok(resp) = authed_delete(&url, Some(&jwt)).send().await {
                    if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                        return;
                    }
                    if resp.ok() {
                        reload_channels_and_admin();
                        on_toast("Allowlist entry removed".to_string());
                    }
                }
            });
        }
    };

    // System Administrator Allowlist CRUD handlers
    let add_system_admin = {
        let alive = alive.clone();
        move |ev: web_sys::SubmitEvent| {
            ev.prevent_default();
            let captured_epoch = current_epoch();
            let val = sys_admin_input
                .try_get_untracked()
                .unwrap_or_default()
                .trim()
                .to_string();
            if val.is_empty() {
                return;
            }
            let note = sys_admin_note
                .try_get_untracked()
                .unwrap_or_default()
                .trim()
                .to_string();
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    return;
                };
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                let payload = if val.starts_with("did:peer:") {
                    serde_json::json!({ "didPeer": val, "enabled": true, "note": note })
                } else {
                    serde_json::json!({ "email": val, "enabled": true, "note": note })
                };
                if let Ok(req) = authed_post("/api/admin/system-admins", Some(&jwt)).json(&payload) {
                    if let Ok(resp) = req.send().await {
                        if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                            return;
                        }
                        if resp.ok() {
                            let _ = set_sys_admin_input.try_set(String::new());
                            let _ = set_sys_admin_note.try_set(String::new());
                            let _ = set_sys_admin_msg
                                .try_set(Some("System administrator saved.".to_string()));
                            reload_channels_and_admin();
                        } else {
                            let msg = resp.text().await.unwrap_or_else(|_| "Update failed.".to_string());
                            let _ = set_sys_admin_msg.try_set(Some(msg));
                        }
                    }
                }
            });
        }
    };

    let toggle_system_admin = {
        let alive = alive.clone();
        move |did_opt: Option<String>, email: String, next_enabled: bool| {
            let captured_epoch = current_epoch();
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    return;
                };
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                if let Ok(req) = authed_post("/api/admin/system-admins", Some(&jwt))
                    .json(&serde_json::json!({
                        "didPeer": did_opt,
                        "email": email,
                        "enabled": next_enabled,
                    }))
                {
                    if let Ok(resp) = req.send().await {
                        if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                            return;
                        }
                        if resp.ok() {
                            let _ = set_sys_admin_msg.try_set(None);
                            reload_channels_and_admin();
                            on_toast("System administrator updated".to_string());
                        } else {
                            let msg = resp.text().await.unwrap_or_else(|_| "Update blocked.".to_string());
                            let _ = set_sys_admin_msg.try_set(Some(msg));
                        }
                    }
                }
            });
        }
    };

    let remove_system_admin = {
        let alive = alive.clone();
        move |did_opt: Option<String>, email: String| {
            let captured_epoch = current_epoch();
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    return;
                };
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                let query = if let Some(d) = did_opt.filter(|s| !s.is_empty()) {
                    let enc = js_sys::encode_uri_component(&d).as_string().unwrap_or(d);
                    format!("didPeer={enc}")
                } else {
                    let enc = js_sys::encode_uri_component(&email)
                        .as_string()
                        .unwrap_or(email);
                    format!("email={enc}")
                };
                let url = format!("/api/admin/system-admins?{query}");
                if let Ok(resp) = authed_delete(&url, Some(&jwt)).send().await {
                    if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                        return;
                    }
                    if resp.ok() {
                        let _ = set_sys_admin_msg.try_set(None);
                        reload_channels_and_admin();
                        on_toast("System administrator removed".to_string());
                    } else {
                        let msg = resp.text().await.unwrap_or_else(|_| "Remove blocked.".to_string());
                        let _ = set_sys_admin_msg.try_set(Some(msg));
                    }
                }
            });
        }
    };

    let save_identity_accordion = {
        let alive = alive.clone();
        move |target_did: String| {
            let captured_epoch = current_epoch();
            let disp = edit_display_name.try_get_untracked().unwrap_or_default();
            let pen = edit_pen_name.try_get_untracked().unwrap_or_default();
            let web = edit_website.try_get_untracked().unwrap_or_default();
            let loc = edit_location.try_get_untracked().unwrap_or_default();
            let fmt = edit_format.try_get_untracked().unwrap_or_default();
            let role = edit_account_role.try_get_untracked().unwrap_or_default();
            let st = edit_account_status.try_get_untracked().unwrap_or_default();
            let b = edit_bio.try_get_untracked().unwrap_or_default();
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    return;
                };
                if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                    return;
                }
                if let Ok(req) = authed_put("/api/admin/identities/profile", Some(&jwt))
                    .json(&serde_json::json!({
                        "didPeer": target_did,
                        "displayName": disp,
                        "penName": pen,
                        "website": web,
                        "location": loc,
                        "preferredFormat": fmt,
                        "accountRole": role,
                        "accountStatus": st,
                        "bio": b,
                    }))
                {
                    if let Ok(resp) = req.send().await {
                        if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                            return;
                        }
                        if resp.ok() {
                            let _ = set_edit_msg.try_set(Some("Account updated.".to_string()));
                            reload_channels_and_admin();
                        }
                    }
                }
            });
        }
    };

    let presence_options = Signal::derive(move || {
        presence_statuses
            .get()
            .into_iter()
            .map(|st| {
                let lbl = match st.as_str() {
                    "Away" => i18n.tr("status_away", "Away"),
                    "Working" => i18n.tr("status_working", "Working"),
                    "Writing" => i18n.tr("status_writing", "Writing"),
                    "Offline" => i18n.tr("status_offline", "Offline"),
                    other => other.to_string(),
                };
                select_opt(st, lbl)
            })
            .collect::<Vec<_>>()
    });

    let format_options = Signal::derive(move || {
        vec![
            select_opt("novel", i18n.tr("format_opt_novel", "Novels")),
            select_opt("article", i18n.tr("format_opt_article", "Articles & Nonfiction")),
            select_opt("short-story", i18n.tr("format_opt_short", "Short Stories")),
            select_opt("screenplay", i18n.tr("format_opt_screenplay", "Screenplays")),
            select_opt("poetry", i18n.tr("format_opt_poetry", "Poetry")),
        ]
    });

    let ui_lang_options = Signal::derive(move || {
        let catalog = i18n.catalog.get();
        let pinned = pinned_ui_locs.get();
        let cur = ui_loc.get();
        let filtered: Vec<_> = if pinned.is_empty() {
            catalog.clone()
        } else {
            let subset: Vec<_> = catalog
                .iter()
                .filter(|loc| pinned.contains(&loc.code) || loc.code == cur)
                .cloned()
                .collect();
            if subset.is_empty() { catalog.clone() } else { subset }
        };
        filtered
            .into_iter()
            .map(|loc| {
                let lbl = format!(
                    "{} {} — {} [{}]",
                    locale_flag_emoji(&loc.code),
                    loc.native_name,
                    loc.english_name,
                    loc.dir.to_uppercase()
                );
                select_opt(loc.code, lbl)
            })
            .collect()
    });

    let in_lang_options = Signal::derive(move || {
        let catalog = i18n.catalog.get();
        let pinned = pinned_in_locs.get();
        let cur = in_loc.get();
        let filtered: Vec<_> = if pinned.is_empty() {
            catalog.clone()
        } else {
            let subset: Vec<_> = catalog
                .iter()
                .filter(|loc| pinned.contains(&loc.code) || loc.code == cur)
                .cloned()
                .collect();
            if subset.is_empty() { catalog.clone() } else { subset }
        };
        filtered
            .into_iter()
            .map(|loc| {
                let lbl = format!(
                    "{} {} — {}",
                    locale_flag_emoji(&loc.code),
                    loc.native_name,
                    loc.english_name
                );
                select_opt(loc.code, lbl)
            })
            .collect()
    });

    let toggle_pref_pin = move |list_sig: WriteSignal<Vec<String>>,
                                active_sig: ReadSignal<String>,
                                set_active_sig: WriteSignal<String>,
                                code: String| {
        list_sig.update(|vec| {
            if let Some(pos) = vec.iter().position(|x| *x == code) {
                vec.remove(pos);
                if active_sig.get_untracked() == code {
                    if let Some(first_remaining) = vec.first().cloned() {
                        set_active_sig.set(first_remaining);
                    }
                }
            } else {
                vec.push(code);
            }
        });
    };

    let digest_options = Signal::derive(move || {
        vec![
            select_opt("instant", i18n.tr("notif_digest_instant", "Instant Email")),
            select_opt("daily", i18n.tr("notif_digest_daily", "Daily Digest")),
            select_opt("off", i18n.tr("notif_digest_off", "Email Disabled")),
        ]
    });

    let platform_options = Signal::derive(move || {
        vec![
            select_opt("android", i18n.tr("device_plat_android", "Android")),
            select_opt("ios", i18n.tr("device_plat_ios", "iOS")),
            select_opt("linux", i18n.tr("device_plat_linux", "Linux")),
            select_opt("macos", i18n.tr("device_plat_macos", "macOS")),
            select_opt("windows", i18n.tr("device_plat_windows", "Windows")),
            select_opt("web", i18n.tr("device_plat_web", "Web Browser")),
        ]
    });

    let transport_options = Signal::derive(move || {
        vec![
            select_opt("unifiedpush", i18n.tr("device_tr_unifiedpush", "UnifiedPush (Open Standard)")),
            select_opt("fcm", i18n.tr("device_tr_fcm", "FCM (Firebase Cloud Messaging)")),
            select_opt("apns", i18n.tr("device_tr_apns", "APNs (Apple Push Notification service)")),
            select_opt("wns", i18n.tr("device_tr_wns", "WNS (Windows Push Notification Services)")),
            select_opt("web_push", i18n.tr("device_tr_webpush", "Web Push (VAPID)")),
        ]
    });

    let allowlist_status_options = Signal::derive(move || {
        vec![
            select_opt("admin", "Docs Admin"),
            select_opt("reader", "Reader"),
            select_opt("moderator", "Moderator"),
            select_opt("pending", "Pending"),
            select_opt("suspended", "Suspended"),
        ]
    });

    let account_role_options = Signal::derive(move || {
        vec![
            select_opt("user", "User"),
            select_opt("moderator", "Moderator"),
            select_opt("admin", "Admin"),
        ]
    });

    let account_status_options = Signal::derive(move || {
        vec![
            select_opt("active", "Active"),
            select_opt("restricted", "Restricted"),
            select_opt("suspended", "Suspended"),
        ]
    });

    let nav_groups = Signal::derive(move || {
        let sec = active_section.get();
        let mut groups = vec![
            DynamicNavGroup {
                divider_before: false,
                heading: Some(i18n.tr("nav_group_account", "Account")),
                items: vec![
                    DynamicNavItem {
                        icon: SplitNavIcon::User,
                        label: i18n.tr("sec_account", "Account & Sovereign Identity"),
                        meta: String::new(),
                        is_active: sec == PreferencesSection::Account,
                        on_click: Callback::new(move |_| {
                            set_active_section.set(PreferencesSection::Account)
                        }),
                    },
                    DynamicNavItem {
                        icon: SplitNavIcon::Apps,
                        label: i18n.tr("sec_connected_apps", "Connected Apps & Google Docs"),
                        meta: String::new(),
                        is_active: sec == PreferencesSection::ConnectedApps,
                        on_click: Callback::new(move |_| {
                            set_active_section.set(PreferencesSection::ConnectedApps)
                        }),
                    },
                ],
            },
            DynamicNavGroup {
                divider_before: true,
                heading: Some(i18n.tr("nav_group_workspace", "Workspace & Delivery")),
                items: vec![
                    DynamicNavItem {
                        icon: SplitNavIcon::Globe,
                        label: i18n.tr_count(
                            "sec_appearance_langs",
                            "Languages ({ $count })",
                            i18n.catalog.get().len(),
                        ),
                        meta: String::new(),
                        is_active: sec == PreferencesSection::AppearanceAndLanguages,
                        on_click: Callback::new(move |_| {
                            set_active_section.set(PreferencesSection::AppearanceAndLanguages)
                        }),
                    },
                    DynamicNavItem {
                        icon: SplitNavIcon::Sync,
                        label: i18n.tr("sec_sync_storage", "Web, Device & Collaboration Sync"),
                        meta: String::new(),
                        is_active: sec == PreferencesSection::SyncAndStorage,
                        on_click: Callback::new(move |_| {
                            set_active_section.set(PreferencesSection::SyncAndStorage)
                        }),
                    },
                    DynamicNavItem {
                        icon: SplitNavIcon::Bell,
                        label: i18n.tr("sec_notifications", "Notification Channels"),
                        meta: String::new(),
                        is_active: sec == PreferencesSection::NotificationChannels,
                        on_click: Callback::new(move |_| {
                            set_active_section.set(PreferencesSection::NotificationChannels)
                        }),
                    },
                ],
            },
        ];
        if is_admin.get() {
            groups.push(DynamicNavGroup {
                divider_before: true,
                heading: Some("Administration".to_string()),
                items: vec![DynamicNavItem {
                    icon: SplitNavIcon::Shield,
                    label: "Admins, Docs & Accounts".to_string(),
                    meta: String::new(),
                    is_active: sec == PreferencesSection::AdminDocsAndMaturity,
                    on_click: Callback::new(move |_| {
                        set_active_section.set(PreferencesSection::AdminDocsAndMaturity)
                    }),
                }],
            });
        }
        groups
    });

    view! {
        <ExoSplitPage resize=resize>
            <div class="exo-gh-header">
                <div>
                    <h1 class="exo-h1">{move || i18n.tr("preferences_title", "Preferences")}</h1>
                    <p class="exo-sub" style="margin: 4px 0 0;">
                        {move || i18n.tr("preferences_subtitle", "Account, language, sync overview, and notification delivery preferences (purchases, paywalls, and plans live in Profile).")}
                    </p>
                </div>
                <button type="button" class="exo-btn" on:click=move |_| on_back()>
                    {move || match return_tab.get() {
                        ActiveTab::Docs => view! {
                            <span lang="en" dir="ltr">"← Admin Services"</span>
                        }.into_any(),
                        ActiveTab::Guides => view! {
                            <span>{format!("← {}", i18n.tr("nav_dear_world", "Dear World"))}</span>
                        }.into_any(),
                        _ => view! {
                            <span>{i18n.tr("back_to_desk", "← Back to Desk")}</span>
                        }.into_any(),
                    }}
                </button>
            </div>

            <ExoReactiveSplitNav
                resize=resize
                nav_aria_label=Signal::derive(move || i18n.tr("preferences_nav_aria", "Preferences sections"))
                groups=nav_groups
            >
                    {move || match active_section.get() {
                        PreferencesSection::Account => {
                            let avatar_preview = avatar_url.get();
                            let av_alt = display_name.get();
                            let av_init = av_alt.chars().next().unwrap_or('W').to_uppercase().to_string();
                            view! {
                                <div class="exo-card">
                                    <h2 class="exo-h2">{move || i18n.tr("account_title", "Account & Sovereign Identity")}</h2>
                                    <div class="exo-home-hero" style="margin: 14px 0 18px;">
                                        {if is_safe_avatar_url(&avatar_preview) {
                                            view! { <img src=avatar_preview alt=av_alt class="exo-avatar" /> }.into_any()
                                        } else {
                                            view! { <div class="exo-avatar">{av_init}</div> }.into_any()
                                        }}
                                        <div>
                                            <label class="exo-label">{move || i18n.tr("upload_avatar_label", "Upload Profile Photo (64px / 256px / 1024px WebP)")}</label>
                                            <ExoFileButton
                                                label=Signal::derive(move || i18n.tr("choose_image_btn", "Choose Profile Photo"))
                                                on_data_url=Callback::new(handle_avatar_data_url)
                                                on_error=Callback::new(move |err| set_profile_msg.set(Some(err)))
                                            />
                                        </div>
                                    </div>

                                    <div class="exo-field">
                                        <label class="exo-label">{move || i18n.tr("root_identity_label", "Root Identity (did:peer)")}</label>
                                        <div class="exo-id-cell">
                                            <button type="button" class="exo-copy-btn" on:click=move |_| on_copy_did(user_did.get_untracked())>
                                                <CopyIcon />
                                            </button>
                                            <span class="exo-mono">{move || user_did.get()}</span>
                                        </div>
                                    </div>

                                    <div class="exo-grid-2">
                                        <div class="exo-field">
                                            <label class="exo-label">{move || i18n.tr("display_name_label", "Display Name")}</label>
                                            <input
                                                type="text"
                                                class="exo-input"
                                                prop:value=move || display_name.get()
                                                on:input=move |ev| set_display_name.set(event_target_value(&ev))
                                            />
                                        </div>
                                        <div class="exo-field">
                                            <label class="exo-label">{move || i18n.tr("pen_name_field_label", "Default Pen Name")}</label>
                                            <input
                                                type="text"
                                                class="exo-input"
                                                prop:value=move || pen_name.get()
                                                on:input=move |ev| set_pen_name.set(event_target_value(&ev))
                                            />
                                        </div>
                                        <div class="exo-field">
                                            <label class="exo-label">{move || i18n.tr("website_label", "Website")}</label>
                                            <input
                                                type="text"
                                                class="exo-input"
                                                prop:value=move || website.get()
                                                on:input=move |ev| set_website.set(event_target_value(&ev))
                                            />
                                        </div>
                                        <div class="exo-field">
                                            <label class="exo-label">{move || i18n.tr("location_label", "Location & Timezone")}</label>
                                            <input
                                                type="text"
                                                class="exo-input"
                                                prop:value=move || location.get()
                                                on:input=move |ev| set_location.set(event_target_value(&ev))
                                            />
                                        </div>
                                        <div class="exo-field">
                                            <label class="exo-label">{move || i18n.tr("preferred_format_label", "Preferred Writing Format")}</label>
                                            <ExoSelect
                                                value=Signal::derive(move || preferred_format.get())
                                                options=format_options
                                                aria_label=Signal::derive(move || i18n.tr("preferred_format_label", "Preferred Writing Format"))
                                                on_change=Callback::new(move |val| set_preferred_format.set(val))
                                            />
                                        </div>
                                        <div class="exo-field">
                                            <label class="exo-label">{move || i18n.tr("timezone_label", "Timezone")}</label>
                                            <input
                                                type="text"
                                                class="exo-input"
                                                prop:value=move || timezone.get()
                                                on:input=move |ev| set_timezone.set(event_target_value(&ev))
                                            />
                                        </div>
                                    </div>

                                    <div class="exo-field">
                                        <label class="exo-label">{move || i18n.tr("author_bio_label", "Author Bio")}</label>
                                        <textarea
                                            class="exo-input exo-textarea"
                                            prop:value=move || bio.get()
                                            on:input=move |ev| set_bio.set(event_target_value(&ev))
                                        />
                                    </div>

                                    <div style="margin: 18px 0; padding-top: 16px; border-top: 1px solid var(--border);">
                                        <div class="exo-label">{move || i18n.tr("presence_section_title", "Presence Statuses")}</div>
                                        <label class="exo-check-row" style="margin-bottom: 12px;">
                                            <input
                                                type="checkbox"
                                                prop:checked=move || show_presence_status.get()
                                                on:change=move |ev| set_show_presence_status.set(event_target_checked(&ev))
                                            />
                                            <span>{move || i18n.tr("presence_show_profile", "Show my status on my Profile")}</span>
                                        </label>

                                        <div class="exo-grid-2">
                                            <div class="exo-field">
                                                <label class="exo-label">{move || i18n.tr("presence_current_label", "Current Status")}</label>
                                                <ExoSelect
                                                    value=Signal::derive(move || presence_status.get())
                                                    options=presence_options
                                                    aria_label=Signal::derive(move || i18n.tr("presence_current_label", "Current Status"))
                                                    on_change=Callback::new(move |val| set_presence_status.set(val))
                                                />
                                            </div>
                                            <div class="exo-field">
                                                <label class="exo-label">{move || i18n.tr("presence_manage_label", "Custom Status List")}</label>
                                                <div style="display: flex; gap: 8px;">
                                                    <input
                                                        type="text"
                                                        class="exo-input"
                                                        placeholder=move || i18n.tr("presence_add_ph", "Add status (e.g. Brainstorming)...")
                                                        prop:value=move || new_presence_status.get()
                                                        on:input=move |ev| set_new_presence_status.set(event_target_value(&ev))
                                                    />
                                                    <button
                                                        type="button"
                                                        class="exo-btn"
                                                        on:click=move |_| {
                                                            let raw = new_presence_status.get_untracked().trim().to_string();
                                                            if !raw.is_empty() {
                                                                set_presence_statuses.update(|list| {
                                                                    if !list.iter().any(|item| item.eq_ignore_ascii_case(&raw)) {
                                                                        list.push(raw.clone());
                                                                    }
                                                                });
                                                                set_new_presence_status.set(String::new());
                                                            }
                                                        }
                                                    >
                                                        {move || i18n.tr("presence_add_btn", "Add Status")}
                                                    </button>
                                                </div>
                                            </div>
                                        </div>

                                        <div class="exo-filter-bar" style="margin-top: 8px;">
                                            {move || {
                                                let list = presence_statuses.get();
                                                let can_remove = list.len() > 1;
                                                list.into_iter().map(|st| {
                                                    let st_cmp = st.clone();
                                                    let st_rm = st.clone();
                                                    let label = match st.as_str() {
                                                        "Away" => i18n.tr("status_away", "Away"),
                                                        "Working" => i18n.tr("status_working", "Working"),
                                                        "Writing" => i18n.tr("status_writing", "Writing"),
                                                        "Offline" => i18n.tr("status_offline", "Offline"),
                                                        other => other.to_string(),
                                                    };
                                                    view! {
                                                        <span class=move || if presence_status.get() == st_cmp { "exo-filter-chip exo-filter-chip-active" } else { "exo-filter-chip" }>
                                                            <span>{label}</span>
                                                            {can_remove.then(|| view! {
                                                                <button
                                                                    type="button"
                                                                    class="exo-copy-btn"
                                                                    style="padding: 0 2px; min-height: 0; border: 0;"
                                                                    aria-label="Remove status"
                                                                    on:click=move |_| {
                                                                        let rm = st_rm.clone();
                                                                        set_presence_statuses.update(|vec| vec.retain(|x| x != &rm));
                                                                        if presence_status.get_untracked() == rm {
                                                                            if let Some(first) = presence_statuses.get_untracked().first().cloned() {
                                                                                set_presence_status.set(first);
                                                                            }
                                                                        }
                                                                    }
                                                                >
                                                                    "×"
                                                                </button>
                                                            })}
                                                        </span>
                                                    }
                                                }).collect_view()
                                            }}
                                        </div>
                                    </div>

                                    {move || profile_msg.get().map(|m| view! { <p class="exo-sub">{m}</p> })}
                                    <button
                                        type="button"
                                        class="exo-btn exo-btn-primary"
                                        disabled=move || saving_profile.get()
                                        on:click=move |_| save_preferences_profile()
                                    >
                                        {move || i18n.tr("save_account_btn", "Save Account Preferences")}
                                    </button>
                                </div>
                            }.into_any()
                        }

                        PreferencesSection::ConnectedApps => view! {
                            <ConnectedAppsPreferencesPanel
                                auth_config=auth_config
                                initial_jwt=initial_jwt
                                current_user=current_user
                                on_toast=on_toast
                            />
                        }.into_any(),

                        PreferencesSection::AppearanceAndLanguages => view! {
                            <div class="exo-card">
                                <h2 class="exo-h2">{move || i18n.tr_count("appearance_title", "Dual Language Architecture ({ $count } Languages)", i18n.catalog.get().len())}</h2>
                                <p class="exo-sub">
                                    {move || i18n.tr("appearance_desc", "App Language controls menus, navigation, and layout direction (automatic right-to-left for Arabic, Hebrew, and Persian). Writing Input controls composers independently and saves directly to your account.")}
                                </p>

                                <div class="exo-grid-2" style="margin-top: 16px;">
                                    <div class="exo-field">
                                        <label class="exo-label">{move || i18n.tr("ui_lang_label", "App Language")}</label>
                                        <ExoSelect
                                            value=Signal::derive(move || ui_loc.get())
                                            options=ui_lang_options
                                            aria_label=Signal::derive(move || i18n.tr("ui_lang_label", "App Language"))
                                            on_change=Callback::new(move |val: String| set_ui_loc.set(val))
                                        />
                                    </div>

                                    <div class="exo-field">
                                        <label class="exo-label">{move || i18n.tr("input_lang_label", "Writing Input")}</label>
                                        <ExoSelect
                                            value=Signal::derive(move || in_loc.get())
                                            options=in_lang_options
                                            aria_label=Signal::derive(move || i18n.tr("input_lang_label", "Writing Input"))
                                            on_change=Callback::new(move |val: String| set_in_loc.set(val))
                                        />
                                    </div>
                                </div>

                                <div style="margin-top: 22px; padding-top: 18px; border-top: 1px solid var(--border);">
                                    <h3 style="margin: 0 0 6px; font-size: 17px; font-weight: 600;">
                                        {move || i18n.tr("langs_quick_title", "Personal Quick-Switch Languages")}
                                    </h3>
                                    <p class="exo-sub" style="margin: 0 0 14px;">
                                        {move || i18n.tr_count("langs_quick_sub", "Choose which of the { $count } supported languages appear in your compact top-bar UI switcher and your writing composer Input switcher. All { $count } remain available in Preferences.", i18n.catalog.get().len())}
                                    </p>

                                    <div class="exo-grid-2">
                                        <div>
                                            <div class="exo-label">{move || i18n.tr("langs_pinned_ui_label", "Pinned Output UI Languages")}</div>
                                            <div class="exo-filter-bar">
                                                {move || i18n.catalog.get().into_iter().map(|loc| {
                                                    let code = loc.code.clone();
                                                    let code_cmp = code.clone();
                                                    let code_clk = code.clone();
                                                    let code_flag = code.clone();
                                                    view! {
                                                        <button
                                                            type="button"
                                                            class=move || if pinned_ui_locs.get().contains(&code_cmp) {
                                                                "exo-filter-chip exo-filter-chip-active"
                                                            } else {
                                                                "exo-filter-chip"
                                                            }
                                                            on:click=move |_| toggle_pref_pin(set_pinned_ui_locs, ui_loc, set_ui_loc, code_clk.clone())
                                                        >
                                                            <LocaleFlag code=code_flag />
                                                            <span>{loc.native_name} " (" {code} ")"</span>
                                                        </button>
                                                    }
                                                }).collect_view()}
                                            </div>
                                        </div>

                                        <div>
                                            <div class="exo-label">{move || i18n.tr("langs_pinned_input_label", "Pinned Composer Input Languages")}</div>
                                            <div class="exo-filter-bar">
                                                {move || i18n.catalog.get().into_iter().map(|loc| {
                                                    let code = loc.code.clone();
                                                    let code_cmp = code.clone();
                                                    let code_clk = code.clone();
                                                    let code_flag = code.clone();
                                                    view! {
                                                        <button
                                                            type="button"
                                                            class=move || if pinned_in_locs.get().contains(&code_cmp) {
                                                                "exo-filter-chip exo-filter-chip-active"
                                                            } else {
                                                                "exo-filter-chip"
                                                            }
                                                            on:click=move |_| toggle_pref_pin(set_pinned_in_locs, in_loc, set_in_loc, code_clk.clone())
                                                        >
                                                            <LocaleFlag code=code_flag />
                                                            <span>{loc.native_name} " (" {code} ")"</span>
                                                        </button>
                                                    }
                                                }).collect_view()}
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <div class="exo-format-tile" style="margin-top: 16px;">
                                    <h3>{move || i18n.tr("offline_packs_title", "Decentralized Offline Language Packs")}</h3>
                                    <p>
                                        {move || i18n.tr("offline_packs_desc", "ExoNovel device installs download any selected language pack directly from ExoNovel's public read-only Willow namespace: ")}
                                        " "
                                        <span class="exo-mono">{move || i18n.willow_namespace.get()}</span>
                                    </p>
                                </div>

                                <button
                                    type="button"
                                    class="exo-btn exo-btn-primary"
                                    style="margin-top: 18px;"
                                    on:click=move |_| save_preferences_profile()
                                >
                                    {move || i18n.tr("save_theme_lang_btn", "Save Language Preferences")}
                                </button>
                            </div>
                        }.into_any(),

                        PreferencesSection::SyncAndStorage => view! {
                            <div class="exo-card">
                                <h2 class="exo-h2">{move || i18n.tr("sync_title", "Writing on Web, on Device & Collaboration Sync")}</h2>
                                <p class="exo-sub">
                                    {move || i18n.tr("sync_sub", "Use ExoNovel for free in your browser and free offline on your devices. Team collaboration sync between writers is free across both.")}
                                </p>

                                <div class="exo-grid-3" style="margin-top: 16px;">
                                    <div class="exo-format-tile">
                                        <h3>{move || i18n.tr("sync_m1_title", "On the Web (Free)")}</h3>
                                        <p>{move || i18n.tr("sync_m1_desc", "Cloud workspace accessible from any browser with live collaboration across writers and groups.")}</p>
                                    </div>
                                    <div class="exo-format-tile">
                                        <h3>{move || i18n.tr("sync_m2_title", "On Your Device (Free)")}</h3>
                                        <p>{move || i18n.tr("sync_m2_desc", "Offline-first storage on Windows, macOS, Linux, Android, and iOS—write anywhere and keep full local control of your library.")}</p>
                                    </div>
                                    <div class="exo-format-tile" style="border-color: var(--accent);">
                                        <h3>{move || i18n.tr("sync_m3_title", "Sync Your Own Devices ($9/mo · $90/yr)")}</h3>
                                        <p>{move || i18n.tr("sync_m3_desc", "End-to-end encrypted sync keeping your own offline device drafts continuously aligned with your own web profile.")}</p>
                                    </div>
                                </div>

                                <div class="exo-format-tile" style="margin-top: 16px; border-color: var(--accent);">
                                    <h3>{move || i18n.tr("sync_collab_title", "Collaboration Between Writers Is Always Free (Web ↔ Device)")}</h3>
                                    <p>
                                        {move || i18n.tr("sync_collab_desc", "Whenever you add collaborators, sync between collaborators happens automatically so you can share your work and write together—even if one writer works on the web while another writes offline on a device. Collaboration exchange between users is always free; only syncing your own device content with your own web profile carries a fee in Profile -> Plans.")}
                                    </p>
                                </div>

                                <div class="exo-format-tile" style="margin-top: 16px;">
                                    <h3>{move || i18n.tr("sync_zk_title", "Zero-Knowledge Cryptographic Privacy")}</h3>
                                    <p>
                                        {move || i18n.tr("sync_zk_desc", "Device-synced drafts and shared payloads are end-to-end encrypted by the sender before passing through ExoNovel's relay infrastructure.")}
                                    </p>
                                </div>

                                <div style="margin-top: 18px; display: flex; justify-content: flex-end;">
                                    <button
                                        type="button"
                                        class="exo-btn exo-btn-primary"
                                        on:click=move |_| on_open_profile_plans()
                                    >
                                        {move || i18n.tr("sync_manage_in_profile", "View Sync Plans in Profile →")}
                                    </button>
                                </div>
                            </div>
                        }.into_any(),

                        PreferencesSection::NotificationChannels => view! {
                            <div>
                                <div class="exo-card">
                                    <div class="exo-gh-section-head-row">
                                        <div>
                                            <h2 class="exo-h2">{move || i18n.tr("notif_channels_title", "Multi-Platform Delivery Channels")}</h2>
                                            <p class="exo-sub" style="margin: 4px 0 0;">
                                                {move || i18n.tr("notif_email_prefix", "Transactional Email Service (notes@exosystems.net)")}
                                                " "
                                                {move || if email_configured.get() {
                                                    i18n.tr("notif_email_active", "· Email Delivery Active")
                                                } else {
                                                    i18n.tr("notif_email_unset", "· Transactional email credentials not configured")
                                                }}
                                            </p>
                                        </div>
                                        <button type="button" class="exo-btn" on:click=send_test_notification>
                                            {move || i18n.tr("notif_send_test", "Send Test Notification & Email")}
                                        </button>
                                    </div>

                                    {move || {
                                        let p = notif_prefs.get();
                                        view! {
                                            <div style="margin-top: 14px;">
                                                <label class="exo-check-row">
                                                    <input
                                                        type="checkbox"
                                                        prop:checked=p.in_app_enabled
                                                        on:change=move |ev| {
                                                            let v = event_target_checked(&ev);
                                                            set_notif_prefs.update(|np| np.in_app_enabled = v);
                                                        }
                                                    />
                                                    <span><strong>{move || i18n.tr("notif_in_app_title", "In-App Live Feed & Bell")}</strong> " — " {move || i18n.tr("notif_in_app_desc", "Instant delivery over the persistent real-time stream.")}</span>
                                                </label>
                                                <label class="exo-check-row">
                                                    <input
                                                        type="checkbox"
                                                        prop:checked=p.web_push_enabled
                                                        on:change=move |ev| {
                                                            let v = event_target_checked(&ev);
                                                            set_notif_prefs.update(|np| np.web_push_enabled = v);
                                                            if v {
                                                                request_browser_notification_permission(alive.clone(), move |st| {
                                                                    on_toast(format!("{} {st}", i18n.tr_untracked("preferences_toast_perm", "Browser notification permission:")));
                                                                });
                                                            }
                                                        }
                                                    />
                                                    <span><strong>{move || i18n.tr("notif_web_push_title", "Web Browser Notifications")}</strong> " — " {move || i18n.tr("notif_web_push_desc", "Native OS banner via browser Notification API.")}</span>
                                                </label>
                                                <label class="exo-check-row">
                                                    <input
                                                        type="checkbox"
                                                        prop:checked=p.native_push_enabled
                                                        on:change=move |ev| {
                                                            let v = event_target_checked(&ev);
                                                            set_notif_prefs.update(|np| np.native_push_enabled = v);
                                                        }
                                                    />
                                                    <span><strong>{move || i18n.tr("notif_native_push_title", "Native Push Devices (Android UnifiedPush + FCM, iOS/macOS APNs, Windows WNS, Linux)")}</strong></span>
                                                </label>
                                                <label class="exo-check-row">
                                                    <input
                                                        type="checkbox"
                                                        prop:checked=p.email_enabled
                                                        on:change=move |ev| {
                                                            let v = event_target_checked(&ev);
                                                            set_notif_prefs.update(|np| np.email_enabled = v);
                                                        }
                                                    />
                                                    <span><strong>{move || i18n.tr("notif_email_title", "Transactional Email (Notes from ExoNovel)")}</strong></span>
                                                </label>
                                                <div class="exo-field" style="margin-top: 14px;">
                                                    <label class="exo-label">{move || i18n.tr("notif_digest_label", "Email Digest Frequency")}</label>
                                                    <ExoSelect
                                                        value=Signal::derive(move || notif_prefs.get().email_digest_mode)
                                                        options=digest_options
                                                        style_extra="max-width: 280px;"
                                                        aria_label=Signal::derive(move || i18n.tr("notif_digest_label", "Email Digest Frequency"))
                                                        on_change=Callback::new(move |val| {
                                                            set_notif_prefs.update(|np| np.email_digest_mode = val);
                                                        })
                                                    />
                                                </div>
                                                <label class="exo-check-row">
                                                    <input
                                                        type="checkbox"
                                                        prop:checked=p.notify_group_invites
                                                        on:change=move |ev| {
                                                            let v = event_target_checked(&ev);
                                                            set_notif_prefs.update(|np| np.notify_group_invites = v);
                                                        }
                                                    />
                                                    <span><strong>{move || i18n.tr("notif_invite_email_pref_title", "Collaborator & Reader Invites")}</strong> " — " {move || i18n.tr("notif_invite_email_pref_desc", "Send notifications and transactional emails when inviting participants.")}</span>
                                                </label>
                                                <label class="exo-check-row">
                                                    <input
                                                        type="checkbox"
                                                        prop:checked=p.notify_security_signins
                                                        on:change=move |ev| {
                                                            let v = event_target_checked(&ev);
                                                            set_notif_prefs.update(|np| np.notify_security_signins = v);
                                                        }
                                                    />
                                                    <span><strong>{move || i18n.tr("notif_security_title", "Security & Sign-In Alerts")}</strong> " — " {move || i18n.tr("notif_security_desc", "Alert when your sovereign identity authenticates on a new device.")}</span>
                                                </label>
                                                <label class="exo-check-row">
                                                    <input
                                                        type="checkbox"
                                                        prop:checked=p.notify_maturity_releases
                                                        on:change=move |ev| {
                                                            let v = event_target_checked(&ev);
                                                            set_notif_prefs.update(|np| np.notify_maturity_releases = v);
                                                        }
                                                    />
                                                    <span><strong>{move || i18n.tr("notif_maturity_title", "Maturity Scanner Release Alerts")}</strong> " — " {move || i18n.tr("notif_maturity_desc", "Notify when tracked dependencies ship new versions.")}</span>
                                                </label>
                                                <Show when=move || current_user.get().is_some_and(|u| u.is_admin)>
                                                    <label class="exo-check-row" lang="en" dir="ltr">
                                                        <input
                                                            type="checkbox"
                                                            prop:checked=p.notify_maturity_unblocked
                                                            on:change=move |ev| {
                                                                let v = event_target_checked(&ev);
                                                                set_notif_prefs.update(|np| np.notify_maturity_unblocked = v);
                                                            }
                                                        />
                                                        <span><strong>"ADR Maturity Unblock Alerts"</strong> " — Notify when all semver dependencies on an on-hold ADR are satisfied."</span>
                                                    </label>
                                                </Show>
                                            </div>
                                        }
                                    }}

                                    <button
                                        type="button"
                                        class="exo-btn exo-btn-primary"
                                        style="margin-top: 16px;"
                                        on:click=move |_| save_notif_channels()
                                    >
                                        {move || i18n.tr("notif_save_btn", "Save Channel Preferences")}
                                    </button>
                                </div>

                                <div class="exo-card">
                                    <h2 class="exo-h2">{move || i18n.tr("devices_title", "Registered Device Push Endpoints (AOTA)")}</h2>
                                    <p class="exo-sub">
                                        {move || i18n.tr("devices_sub", "Register any native or web push transport including UnifiedPush (de-Googled Android/Linux), FCM (Google Play Android), APNs (iOS/macOS), or WNS (Windows).")}
                                    </p>
                                    <form on:submit=register_device style="margin-top: 14px;">
                                        <div class="exo-grid-2">
                                            <div class="exo-field">
                                                <label class="exo-label">{move || i18n.tr("device_platform_label", "Platform")}</label>
                                                <ExoSelect
                                                    value=Signal::derive(move || dev_platform.get())
                                                    options=platform_options
                                                    aria_label=Signal::derive(move || i18n.tr("device_platform_label", "Platform"))
                                                    on_change=Callback::new(move |val| set_dev_platform.set(val))
                                                />
                                            </div>
                                            <div class="exo-field">
                                                <label class="exo-label">{move || i18n.tr("device_transport_label", "Push Transport")}</label>
                                                <ExoSelect
                                                    value=Signal::derive(move || dev_transport.get())
                                                    options=transport_options
                                                    aria_label=Signal::derive(move || i18n.tr("device_transport_label", "Push Transport"))
                                                    on_change=Callback::new(move |val| set_dev_transport.set(val))
                                                />
                                            </div>
                                            <div class="exo-field">
                                                <label class="exo-label">{move || i18n.tr("device_label_field", "Device Label")}</label>
                                                <input
                                                    type="text"
                                                    class="exo-input"
                                                    prop:value=move || dev_label.get()
                                                    on:input=move |ev| set_dev_label.set(event_target_value(&ev))
                                                />
                                            </div>
                                            <div class="exo-field">
                                                <label class="exo-label">{move || i18n.tr("device_token_label", "Endpoint URL or Device Token")}</label>
                                                <input
                                                    type="text"
                                                    class="exo-input exo-mono"
                                                    required=true
                                                    placeholder=move || i18n.tr("device_token_ph", "https://push.example.org/... or FCM/APNs token")
                                                    prop:value=move || dev_token.get()
                                                    on:input=move |ev| set_dev_token.set(event_target_value(&ev))
                                                />
                                            </div>
                                        </div>
                                        <button type="submit" class="exo-btn exo-btn-primary">
                                            {move || i18n.tr("device_register_btn", "Register Push Endpoint")}
                                        </button>
                                    </form>

                                    <div style="overflow-x: auto; margin-top: 16px;">
                                        <table class="exo-table">
                                            <thead>
                                                <tr>
                                                    <th>{move || i18n.tr("device_th_label", "Label")}</th>
                                                    <th>{move || i18n.tr("device_th_platform", "Platform")}</th>
                                                    <th>{move || i18n.tr("device_th_transport", "Transport")}</th>
                                                    <th>{move || i18n.tr("device_th_last_seen", "Last Seen")}</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                <For
                                                    each=move || devices.get()
                                                    key=|d| d.device_id.clone()
                                                    children=move |d| {
                                                        view! {
                                                            <tr>
                                                                <td>{d.device_label}</td>
                                                                <td>{d.platform}</td>
                                                                <td><span class="exo-tag">{d.transport}</span></td>
                                                                <td>{d.last_seen_at}</td>
                                                            </tr>
                                                        }
                                                    }
                                                />
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            </div>
                        }.into_any(),

                        PreferencesSection::AdminDocsAndMaturity => view! {
                            <div lang="en" dir="ltr">
                                <div class="exo-card">
                                    <h2 class="exo-h2">"System Administrator Allowlist"</h2>
                                    <p class="exo-sub">
                                        "Authorizes full ExoNovel system administrators across Preferences administration, Hub Device Authorization for sibling workspaces, Provider Pool, and Tooling upgrades. Separate from Documentation access."
                                    </p>
                                    <form on:submit=add_system_admin style="display: flex; gap: 10px; flex-wrap: wrap; margin-top: 14px;">
                                        <input
                                            type="text"
                                            class="exo-input"
                                            style="flex: 2; min-width: 240px;"
                                            required=true
                                            placeholder="email or did:peer:..."
                                            prop:value=move || sys_admin_input.get()
                                            on:input=move |ev| set_sys_admin_input.set(event_target_value(&ev))
                                        />
                                        <input
                                            type="text"
                                            class="exo-input"
                                            style="flex: 1; min-width: 160px;"
                                            placeholder="Note"
                                            prop:value=move || sys_admin_note.get()
                                            on:input=move |ev| set_sys_admin_note.set(event_target_value(&ev))
                                        />
                                        <button type="submit" class="exo-btn exo-btn-primary">"Grant Admin"</button>
                                    </form>
                                    {move || sys_admin_msg.get().map(|m| view! { <p class="exo-sub">{m}</p> })}

                                    <div style="overflow-x: auto; margin-top: 16px;">
                                        <table class="exo-table">
                                            <thead>
                                                <tr>
                                                    <th>"User"</th>
                                                    <th>"Email"</th>
                                                    <th>"Status"</th>
                                                    <th>"Actions"</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                <For
                                                    each=move || sys_admins.get()
                                                    key=|e| format!("{}-{}-{}", e.email, e.enabled, e.updated_at)
                                                    children=move |entry| {
                                                        let did_toggle = entry.did_peer.clone();
                                                        let did_del = entry.did_peer.clone();
                                                        let email_toggle = entry.email.clone();
                                                        let email_del = entry.email.clone();
                                                        let did_copy = entry.did_peer.clone().unwrap_or_else(|| entry.email.clone());
                                                        let cur_enabled = entry.enabled;
                                                        let entry_av = entry.avatar_thumb_url.clone();
                                                        let entry_name = entry.display_name.clone();
                                                        let entry_init = entry_name.chars().next().unwrap_or('A').to_uppercase().to_string();
                                                        view! {
                                                            <tr>
                                                                <td>
                                                                    <div class="exo-id-cell">
                                                                        <button type="button" class="exo-copy-btn" on:click=move |_| on_copy_did(did_copy.clone())>
                                                                            <CopyIcon />
                                                                        </button>
                                                                        {if is_safe_avatar_url(&entry_av) {
                                                                            view! { <img src=entry_av alt=entry_name.clone() class="exo-avatar-inline" /> }.into_any()
                                                                        } else {
                                                                            view! { <span class="exo-avatar-inline">{entry_init}</span> }.into_any()
                                                                        }}
                                                                        <span>{entry_name}</span>
                                                                    </div>
                                                                </td>
                                                                <td>{entry.email}</td>
                                                                <td>
                                                                    {if cur_enabled {
                                                                        view! { <span class="exo-tag exo-tag-accent">"Active Admin"</span> }.into_any()
                                                                    } else {
                                                                        view! { <span class="exo-tag">"Disabled"</span> }.into_any()
                                                                    }}
                                                                </td>
                                                                <td>
                                                                    <div style="display: flex; gap: 8px; flex-wrap: wrap;">
                                                                        <button
                                                                            type="button"
                                                                            class="exo-btn"
                                                                            on:click=move |_| toggle_system_admin(did_toggle.clone(), email_toggle.clone(), !cur_enabled)
                                                                        >
                                                                            {if cur_enabled { "Disable" } else { "Enable" }}
                                                                        </button>
                                                                        <button
                                                                            type="button"
                                                                            class="exo-btn"
                                                                            on:click=move |_| remove_system_admin(did_del.clone(), email_del.clone())
                                                                        >
                                                                            "Remove"
                                                                        </button>
                                                                    </div>
                                                                </td>
                                                            </tr>
                                                        }
                                                    }
                                                />
                                            </tbody>
                                        </table>
                                    </div>
                                </div>

                                <div class="exo-card">
                                    <h2 class="exo-h2">"Documentation Access Allowlist"</h2>
                                    <p class="exo-sub">
                                        "Controls exclusively who can view ExoNovel's MADR 4.0.0 Docs & ADRs reader and at which docs tier. Separate from system administration."
                                    </p>
                                    <form on:submit=add_reader style="display: flex; gap: 10px; flex-wrap: wrap; margin-top: 14px;">
                                        <input
                                            type="text"
                                            class="exo-input"
                                            style="flex: 2; min-width: 240px;"
                                            required=true
                                            placeholder="did:peer:4z... or email"
                                            prop:value=move || grant_did.get()
                                            on:input=move |ev| set_grant_did.set(event_target_value(&ev))
                                        />
                                        <ExoSelect
                                            value=Signal::derive(move || grant_status.get())
                                            options=allowlist_status_options
                                            style_extra="flex: 1; min-width: 140px;"
                                            aria_label=Signal::derive(|| "Status".to_string())
                                            on_change=Callback::new(move |val| set_grant_status.set(val))
                                        />
                                        <input
                                            type="text"
                                            class="exo-input"
                                            style="flex: 1; min-width: 160px;"
                                            placeholder="Note"
                                            prop:value=move || new_note.get()
                                            on:input=move |ev| set_new_note.set(event_target_value(&ev))
                                        />
                                        <button type="submit" class="exo-btn exo-btn-primary">"Save Access"</button>
                                    </form>
                                    {move || admin_msg.get().map(|m| view! { <p class="exo-sub">{m}</p> })}

                                    <div style="overflow-x: auto; margin-top: 16px;">
                                        <table class="exo-table">
                                            <thead>
                                                <tr>
                                                    <th>"User"</th>
                                                    <th>"Email"</th>
                                                    <th>"Docs Tier"</th>
                                                    <th>"Actions"</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                <For
                                                    each=move || entries.get()
                                                    key=|e| format!("{}-{}-{}", e.email, e.status, e.updated_at)
                                                    children=move |entry| {
                                                        let did_toggle = entry.did_peer.clone();
                                                        let did_del = entry.did_peer.clone();
                                                        let email_toggle = entry.email.clone();
                                                        let email_del = entry.email.clone();
                                                        let did_copy = entry.did_peer.clone().unwrap_or_else(|| entry.email.clone());
                                                        let cur_status = entry.status.clone();
                                                        let entry_av = entry.avatar_thumb_url.clone();
                                                        let entry_name = entry.display_name.clone();
                                                        let entry_init = entry_name.chars().next().unwrap_or('W').to_uppercase().to_string();
                                                        view! {
                                                            <tr>
                                                                <td>
                                                                    <div class="exo-id-cell">
                                                                        <button type="button" class="exo-copy-btn" on:click=move |_| on_copy_did(did_copy.clone())>
                                                                            <CopyIcon />
                                                                        </button>
                                                                        {if is_safe_avatar_url(&entry_av) {
                                                                            view! { <img src=entry_av alt=entry_name.clone() class="exo-avatar-inline" /> }.into_any()
                                                                        } else {
                                                                            view! { <span class="exo-avatar-inline">{entry_init}</span> }.into_any()
                                                                        }}
                                                                        <span>{entry_name}</span>
                                                                    </div>
                                                                </td>
                                                                <td>{entry.email}</td>
                                                                <td>
                                                                    <ExoSelect
                                                                        value=Signal::derive(move || cur_status.clone())
                                                                        options=allowlist_status_options
                                                                        style_extra="min-width: 140px;"
                                                                        aria_label=Signal::derive(|| "Docs Tier".to_string())
                                                                        on_change=Callback::new(move |val| update_entry_status(did_toggle.clone(), email_toggle.clone(), val))
                                                                    />
                                                                </td>
                                                                <td>
                                                                    <button type="button" class="exo-btn" on:click=move |_| remove_entry(did_del.clone(), email_del.clone())>
                                                                        "Remove"
                                                                    </button>
                                                                </td>
                                                            </tr>
                                                        }
                                                    }
                                                />
                                            </tbody>
                                        </table>
                                    </div>
                                </div>

                                <div class="exo-card">
                                    <h2 class="exo-h2">"Registered Accounts & Roles"</h2>
                                    <div style="overflow-x: auto; margin-top: 14px;">
                                        <table class="exo-table">
                                            <thead>
                                                <tr>
                                                    <th>"Email"</th>
                                                    <th>"Role"</th>
                                                    <th>"did:peer (click to populate)"</th>
                                                    <th>"Provider"</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                <For
                                                    each=move || identities.get()
                                                    key=|id| format!("{}:{}:{}", id.did_peer, id.account_role, id.account_status)
                                                    children=move |id| {
                                                        let did_row = id.did_peer.clone();
                                                        let did_toggle = did_row.clone();
                                                        let did_show = did_row.clone();
                                                        let did_copy = did_row.clone();
                                                        let did_populate = did_row.clone();
                                                        let did_title = did_row.clone();
                                                        let did_save = StoredValue::new(did_row.clone());
                                                        let email_label = id.email.clone().unwrap_or_else(|| "—".to_string());
                                                        let prof_pop = id.profile.clone();
                                                        let role_pop = id.account_role.clone();
                                                        let st_pop = id.account_status.clone();
                                                        let role_lbl = format_account_role(&role_pop);
                                                        let status_lbl = match st_pop.as_str() {
                                                            "restricted" => "Restricted",
                                                            "suspended" => "Suspended",
                                                            _ => "Active",
                                                        };
                                                        let role_badge_txt = if st_pop == "active" {
                                                            role_lbl.to_string()
                                                        } else {
                                                            format!("{role_lbl} ({status_lbl})")
                                                        };
                                                        let row_av = if !prof_pop.avatar_thumb_url.is_empty() {
                                                            prof_pop.avatar_thumb_url.clone()
                                                        } else {
                                                            prof_pop.avatar_url.clone()
                                                        };
                                                        let row_alt = if prof_pop.display_name.trim().is_empty() {
                                                            email_label.clone()
                                                        } else {
                                                            prof_pop.display_name.clone()
                                                        };
                                                        let row_init = row_alt.chars().next().unwrap_or('W').to_uppercase().to_string();
                                                        view! {
                                                            <>
                                                                <tr>
                                                                    <td>
                                                                        <button
                                                                            type="button"
                                                                            class="exo-email-trigger"
                                                                            style="display: inline-flex; align-items: center; gap: 8px;"
                                                                            on:click=move |_| {
                                                                                if expanded_did.get_untracked().as_deref() == Some(did_toggle.as_str()) {
                                                                                    set_expanded_did.set(None);
                                                                                } else {
                                                                                    set_edit_display_name.set(prof_pop.display_name.clone());
                                                                                    set_edit_pen_name.set(prof_pop.pen_name.clone());
                                                                                    set_edit_website.set(prof_pop.website.clone());
                                                                                    set_edit_location.set(prof_pop.location.clone());
                                                                                    set_edit_format.set(if prof_pop.preferred_format.is_empty() { "novel".to_string() } else { prof_pop.preferred_format.clone() });
                                                                                    set_edit_account_role.set(role_pop.clone());
                                                                                    set_edit_account_status.set(st_pop.clone());
                                                                                    set_edit_bio.set(prof_pop.bio.clone());
                                                                                    set_edit_msg.set(None);
                                                                                    set_expanded_did.set(Some(did_toggle.clone()));
                                                                                }
                                                                            }
                                                                        >
                                                                            {if is_safe_avatar_url(&row_av) {
                                                                                view! { <img src=row_av alt=row_alt class="exo-avatar-inline" /> }.into_any()
                                                                            } else {
                                                                                view! { <span class="exo-avatar-inline">{row_init}</span> }.into_any()
                                                                            }}
                                                                            <span>{email_label}</span>
                                                                        </button>
                                                                    </td>
                                                                    <td><span class="exo-tag">{role_badge_txt}</span></td>
                                                                    <td>
                                                                        <div class="exo-id-cell">
                                                                            <button type="button" class="exo-copy-btn" on:click=move |_| on_copy_did(did_copy.clone())>
                                                                                <CopyIcon />
                                                                            </button>
                                                                            <span
                                                                                class="exo-mono exo-did-clickable exo-did-trunc"
                                                                                title=did_title
                                                                                on:click=move |_| {
                                                                                    set_grant_did.set(did_populate.clone());
                                                                                    set_sys_admin_input.set(did_populate.clone());
                                                                                }
                                                                            >
                                                                                {did_row}
                                                                            </span>
                                                                        </div>
                                                                    </td>
                                                                    <td>{id.provider}</td>
                                                                </tr>
                                                                <Show when=move || expanded_did.get().as_deref() == Some(did_show.as_str())>
                                                                    <tr class="exo-accordion-row">
                                                                        <td colspan="4">
                                                                            <div class="exo-grid-2">
                                                                                <ExoSelect
                                                                                    value=Signal::derive(move || edit_account_role.get())
                                                                                    options=account_role_options
                                                                                    aria_label=Signal::derive(|| "Role".to_string())
                                                                                    on_change=Callback::new(move |val| set_edit_account_role.set(val))
                                                                                />
                                                                                <ExoSelect
                                                                                    value=Signal::derive(move || edit_account_status.get())
                                                                                    options=account_status_options
                                                                                    aria_label=Signal::derive(|| "Status".to_string())
                                                                                    on_change=Callback::new(move |val| set_edit_account_status.set(val))
                                                                                />
                                                                                <input type="text" class="exo-input" placeholder="Display Name" prop:value=move || edit_display_name.get() on:input=move |ev| set_edit_display_name.set(event_target_value(&ev)) />
                                                                                <input type="text" class="exo-input" placeholder="Pen Name" prop:value=move || edit_pen_name.get() on:input=move |ev| set_edit_pen_name.set(event_target_value(&ev)) />
                                                                            </div>
                                                                            <div style="margin-top: 12px; display: flex; gap: 10px; align-items: center;">
                                                                                <button
                                                                                    type="button"
                                                                                    class="exo-btn exo-btn-primary"
                                                                                    on:click=move |_| {
                                                                                        if let Some(d) = did_save.try_get_value() {
                                                                                            save_identity_accordion(d);
                                                                                        }
                                                                                    }
                                                                                >
                                                                                    "Save Account Changes"
                                                                                </button>
                                                                                {move || edit_msg.get().map(|m| view! { <span class="exo-sub">{m}</span> })}
                                                                            </div>
                                                                        </td>
                                                                    </tr>
                                                                </Show>
                                                            </>
                                                        }
                                                    }
                                                />
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            </div>
                        }.into_any(),
                    }}
            </ExoReactiveSplitNav>
        </ExoSplitPage>
    }
}
