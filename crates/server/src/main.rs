#![recursion_limit = "512"]

mod auth;
mod cms;
mod connected_apps;
mod db;
mod docs;
mod guides;
mod i18n;
mod live;
mod media;
mod notify;
mod scratchpad;

use std::{
    fs,
    path::PathBuf,
    sync::Arc,
    time::{Duration, Instant},
};

use axum::{
    extract::{DefaultBodyLimit, FromRef, Path, Query, State},
    http::{header, HeaderValue, StatusCode},
    middleware,
    response::IntoResponse,
    routing::{get, post, put},
    Json, Router,
};
use exonovel_app::App;
use leptos::prelude::*;
use leptos_axum::{generate_route_list, LeptosRoutes};
use leptos_meta::{HashedStylesheet, MetaTags};
use serde::Deserialize;
use sqlx::PgPool;

use crate::{
    auth::{
        append_session_cookies, build_verified_user_from_did, encode_active_slot,
        encode_device_slots, is_https_request, parse_active_slot, parse_device_slots,
        verify_any_device_slot, verify_same_origin, AuthCache, AuthUser, JwksCache,
        OptionalPrimaryAuthUser,
    },
    cms::{
        api_cms_approve_upgrade, api_cms_dependabot_action, api_cms_device_auth_approve,
        api_cms_device_auth_exchange, api_cms_device_auth_start, api_cms_export_adr,
        api_cms_generate_proposal, api_cms_link_dependency, api_cms_list_adrs,
        api_cms_list_tasks, api_cms_refresh_models, api_cms_run_deterministic_scan,
        api_cms_sibling_bootstrap, api_cms_toggle_task, api_cms_tooling_and_notes,
        api_cms_update_note_status, api_cms_upsert_adr, api_cms_upsert_tool, ensure_cms_schema,
        page_device_authorize, page_device_authorize_submit, seed_cms_from_disk,
    },
    connected_apps::{
        api_drive_backup_archive, api_drive_create_folder, api_drive_file_action,
        api_drive_list_files, api_drive_read_content, api_drive_save_doc,
        api_google_oauth_callback, api_google_oauth_revoke, api_google_oauth_start,
        api_list_connected_apps, ensure_connected_apps_schema,
    },
    db::{
        claim_invite, connect_migration_pool, connect_pool, create_group, create_invite,
        create_persona, delete_allowlist_entry, delete_system_admin_entry, ensure_rls_policies,
        ensure_schema, forget_device_session, get_admin_email, list_allowlist,
        list_device_sessions_for_slots, list_groups_for_user, list_identities,
        list_invites_and_referrals, list_personas, list_received_scratchpad_invites,
        list_system_admin_allowlist, load_media_variant, preview_invite, remember_device_session,
        save_avatar_asset, set_group_member_role, touch_device_slot, update_identity_account_role,
        update_persona, update_user_email, update_user_profile, upsert_allowlist_entry,
        upsert_system_admin_entry, verify_device_slot, DualNeonRouter, EmailUpdateError,
        PersonaUpdateInput, ProfileUpdateInput,
    },
    docs::{
        extract_title_and_headings, get_docs_tree_for_locale, render_safe_gfm_html,
        resolve_safe_doc_path_for_locale, DocPayload,
    },
    guides::{api_get_guide, api_list_guides, ensure_guides_schema, seed_guides_from_disk},
    i18n::{api_i18n_catalog, api_i18n_pack},
    live::{
        api_events_stream, api_issue_sse_ticket, emit_live_patch, spawn_pg_listener, LiveBus,
    },
    media::{build_avatar_derivatives, decode_avatar_data_url},
    notify::{
        api_activate_sync_plan, api_get_notification_prefs, api_list_billing,
        api_list_notifications, api_mark_notification_read, api_register_notification_device,
        api_test_notification, api_update_notification_prefs, ensure_notify_and_billing_schema,
    },
    scratchpad::{
        api_accept_scratchpad_invite, api_create_work_from_scratchpad, api_get_scratchpad,
        api_invite_scratchpad_collaborator, api_list_works, api_loro_sync_scratchpad,
        api_post_scratchpad_presence, api_scratchpad_presence_ws, ensure_scratchpad_schema,
        ScratchpadPresenceHub,
    },
};

#[derive(Clone, Default)]
pub struct HealthDbCache {
    inner: Arc<tokio::sync::RwLock<Option<(Instant, bool)>>>,
}

impl HealthDbCache {
    pub fn new() -> Self {
        Self::default()
    }

    /// Returns database readiness without issuing any SQL query so routine `/api/health`
    /// probes never keep Neon computes awake across the 5-minute scale-to-zero window.
    pub fn passive_ok(&self, pool_opt: Option<&PgPool>) -> bool {
        let Some(pool) = pool_opt else {
            return false;
        };
        if pool.is_closed() {
            return false;
        }
        if let Ok(guard) = self.inner.try_read() {
            if let Some((_, ok)) = *guard {
                return ok;
            }
        }
        true
    }

    pub async fn check(&self, pool_opt: Option<&PgPool>) -> bool {
        let Some(pool) = pool_opt else {
            return false;
        };
        {
            let guard = self.inner.read().await;
            if let Some((checked_at, true)) = *guard {
                if checked_at.elapsed() < Duration::from_secs(120) {
                    return true;
                }
            }
        }
        let ok = sqlx::query("SELECT 1").execute(pool).await.is_ok();
        let mut guard = self.inner.write().await;
        *guard = Some((Instant::now(), ok));
        ok
    }
}

#[derive(Clone)]
pub struct AppState {
    pub leptos_options: LeptosOptions,
    pub db: Option<PgPool>,
    pub db_router: Option<DualNeonRouter>,
    pub neon_auth_base_url: Option<String>,
    pub neon_auth_jwks_url: Option<String>,
    pub jwks_cache: JwksCache,
    pub auth_cache: AuthCache,
    pub health_db_cache: HealthDbCache,
    pub live_bus: LiveBus,
    pub scratchpad_presence: ScratchpadPresenceHub,
    pub root_dir: PathBuf,
}

impl AppState {
    pub async fn writer_db(&self) -> Option<PgPool> {
        if let Some(router) = &self.db_router {
            if let Some(pool) = router.writer_pool().await {
                return Some(pool);
            }
        }
        self.db.clone()
    }

    pub async fn reader_db(&self) -> Option<PgPool> {
        if let Some(router) = &self.db_router {
            if let Some(pool) = router.reader_pool().await {
                return Some(pool);
            }
        }
        self.db.clone()
    }

    pub async fn active_auth_endpoints(&self) -> Option<(String, String)> {
        if let Some(router) = &self.db_router {
            if let Some(pair) = router.active_auth_endpoints().await {
                return Some(pair);
            }
        }
        let base = self
            .neon_auth_base_url
            .as_deref()
            .map(str::trim)
            .map(|s| s.trim_end_matches('/'))
            .filter(|s| !s.is_empty())?
            .to_string();
        let jwks = self
            .neon_auth_jwks_url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| format!("{base}/.well-known/jwks.json"));
        Some((base, jwks))
    }

    pub async fn auth_verification_candidates(&self) -> Vec<(String, String, bool)> {
        let mut out = if let Some(router) = &self.db_router {
            router.auth_verification_candidates().await
        } else {
            Vec::new()
        };
        if out.is_empty() {
            if let Some(base) = self.neon_auth_base_url.as_deref() {
                let base_trimmed = base.trim().trim_end_matches('/').to_string();
                if !base_trimmed.is_empty() {
                    let jwks = self
                        .neon_auth_jwks_url
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string)
                        .unwrap_or_else(|| format!("{base_trimmed}/.well-known/jwks.json"));
                    out.push((base_trimmed, jwks, true));
                }
            }
        }
        out
    }
}

impl FromRef<AppState> for LeptosOptions {
    fn from_ref(state: &AppState) -> Self {
        state.leptos_options.clone()
    }
}

#[tokio::main]
async fn main() {
    let _ = dotenvy::from_filename(".env.local");
    let _ = dotenvy::dotenv();

    let conf = get_configuration(None).expect("Failed to load Leptos configuration");
    let mut leptos_options = conf.leptos_options;

    if let Ok(port_str) = std::env::var("PORT") {
        if let Ok(port) = port_str.parse::<u16>() {
            leptos_options.site_addr.set_port(port);
        }
    }
    let addr = leptos_options.site_addr;

    let root_dir = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    let db_router = DualNeonRouter::connect_and_start().await;
    let db = if let Some(router) = &db_router {
        router.writer_pool().await
    } else {
        connect_pool().await
    };
    let mig_pool_owned = if let Some(router) = &db_router {
        router.active_migration_pool().await
    } else {
        connect_migration_pool().await
    };
    if let Some(pool) = mig_pool_owned.as_ref().or(db.as_ref()) {
        if let Err(err) = ensure_schema(pool).await {
            eprintln!("Database schema initialization warning: {err}");
        }
        if let Err(err) = ensure_notify_and_billing_schema(pool).await {
            eprintln!("Notify/billing schema warning: {err}");
        }
        if let Err(err) = ensure_cms_schema(pool).await {
            eprintln!("CMS schema warning: {err}");
        }
        if let Err(err) = ensure_connected_apps_schema(pool).await {
            eprintln!("Connected apps schema warning: {err}");
        }
        if let Err(err) = ensure_guides_schema(pool).await {
            eprintln!("Dear World guides schema warning: {err}");
        }
        if let Err(err) = ensure_scratchpad_schema(pool).await {
            eprintln!("Scratchpad/works schema warning: {err}");
        }
        if let Err(err) = ensure_rls_policies(pool).await {
            eprintln!("PostgreSQL RLS setup warning: {err}");
        }
        seed_cms_from_disk(pool, &root_dir).await;
        seed_guides_from_disk(pool, &root_dir).await;
    }
    if let Some(mp) = mig_pool_owned {
        mp.close().await;
    }

    let live_bus = LiveBus::new();
    spawn_pg_listener(live_bus.clone(), db_router.clone());
    let scratchpad_presence = ScratchpadPresenceHub::new();

    let neon_auth_base_url = std::env::var("NEON_AUTH_BASE_URL_BACKUP")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            std::env::var("NEON_AUTH_BASE_URL")
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        });
    let neon_auth_jwks_url = std::env::var("NEON_AUTH_JWKS_URL_BACKUP")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            std::env::var("NEON_AUTH_JWKS_URL")
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        });

    let state = AppState {
        leptos_options: leptos_options.clone(),
        db,
        db_router,
        neon_auth_base_url,
        neon_auth_jwks_url,
        jwks_cache: JwksCache::new(),
        auth_cache: AuthCache::new(),
        health_db_cache: HealthDbCache::new(),
        live_bus,
        scratchpad_presence,
        root_dir,
    };

    let routes = generate_route_list(App);

    let app = build_api_routes()
        .leptos_routes(&state, routes, {
            let options = state.leptos_options.clone();
            move || shell(options.clone())
        })
        .fallback(leptos_axum::file_and_error_handler::<AppState, _>(shell))
        .layer(middleware::from_fn(cache_control_headers))
        .with_state(state);

    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .expect("Failed to bind TCP listener");
    println!("ExoNovel Rust + Leptos server listening on http://{addr}");
    axum::serve(listener, app.into_make_service())
        .await
        .expect("Server error");
}

pub fn build_api_routes() -> Router<AppState> {
    Router::new()
        .route("/api/health", get(api_health))
        .route("/api/auth-config", get(api_auth_config))
        .route("/api/me", get(api_me))
        .route("/api/auth/device-accounts", get(api_list_device_accounts))
        .route("/api/auth/remember-device", post(api_remember_device))
        .route("/api/auth/switch-account", post(api_switch_account))
        .route("/api/auth/forget-device-account", post(api_forget_device_account))
        .route("/api/auth/sign-out", post(api_auth_sign_out))
        .route("/api/events/ticket", post(api_issue_sse_ticket))
        .route("/api/events/stream", get(api_events_stream))
        .route("/api/i18n/catalog", get(api_i18n_catalog))
        .route("/api/i18n/{locale}", get(api_i18n_pack))
        .route("/api/profile", put(api_update_profile))
        .route("/api/account/email", put(api_update_account_email))
        .route(
            "/api/media/avatar",
            post(api_upload_avatar).layer(DefaultBodyLimit::max(4 * 1024 * 1024)),
        )
        .route("/api/media/{asset_id}/{variant}", get(api_serve_media))
        .route(
            "/api/personas",
            get(api_list_personas)
                .post(api_create_persona)
                .put(api_update_persona),
        )
        .route("/api/groups", get(api_list_groups).post(api_create_group))
        .route("/api/groups/member-role", put(api_set_group_member_role))
        .route("/api/invites", get(api_list_invites).post(api_create_invite))
        .route("/api/invites/preview", get(api_preview_invite))
        .route("/api/invites/claim", post(api_claim_invite))
        .route("/api/notifications", get(api_list_notifications))
        .route("/api/notifications/{id}/read", post(api_mark_notification_read))
        .route(
            "/api/notifications/preferences",
            get(api_get_notification_prefs).put(api_update_notification_prefs),
        )
        .route("/api/notifications/devices", post(api_register_notification_device))
        .route("/api/notifications/test", post(api_test_notification))
        .route("/api/billing", get(api_list_billing))
        .route("/api/billing/sync-plan", post(api_activate_sync_plan))
        .route("/api/guides", get(api_list_guides))
        .route("/api/guides/{slug}", get(api_get_guide))
        .route("/api/scratchpad", get(api_get_scratchpad))
        .route("/api/scratchpad/{id}/presence", get(api_scratchpad_presence_ws))
        .route("/api/scratchpad/presence", post(api_post_scratchpad_presence))
        .route("/api/scratchpad/loro-sync", post(api_loro_sync_scratchpad))
        .route("/api/scratchpad/invite", post(api_invite_scratchpad_collaborator))
        .route("/api/scratchpad/accept", post(api_accept_scratchpad_invite))
        .route("/api/scratchpad/create-work", post(api_create_work_from_scratchpad))
        .route("/api/works", get(api_list_works))
        .route("/api/docs", get(api_docs))
        .route("/api/doc", get(api_doc))
        .route("/api/cms/adrs", get(api_cms_list_adrs).post(api_cms_upsert_adr))
        .route("/api/cms/adrs/{id}/export", get(api_cms_export_adr))
        .route("/api/cms/dependencies", post(api_cms_link_dependency))
        .route("/api/cms/tooling", get(api_cms_tooling_and_notes).post(api_cms_upsert_tool))
        .route("/api/cms/tooling/approve-upgrade", post(api_cms_approve_upgrade))
        .route("/api/cms/dependabot/action", post(api_cms_dependabot_action))
        .route("/api/cms/scan", post(api_cms_run_deterministic_scan))
        .route("/api/cms/models/refresh", post(api_cms_refresh_models))
        .route("/api/cms/proposals", post(api_cms_generate_proposal))
        .route("/api/cms/proposals/{id}", put(api_cms_update_note_status))
        .route("/api/cms/tasks", get(api_cms_list_tasks))
        .route("/api/cms/tasks/{task_key}/toggle", post(api_cms_toggle_task))
        .route("/api/cms/sibling-bootstrap", post(api_cms_sibling_bootstrap))
        .route("/api/cms/device-auth/start", post(api_cms_device_auth_start))
        .route("/api/cms/device-auth/approve", post(api_cms_device_auth_approve))
        .route("/api/cms/device-auth/exchange", post(api_cms_device_auth_exchange))
        .route(
            "/device-authorize",
            get(page_device_authorize).post(page_device_authorize_submit),
        )
        .route("/api/connected-apps", get(api_list_connected_apps))
        .route("/api/oauth/google/start", post(api_google_oauth_start))
        .route("/api/oauth/google/callback", get(api_google_oauth_callback))
        .route("/api/oauth/google/callback/", get(api_google_oauth_callback))
        .route("/api/oauth/google/revoke", post(api_google_oauth_revoke))
        .route("/api/drive/files", get(api_drive_list_files))
        .route("/api/drive/folders", post(api_drive_create_folder))
        .route("/api/drive/files/{file_id}/content", get(api_drive_read_content))
        .route("/api/drive/files/{file_id}/action", post(api_drive_file_action))
        .route("/api/drive/save-doc", post(api_drive_save_doc))
        .route("/api/drive/backup-archive", post(api_drive_backup_archive))
        .route(
            "/api/admin/allowlist",
            get(api_admin_list)
                .post(api_admin_upsert)
                .delete(api_admin_delete),
        )
        .route(
            "/api/admin/system-admins",
            get(api_admin_system_admins_list)
                .post(api_admin_system_admins_upsert)
                .delete(api_admin_system_admins_delete),
        )
        .route("/api/admin/identities", get(api_admin_identities))
        .route(
            "/api/admin/identities/profile",
            put(api_admin_update_identity_profile),
        )
}

#[cfg(test)]
pub fn build_api_test_router(state: AppState) -> Router {
    build_api_routes()
        .layer(middleware::from_fn(cache_control_headers))
        .with_state(state)
}

async fn cache_control_headers(
    req: axum::extract::Request,
    next: middleware::Next,
) -> axum::response::Response {
    let path = req.uri().path().to_string();
    let mut res = next.run(req).await;
    if !res.headers().contains_key(header::CACHE_CONTROL) {
        if path.starts_with("/pkg/") {
            res.headers_mut().insert(
                header::CACHE_CONTROL,
                HeaderValue::from_static("public, max-age=31536000, immutable"),
            );
        } else if path.starts_with("/api/") {
            res.headers_mut().insert(
                header::CACHE_CONTROL,
                HeaderValue::from_static("no-store, no-cache, must-revalidate"),
            );
        } else if let Some(ct) = res.headers().get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()) {
            if ct.contains("text/html") {
                res.headers_mut().insert(
                    header::CACHE_CONTROL,
                    HeaderValue::from_static("no-cache, no-store, must-revalidate"),
                );
            }
        }
    }
    res
}

fn shell(options: LeptosOptions) -> impl IntoView {
    view! {
        <!DOCTYPE html>
        <html lang="en" dir="ltr" data-appearance="system">
            <head>
                <meta charset="utf-8"/>
                <meta name="viewport" content="width=device-width, initial-scale=1"/>
                <meta name="application-name" content="ExoNovel"/>
                <meta name="description" content="ExoNovel is a collaborative creative writing and local-first publishing platform operated by Exosystems where authors retain cryptographic ownership of their novels, scripts, stories, essays, and poetry."/>
                <meta property="og:site_name" content="ExoNovel"/>
                <meta property="og:title" content="ExoNovel — Collaborative Creative Writing & Sovereign Publishing"/>
                <meta property="og:description" content="Collaborative creative writing and local-first publishing platform operated by Exosystems. Draft novels, scripts, articles, short stories, and poetry with verifiable author ownership."/>
                <meta property="og:type" content="website"/>
                <meta property="og:image" content="https://exonovel.exosystems.net/exonovel-google-logo.png"/>
                <link rel="preconnect" href="https://fonts.googleapis.com"/>
                <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin=""/>
                <link href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400..700;1,9..40,400..600&family=Fraunces:opsz,wght@9..144,600;9..144,700&family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@500;600;700&family=Vazirmatn:wght@400;500;700&display=swap" rel="stylesheet"/>
                <AutoReload options=options.clone() />
                <HydrationScripts options=options.clone() />
                <link rel="icon" type="image/png" href="/exonovel-symbol.png" />
                <HashedStylesheet id="leptos" options=options.clone() />
                <MetaTags />
            </head>
            <body>
                <App/>
            </body>
        </html>
    }
}

fn db_unavailable() -> (StatusCode, Json<serde_json::Value>) {
    (
        StatusCode::SERVICE_UNAVAILABLE,
        Json(serde_json::json!({ "error": "Database unavailable." })),
    )
}

#[derive(Deserialize, Default)]
struct HealthQuery {
    #[serde(default)]
    db: Option<String>,
}

async fn api_health(
    State(state): State<AppState>,
    Query(query): Query<HealthQuery>,
) -> impl IntoResponse {
    let deep_db = matches!(
        query.db.as_deref().map(str::trim),
        Some("1" | "true" | "yes")
    );
    let writer_pool = state.writer_db().await;
    let db_ok = if deep_db {
        state.health_db_cache.check(writer_pool.as_ref()).await
    } else {
        state.health_db_cache.passive_ok(writer_pool.as_ref())
    };
    let dual_neon = match &state.db_router {
        Some(router) => Some(router.snapshot().await),
        None => None,
    };
    let auth_ok = state.active_auth_endpoints().await.is_some();
    let git_sha = std::env::var("EXONOVEL_GIT_SHA")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| option_env!("EXONOVEL_GIT_SHA").map(str::to_string));
    let build_time = std::env::var("EXONOVEL_BUILD_TIME")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| option_env!("EXONOVEL_BUILD_TIME").map(str::to_string));

    Json(serde_json::json!({
        "ok": true,
        "runtime": "rust-leptos",
        "gitSha": git_sha,
        "buildTime": build_time,
        "services": {
            "postgres": db_ok,
            "auth": auth_ok,
        },
        "dualNeon": dual_neon,
    }))
}

async fn api_auth_config(State(state): State<AppState>) -> impl IntoResponse {
    let active_auth = state.active_auth_endpoints().await;
    let auth_configured = active_auth.is_some();
    let auth_url = active_auth.map(|(base, _)| base);
    Json(serde_json::json!({
        "authConfigured": auth_configured,
        "authUrl": auth_url,
        "adminEmail": get_admin_email(),
    }))
}

async fn api_me(AuthUser(user): AuthUser) -> impl IntoResponse {
    Json(serde_json::json!({
        "authenticated": true,
        "user": user,
    }))
}

async fn api_update_profile(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<ProfileUpdateInput>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let pool_handle = state.writer_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    let Some(did_peer) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };

    if body.willow_sync_enabled == Some(true)
        && user
            .profile
            .as_ref()
            .is_none_or(|p| p.sync_plan_tier == "free")
    {
        return Err((
            StatusCode::PAYMENT_REQUIRED,
            Json(serde_json::json!({
                "error": "Active ExoNovel Personal Sync subscription required in Profile -> Plans."
            })),
        ));
    }

    let profile = update_user_profile(pool, did_peer, &body)
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": e }))))?;
    let personas = list_personas(pool, did_peer).await.unwrap_or_default();
    let active_persona = personas
        .iter()
        .find(|p| p.persona_did == profile.active_persona_did)
        .or_else(|| personas.first())
        .cloned();
    state.auth_cache.invalidate_did(did_peer).await;

    emit_live_patch(
        Some(pool),
        &state.live_bus,
        format!("user:{did_peer}"),
        "profile",
        did_peer,
        "update",
        vec!["profile".to_string()],
        serde_json::json!({
            "profile": profile,
            "personas": personas,
            "activePersona": active_persona,
        }),
    )
    .await;

    Ok(Json(serde_json::json!({
        "profile": profile,
        "personas": personas,
        "activePersona": active_persona,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateEmailBody {
    email: String,
}

async fn api_update_account_email(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<UpdateEmailBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let pool_handle = state.writer_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    let Some(did_peer) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };
    let updated_email = update_user_email(pool, did_peer, &body.email)
        .await
        .map_err(|err| match err {
            EmailUpdateError::SsoImmutable(msg) => (
                StatusCode::FORBIDDEN,
                Json(serde_json::json!({ "error": msg, "code": "sso_email_immutable" })),
            ),
            EmailUpdateError::Invalid(msg) | EmailUpdateError::Duplicate(msg) => (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": msg })),
            ),
            EmailUpdateError::NotFound => (
                StatusCode::NOT_FOUND,
                Json(serde_json::json!({ "error": "Account not found." })),
            ),
            EmailUpdateError::Db(msg) => (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": msg })),
            ),
        })?;
    state.auth_cache.invalidate_did(did_peer).await;
    emit_live_patch(
        Some(pool),
        &state.live_bus,
        format!("user:{did_peer}"),
        "profile",
        did_peer,
        "update",
        vec!["email".to_string()],
        serde_json::json!({ "email": updated_email }),
    )
    .await;
    Ok(Json(serde_json::json!({ "email": updated_email })))
}

async fn api_list_device_accounts(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    headers: axum::http::HeaderMap,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let pool_handle = state.reader_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    let slots = parse_device_slots(&headers);
    let accounts = list_device_sessions_for_slots(pool, &slots, user.did_peer.as_deref())
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e })),
            )
        })?;
    Ok(Json(serde_json::json!({ "accounts": accounts })))
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct RememberDeviceBody {
    #[serde(default)]
    activate_primary: bool,
}

async fn api_remember_device(
    State(state): State<AppState>,
    OptionalPrimaryAuthUser(user_opt): OptionalPrimaryAuthUser,
    headers: axum::http::HeaderMap,
    body: Option<Json<RememberDeviceBody>>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !verify_same_origin(&headers) {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Cross-origin request rejected." })),
        ));
    }
    let Some(user) = user_opt else {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({ "error": "Authentication required." })),
        ));
    };
    let pool_handle = state.writer_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    let Some(did_peer) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };
    let activate_primary = body.map(|b| b.activate_primary).unwrap_or(false);
    let mut slots = parse_device_slots(&headers);
    let (slot_id, slot_token) =
        remember_device_session(pool, &user.auth_user_id, did_peer, &slots)
            .await
            .map_err(|e| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(serde_json::json!({ "error": e })),
                )
            })?;
    slots.retain(|(id, _)| id != &slot_id);
    slots.insert(0, (slot_id.clone(), slot_token));
    let encoded_slots = encode_device_slots(&slots).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
    })?;
    let https = is_https_request(&headers);

    let mut chosen_slot = slot_id.clone();
    let mut chosen_did = did_peer.to_string();
    let mut chosen_user = user.clone();

    if !activate_primary {
        if let Some(cur_sid) = parse_active_slot(&headers) {
            if let Some((_, raw_cur)) = slots.iter().find(|(id, _)| id == &cur_sid) {
                if let Ok(Some((_, cur_did))) = verify_device_slot(pool, &cur_sid, raw_cur).await {
                    if cur_did != did_peer {
                        if let Ok(Some(cur_user)) = build_verified_user_from_did(pool, &cur_did).await {
                            chosen_slot = cur_sid;
                            chosen_did = cur_did;
                            chosen_user = cur_user;
                        }
                    }
                }
            }
        }
    }

    chosen_user.is_primary_session = chosen_did == did_peer;
    let signed_active = encode_active_slot(&chosen_slot);
    let mut resp_headers = axum::http::HeaderMap::new();
    append_session_cookies(
        &mut resp_headers,
        https,
        Some(&encoded_slots),
        Some(&signed_active),
    );
    let accounts = list_device_sessions_for_slots(pool, &slots, Some(chosen_did.as_str()))
        .await
        .unwrap_or_default();
    state.auth_cache.invalidate_did(did_peer).await;
    state.auth_cache.invalidate_slot(&chosen_slot).await;
    Ok((
        resp_headers,
        Json(serde_json::json!({
            "ok": true,
            "slotId": chosen_slot,
            "activeSlotId": chosen_slot,
            "didPeer": chosen_did,
            "matchesPrimarySession": chosen_did == did_peer,
            "activeUser": chosen_user,
            "accounts": accounts,
        })),
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SwitchAccountBody {
    slot_id: Option<String>,
}

async fn api_switch_account(
    State(state): State<AppState>,
    OptionalPrimaryAuthUser(primary_opt): OptionalPrimaryAuthUser,
    headers: axum::http::HeaderMap,
    Json(body): Json<SwitchAccountBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !verify_same_origin(&headers) {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Cross-origin request rejected." })),
        ));
    }
    let pool_handle = state.writer_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    let https = is_https_request(&headers);
    let mut resp_headers = axum::http::HeaderMap::new();
    let slots = parse_device_slots(&headers);
    let target_slot = body.slot_id.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let mut resolved_user = if let Some(sid) = target_slot {
        let Some((_, raw_token)) = slots.iter().find(|(id, _)| id == sid) else {
            return Err((
                StatusCode::UNAUTHORIZED,
                Json(serde_json::json!({ "error": "Remembered session not found on this device." })),
            ));
        };
        let verified = verify_device_slot(pool, sid, raw_token)
            .await
            .map_err(|e| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(serde_json::json!({ "error": e })),
                )
            })?;
        let Some((_, target_did)) = verified else {
            return Err((
                StatusCode::UNAUTHORIZED,
                Json(serde_json::json!({ "error": "Remembered session expired or revoked." })),
            ));
        };
        touch_device_slot(pool, sid).await;
        let signed = encode_active_slot(sid);
        let refreshed_slots = encode_device_slots(&slots).ok();
        append_session_cookies(
            &mut resp_headers,
            https,
            refreshed_slots.as_deref(),
            Some(&signed),
        );
        if let Some(mut p) =
            primary_opt.filter(|u| u.did_peer.as_deref() == Some(target_did.as_str()))
        {
            p.is_primary_session = true;
            p
        } else {
            let mut u = build_verified_user_from_did(pool, &target_did)
                .await?
                .ok_or_else(|| {
                    (
                        StatusCode::UNAUTHORIZED,
                        Json(serde_json::json!({ "error": "Remembered account identity unavailable." })),
                    )
                })?;
            u.is_primary_session = false;
            u
        }
    } else if let Some(mut p) = primary_opt {
        let refreshed_slots = (!slots.is_empty())
            .then(|| encode_device_slots(&slots).ok())
            .flatten();
        append_session_cookies(&mut resp_headers, https, refreshed_slots.as_deref(), Some(""));
        p.is_primary_session = true;
        p
    } else if let Some((fallback_sid, fallback_did)) = verify_any_device_slot(pool, &headers).await {
        touch_device_slot(pool, &fallback_sid).await;
        let signed = encode_active_slot(&fallback_sid);
        let refreshed_slots = encode_device_slots(&slots).ok();
        append_session_cookies(
            &mut resp_headers,
            https,
            refreshed_slots.as_deref(),
            Some(&signed),
        );
        let mut u = build_verified_user_from_did(pool, &fallback_did)
            .await?
            .ok_or_else(|| {
                (
                    StatusCode::UNAUTHORIZED,
                    Json(serde_json::json!({ "error": "Remembered account identity unavailable." })),
                )
            })?;
        u.is_primary_session = false;
        u
    } else {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({ "error": "Authentication required." })),
        ));
    };
    let matches_primary = resolved_user.is_primary_session;
    if let Some(sid) = target_slot {
        state.auth_cache.invalidate_slot(sid).await;
    }
    if let Some(ref did) = resolved_user.did_peer {
        state.auth_cache.invalidate_did(did).await;
    }
    let accounts = list_device_sessions_for_slots(pool, &slots, resolved_user.did_peer.as_deref())
        .await
        .unwrap_or_default();
    resolved_user.is_primary_session = matches_primary;
    Ok((
        resp_headers,
        Json(serde_json::json!({
            "ok": true,
            "authenticated": true,
            "matchesPrimarySession": matches_primary,
            "user": resolved_user,
            "accounts": accounts,
        })),
    ))
}

async fn api_auth_sign_out(
    headers: axum::http::HeaderMap,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !verify_same_origin(&headers) {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Cross-origin request rejected." })),
        ));
    }
    let https = is_https_request(&headers);
    let mut resp_headers = axum::http::HeaderMap::new();
    append_session_cookies(&mut resp_headers, https, None, Some(""));
    Ok((resp_headers, Json(serde_json::json!({ "ok": true }))))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ForgetAccountBody {
    slot_id: String,
}

async fn api_forget_device_account(
    State(state): State<AppState>,
    OptionalPrimaryAuthUser(primary_opt): OptionalPrimaryAuthUser,
    headers: axum::http::HeaderMap,
    Json(body): Json<ForgetAccountBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !verify_same_origin(&headers) {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Cross-origin request rejected." })),
        ));
    }
    let pool_handle = state.writer_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    if primary_opt.is_none() && verify_any_device_slot(pool, &headers).await.is_none() {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({ "error": "Authentication required." })),
        ));
    }
    let sid = body.slot_id.trim();
    let mut slots = parse_device_slots(&headers);
    if let Some((_, raw_token)) = slots.iter().find(|(id, _)| id == sid) {
        let _ = forget_device_session(pool, sid, raw_token).await;
    }
    state.auth_cache.invalidate_slot(sid).await;
    slots.retain(|(id, _)| id != sid);
    let encoded_slots = encode_device_slots(&slots).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
    })?;
    let https = is_https_request(&headers);
    let mut resp_headers = axum::http::HeaderMap::new();
    let active_update = if parse_active_slot(&headers).as_deref() == Some(sid) {
        let mut next_active: Option<String> = None;
        if primary_opt.is_none() {
            for (cand_sid, raw_tok) in &slots {
                if let Ok(Some(_)) = verify_device_slot(pool, cand_sid, raw_tok).await {
                    next_active = Some(cand_sid.clone());
                    break;
                }
            }
        }
        Some(match next_active {
            Some(ref next_sid) => encode_active_slot(next_sid),
            None => String::new(),
        })
    } else {
        None
    };
    append_session_cookies(
        &mut resp_headers,
        https,
        Some(&encoded_slots),
        active_update.as_deref(),
    );
    Ok((resp_headers, Json(serde_json::json!({ "ok": true }))))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UploadAvatarBody {
    data_url: String,
    persona_did: Option<String>,
}

async fn api_upload_avatar(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<UploadAvatarBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let pool_handle = state.writer_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    let Some(owner_did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };

    let raw_bytes = decode_avatar_data_url(&body.data_url)
        .map_err(|e| (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": e }))))?;
    let derivatives = tokio::task::spawn_blocking(move || build_avatar_derivatives(&raw_bytes))
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": format!("Image worker error: {e}") })),
            )
        })?
        .map_err(|e| (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": e }))))?;

    let result = save_avatar_asset(pool, owner_did, body.persona_did.as_deref(), derivatives)
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": e }))))?;
    state.auth_cache.invalidate_did(owner_did).await;

    Ok(Json(result))
}

async fn api_serve_media(
    State(state): State<AppState>,
    Path((asset_id, variant)): Path<(String, String)>,
) -> impl IntoResponse {
    let Some(pool_handle) = state.reader_db().await else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let pool = &pool_handle;
    let Some((mime, digest, bytes)) = load_media_variant(pool, &asset_id, &variant).await else {
        return StatusCode::NOT_FOUND.into_response();
    };

    let mut headers = axum::http::HeaderMap::new();
    if let Ok(ct) = HeaderValue::from_str(&mime) {
        headers.insert(header::CONTENT_TYPE, ct);
    }
    if let Ok(etag) = HeaderValue::from_str(&format!("\"{digest}\"")) {
        headers.insert(header::ETAG, etag);
    }
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("public, max-age=31536000, immutable"),
    );
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );

    (StatusCode::OK, headers, bytes).into_response()
}

async fn api_list_personas(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let pool_handle = state.reader_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    let Some(owner_did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };
    let personas = list_personas(pool, owner_did)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({ "error": e }))))?;
    Ok(Json(serde_json::json!({ "personas": personas })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreatePersonaBody {
    display_name: String,
    handle: Option<String>,
    bio: Option<String>,
}

async fn api_create_persona(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<CreatePersonaBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let pool_handle = state.writer_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    let Some(owner_did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };
    let persona = create_persona(
        pool,
        owner_did,
        &body.display_name,
        body.handle.as_deref().unwrap_or(""),
        body.bio.as_deref().unwrap_or(""),
    )
    .await
    .map_err(|e| (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": e }))))?;
    let personas = list_personas(pool, owner_did).await.unwrap_or_default();
    state.auth_cache.invalidate_did(owner_did).await;
    emit_live_patch(
        Some(pool),
        &state.live_bus,
        format!("user:{owner_did}"),
        "persona",
        &persona.persona_did,
        "insert",
        vec!["personaDid".to_string(), "displayName".to_string()],
        serde_json::json!({ "persona": persona, "personas": personas }),
    )
    .await;
    Ok(Json(serde_json::json!({ "persona": persona, "personas": personas })))
}

async fn api_update_persona(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<PersonaUpdateInput>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let pool_handle = state.writer_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    let Some(owner_did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };
    let persona = update_persona(pool, owner_did, &body)
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": e }))))?;
    let personas = list_personas(pool, owner_did).await.unwrap_or_default();
    state.auth_cache.invalidate_did(owner_did).await;
    emit_live_patch(
        Some(pool),
        &state.live_bus,
        format!("user:{owner_did}"),
        "persona",
        &persona.persona_did,
        "update",
        vec!["displayName".to_string(), "handle".to_string()],
        serde_json::json!({ "persona": persona, "personas": personas }),
    )
    .await;
    Ok(Json(serde_json::json!({ "persona": persona, "personas": personas })))
}

async fn api_list_groups(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let pool_handle = state.reader_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    let Some(owner_did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };
    let groups = list_groups_for_user(pool, owner_did)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({ "error": e }))))?;
    Ok(Json(serde_json::json!({ "groups": groups })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateGroupBody {
    name: String,
    description: Option<String>,
    persona_did: Option<String>,
}

async fn api_create_group(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<CreateGroupBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let pool_handle = state.writer_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    let Some(owner_did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };
    let persona_did = body
        .persona_did
        .as_deref()
        .filter(|s| user.personas.iter().any(|p| p.persona_did == *s))
        .or_else(|| user.active_persona.as_ref().map(|p| p.persona_did.as_str()))
        .unwrap_or(owner_did);

    let group = create_group(
        pool,
        owner_did,
        persona_did,
        &body.name,
        body.description.as_deref().unwrap_or(""),
    )
    .await
    .map_err(|e| (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": e }))))?;
    emit_live_patch(
        Some(pool),
        &state.live_bus,
        format!("user:{owner_did}"),
        "group",
        &group.group_id,
        "insert",
        vec!["name".to_string()],
        serde_json::json!({ "group": group }),
    )
    .await;
    Ok(Json(serde_json::json!({ "group": group })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetGroupRoleBody {
    group_id: String,
    member_owner_did: String,
    role: String,
}

async fn api_set_group_member_role(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<SetGroupRoleBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let pool_handle = state.writer_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    let Some(owner_did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };
    set_group_member_role(
        pool,
        owner_did,
        body.group_id.trim(),
        body.member_owner_did.trim(),
        &body.role,
    )
    .await
    .map_err(|e| (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": e }))))?;
    emit_live_patch(
        Some(pool),
        &state.live_bus,
        format!("user:{owner_did}"),
        "group",
        body.group_id.trim(),
        "update",
        vec!["role".to_string()],
        serde_json::json!({ "groupId": body.group_id, "memberOwnerDid": body.member_owner_did, "role": body.role }),
    )
    .await;
    Ok(Json(serde_json::json!({ "ok": true })))
}

async fn api_list_invites(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let pool_handle = state.reader_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    let Some(owner_did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };
    let (invites, referrals, referred_by) = list_invites_and_referrals(pool, owner_did)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({ "error": e }))))?;
    let scratchpad_invites = list_received_scratchpad_invites(pool, owner_did)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({ "error": e }))))?;
    Ok(Json(serde_json::json!({
        "invites": invites,
        "referrals": referrals,
        "referredBy": referred_by,
        "scratchpadInvites": scratchpad_invites,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateInviteBody {
    group_id: Option<String>,
    #[serde(default)]
    extra_group_ids: Vec<String>,
    target_group_role: Option<String>,
    note: Option<String>,
    persona_did: Option<String>,
}

async fn api_create_invite(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<CreateInviteBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let pool_handle = state.writer_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    let Some(owner_did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };
    let persona_did = body
        .persona_did
        .as_deref()
        .filter(|s| user.personas.iter().any(|p| p.persona_did == *s))
        .or_else(|| user.active_persona.as_ref().map(|p| p.persona_did.as_str()))
        .unwrap_or(owner_did);

    let invite = create_invite(
        pool,
        owner_did,
        persona_did,
        body.group_id.as_deref(),
        &body.extra_group_ids,
        body.target_group_role.as_deref().unwrap_or("member"),
        body.note.as_deref().unwrap_or(""),
    )
    .await
    .map_err(|e| (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": e }))))?;
    emit_live_patch(
        Some(pool),
        &state.live_bus,
        format!("user:{owner_did}"),
        "invite",
        &invite.code,
        "insert",
        vec!["code".to_string()],
        serde_json::json!({ "invite": invite }),
    )
    .await;
    Ok(Json(serde_json::json!({ "invite": invite })))
}

#[derive(Deserialize)]
struct InvitePreviewQuery {
    code: String,
}

async fn api_preview_invite(
    State(state): State<AppState>,
    Query(query): Query<InvitePreviewQuery>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let pool_handle = state.reader_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    let preview = preview_invite(pool, &query.code)
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": e }))))?;
    Ok(Json(preview))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClaimInviteBody {
    code: String,
}

async fn api_claim_invite(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<ClaimInviteBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let pool_handle = state.writer_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    let Some(owner_did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };
    let persona_did = user
        .active_persona
        .as_ref()
        .map(|p| p.persona_did.as_str())
        .unwrap_or(owner_did);

    let claimed = claim_invite(pool, owner_did, persona_did, &body.code)
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": e }))))?;
    if claimed {
        state.auth_cache.invalidate_did(owner_did).await;
        emit_live_patch(
            Some(pool),
            &state.live_bus,
            format!("user:{owner_did}"),
            "invite",
            body.code.trim(),
            "update",
            vec!["claimed".to_string()],
            serde_json::json!({ "claimed": true }),
        )
        .await;
    }
    Ok(Json(serde_json::json!({ "claimed": claimed })))
}

#[derive(Deserialize)]
struct DocsQuery {
    #[serde(default)]
    locale: Option<String>,
}

async fn api_docs(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Query(query): Query<DocsQuery>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.authorized {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Docs access denied." })),
        ));
    }
    let tree = get_docs_tree_for_locale(&state.root_dir, query.locale.as_deref().unwrap_or("en"));
    Ok(Json(serde_json::json!({ "tree": tree })))
}

#[derive(Deserialize)]
struct DocQuery {
    path: String,
    #[serde(default)]
    locale: Option<String>,
}

async fn api_doc(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Query(query): Query<DocQuery>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.authorized {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Docs access denied." })),
        ));
    }

    let Some((abs_path, rel_path)) = resolve_safe_doc_path_for_locale(
        &state.root_dir,
        &query.path,
        query.locale.as_deref().unwrap_or("en"),
    ) else {
        return Err((
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "Document not found." })),
        ));
    };

    let markdown = fs::read_to_string(&abs_path).map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": "Unable to read document." })),
        )
    })?;

    let file_name = abs_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("doc.md")
        .to_string();
    let (title, headings, word_count) = extract_title_and_headings(&markdown, &file_name);
    let reading_minutes = (word_count / 210).max(1);
    let html = render_safe_gfm_html(&markdown);

    Ok(Json(DocPayload {
        path: rel_path,
        name: file_name,
        title,
        html,
        word_count,
        reading_minutes,
        headings,
    }))
}

async fn api_admin_list(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.is_admin {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Admin access required." })),
        ));
    }
    let pool_handle = state.reader_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    let entries = list_allowlist(pool).await.map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
    })?;
    Ok(Json(serde_json::json!({ "entries": entries })))
}

async fn api_admin_identities(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.is_admin {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Admin access required." })),
        ));
    }
    let pool_handle = state.reader_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    let identities = list_identities(pool).await.map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
    })?;
    Ok(Json(serde_json::json!({ "identities": identities })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AdminUpdateIdentityProfileBody {
    did_peer: String,
    display_name: Option<String>,
    pen_name: Option<String>,
    bio: Option<String>,
    website: Option<String>,
    location: Option<String>,
    preferred_format: Option<String>,
    account_role: Option<String>,
    account_status: Option<String>,
}

async fn api_admin_update_identity_profile(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<AdminUpdateIdentityProfileBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.is_admin {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Admin access required." })),
        ));
    }
    let pool_handle = state.writer_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    let did = body.did_peer.trim();

    if body.account_role.is_some() || body.account_status.is_some() {
        update_identity_account_role(
            pool,
            did,
            body.account_role.as_deref(),
            body.account_status.as_deref(),
        )
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": e }))))?;
    }

    let input = ProfileUpdateInput {
        active_persona_did: None,
        display_name: body.display_name,
        pen_name: body.pen_name,
        bio: body.bio,
        avatar_asset_id: None,
        avatar_url: None,
        avatar_thumb_url: None,
        website: body.website,
        location: body.location,
        locale: None,
        timezone: None,
        preferred_format: body.preferred_format,
        appearance_mode: None,
        ui_locale: None,
        default_input_locale: None,
        preferred_ui_locales: None,
        preferred_input_locales: None,
        willow_sync_enabled: None,
        profile_nav_width: None,
        preferences_nav_width: None,
        profile_nav_collapsed: None,
        preferences_nav_collapsed: None,
        guides_nav_width: None,
        guides_nav_collapsed: None,
        docs_nav_width: None,
        docs_nav_collapsed: None,
        scratchpad_collabs_collapsed: None,
        presence_status: None,
        show_presence_status: None,
        presence_statuses: None,
        last_active_tab: None,
        last_doc_path: None,
    };
    let profile = update_user_profile(pool, did, &input)
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": e }))))?;
    state.auth_cache.invalidate_did(did).await;
    emit_live_patch(
        Some(pool),
        &state.live_bus,
        "admin",
        "identity",
        did,
        "update",
        vec!["accountRole".to_string(), "displayName".to_string()],
        serde_json::json!({ "didPeer": did }),
    )
    .await;
    Ok(Json(serde_json::json!({ "profile": profile })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpsertAllowlistBody {
    did_peer: Option<String>,
    email: Option<String>,
    status: Option<String>,
    note: Option<String>,
}

async fn api_admin_upsert(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<UpsertAllowlistBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.is_admin {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Admin access required." })),
        ));
    }
    let pool_handle = state.writer_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    let added_by = user.email.unwrap_or_else(get_admin_email);
    let status = body.status.as_deref().unwrap_or("reader");
    let entry = upsert_allowlist_entry(
        pool,
        body.did_peer.as_deref(),
        body.email.as_deref(),
        status,
        body.note.as_deref().unwrap_or(""),
        &added_by,
    )
    .await
    .map_err(|e| {
        (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e })),
        )
    })?;
    state.auth_cache.invalidate_all().await;

    emit_live_patch(
        Some(pool),
        &state.live_bus,
        "admin",
        "allowlist",
        &entry.email,
        "update",
        vec!["status".to_string()],
        serde_json::json!({ "entry": entry }),
    )
    .await;

    Ok(Json(serde_json::json!({ "entry": entry })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeleteAllowlistQuery {
    did_peer: Option<String>,
    email: Option<String>,
}

async fn api_admin_delete(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Query(query): Query<DeleteAllowlistQuery>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.is_admin {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Admin access required." })),
        ));
    }
    let pool_handle = state.writer_db().await.ok_or_else(db_unavailable)?;
    let pool = &pool_handle;
    let removed =
        delete_allowlist_entry(pool, query.did_peer.as_deref(), query.email.as_deref())
            .await
            .map_err(|e| {
                (
                    StatusCode::BAD_REQUEST,
                    Json(serde_json::json!({ "error": e })),
                )
            })?;
    state.auth_cache.invalidate_all().await;
    emit_live_patch(
        Some(pool),
        &state.live_bus,
        "admin",
        "allowlist",
        query.did_peer.as_deref().or(query.email.as_deref()).unwrap_or(""),
        "delete",
        vec![],
        serde_json::json!({ "removed": removed }),
    )
    .await;
    Ok(Json(serde_json::json!({ "removed": removed })))
}

async fn api_admin_system_admins_list(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.is_admin {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Admin access required." })),
        ));
    }
    let pool_handle = state.reader_db().await.ok_or_else(db_unavailable)?;
    let entries = list_system_admin_allowlist(&pool_handle).await.map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
    })?;
    Ok(Json(serde_json::json!({ "entries": entries })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpsertSystemAdminBody {
    did_peer: Option<String>,
    email: Option<String>,
    enabled: Option<bool>,
    note: Option<String>,
}

async fn api_admin_system_admins_upsert(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<UpsertSystemAdminBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.is_admin {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Admin access required." })),
        ));
    }
    let pool_handle = state.writer_db().await.ok_or_else(db_unavailable)?;
    let added_by = user.email.unwrap_or_else(get_admin_email);
    let enabled = body.enabled.unwrap_or(true);
    let entry = upsert_system_admin_entry(
        &pool_handle,
        body.did_peer.as_deref(),
        body.email.as_deref(),
        enabled,
        body.note.as_deref().unwrap_or(""),
        &added_by,
    )
    .await
    .map_err(|e| {
        (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e })),
        )
    })?;
    state.auth_cache.invalidate_all().await;

    emit_live_patch(
        Some(&pool_handle),
        &state.live_bus,
        "admin",
        "system_admin",
        &entry.email,
        "update",
        vec!["enabled".to_string()],
        serde_json::json!({ "entry": entry }),
    )
    .await;

    Ok(Json(serde_json::json!({ "entry": entry })))
}

async fn api_admin_system_admins_delete(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Query(query): Query<DeleteAllowlistQuery>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.is_admin {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Admin access required." })),
        ));
    }
    let pool_handle = state.writer_db().await.ok_or_else(db_unavailable)?;
    let removed = delete_system_admin_entry(
        &pool_handle,
        query.did_peer.as_deref(),
        query.email.as_deref(),
    )
    .await
    .map_err(|e| {
        (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e })),
        )
    })?;
    state.auth_cache.invalidate_all().await;
    emit_live_patch(
        Some(&pool_handle),
        &state.live_bus,
        "admin",
        "system_admin",
        query.did_peer.as_deref().or(query.email.as_deref()).unwrap_or(""),
        "delete",
        vec![],
        serde_json::json!({ "removed": removed }),
    )
    .await;
    Ok(Json(serde_json::json!({ "removed": removed })))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use tower::ServiceExt;

    fn test_state() -> AppState {
        AppState {
            leptos_options: LeptosOptions::builder().output_name("exonovel").build(),
            db: None,
            db_router: None,
            neon_auth_base_url: None,
            neon_auth_jwks_url: None,
            jwks_cache: JwksCache::new(),
            auth_cache: AuthCache::new(),
            health_db_cache: HealthDbCache::new(),
            live_bus: LiveBus::new(),
            scratchpad_presence: ScratchpadPresenceHub::new(),
            root_dir: PathBuf::from("."),
        }
    }

    #[tokio::test]
    async fn api_endpoint_matrix_denies_unverified_cookie_session_and_sets_no_store() {
        let protected_routes: &[(&str, &str, &str)] = &[
            ("GET", "/api/me", ""),
            ("GET", "/api/auth/device-accounts", ""),
            ("POST", "/api/auth/remember-device", "{}"),
            ("POST", "/api/auth/switch-account", "{}"),
            ("POST", "/api/auth/forget-device-account", r#"{"slotId":"x"}"#),
            ("POST", "/api/events/ticket", "{}"),
            ("PUT", "/api/profile", "{}"),
            ("PUT", "/api/account/email", r#"{"email":"a@b.com"}"#),
            ("POST", "/api/media/avatar", r#"{"dataUrl":""}"#),
            ("GET", "/api/personas", ""),
            ("POST", "/api/personas", r#"{"displayName":"Pen"}"#),
            ("PUT", "/api/personas", r#"{"personaDid":"p1","displayName":"Pen"}"#),
            ("GET", "/api/groups", ""),
            ("POST", "/api/groups", r#"{"name":"G"}"#),
            ("PUT", "/api/groups/member-role", r#"{"groupId":"g","memberOwnerDid":"d","role":"reader"}"#),
            ("GET", "/api/invites", ""),
            ("POST", "/api/invites", "{}"),
            ("POST", "/api/invites/claim", r#"{"code":"c"}"#),
            ("GET", "/api/notifications", ""),
            ("GET", "/api/notifications/preferences", ""),
            ("PUT", "/api/notifications/preferences", "{}"),
            ("GET", "/api/billing", ""),
            ("GET", "/api/scratchpad", ""),
            ("POST", "/api/scratchpad/loro-sync", r#"{"scratchpadId":"s","updateB64":""}"#),
            ("POST", "/api/scratchpad/presence", r#"{"scratchpadId":"s"}"#),
            ("POST", "/api/scratchpad/invite", r#"{"scratchpadId":"s","targetDid":"d"}"#),
            ("POST", "/api/scratchpad/accept", r#"{"scratchpadId":"s"}"#),
            ("POST", "/api/scratchpad/create-work", r#"{"scratchpadId":"s","format":"novel"}"#),
            ("GET", "/api/works", ""),
            ("GET", "/api/docs", ""),
            ("GET", "/api/doc?path=README.md", ""),
            ("GET", "/api/cms/adrs", ""),
            ("GET", "/api/connected-apps", ""),
            ("GET", "/api/drive/files", ""),
            ("GET", "/api/admin/allowlist", ""),
        ];

        for &(method, uri, body_json) in protected_routes {
            let app = build_api_test_router(test_state());
            let mut builder = axum::extract::Request::builder()
                .method(method)
                .uri(uri)
                .header(header::AUTHORIZATION, "Bearer cookie-session")
                .header("x-expected-did", "did:peer:alice");
            let body = if body_json.is_empty() {
                Body::empty()
            } else {
                builder = builder.header(header::CONTENT_TYPE, "application/json");
                Body::from(body_json.to_string())
            };
            let req = builder.body(body).unwrap();
            let resp = app.oneshot(req).await.expect("router oneshot");
            assert!(
                !resp.status().is_success(),
                "{method} {uri} must not succeed without verified auth, got {}",
                resp.status()
            );
            let cache_hdr = resp
                .headers()
                .get(header::CACHE_CONTROL)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("");
            assert!(
                cache_hdr.contains("no-store"),
                "{method} {uri} missing Cache-Control no-store header: {cache_hdr}"
            );
        }
    }

    #[tokio::test]
    async fn cookie_auth_routes_enforce_same_origin_against_foreign_origin() {
        let mutating_auth_routes: &[(&str, &str)] = &[
            ("/api/auth/remember-device", "{}"),
            ("/api/auth/switch-account", "{}"),
            ("/api/auth/forget-device-account", r#"{"slotId":"x"}"#),
            ("/api/auth/sign-out", "{}"),
        ];
        for &(uri, body_json) in mutating_auth_routes {
            let app = build_api_test_router(test_state());
            let req = axum::extract::Request::builder()
                .method("POST")
                .uri(uri)
                .header(header::HOST, "exonovel.exosystems.net")
                .header(header::ORIGIN, "https://evil.example")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(body_json.to_string()))
                .unwrap();
            let resp = app.oneshot(req).await.expect("router oneshot");
            assert_eq!(
                resp.status(),
                StatusCode::FORBIDDEN,
                "POST {uri} must reject cross-origin requests with 403"
            );
        }
    }

    #[tokio::test]
    async fn sign_out_clears_v2_partitioned_and_legacy_active_cookies() {
        let app = build_api_test_router(test_state());
        let req = axum::extract::Request::builder()
            .method("POST")
            .uri("/api/auth/sign-out")
            .header(header::HOST, "exonovel.exosystems.net")
            .header(header::ORIGIN, "https://exonovel.exosystems.net")
            .header("x-forwarded-proto", "https")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from("{}"))
            .unwrap();
        let resp = app.oneshot(req).await.expect("sign-out oneshot");
        assert_eq!(resp.status(), StatusCode::OK);
        let cookies: Vec<String> = resp
            .headers()
            .get_all(header::SET_COOKIE)
            .iter()
            .filter_map(|v| v.to_str().ok().map(str::to_string))
            .collect();
        assert!(
            cookies
                .iter()
                .any(|c| c.starts_with("exo_active_account_v2=") && c.contains("Max-Age=0")),
            "sign-out must expire v2 active cookie: {cookies:?}"
        );
        assert!(
            cookies
                .iter()
                .any(|c| c.starts_with("exo_active_account=")
                    && c.contains("Max-Age=0")
                    && !c.contains("Partitioned")),
            "sign-out must expire legacy unpartitioned active cookie: {cookies:?}"
        );
    }

    #[tokio::test]
    async fn health_endpoint_exposes_runtime_and_build_identity_fields() {
        let app = build_api_test_router(test_state());
        let req = axum::extract::Request::builder()
            .method("GET")
            .uri("/api/health")
            .body(Body::empty())
            .unwrap();
        let resp = app.oneshot(req).await.expect("health oneshot");
        assert_eq!(resp.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(resp.into_body(), 16 * 1024)
            .await
            .expect("read health body");
        let parsed: serde_json::Value =
            serde_json::from_slice(&bytes).expect("health response should be valid JSON");
        assert_eq!(parsed["ok"].as_bool(), Some(true));
        assert_eq!(parsed["runtime"].as_str(), Some("rust-leptos"));
        assert!(parsed.get("gitSha").is_some());
        assert!(parsed.get("buildTime").is_some());

        let app_deep = build_api_test_router(test_state());
        let deep_req = axum::extract::Request::builder()
            .method("GET")
            .uri("/api/health?db=1")
            .body(Body::empty())
            .unwrap();
        let deep_resp = app_deep.oneshot(deep_req).await.expect("deep health oneshot");
        assert_eq!(deep_resp.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn auth_config_endpoint_resolves_fallback_auth_and_derives_jwks() {
        let unconfigured_app = build_api_test_router(test_state());
        let req = axum::extract::Request::builder()
            .method("GET")
            .uri("/api/auth-config")
            .body(Body::empty())
            .unwrap();
        let resp = unconfigured_app.oneshot(req).await.expect("auth-config oneshot");
        assert_eq!(resp.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(resp.into_body(), 16 * 1024)
            .await
            .unwrap();
        let parsed: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(parsed["authConfigured"].as_bool(), Some(false));
        assert!(parsed["authUrl"].is_null());

        let mut configured_state = test_state();
        configured_state.neon_auth_base_url = Some("https://backup.example/exonovel/auth/".into());
        let configured_app = build_api_test_router(configured_state);
        let req2 = axum::extract::Request::builder()
            .method("GET")
            .uri("/api/auth-config")
            .body(Body::empty())
            .unwrap();
        let resp2 = configured_app.oneshot(req2).await.expect("auth-config oneshot 2");
        assert_eq!(resp2.status(), StatusCode::OK);
        let bytes2 = axum::body::to_bytes(resp2.into_body(), 16 * 1024)
            .await
            .unwrap();
        let parsed2: serde_json::Value = serde_json::from_slice(&bytes2).unwrap();
        assert_eq!(parsed2["authConfigured"].as_bool(), Some(true));
        assert_eq!(
            parsed2["authUrl"].as_str(),
            Some("https://backup.example/exonovel/auth")
        );
    }
}
