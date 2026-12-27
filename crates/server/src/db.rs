use std::{
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use aes_gcm::{
    aead::{Aead, AeadCore, KeyInit, OsRng},
    Aes256Gcm,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use ed25519_dalek::{
    pkcs8::{spki::der::pem::LineEnding, EncodePrivateKey},
    SigningKey,
};
use rand_core::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{postgres::PgPoolOptions, PgPool, Row};
use tokio::sync::{Mutex, Notify, RwLock};

use crate::media::ImageDerivative;

pub fn now_timestamp_us() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_micros() as i64)
        .unwrap_or(0)
}

pub fn random_token(prefix: &str, num_bytes: usize) -> String {
    let mut bytes = vec![0_u8; num_bytes];
    OsRng.fill_bytes(&mut bytes);
    format!("{prefix}_{}", bs58::encode(&bytes).into_string())
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserProfile {
    pub did_peer: String,
    pub active_persona_did: String,
    pub display_name: String,
    pub pen_name: String,
    pub bio: String,
    pub avatar_asset_id: String,
    pub avatar_url: String,
    pub avatar_thumb_url: String,
    pub website: String,
    pub location: String,
    pub locale: String,
    pub timezone: String,
    pub preferred_format: String,
    pub appearance_mode: String,
    pub ui_locale: String,
    pub default_input_locale: String,
    pub preferred_ui_locales: Vec<String>,
    pub preferred_input_locales: Vec<String>,
    pub sync_plan_tier: String,
    pub willow_sync_enabled: bool,
    pub profile_nav_width: i32,
    pub preferences_nav_width: i32,
    pub profile_nav_collapsed: bool,
    pub preferences_nav_collapsed: bool,
    pub guides_nav_width: i32,
    pub guides_nav_collapsed: bool,
    pub docs_nav_width: i32,
    pub docs_nav_collapsed: bool,
    pub scratchpad_collabs_collapsed: bool,
    pub presence_status: String,
    pub show_presence_status: bool,
    pub presence_statuses: Vec<String>,
    pub last_active_tab: String,
    pub last_doc_path: String,
    pub provider_given_name: String,
    pub provider_family_name: String,
    pub provider_account_id: String,
    pub provider_name: String,
    pub provider_scopes: String,
    pub email_verified: bool,
    pub auth_created_at: Option<String>,
    pub last_sign_in_at: String,
    pub last_sign_in_ip: String,
    pub last_user_agent: String,
    pub provider_raw_json: serde_json::Value,
    pub willow_namespace: String,
    pub willow_subspace: String,
    pub willow_path: String,
    pub willow_timestamp_us: i64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserPersona {
    pub persona_did: String,
    pub owner_did: String,
    pub public_key: String,
    pub is_default: bool,
    pub display_name: String,
    pub handle: String,
    pub bio: String,
    pub avatar_asset_id: String,
    pub avatar_url: String,
    pub avatar_thumb_url: String,
    pub willow_namespace: String,
    pub willow_subspace: String,
    pub willow_path: String,
    pub willow_timestamp_us: i64,
    pub created_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IdentityRecord {
    pub did_peer: String,
    pub public_key: String,
    pub email: Option<String>,
    pub auth_user_id: String,
    pub provider: String,
    pub account_role: String,
    pub account_status: String,
    pub created_at: String,
    pub profile: UserProfile,
    pub docs_status: String,
    pub docs_allowed: bool,
    pub docs_role: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AllowlistEntry {
    pub did_peer: Option<String>,
    pub display_name: String,
    pub avatar_thumb_url: String,
    pub email: String,
    pub status: String,
    pub enabled: bool,
    pub role: String,
    pub note: String,
    pub added_by: String,
    pub updated_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemAdminEntry {
    pub did_peer: Option<String>,
    pub display_name: String,
    pub avatar_thumb_url: String,
    pub email: String,
    pub enabled: bool,
    pub note: String,
    pub added_by: String,
    pub updated_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferrerInfo {
    pub did_peer: String,
    pub display_name: String,
    pub email: Option<String>,
    pub avatar_thumb_url: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RememberedAccountView {
    pub slot_id: String,
    pub did_peer: String,
    pub display_name: String,
    pub email: Option<String>,
    pub avatar_thumb_url: String,
    pub is_current: bool,
    pub last_used_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupMemberView {
    pub member_owner_did: String,
    pub member_persona_did: String,
    pub display_name: String,
    pub avatar_thumb_url: String,
    pub role: String,
    pub joined_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupView {
    pub group_id: String,
    pub owner_did: String,
    pub created_by_persona_did: String,
    pub name: String,
    pub description: String,
    pub group_kind: String,
    pub context_scope: String,
    pub my_role: String,
    pub willow_path: String,
    pub willow_timestamp_us: i64,
    pub created_at: String,
    pub members: Vec<GroupMemberView>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InviteView {
    pub code: String,
    pub group_id: Option<String>,
    pub group_name: Option<String>,
    #[serde(default)]
    pub extra_group_names: Vec<String>,
    pub target_group_role: String,
    pub note: String,
    pub use_count: i32,
    pub active: bool,
    pub created_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferralView {
    pub referred_owner_did: String,
    pub referred_persona_did: String,
    pub display_name: String,
    pub avatar_thumb_url: String,
    pub invite_code: String,
    pub group_name: Option<String>,
    pub created_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvitePreview {
    pub code: String,
    pub valid: bool,
    pub inviter_display_name: String,
    pub inviter_avatar_thumb_url: String,
    pub group_name: Option<String>,
    #[serde(default)]
    pub extra_group_names: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AvatarUploadResult {
    pub asset_id: String,
    pub thumb_url: String,
    pub medium_url: String,
    pub large_url: String,
}

#[derive(Clone, Debug, Default)]
pub struct AuthCaptureContext {
    pub auth_user_id: String,
    pub email: Option<String>,
    pub email_verified: Option<bool>,
    pub name: Option<String>,
    pub given_name: Option<String>,
    pub family_name: Option<String>,
    pub picture: Option<String>,
    pub locale: Option<String>,
    pub ip_address: String,
    pub user_agent: String,
    pub raw_claims: serde_json::Value,
}

pub fn get_admin_email() -> String {
    std::env::var("ADMIN_EMAIL")
        .unwrap_or_else(|_| "exonomyapp@gmail.com".to_string())
        .trim()
        .to_lowercase()
}

pub async fn connect_pool() -> Option<PgPool> {
    let url = non_empty_env("DATABASE_URL_BACKUP")
        .or_else(|| non_empty_env("DATABASE_URL_BACKUP_UNPOOLED"))
        .or_else(|| non_empty_env("DATABASE_URL"))?;
    PgPoolOptions::new()
        .max_connections(10)
        .min_connections(0)
        .idle_timeout(Some(Duration::from_secs(30)))
        .connect(&url)
        .await
        .ok()
}

pub async fn connect_migration_pool() -> Option<PgPool> {
    let url = non_empty_env("DATABASE_URL_BACKUP_UNPOOLED")
        .or_else(|| non_empty_env("DATABASE_URL_BACKUP"))
        .or_else(|| non_empty_env("DATABASE_URL_UNPOOLED"))
        .or_else(|| non_empty_env("DATABASE_URL"))?;
    PgPoolOptions::new()
        .max_connections(4)
        .connect(&url)
        .await
        .ok()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NeonNodeRole {
    Primary,
    Backup,
}

impl NeonNodeRole {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Primary => "primary",
            Self::Backup => "backup",
        }
    }

    pub fn other(self) -> Self {
        match self {
            Self::Primary => Self::Backup,
            Self::Backup => Self::Primary,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum NeonReadStrategy {
    Balanced,
    WriterFirst,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NeonNodeTelemetry {
    pub role: NeonNodeRole,
    pub configured: bool,
    pub reachable: bool,
    pub within_budget: bool,
    pub compute_hours_used: f64,
    pub compute_hours_cap: f64,
    pub compute_usage_ratio: f64,
    pub data_transfer_gb_used: f64,
    pub data_transfer_gb_cap: f64,
    pub data_transfer_usage_ratio: f64,
    pub endpoint_state: Option<String>,
    pub host: Option<String>,
    pub auth_url: Option<String>,
    pub last_error: Option<String>,
}

impl NeonNodeTelemetry {
    pub fn empty(role: NeonNodeRole, configured: bool, cu_cap: f64, transfer_cap: f64) -> Self {
        Self {
            role,
            configured,
            reachable: configured,
            within_budget: configured,
            compute_hours_used: 0.0,
            compute_hours_cap: cu_cap,
            compute_usage_ratio: 0.0,
            data_transfer_gb_used: 0.0,
            data_transfer_gb_cap: transfer_cap,
            data_transfer_usage_ratio: 0.0,
            endpoint_state: None,
            host: None,
            auth_url: None,
            last_error: None,
        }
    }

    pub fn is_eligible(&self) -> bool {
        self.configured && self.reachable && self.within_budget
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DualNeonRoutingDecision {
    pub active_writer: NeonNodeRole,
    pub read_nodes: Vec<NeonNodeRole>,
    pub read_strategy: NeonReadStrategy,
    pub watermark_ratio: f64,
    pub failed_over: bool,
    pub reason: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DualNeonSnapshot {
    pub active_writer: NeonNodeRole,
    pub read_strategy: NeonReadStrategy,
    pub read_nodes: Vec<NeonNodeRole>,
    pub watermark_ratio: f64,
    pub failed_over: bool,
    pub reason: String,
    pub primary: NeonNodeTelemetry,
    pub backup: NeonNodeTelemetry,
}

#[derive(Clone, Debug)]
pub struct ParsedNeonUsage {
    pub compute_hours_used: f64,
    pub compute_hours_cap: f64,
    pub compute_usage_ratio: f64,
    pub data_transfer_gb_used: f64,
    pub data_transfer_gb_cap: f64,
    pub data_transfer_usage_ratio: f64,
}

pub fn parse_neon_usage(
    project_json: &serde_json::Value,
    default_cu_cap_hours: f64,
    default_transfer_cap_gb: f64,
) -> ParsedNeonUsage {
    let proj = project_json.get("project").unwrap_or(project_json);
    let compute_secs = proj
        .get("compute_time_seconds")
        .and_then(|v| v.as_f64().or_else(|| v.as_i64().map(|n| n as f64)))
        .unwrap_or(0.0)
        .max(0.0);
    let transfer_bytes = proj
        .get("data_transfer_bytes")
        .and_then(|v| v.as_f64().or_else(|| v.as_i64().map(|n| n as f64)))
        .unwrap_or(0.0)
        .max(0.0);
    let quota = proj.get("settings").and_then(|s| s.get("quota"));
    let quota_compute_secs = quota
        .and_then(|q| q.get("compute_time_seconds"))
        .and_then(|v| v.as_f64().or_else(|| v.as_i64().map(|n| n as f64)))
        .unwrap_or(0.0);
    let cu_cap = if quota_compute_secs > 0.0 {
        default_cu_cap_hours.min(quota_compute_secs / 3600.0)
    } else {
        default_cu_cap_hours
    };
    let quota_transfer_bytes = quota
        .and_then(|q| q.get("data_transfer_bytes"))
        .and_then(|v| v.as_f64().or_else(|| v.as_i64().map(|n| n as f64)))
        .unwrap_or(0.0);
    let transfer_cap = if quota_transfer_bytes > 0.0 {
        default_transfer_cap_gb.min(quota_transfer_bytes / 1_073_741_824.0)
    } else {
        default_transfer_cap_gb
    };
    let cu_used = compute_secs / 3600.0;
    let transfer_used = transfer_bytes / 1_073_741_824.0;
    ParsedNeonUsage {
        compute_hours_used: cu_used,
        compute_hours_cap: cu_cap,
        compute_usage_ratio: if cu_cap > 0.0 { cu_used / cu_cap } else { 0.0 },
        data_transfer_gb_used: transfer_used,
        data_transfer_gb_cap: transfer_cap,
        data_transfer_usage_ratio: if transfer_cap > 0.0 {
            transfer_used / transfer_cap
        } else {
            0.0
        },
    }
}

pub fn select_dual_neon_routing(
    primary: &NeonNodeTelemetry,
    backup: &NeonNodeTelemetry,
    _current_writer: NeonNodeRole,
    _watermark_ratio: f64,
    read_strategy: NeonReadStrategy,
    pin_override: Option<NeonNodeRole>,
) -> DualNeonRoutingDecision {
    let status_for = |r: NeonNodeRole| match r {
        NeonNodeRole::Primary => primary,
        NeonNodeRole::Backup => backup,
    };

    let (active_writer, reason) = if let Some(NeonNodeRole::Primary) = pin_override {
        if primary.configured && primary.reachable {
            (
                NeonNodeRole::Primary,
                "Pinned override selected (primary)".to_string(),
            )
        } else if backup.is_eligible() || (backup.configured && backup.reachable) {
            (
                NeonNodeRole::Backup,
                "Pinned primary unavailable; using backup".to_string(),
            )
        } else {
            (
                NeonNodeRole::Primary,
                "Fallback to primary node".to_string(),
            )
        }
    } else if let Some(pin) = pin_override {
        let s = status_for(pin);
        if s.configured && s.reachable {
            (
                pin,
                format!("Pinned writer override selected ({})", pin.as_str()),
            )
        } else if primary.configured && primary.reachable {
            (
                NeonNodeRole::Primary,
                "Pinned backup unavailable; using primary".to_string(),
            )
        } else {
            (pin, format!("Fallback to configured node {}", pin.as_str()))
        }
    } else if backup.is_eligible() {
        (
            NeonNodeRole::Backup,
            format!(
                "Backup Neon active ({:.1}% compute used)",
                backup.compute_usage_ratio * 100.0
            ),
        )
    } else if backup.configured && backup.reachable {
        (
            NeonNodeRole::Backup,
            "Backup Neon active (reachable)".to_string(),
        )
    } else if primary.is_eligible() || (primary.configured && primary.reachable) {
        (
            NeonNodeRole::Primary,
            if backup.configured {
                "Fallback to reachable primary (backup unreachable)".to_string()
            } else {
                format!(
                    "Primary Neon active ({:.1}% compute used)",
                    primary.compute_usage_ratio * 100.0
                )
            },
        )
    } else {
        let fallback = if backup.configured {
            NeonNodeRole::Backup
        } else {
            NeonNodeRole::Primary
        };
        (
            fallback,
            format!("Fallback to configured node {}", fallback.as_str()),
        )
    };

    // When Backup is active, route 100% of reads strictly to Backup so retiring Primary is never queried or woken.
    let read_nodes = if active_writer == NeonNodeRole::Backup
        || matches!(read_strategy, NeonReadStrategy::WriterFirst)
    {
        vec![active_writer]
    } else {
        let eligible: Vec<NeonNodeRole> = [NeonNodeRole::Backup, NeonNodeRole::Primary]
            .into_iter()
            .filter(|r| status_for(*r).is_eligible())
            .collect();
        if !eligible.is_empty() {
            eligible
        } else {
            let reachable: Vec<NeonNodeRole> = [NeonNodeRole::Backup, NeonNodeRole::Primary]
                .into_iter()
                .filter(|r| {
                    let s = status_for(*r);
                    s.configured && s.reachable
                })
                .collect();
            if !reachable.is_empty() {
                reachable
            } else {
                vec![active_writer]
            }
        }
    };

    DualNeonRoutingDecision {
        active_writer,
        read_nodes,
        read_strategy,
        watermark_ratio: 1.0,
        failed_over: active_writer != NeonNodeRole::Primary,
        reason,
    }
}

pub fn is_neon_failover_error_msg(msg: &str) -> bool {
    let lower = msg.to_ascii_lowercase();
    lower.contains("compute time quota")
        || lower.contains("quota")
        || lower.contains("endpoint is disabled")
        || lower.contains("endpoint is suspended")
        || lower.contains("57p01")
        || lower.contains("53300")
        || lower.contains("08006")
        || lower.contains("connection refused")
        || lower.contains("timed out")
        || lower.contains("connection closed")
}

fn is_api_quota_or_suspension_msg(msg: &str) -> bool {
    let lower = msg.to_ascii_lowercase();
    lower.contains("423")
        || lower.contains("locked")
        || lower.contains("quota")
        || lower.contains("suspended")
        || lower.contains("disabled")
}

fn select_boot_base_writer(
    _has_initialized: bool,
    _current_writer: NeonNodeRole,
    _primary: &NeonNodeTelemetry,
    _primary_api_configured: bool,
    _primary_metadata_verified: bool,
    backup: &NeonNodeTelemetry,
    _backup_metadata_verified: bool,
) -> NeonNodeRole {
    if backup.configured && (backup.is_eligible() || backup.reachable) {
        NeonNodeRole::Backup
    } else {
        NeonNodeRole::Primary
    }
}

#[derive(Clone, Debug)]
struct DualNeonNodeConfig {
    role: NeonNodeRole,
    configured: bool,
    api_key: Option<String>,
    explicit_project_id: Option<String>,
    branch_name: String,
    database_name: String,
    role_name_override: Option<String>,
    explicit_pooled_url: Option<String>,
    explicit_unpooled_url: Option<String>,
    explicit_auth_base_url: Option<String>,
    explicit_auth_jwks_url: Option<String>,
}

fn non_empty_env(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn configured_cu_cap_hours() -> f64 {
    non_empty_env("NEON_MONTHLY_CU_CAP")
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(100.0)
}

fn configured_transfer_cap_gb() -> f64 {
    non_empty_env("NEON_TRANSFER_GB_CAP")
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(5.0)
}

fn configured_read_strategy() -> NeonReadStrategy {
    match non_empty_env("EXONOVEL_DB_READ_STRATEGY")
        .unwrap_or_else(|| "writer-first".to_string())
        .to_ascii_lowercase()
        .as_str()
    {
        "balanced" => NeonReadStrategy::Balanced,
        _ => NeonReadStrategy::WriterFirst,
    }
}

fn configured_pin_override() -> Option<NeonNodeRole> {
    match non_empty_env("EXONOVEL_ACTIVE_DB_NODE")
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "primary" => Some(NeonNodeRole::Primary),
        "backup" => Some(NeonNodeRole::Backup),
        _ => None,
    }
}

fn configured_rebalance_interval() -> Duration {
    let hours = non_empty_env("EXO_REBALANCE_INTERVAL_HOURS")
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(4.0)
        .max(0.25);
    Duration::from_secs_f64(hours * 3600.0)
}

fn configured_rebalance_hysteresis() -> f64 {
    non_empty_env("EXO_REBALANCE_HYSTERESIS")
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|v| v.is_finite())
        .unwrap_or(0.10)
        .clamp(0.0, 0.50)
}

fn headroom_score(status: &NeonNodeTelemetry) -> f64 {
    let used_ratio = status
        .compute_usage_ratio
        .max(status.data_transfer_usage_ratio);
    (1.0 - used_ratio).clamp(0.0, 1.0)
}

fn load_node_config(role: NeonNodeRole) -> DualNeonNodeConfig {
    match role {
        NeonNodeRole::Primary => {
            let api_key = non_empty_env("NEON_API_KEY");
            let explicit_project_id = non_empty_env("NEON_PROJECT_ID");
            let branch_name =
                non_empty_env("NEON_BRANCH_NAME").unwrap_or_else(|| "production".to_string());
            let database_name =
                non_empty_env("NEON_DATABASE_NAME").unwrap_or_else(|| "exonovel".to_string());
            let role_name_override = non_empty_env("NEON_ROLE_NAME");
            let explicit_pooled_url = non_empty_env("DATABASE_URL");
            let explicit_unpooled_url = non_empty_env("DATABASE_URL_UNPOOLED");
            let explicit_auth_base_url = non_empty_env("NEON_AUTH_BASE_URL")
                .map(|s| s.trim_end_matches('/').to_string())
                .filter(|s| !s.is_empty());
            let explicit_auth_jwks_url = non_empty_env("NEON_AUTH_JWKS_URL");
            DualNeonNodeConfig {
                role,
                configured: api_key.is_some()
                    || explicit_pooled_url.is_some()
                    || explicit_unpooled_url.is_some(),
                api_key,
                explicit_project_id,
                branch_name,
                database_name,
                role_name_override,
                explicit_pooled_url,
                explicit_unpooled_url,
                explicit_auth_base_url,
                explicit_auth_jwks_url,
            }
        }
        NeonNodeRole::Backup => {
            let api_key = non_empty_env("NEON_API_KEY_BACKUP");
            let explicit_project_id = non_empty_env("NEON_PROJECT_ID_BACKUP");
            let branch_name =
                non_empty_env("NEON_BRANCH_NAME_BACKUP").unwrap_or_else(|| "main".to_string());
            let database_name = non_empty_env("NEON_DATABASE_NAME_BACKUP")
                .or_else(|| non_empty_env("NEON_DATABASE_NAME"))
                .unwrap_or_else(|| "exonovel".to_string());
            let role_name_override = non_empty_env("NEON_ROLE_NAME_BACKUP");
            let explicit_pooled_url = non_empty_env("DATABASE_URL_BACKUP");
            let explicit_unpooled_url = non_empty_env("DATABASE_URL_BACKUP_UNPOOLED");
            let explicit_auth_base_url = non_empty_env("NEON_AUTH_BASE_URL_BACKUP")
                .map(|s| s.trim_end_matches('/').to_string())
                .filter(|s| !s.is_empty());
            let explicit_auth_jwks_url = non_empty_env("NEON_AUTH_JWKS_URL_BACKUP");
            DualNeonNodeConfig {
                role,
                configured: api_key.is_some()
                    || explicit_pooled_url.is_some()
                    || explicit_unpooled_url.is_some(),
                api_key,
                explicit_project_id,
                branch_name,
                database_name,
                role_name_override,
                explicit_pooled_url,
                explicit_unpooled_url,
                explicit_auth_base_url,
                explicit_auth_jwks_url,
            }
        }
    }
}

#[derive(Clone, Debug)]
struct PoolNeonPeer {
    label: String,
    priority: i32,
    cfg: DualNeonNodeConfig,
    parity_allowed: bool,
}

fn env_neon_peer_candidates() -> Vec<PoolNeonPeer> {
    let mut peers = Vec::new();
    let mut eu_vars: Vec<(String, String)> = std::env::vars()
        .filter_map(|(k, v)| {
            let trimmed = v.trim();
            if k.starts_with("NEON_EU_") && !trimmed.is_empty() {
                let label = k.replace('_', "-").to_ascii_lowercase();
                Some((label, trimmed.to_string()))
            } else {
                None
            }
        })
        .collect();
    eu_vars.sort_by(|a, b| a.0.cmp(&b.0));

    for (label, secret) in eu_vars {
        let is_dsn = secret.starts_with("postgres://") || secret.starts_with("postgresql://");
        let explicit_pooled_url = is_dsn.then(|| secret.clone());
        let explicit_unpooled_url = explicit_pooled_url
            .as_deref()
            .and_then(derive_unpooled_url);
        let api_key = (!is_dsn).then_some(secret);
        peers.push(PoolNeonPeer {
            label,
            priority: 20,
            cfg: DualNeonNodeConfig {
                role: NeonNodeRole::Backup,
                configured: true,
                api_key,
                explicit_project_id: None,
                branch_name: "production".to_string(),
                database_name: "exonovel".to_string(),
                role_name_override: None,
                explicit_pooled_url,
                explicit_unpooled_url,
                explicit_auth_base_url: None,
                explicit_auth_jwks_url: None,
            },
            parity_allowed: true,
        });
    }

    let backup_cfg = load_node_config(NeonNodeRole::Backup);
    if backup_cfg.configured {
        peers.push(PoolNeonPeer {
            label: "env-backup".to_string(),
            priority: 50,
            cfg: backup_cfg,
            parity_allowed: true,
        });
    }
    let primary_cfg = load_node_config(NeonNodeRole::Primary);
    if primary_cfg.configured {
        peers.push(PoolNeonPeer {
            label: "env-primary".to_string(),
            priority: 60,
            cfg: DualNeonNodeConfig {
                role: NeonNodeRole::Backup,
                ..primary_cfg
            },
            parity_allowed: true,
        });
    }
    peers
}

async fn load_pool_neon_peers_from_db(pool: &PgPool) -> Vec<PoolNeonPeer> {
    let rows = sqlx::query(
        r#"
        SELECT label, priority, secret_ref, metadata
        FROM sync_console.provider_pool
        WHERE service_kind = 'database'
          AND provider = 'neon'
          AND enabled = TRUE
        ORDER BY priority ASC, created_at ASC
        "#,
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let mut out = Vec::new();
    for r in rows {
        let label: String = r.try_get("label").unwrap_or_default();
        let label_trimmed = label.trim().to_string();
        if label_trimmed.is_empty() {
            continue;
        }
        let priority: i32 = r.try_get("priority").unwrap_or(100);
        let secret_ref: Option<String> = r.try_get("secret_ref").ok().flatten();
        let metadata: serde_json::Value = r
            .try_get::<Option<serde_json::Value>, _>("metadata")
            .ok()
            .flatten()
            .unwrap_or(serde_json::Value::Null);

        let project_id = metadata
            .get("projectId")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let branch_name = metadata
            .get("branchName")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("production")
            .to_string();
        let database_name = metadata
            .get("databaseName")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("exonovel")
            .to_string();
        let role_name_override = metadata
            .get("roleName")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        let parity_verified = metadata.get("parityVerified").and_then(|v| v.as_bool());
        let backfill_complete = metadata.get("backfillComplete").and_then(|v| v.as_bool());
        let parity_allowed = parity_verified != Some(false) && backfill_complete != Some(false);

        let Some(secret) = decrypt_pool_secret(secret_ref.as_deref()) else {
            continue;
        };
        let is_dsn = secret.starts_with("postgres://") || secret.starts_with("postgresql://");
        let explicit_pooled_url = is_dsn.then(|| secret.clone());
        let explicit_unpooled_url = explicit_pooled_url
            .as_deref()
            .and_then(derive_unpooled_url);
        let api_key = (!is_dsn).then_some(secret);

        out.push(PoolNeonPeer {
            label: label_trimmed,
            priority,
            cfg: DualNeonNodeConfig {
                role: NeonNodeRole::Backup,
                configured: true,
                api_key,
                explicit_project_id: project_id,
                branch_name,
                database_name,
                role_name_override,
                explicit_pooled_url,
                explicit_unpooled_url,
                explicit_auth_base_url: None,
                explicit_auth_jwks_url: None,
            },
            parity_allowed,
        });
    }
    out
}

async fn load_pool_neon_peers_from_dsn(dsn: &str) -> Vec<PoolNeonPeer> {
    let Ok(pool) = PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(4))
        .connect(dsn)
        .await
    else {
        return Vec::new();
    };
    let peers = load_pool_neon_peers_from_db(&pool).await;
    pool.close().await;
    peers
}

async fn discover_neon_peers(hint_pool: Option<&PgPool>) -> Vec<PoolNeonPeer> {
    let mut peers = Vec::new();
    // Canonical source of truth: ExoBackup exosystems_pool.sync_console.provider_pool
    if let Some(exo_pool_url) = non_empty_env("EXO_POOL_DB_URL") {
        peers = load_pool_neon_peers_from_dsn(&exo_pool_url).await;
    }
    // Fallback to active healthy pool database if ExoBackup URL is unset or unreachable.
    if peers.is_empty() {
        if let Some(hp) = hint_pool {
            peers = load_pool_neon_peers_from_db(hp).await;
        }
    }
    // Cold-start fallback when neither EXO_POOL_DB_URL nor an active pool handle exists yet.
    if peers.is_empty() && hint_pool.is_none() {
        for key in ["DATABASE_URL_BACKUP", "DATABASE_URL"] {
            if let Some(dsn) = non_empty_env(key) {
                let found = load_pool_neon_peers_from_dsn(&dsn).await;
                if !found.is_empty() {
                    peers = found;
                    break;
                }
            }
        }
    }

    // Merge dynamically discovered env secrets that are not already represented by a pool row.
    for env_peer in env_neon_peer_candidates() {
        let already_present = peers.iter().any(|p| {
            p.label.eq_ignore_ascii_case(&env_peer.label)
                || (env_peer.cfg.api_key.is_some() && p.cfg.api_key == env_peer.cfg.api_key)
                || (env_peer.cfg.explicit_pooled_url.is_some()
                    && p.cfg.explicit_pooled_url == env_peer.cfg.explicit_pooled_url)
        });
        if !already_present {
            peers.push(env_peer);
        }
    }
    peers
}

async fn verify_sql_parity(pool: &PgPool) -> bool {
    sqlx::query_scalar::<_, bool>(
        "SELECT (to_regclass('public.user_profiles') IS NOT NULL AND to_regclass('public.works') IS NOT NULL AND to_regclass('public.adr_records') IS NOT NULL)",
    )
    .fetch_one(pool)
    .await
    .unwrap_or(false)
}

fn derive_jwks_url_from_base(base_url: &str) -> String {
    format!(
        "{}/.well-known/jwks.json",
        base_url.trim().trim_end_matches('/')
    )
}

fn derive_unpooled_url(pooled_url: &str) -> Option<String> {
    let mut parsed = url::Url::parse(pooled_url).ok()?;
    let host = parsed.host_str()?.to_string();
    if host.contains("-pooler.") {
        let next_host = host.replacen("-pooler.", ".", 1);
        let _ = parsed.set_host(Some(&next_host));
    }
    Some(parsed.to_string())
}

fn extract_host(url_str: &str) -> Option<String> {
    url::Url::parse(url_str)
        .ok()
        .and_then(|u| u.host_str().map(str::to_string))
}

async fn neon_get_json(
    http: &reqwest::Client,
    url: &str,
    api_key: &str,
) -> Result<(reqwest::StatusCode, serde_json::Value), String> {
    let resp = http
        .get(url)
        .bearer_auth(api_key)
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|e| format!("Neon API request error: {e}"))?;
    let status = resp.status();
    let json = resp
        .json::<serde_json::Value>()
        .await
        .unwrap_or(serde_json::Value::Null);
    Ok((status, json))
}

async fn resolve_neon_project_json(
    http: &reqwest::Client,
    cfg: &DualNeonNodeConfig,
    api_key: &str,
) -> Result<serde_json::Value, String> {
    if let Some(pid) = cfg.explicit_project_id.as_deref() {
        let url = format!("https://console.neon.tech/api/v2/projects/{pid}");
        let (st, json) = neon_get_json(http, &url, api_key).await?;
        if st.is_success() && json.get("project").is_some() {
            return Ok(json["project"].clone());
        }
    }

    let (mut st, mut list_json) =
        neon_get_json(http, "https://console.neon.tech/api/v2/projects", api_key).await?;
    if !st.is_success() && st.as_u16() == 400 {
        let (org_st, org_json) = neon_get_json(
            http,
            "https://console.neon.tech/api/v2/users/me/organizations",
            api_key,
        )
        .await?;
        if org_st.is_success() {
            if let Some(org_id) = org_json
                .get("organizations")
                .and_then(|v| v.as_array())
                .and_then(|arr| arr.first())
                .and_then(|o| o.get("id"))
                .and_then(|v| v.as_str())
            {
                let url = url::Url::parse_with_params(
                    "https://console.neon.tech/api/v2/projects",
                    &[("org_id", org_id)],
                )
                .map_err(|e| e.to_string())?;
                let next = neon_get_json(http, url.as_str(), api_key).await?;
                st = next.0;
                list_json = next.1;
            }
        }
    }

    if !st.is_success() {
        return Err(format!("Neon projects API HTTP {}", st.as_u16()));
    }

    let projects = list_json
        .get("projects")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let preferred = non_empty_env("NEON_PROJECT_NAME")
        .unwrap_or_else(|| "ExoNovel".to_string())
        .to_ascii_lowercase();

    let picked = projects
        .iter()
        .find(|p| {
            p.get("name")
                .and_then(|v| v.as_str())
                .is_some_and(|n| n.trim().eq_ignore_ascii_case(&preferred))
        })
    .or_else(|| projects.first())
    .cloned()
    .ok_or_else(|| "No Neon projects found for API key".to_string())?;

    if let Some(pid) = picked.get("id").and_then(|v| v.as_str()) {
        let detail_url = format!("https://console.neon.tech/api/v2/projects/{pid}");
        if let Ok((dst, djson)) = neon_get_json(http, &detail_url, api_key).await {
            if dst.is_success() && djson.get("project").is_some() {
                return Ok(djson["project"].clone());
            }
        }
    }
    Ok(picked)
}

#[derive(Default)]
struct ResolvedNeonBranchInfo {
    pooled_uri: Option<String>,
    unpooled_uri: Option<String>,
    endpoint_state: Option<String>,
    auth_base_url: Option<String>,
    auth_jwks_url: Option<String>,
}

async fn resolve_neon_branch_auth(
    http: &reqwest::Client,
    api_key: &str,
    project_id: &str,
    branch_id: &str,
) -> (Option<String>, Option<String>) {
    let auth_url = format!(
        "https://console.neon.tech/api/v2/projects/{project_id}/branches/{branch_id}/auth"
    );
    let Ok((st, json)) = neon_get_json(http, &auth_url, api_key).await else {
        return (None, None);
    };
    if !st.is_success() {
        return (None, None);
    }
    let base_url = json
        .get("base_url")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty());
    let jwks_url = json
        .get("jwks_url")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| base_url.as_deref().map(derive_jwks_url_from_base));
    (base_url, jwks_url)
}

async fn resolve_neon_branch_info(
    http: &reqwest::Client,
    cfg: &DualNeonNodeConfig,
    api_key: &str,
    project_id: &str,
    need_pooled: bool,
    need_unpooled: bool,
    need_auth: bool,
) -> ResolvedNeonBranchInfo {
    let branches_url = format!("https://console.neon.tech/api/v2/projects/{project_id}/branches");
    let endpoints_url = format!("https://console.neon.tech/api/v2/projects/{project_id}/endpoints");
    let (branches_res, endpoints_res) = tokio::join!(
        neon_get_json(http, &branches_url, api_key),
        neon_get_json(http, &endpoints_url, api_key),
    );

    let branches = branches_res
        .ok()
        .and_then(|(_, j)| j.get("branches").and_then(|v| v.as_array()).cloned())
        .unwrap_or_default();
    let target_branch = branches
        .iter()
        .find(|b| b.get("name").and_then(|v| v.as_str()) == Some(cfg.branch_name.as_str()))
        .or_else(|| {
            branches
                .iter()
                .find(|b| b.get("primary").and_then(|v| v.as_bool()) == Some(true))
        })
        .or_else(|| {
            branches
                .iter()
                .find(|b| b.get("default").and_then(|v| v.as_bool()) == Some(true))
        })
        .or_else(|| branches.first())
        .cloned();

    let Some(branch_id) = target_branch
        .as_ref()
        .and_then(|b| b.get("id").and_then(|v| v.as_str()))
        .map(str::to_string)
    else {
        return ResolvedNeonBranchInfo::default();
    };

    let endpoints = endpoints_res
        .ok()
        .and_then(|(_, j)| j.get("endpoints").and_then(|v| v.as_array()).cloned())
        .unwrap_or_default();
    let endpoint_state = endpoints
        .iter()
        .find(|e| e.get("branch_id").and_then(|v| v.as_str()) == Some(branch_id.as_str()))
        .or_else(|| endpoints.first())
        .and_then(|e| e.get("current_state").and_then(|v| v.as_str()))
        .map(str::to_string);

    let (auth_base_url, auth_jwks_url) = if need_auth {
        resolve_neon_branch_auth(http, api_key, project_id, &branch_id).await
    } else {
        (None, None)
    };

    if !need_pooled && !need_unpooled {
        return ResolvedNeonBranchInfo {
            pooled_uri: None,
            unpooled_uri: None,
            endpoint_state,
            auth_base_url,
            auth_jwks_url,
        };
    }

    let role_name = if let Some(over) = cfg.role_name_override.as_deref() {
        over.to_string()
    } else {
        let roles_url = format!(
            "https://console.neon.tech/api/v2/projects/{project_id}/branches/{branch_id}/roles"
        );
        let roles = neon_get_json(http, &roles_url, api_key)
            .await
            .ok()
            .and_then(|(_, j)| j.get("roles").and_then(|v| v.as_array()).cloned())
            .unwrap_or_default();
        let names: Vec<(String, bool)> = roles
            .iter()
            .filter_map(|r| {
                let n = r.get("name").and_then(|v| v.as_str())?.trim().to_string();
                let prot = r.get("protected").and_then(|v| v.as_bool()).unwrap_or(false);
                (!n.is_empty()).then_some((n, prot))
            })
            .collect();
        names
            .iter()
            .find(|(n, _)| n == "exonovel_owner")
            .or_else(|| names.iter().find(|(n, _)| n == "neondb_owner"))
            .or_else(|| names.iter().find(|(_, prot)| !*prot))
            .or_else(|| names.first())
            .map(|(n, _)| n.clone())
            .unwrap_or_else(|| "exonovel_owner".to_string())
    };

    let mut pooled_uri = None;
    if need_pooled {
        if let Ok(u) = url::Url::parse_with_params(
            &format!("https://console.neon.tech/api/v2/projects/{project_id}/connection_uri"),
            &[
                ("branch_id", branch_id.as_str()),
                ("database_name", cfg.database_name.as_str()),
                ("role_name", role_name.as_str()),
                ("pooled", "true"),
            ],
        ) {
            if let Ok((st, json)) = neon_get_json(http, u.as_str(), api_key).await {
                if st.is_success() {
                    pooled_uri = json
                        .get("uri")
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty());
                }
            }
        }
    }

    let mut unpooled_uri = None;
    if need_unpooled {
        if let Ok(u) = url::Url::parse_with_params(
            &format!("https://console.neon.tech/api/v2/projects/{project_id}/connection_uri"),
            &[
                ("branch_id", branch_id.as_str()),
                ("database_name", cfg.database_name.as_str()),
                ("role_name", role_name.as_str()),
                ("pooled", "false"),
            ],
        ) {
            if let Ok((st, json)) = neon_get_json(http, u.as_str(), api_key).await {
                if st.is_success() {
                    unpooled_uri = json
                        .get("uri")
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty());
                }
            }
        }
    }

    ResolvedNeonBranchInfo {
        pooled_uri,
        unpooled_uri,
        endpoint_state,
        auth_base_url,
        auth_jwks_url,
    }
}

#[derive(Clone)]
struct DualNeonNodeRuntime {
    pooled_url: Option<String>,
    unpooled_url: Option<String>,
    auth_base_url: Option<String>,
    auth_jwks_url: Option<String>,
    pooled_pool: Option<PgPool>,
    status: NeonNodeTelemetry,
}

impl DualNeonNodeRuntime {
    fn new(role: NeonNodeRole, configured: bool, cu_cap: f64, transfer_cap: f64) -> Self {
        Self {
            pooled_url: None,
            unpooled_url: None,
            auth_base_url: None,
            auth_jwks_url: None,
            pooled_pool: None,
            status: NeonNodeTelemetry::empty(role, configured, cu_cap, transfer_cap),
        }
    }
}

struct DualNeonState {
    primary: DualNeonNodeRuntime,
    backup: DualNeonNodeRuntime,
    active_peer_id: Option<String>,
    active_peer_cfg: Option<DualNeonNodeConfig>,
    decision: DualNeonRoutingDecision,
    last_checked: Option<Instant>,
    last_rebalance_check: Option<Instant>,
    last_primary_meta_probe: Option<Instant>,
}

struct DualNeonRouterInner {
    http: reqwest::Client,
    state: RwLock<DualNeonState>,
    refresh_lock: Mutex<()>,
    invalidated: AtomicBool,
    read_rr: AtomicUsize,
    writer_switch_notify: Arc<Notify>,
}

#[derive(Clone)]
pub struct DualNeonRouter {
    inner: Arc<DualNeonRouterInner>,
}

impl DualNeonRouter {
    pub async fn connect_and_start() -> Option<Self> {
        let primary_cfg = load_node_config(NeonNodeRole::Primary);
        let backup_cfg = load_node_config(NeonNodeRole::Backup);
        let pool_db_configured = non_empty_env("EXO_POOL_DB_URL").is_some();
        let any_env_peer = !env_neon_peer_candidates().is_empty();
        let backup_configured = backup_cfg.configured || pool_db_configured || any_env_peer;
        if !primary_cfg.configured && !backup_configured {
            return None;
        }

        let cu_cap = configured_cu_cap_hours();
        let transfer_cap = configured_transfer_cap_gb();
        let initial_primary = NeonNodeTelemetry::empty(
            NeonNodeRole::Primary,
            primary_cfg.configured,
            cu_cap,
            transfer_cap,
        );
        let initial_backup = NeonNodeTelemetry::empty(
            NeonNodeRole::Backup,
            backup_configured,
            cu_cap,
            transfer_cap,
        );
        let initial_writer = if backup_configured {
            NeonNodeRole::Backup
        } else {
            NeonNodeRole::Primary
        };
        let initial_decision = select_dual_neon_routing(
            &initial_primary,
            &initial_backup,
            initial_writer,
            1.0,
            configured_read_strategy(),
            configured_pin_override(),
        );

        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        let router = Self {
            inner: Arc::new(DualNeonRouterInner {
                http,
                state: RwLock::new(DualNeonState {
                    primary: DualNeonNodeRuntime::new(
                        NeonNodeRole::Primary,
                        primary_cfg.configured,
                        cu_cap,
                        transfer_cap,
                    ),
                    backup: DualNeonNodeRuntime::new(
                        NeonNodeRole::Backup,
                        backup_configured,
                        cu_cap,
                        transfer_cap,
                    ),
                    active_peer_id: None,
                    active_peer_cfg: None,
                    decision: initial_decision,
                    last_checked: None,
                    last_rebalance_check: None,
                    last_primary_meta_probe: None,
                }),
                refresh_lock: Mutex::new(()),
                invalidated: AtomicBool::new(false),
                read_rr: AtomicUsize::new(0),
                writer_switch_notify: Arc::new(Notify::new()),
            }),
        };

        router.refresh(true).await;
        router.spawn_monitor();
        Some(router)
    }

    fn spawn_monitor(&self) {
        // Strictly event-driven: DualNeonRouter refreshes on boot, cache-stale real requests,
        // and reactively inside report_db_error() on quota/network failures — never on a polling timer.
    }

    pub fn writer_switch_notify(&self) -> Arc<Notify> {
        self.inner.writer_switch_notify.clone()
    }

    pub fn report_db_error(&self, err_msg: &str) {
        if is_neon_failover_error_msg(err_msg) {
            self.inner.invalidated.store(true, Ordering::Release);
            let router = self.clone();
            tokio::spawn(async move {
                router.refresh(true).await;
            });
        }
    }

    async fn evaluate_node_metadata(
        &self,
        role: NeonNodeRole,
        existing_pooled_url: Option<String>,
        existing_unpooled_url: Option<String>,
        existing_auth_base_url: Option<String>,
        existing_auth_jwks_url: Option<String>,
        existing_pool: Option<PgPool>,
    ) -> (DualNeonNodeRuntime, bool, bool, bool) {
        self.evaluate_node_metadata_for_cfg(
            load_node_config(role),
            existing_pooled_url,
            existing_unpooled_url,
            existing_auth_base_url,
            existing_auth_jwks_url,
            existing_pool,
        )
        .await
    }

    async fn evaluate_node_metadata_for_cfg(
        &self,
        cfg: DualNeonNodeConfig,
        existing_pooled_url: Option<String>,
        existing_unpooled_url: Option<String>,
        existing_auth_base_url: Option<String>,
        existing_auth_jwks_url: Option<String>,
        existing_pool: Option<PgPool>,
    ) -> (DualNeonNodeRuntime, bool, bool, bool) {
        let role = cfg.role;
        let cu_cap = configured_cu_cap_hours();
        let transfer_cap = configured_transfer_cap_gb();
        let mut rt = DualNeonNodeRuntime::new(role, cfg.configured, cu_cap, transfer_cap);
        rt.pooled_url = existing_pooled_url.or_else(|| cfg.explicit_pooled_url.clone());
        rt.unpooled_url = existing_unpooled_url.or_else(|| cfg.explicit_unpooled_url.clone());
        rt.auth_base_url = existing_auth_base_url.or_else(|| cfg.explicit_auth_base_url.clone());
        rt.auth_jwks_url = existing_auth_jwks_url.or_else(|| cfg.explicit_auth_jwks_url.clone());
        rt.pooled_pool = existing_pool;

        let api_configured = cfg.api_key.is_some();
        if !cfg.configured {
            return (rt, false, true, false);
        }

        let mut project_id = cfg.explicit_project_id.clone();
        let mut endpoint_state: Option<String> = None;
        let mut metadata_verified = !api_configured;

        if let Some(api_key) = cfg.api_key.as_deref() {
            match resolve_neon_project_json(&self.inner.http, &cfg, api_key).await {
                Ok(proj) => {
                    metadata_verified = true;
                    if let Some(id) = proj.get("id").and_then(|v| v.as_str()) {
                        project_id = Some(id.to_string());
                    }
                    let usage = parse_neon_usage(&proj, cu_cap, transfer_cap);
                    rt.status.compute_hours_used = usage.compute_hours_used;
                    rt.status.compute_hours_cap = usage.compute_hours_cap;
                    rt.status.compute_usage_ratio = usage.compute_usage_ratio;
                    rt.status.data_transfer_gb_used = usage.data_transfer_gb_used;
                    rt.status.data_transfer_gb_cap = usage.data_transfer_gb_cap;
                    rt.status.data_transfer_usage_ratio = usage.data_transfer_usage_ratio;
                }
                Err(err) => {
                    rt.status.last_error = Some(err);
                }
            }

            let quota_or_lock_err = rt
                .status
                .last_error
                .as_deref()
                .is_some_and(is_api_quota_or_suspension_msg);
            if !quota_or_lock_err {
                if let Some(pid) = project_id.as_deref() {
                    let need_pooled = rt.pooled_url.is_none();
                    let need_unpooled = rt.unpooled_url.is_none();
                    let need_auth = rt.auth_base_url.is_none() || rt.auth_jwks_url.is_none();
                    let branch_info = resolve_neon_branch_info(
                        &self.inner.http,
                        &cfg,
                        api_key,
                        pid,
                        need_pooled,
                        need_unpooled,
                        need_auth,
                    )
                    .await;
                    if rt.pooled_url.is_none() {
                        rt.pooled_url = branch_info.pooled_uri;
                    }
                    if rt.unpooled_url.is_none() {
                        rt.unpooled_url = branch_info.unpooled_uri;
                    }
                    if rt.auth_base_url.is_none() {
                        rt.auth_base_url = branch_info.auth_base_url;
                    }
                    if rt.auth_jwks_url.is_none() {
                        rt.auth_jwks_url = branch_info.auth_jwks_url;
                    }
                    endpoint_state = branch_info.endpoint_state;
                }
            }
        }

        if rt.auth_jwks_url.is_none() {
            if let Some(base) = rt.auth_base_url.as_deref() {
                rt.auth_jwks_url = Some(derive_jwks_url_from_base(base));
            }
        }

        if rt.pooled_url.is_none() {
            rt.pooled_url = rt.unpooled_url.clone();
        }
        if rt.unpooled_url.is_none() {
            if let Some(p) = rt.pooled_url.as_deref() {
                rt.unpooled_url = derive_unpooled_url(p);
            }
        }

        rt.status.host = rt
            .unpooled_url
            .as_deref()
            .or(rt.pooled_url.as_deref())
            .and_then(extract_host);
        rt.status.auth_url = rt.auth_base_url.clone();
        rt.status.endpoint_state = endpoint_state.clone();

        let quota_or_lock_err = api_configured
            && rt
                .status
                .last_error
                .as_deref()
                .is_some_and(is_api_quota_or_suspension_msg);

        let over_quota = api_configured
            && (rt.status.compute_usage_ratio >= 1.0 || rt.status.data_transfer_usage_ratio >= 1.0);
        if over_quota && rt.status.last_error.is_none() {
            rt.status.last_error = Some(if rt.status.data_transfer_usage_ratio >= 1.0 {
                format!(
                    "Data transfer quota exceeded ({:.2} / {:.1} GB)",
                    rt.status.data_transfer_gb_used, rt.status.data_transfer_gb_cap
                )
            } else {
                format!(
                    "Compute quota exceeded ({:.2} / {:.1} CU-hrs)",
                    rt.status.compute_hours_used, rt.status.compute_hours_cap
                )
            });
        }

        rt.status.within_budget = !quota_or_lock_err && !over_quota;

        let suspended_by_api = quota_or_lock_err
            || over_quota
            || matches!(
                endpoint_state.as_deref(),
                Some("disabled" | "broken" | "suspended")
            );
        rt.status.reachable =
            (rt.pooled_url.is_some() || rt.unpooled_url.is_some()) && !suspended_by_api;

        (rt, api_configured, metadata_verified, suspended_by_api)
    }

    async fn probe_node_sql(rt: &mut DualNeonNodeRuntime, suspended_by_api: bool) -> bool {
        if !rt.status.configured || suspended_by_api {
            rt.status.reachable = false;
            return false;
        }
        let Some(probe_url) = rt
            .pooled_url
            .as_deref()
            .or(rt.unpooled_url.as_deref())
            .map(str::to_string)
        else {
            rt.status.reachable = false;
            return false;
        };

        let pool_opt = if let Some(p) = rt.pooled_pool.clone() {
            Some(p)
        } else {
            PgPoolOptions::new()
                .max_connections(10)
                .min_connections(0)
                .idle_timeout(Some(Duration::from_secs(30)))
                .acquire_timeout(Duration::from_secs(5))
                .connect_lazy(&probe_url)
                .ok()
        };

        if let Some(pool) = pool_opt {
            match sqlx::query("SELECT 1").execute(&pool).await {
                Ok(_) => {
                    rt.status.reachable = true;
                    rt.pooled_pool = Some(pool);
                    true
                }
                Err(err) => {
                    rt.status.reachable = false;
                    rt.status.last_error = Some(err.to_string());
                    false
                }
            }
        } else {
            rt.status.reachable = false;
            false
        }
    }

    pub async fn refresh(&self, force: bool) {
        if !force && !self.inner.invalidated.load(Ordering::Acquire) {
            let guard = self.inner.state.read().await;
            if guard
                .last_checked
                .is_some_and(|t| t.elapsed() < Duration::from_secs(900))
            {
                return;
            }
        }

        let _lock = self.inner.refresh_lock.lock().await;
        if !force && !self.inner.invalidated.swap(false, Ordering::AcqRel) {
            let guard = self.inner.state.read().await;
            if guard
                .last_checked
                .is_some_and(|t| t.elapsed() < Duration::from_secs(900))
            {
                return;
            }
        } else {
            self.inner.invalidated.store(false, Ordering::Release);
        }

        let (
            has_initialized,
            prev_writer,
            prev_primary,
            p_last_meta_probe,
            p_pooled,
            p_unpooled,
            p_auth_base,
            p_auth_jwks,
            p_pool,
            b_pooled,
            b_unpooled,
            b_auth_base,
            b_auth_jwks,
            b_pool,
            prev_active_peer_id,
            prev_active_peer_cfg,
            prev_last_rebalance,
        ) = {
            let guard = self.inner.state.read().await;
            (
                guard.last_checked.is_some(),
                guard.decision.active_writer,
                guard.primary.clone(),
                guard.last_primary_meta_probe,
                guard.primary.pooled_url.clone(),
                guard.primary.unpooled_url.clone(),
                guard.primary.auth_base_url.clone(),
                guard.primary.auth_jwks_url.clone(),
                guard.primary.pooled_pool.clone(),
                guard.backup.pooled_url.clone(),
                guard.backup.unpooled_url.clone(),
                guard.backup.auth_base_url.clone(),
                guard.backup.auth_jwks_url.clone(),
                guard.backup.pooled_pool.clone(),
                guard.active_peer_id.clone(),
                guard.active_peer_cfg.clone(),
                guard.last_rebalance_check,
            )
        };

        let read_strategy = configured_read_strategy();
        let pin_override = configured_pin_override();
        let primary_cfg = load_node_config(NeonNodeRole::Primary);
        let rebalance_interval = configured_rebalance_interval();
        let hysteresis = configured_rebalance_hysteresis();

        let rebalance_due = !has_initialized
            || force
            || prev_active_peer_cfg.is_none()
            || prev_last_rebalance.map_or(true, |t| t.elapsed() >= rebalance_interval);

        let (
            next_primary,
            next_backup,
            next_active_peer_id,
            next_active_peer_cfg,
            next_rebalance_check,
            routing_base_writer,
            next_primary_meta_probe,
            selection_reason,
        ) = if matches!(pin_override, Some(NeonNodeRole::Primary)) {
            let (
                (mut next_primary, p_api_cfg, p_meta_ok, p_suspended),
                (mut next_backup, _b_api_cfg, b_meta_ok, b_suspended),
            ) = tokio::join!(
                self.evaluate_node_metadata(
                    NeonNodeRole::Primary,
                    p_pooled,
                    p_unpooled,
                    p_auth_base,
                    p_auth_jwks,
                    p_pool,
                ),
                self.evaluate_node_metadata(
                    NeonNodeRole::Backup,
                    b_pooled,
                    b_unpooled,
                    b_auth_base,
                    b_auth_jwks,
                    b_pool,
                ),
            );
            let p_ok = if next_primary.status.configured && !p_suspended {
                Self::probe_node_sql(&mut next_primary, p_suspended).await
            } else {
                false
            };
            if !p_ok && next_backup.status.configured && !b_suspended {
                Self::probe_node_sql(&mut next_backup, b_suspended).await;
            }
            let base_writer = select_boot_base_writer(
                has_initialized,
                prev_writer,
                &next_primary.status,
                p_api_cfg,
                p_meta_ok,
                &next_backup.status,
                b_meta_ok,
            );
            (
                next_primary,
                next_backup,
                prev_active_peer_id.clone(),
                prev_active_peer_cfg.clone(),
                prev_last_rebalance,
                base_writer,
                Some(Instant::now()),
                "pinned primary".to_string(),
            )
        } else {
            // Fast sticky path: stay pinned to the healthy active writer between 4h rebalance windows.
            let mut sticky_kept: Option<(DualNeonNodeRuntime, String, DualNeonNodeConfig)> = None;
            if !rebalance_due {
                if let (Some(ref sticky_id), Some(ref sticky_cfg)) =
                    (&prev_active_peer_id, &prev_active_peer_cfg)
                {
                    let (mut s_rt, _s_api, _s_meta, s_suspended) = self
                        .evaluate_node_metadata_for_cfg(
                            sticky_cfg.clone(),
                            b_pooled.clone(),
                            b_unpooled.clone(),
                            b_auth_base.clone(),
                            b_auth_jwks.clone(),
                            b_pool.clone(),
                        )
                        .await;
                    if !s_suspended && s_rt.status.is_eligible() {
                        if force || !has_initialized {
                            if Self::probe_node_sql(&mut s_rt, s_suspended).await {
                                sticky_kept = Some((s_rt, sticky_id.clone(), sticky_cfg.clone()));
                            }
                        } else {
                            // Control-plane metadata confirms the sticky writer is within budget;
                            // skip synthetic SELECT 1 pings so idle Neon computes scale to zero.
                            s_rt.status.reachable = true;
                            sticky_kept = Some((s_rt, sticky_id.clone(), sticky_cfg.clone()));
                        }
                    }
                }
            }

            let (chosen_backup, chosen_id, chosen_cfg, next_reb_ts, sel_reason) =
                if let Some((s_rt, s_id, s_cfg)) = sticky_kept {
                    (
                        s_rt,
                        Some(s_id),
                        Some(s_cfg),
                        prev_last_rebalance,
                        "sticky writer healthy".to_string(),
                    )
                } else {
                    // Full dynamic discovery + least-consumed selection + parity gate.
                    let all_peers = discover_neon_peers(b_pool.as_ref()).await;
                    let mut eligible: Vec<(PoolNeonPeer, DualNeonNodeRuntime, bool, f64)> =
                        Vec::new();
                    let mut fallback_diag: Option<(PoolNeonPeer, DualNeonNodeRuntime)> = None;

                    for peer in all_peers {
                        if !peer.parity_allowed {
                            eprintln!(
                                "[DualNeon] Skipping peer {} from writer promotion: data parity/backfill not complete",
                                peer.label
                            );
                            continue;
                        }
                        let reuse_cache =
                            prev_active_peer_id.as_deref() == Some(peer.label.as_str());
                        let (rt, _api_cfg, _meta_ok, suspended) = self
                            .evaluate_node_metadata_for_cfg(
                                peer.cfg.clone(),
                                if reuse_cache { b_pooled.clone() } else { None },
                                if reuse_cache { b_unpooled.clone() } else { None },
                                if reuse_cache { b_auth_base.clone() } else { None },
                                if reuse_cache { b_auth_jwks.clone() } else { None },
                                if reuse_cache { b_pool.clone() } else { None },
                            )
                            .await;
                        let score = headroom_score(&rt.status);
                        if fallback_diag.is_none() {
                            fallback_diag = Some((peer.clone(), rt.clone()));
                        }
                        if !suspended
                            && rt.status.is_eligible()
                            && (rt.pooled_url.is_some() || rt.unpooled_url.is_some())
                        {
                            eligible.push((peer, rt, suspended, score));
                        }
                    }

                    // Rank highest headroom (least consumed) first, tie-break by priority then label.
                    eligible.sort_by(|a, b| {
                        b.3.total_cmp(&a.3)
                            .then_with(|| a.0.priority.cmp(&b.0.priority))
                            .then_with(|| a.0.label.cmp(&b.0.label))
                    });

                    // Scheduled rebalance hysteresis: retain current healthy writer unless another
                    // peer beats its remaining headroom by at least EXO_REBALANCE_HYSTERESIS (default 10%).
                    let is_scheduled_rebalance = has_initialized && !force;
                    let mut retained_by_hysteresis = false;
                    if is_scheduled_rebalance {
                        if let Some(ref cur_id) = prev_active_peer_id {
                            if let Some(cur_idx) =
                                eligible.iter().position(|(p, _, _, _)| &p.label == cur_id)
                            {
                                if cur_idx > 0 && eligible[0].3 < eligible[cur_idx].3 + hysteresis {
                                    let current = eligible.remove(cur_idx);
                                    eligible.insert(0, current);
                                    retained_by_hysteresis = true;
                                }
                            }
                        }
                    }

                    let mut promoted: Option<(PoolNeonPeer, DualNeonNodeRuntime, f64)> = None;
                    for (peer, mut rt, suspended, score) in eligible {
                        if !Self::probe_node_sql(&mut rt, suspended).await {
                            continue;
                        }
                        let parity_ok = match rt.pooled_pool.as_ref() {
                            Some(pool) => verify_sql_parity(pool).await,
                            None => false,
                        };
                        if !parity_ok {
                            eprintln!(
                                "[DualNeon] Skipping peer {}: required schema tables missing (data parity gate)",
                                peer.label
                            );
                            continue;
                        }
                        promoted = Some((peer, rt, score));
                        break;
                    }

                    if let Some((peer, rt, score)) = promoted {
                        let reason = if retained_by_hysteresis {
                            format!(
                                "hysteresis retained {} ({:.1}% headroom, delta < {:.0}%)",
                                peer.label,
                                score * 100.0,
                                hysteresis * 100.0
                            )
                        } else if !has_initialized {
                            format!(
                                "initial least-consumed {} ({:.1}% headroom)",
                                peer.label,
                                score * 100.0
                            )
                        } else if is_scheduled_rebalance {
                            format!(
                                "least-consumed rebalance {} ({:.1}% headroom)",
                                peer.label,
                                score * 100.0
                            )
                        } else {
                            format!(
                                "failover least-consumed {} ({:.1}% headroom)",
                                peer.label,
                                score * 100.0
                            )
                        };
                        (
                            rt,
                            Some(peer.label),
                            Some(peer.cfg),
                            Some(Instant::now()),
                            reason,
                        )
                    } else if let Some((peer, rt)) = fallback_diag {
                        (
                            rt,
                            Some(peer.label),
                            Some(peer.cfg),
                            Some(Instant::now()),
                            "no healthy parity-verified peer available".to_string(),
                        )
                    } else {
                        (
                            DualNeonNodeRuntime::new(
                                NeonNodeRole::Backup,
                                false,
                                configured_cu_cap_hours(),
                                configured_transfer_cap_gb(),
                            ),
                            None,
                            None,
                            Some(Instant::now()),
                            "no Neon peers discovered".to_string(),
                        )
                    }
                };

            let (next_primary, meta_probe_ts) = if chosen_backup.status.is_eligible() {
                if primary_cfg.configured
                    && p_last_meta_probe
                        .map_or(true, |t| t.elapsed() >= Duration::from_secs(1800))
                {
                    let (p_rt, _, _, _) = self
                        .evaluate_node_metadata(
                            NeonNodeRole::Primary,
                            p_pooled,
                            p_unpooled,
                            p_auth_base,
                            p_auth_jwks,
                            p_pool,
                        )
                        .await;
                    (p_rt, Some(Instant::now()))
                } else if primary_cfg.configured {
                    (prev_primary, p_last_meta_probe)
                } else {
                    (
                        DualNeonNodeRuntime::new(
                            NeonNodeRole::Primary,
                            false,
                            configured_cu_cap_hours(),
                            configured_transfer_cap_gb(),
                        ),
                        p_last_meta_probe,
                    )
                }
            } else {
                let (mut p_rt, _p_api_cfg, _p_meta_ok, p_suspended) = self
                    .evaluate_node_metadata(
                        NeonNodeRole::Primary,
                        p_pooled,
                        p_unpooled,
                        p_auth_base,
                        p_auth_jwks,
                        p_pool,
                    )
                    .await;
                if p_rt.status.configured && !p_suspended {
                    if Self::probe_node_sql(&mut p_rt, p_suspended).await {
                        let parity_ok = match p_rt.pooled_pool.as_ref() {
                            Some(pool) => verify_sql_parity(pool).await,
                            None => false,
                        };
                        if !parity_ok {
                            p_rt.status.reachable = false;
                        }
                    }
                }
                (p_rt, Some(Instant::now()))
            };

            let base_writer = if chosen_backup.status.is_eligible() {
                NeonNodeRole::Backup
            } else if next_primary.status.is_eligible() {
                NeonNodeRole::Primary
            } else {
                NeonNodeRole::Backup
            };

            (
                next_primary,
                chosen_backup,
                chosen_id,
                chosen_cfg,
                next_reb_ts,
                base_writer,
                meta_probe_ts,
                sel_reason,
            )
        };

        let mut decision = select_dual_neon_routing(
            &next_primary.status,
            &next_backup.status,
            routing_base_writer,
            1.0,
            read_strategy,
            pin_override,
        );
        if !selection_reason.is_empty() {
            decision.reason = format!("{} | {}", selection_reason, decision.reason);
        }

        let writer_switched = prev_writer != decision.active_writer;
        let next_writer = decision.active_writer;
        let reason_copy = decision.reason.clone();
        let backup_unpooled_for_guard = next_backup.unpooled_url.clone();

        let next_peer_log = next_active_peer_id
            .as_deref()
            .unwrap_or("backup")
            .to_string();
        let source_switched = prev_active_peer_id != next_active_peer_id;

        {
            let mut guard = self.inner.state.write().await;
            guard.primary = next_primary;
            guard.backup = next_backup;
            guard.active_peer_id = next_active_peer_id;
            guard.active_peer_cfg = next_active_peer_cfg;
            guard.last_rebalance_check = next_rebalance_check;
            guard.decision = decision;
            guard.last_checked = Some(Instant::now());
            guard.last_primary_meta_probe = next_primary_meta_probe;
        }

        if writer_switched
            || source_switched
            || (!has_initialized && next_writer == NeonNodeRole::Backup)
        {
            eprintln!(
                "[DualNeon] {} {} ({}): {}",
                if writer_switched {
                    format!(
                        "Switching active database writer {} ->",
                        prev_writer.as_str()
                    )
                } else {
                    "Active database writer".to_string()
                },
                next_writer.as_str(),
                next_peer_log,
                reason_copy
            );
            if writer_switched || source_switched {
                self.inner.writer_switch_notify.notify_waiters();
            }
            if next_writer == NeonNodeRole::Backup {
                if let Some(unpooled) = backup_unpooled_for_guard {
                    tokio::spawn(async move {
                        disable_standby_subscriptions_best_effort(&unpooled).await;
                    });
                }
            }
        }
    }

    async fn get_or_init_node_pool(&self, role: NeonNodeRole) -> Option<PgPool> {
        {
            let guard = self.inner.state.read().await;
            let node = match role {
                NeonNodeRole::Primary => &guard.primary,
                NeonNodeRole::Backup => &guard.backup,
            };
            if let Some(pool) = &node.pooled_pool {
                return Some(pool.clone());
            }
        }

        let mut guard = self.inner.state.write().await;
        let node = match role {
            NeonNodeRole::Primary => &mut guard.primary,
            NeonNodeRole::Backup => &mut guard.backup,
        };
        if let Some(pool) = &node.pooled_pool {
            return Some(pool.clone());
        }
        let url = node
            .pooled_url
            .as_deref()
            .or(node.unpooled_url.as_deref())?;
        let pool = PgPoolOptions::new()
            .max_connections(10)
            .min_connections(0)
            .idle_timeout(Some(Duration::from_secs(30)))
            .acquire_timeout(Duration::from_secs(8))
            .connect_lazy(url)
            .ok()?;
        node.pooled_pool = Some(pool.clone());
        Some(pool)
    }

    /// Runs stale 15-minute router refreshes in the background once initialized
    /// so incoming HTTP requests (/api/health, /api/auth-config) never stall.
    async fn ensure_initialized_or_refresh_bg(&self) {
        let (initialized, stale) = {
            let guard = self.inner.state.read().await;
            let init = guard.last_checked.is_some();
            let is_stale = self.inner.invalidated.load(Ordering::Acquire)
                || guard
                    .last_checked
                    .map_or(true, |t| t.elapsed() >= Duration::from_secs(900));
            (init, is_stale)
        };
        if !initialized {
            self.refresh(false).await;
            return;
        }
        if stale {
            let router = self.clone();
            tokio::spawn(async move {
                router.refresh(false).await;
            });
        }
    }

    pub async fn writer_pool(&self) -> Option<PgPool> {
        self.ensure_initialized_or_refresh_bg().await;
        let writer = {
            let guard = self.inner.state.read().await;
            guard.decision.active_writer
        };
        self.get_or_init_node_pool(writer).await
    }

    pub async fn reader_pool(&self) -> Option<PgPool> {
        self.ensure_initialized_or_refresh_bg().await;
        let picked = {
            let guard = self.inner.state.read().await;
            let nodes = &guard.decision.read_nodes;
            if nodes.is_empty() {
                guard.decision.active_writer
            } else {
                let idx = self.inner.read_rr.fetch_add(1, Ordering::Relaxed) % nodes.len();
                nodes[idx]
            }
        };
        match self.get_or_init_node_pool(picked).await {
            Some(p) => Some(p),
            None => self.writer_pool().await,
        }
    }

    pub async fn active_unpooled_url(&self) -> Option<String> {
        self.refresh(false).await;
        let guard = self.inner.state.read().await;
        let node = match guard.decision.active_writer {
            NeonNodeRole::Primary => &guard.primary,
            NeonNodeRole::Backup => &guard.backup,
        };
        node.unpooled_url.clone().or_else(|| node.pooled_url.clone())
    }

    pub async fn active_migration_pool(&self) -> Option<PgPool> {
        let url = self.active_unpooled_url().await?;
        PgPoolOptions::new()
            .max_connections(4)
            .connect(&url)
            .await
            .ok()
    }

    fn node_auth_pair(node: &DualNeonNodeRuntime) -> Option<(String, String)> {
        let base = node.auth_base_url.as_deref()?.trim().trim_end_matches('/');
        if base.is_empty() {
            return None;
        }
        let jwks = node
            .auth_jwks_url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| derive_jwks_url_from_base(base));
        Some((base.to_string(), jwks))
    }

    pub async fn active_auth_endpoints(&self) -> Option<(String, String)> {
        self.ensure_initialized_or_refresh_bg().await;
        let guard = self.inner.state.read().await;
        let active = match guard.decision.active_writer {
            NeonNodeRole::Primary => &guard.primary,
            NeonNodeRole::Backup => &guard.backup,
        };
        Self::node_auth_pair(active).or_else(|| {
            let fallback = match guard.decision.active_writer {
                NeonNodeRole::Primary => &guard.backup,
                NeonNodeRole::Backup => &guard.primary,
            };
            Self::node_auth_pair(fallback)
        })
    }

    pub async fn auth_verification_candidates(&self) -> Vec<(String, String, bool)> {
        self.refresh(false).await;
        let guard = self.inner.state.read().await;
        build_auth_verification_candidates(
            guard.decision.active_writer,
            Self::node_auth_pair(&guard.primary),
            &guard.primary.status,
            Self::node_auth_pair(&guard.backup),
            &guard.backup.status,
        )
    }

    pub async fn snapshot(&self) -> DualNeonSnapshot {
        let guard = self.inner.state.read().await;
        DualNeonSnapshot {
            active_writer: guard.decision.active_writer,
            read_strategy: guard.decision.read_strategy,
            read_nodes: guard.decision.read_nodes.clone(),
            watermark_ratio: guard.decision.watermark_ratio,
            failed_over: guard.decision.failed_over,
            reason: guard.decision.reason.clone(),
            primary: guard.primary.status.clone(),
            backup: guard.backup.status.clone(),
        }
    }
}

fn build_auth_verification_candidates(
    active_writer: NeonNodeRole,
    primary_pair: Option<(String, String)>,
    primary_status: &NeonNodeTelemetry,
    backup_pair: Option<(String, String)>,
    backup_status: &NeonNodeTelemetry,
) -> Vec<(String, String, bool)> {
    let mut out: Vec<(String, String, bool)> = Vec::new();
    let push_unique = |list: &mut Vec<(String, String, bool)>,
                       pair: Option<(String, String)>,
                       allow_fetch: bool| {
        let Some((base, jwks)) = pair else {
            return;
        };
        if !list.iter().any(|(b, j, _)| b == &base && j == &jwks) {
            list.push((base, jwks, allow_fetch));
        }
    };

    match active_writer {
        NeonNodeRole::Primary => {
            push_unique(&mut out, primary_pair, true);
            let standby_fetch =
                backup_status.configured && backup_status.reachable && backup_status.within_budget;
            push_unique(&mut out, backup_pair, standby_fetch);
        }
        NeonNodeRole::Backup => {
            push_unique(&mut out, backup_pair, true);
            let standby_fetch = primary_status.configured
                && primary_status.reachable
                && primary_status.within_budget;
            push_unique(&mut out, primary_pair, standby_fetch);
        }
    }
    out
}

async fn disable_standby_subscriptions_best_effort(unpooled_url: &str) {
    let Ok(pool) = PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(6))
        .connect(unpooled_url)
        .await
    else {
        return;
    };
    if let Ok(names) = sqlx::query_scalar::<_, String>(
        "SELECT subname FROM pg_subscription WHERE subenabled = TRUE",
    )
    .fetch_all(&pool)
    .await
    {
        for name in names {
            let escaped = name.replace('"', "\"\"");
            let sql = format!("ALTER SUBSCRIPTION \"{escaped}\" DISABLE");
            let _ = sqlx::query(&sql).execute(&pool).await;
        }
    }
    pool.close().await;
}

/// Opens a SQLx transaction with transaction-local `app.current_did_peer` and `app.current_persona_did`
/// (`set_config(..., true)`), safe under PgBouncer transaction pooling (ADR 002-006).
pub async fn begin_tenant_tx<'a>(
    pool: &PgPool,
    did_peer: &str,
    persona_did: &str,
) -> Result<sqlx::Transaction<'a, sqlx::Postgres>, String> {
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    sqlx::query(
        "SELECT set_config('app.current_did_peer', $1, true), set_config('app.current_persona_did', $2, true)",
    )
    .bind(did_peer.trim())
    .bind(persona_did.trim())
    .execute(&mut *tx)
    .await
    .map_err(|e| format!("Failed to set tenant RLS context: {e}"))?;
    Ok(tx)
}

pub async fn with_tenant_tx<F, T>(
    pool: &PgPool,
    did_peer: &str,
    persona_did: &str,
    f: F,
) -> Result<T, String>
where
    F: for<'c> FnOnce(
        &'c mut sqlx::PgConnection,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<T, String>> + Send + 'c>>,
{
    let mut tx = begin_tenant_tx(pool, did_peer, persona_did).await?;
    let result = f(&mut *tx).await;
    match result {
        Ok(val) => {
            tx.commit().await.map_err(|e| e.to_string())?;
            Ok(val)
        }
        Err(err) => {
            let _ = tx.rollback().await;
            Err(err)
        }
    }
}

pub fn is_credential_only_provider(primary_provider: &str, linked_providers: &[String]) -> bool {
    let primary_clean = primary_provider.trim().to_ascii_lowercase();
    if linked_providers.iter().any(|p| {
        let lp = p.trim().to_ascii_lowercase();
        !lp.is_empty() && lp != "credential"
    }) {
        return false;
    }
    if !linked_providers.is_empty() {
        return linked_providers
            .iter()
            .any(|p| p.trim().eq_ignore_ascii_case("credential"));
    }
    primary_clean == "credential"
}

pub async fn compute_email_editable(
    pool: &PgPool,
    auth_user_id: &str,
    primary_provider: &str,
) -> bool {
    let linked: Vec<String> = sqlx::query_scalar(
        r#"
        SELECT COALESCE("providerId", '')
        FROM neon_auth.account
        WHERE "userId"::text = $1
        "#,
    )
    .bind(auth_user_id)
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    is_credential_only_provider(primary_provider, &linked)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EmailUpdateError {
    SsoImmutable(String),
    Invalid(String),
    Duplicate(String),
    NotFound,
    Db(String),
}

pub async fn ensure_schema(pool: &PgPool) -> Result<(), sqlx::Error> {
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS user_identities (
            id SERIAL PRIMARY KEY,
            did_peer TEXT NOT NULL UNIQUE,
            public_key TEXT NOT NULL,
            encrypted_private_key TEXT NOT NULL,
            auth_user_id TEXT UNIQUE,
            email TEXT,
            provider TEXT NOT NULL DEFAULT 'better-auth',
            account_role TEXT NOT NULL DEFAULT 'user',
            account_status TEXT NOT NULL DEFAULT 'active',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query("ALTER TABLE user_identities ADD COLUMN IF NOT EXISTS account_role TEXT NOT NULL DEFAULT 'user';")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_identities ADD COLUMN IF NOT EXISTS account_status TEXT NOT NULL DEFAULT 'active';")
        .execute(pool)
        .await?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS user_profiles (
            did_peer TEXT PRIMARY KEY REFERENCES user_identities(did_peer) ON DELETE CASCADE,
            active_persona_did TEXT NOT NULL DEFAULT '',
            display_name TEXT NOT NULL DEFAULT '',
            pen_name TEXT NOT NULL DEFAULT '',
            bio TEXT NOT NULL DEFAULT '',
            avatar_asset_id TEXT NOT NULL DEFAULT '',
            avatar_url TEXT NOT NULL DEFAULT '',
            avatar_thumb_url TEXT NOT NULL DEFAULT '',
            website TEXT NOT NULL DEFAULT '',
            location TEXT NOT NULL DEFAULT '',
            locale TEXT NOT NULL DEFAULT '',
            timezone TEXT NOT NULL DEFAULT '',
            preferred_format TEXT NOT NULL DEFAULT 'novel',
            appearance_mode TEXT NOT NULL DEFAULT 'system',
            profile_nav_width INTEGER NOT NULL DEFAULT 260,
            preferences_nav_width INTEGER NOT NULL DEFAULT 260,
            last_active_tab TEXT NOT NULL DEFAULT 'workspace',
            last_doc_path TEXT NOT NULL DEFAULT '',
            provider_given_name TEXT NOT NULL DEFAULT '',
            provider_family_name TEXT NOT NULL DEFAULT '',
            provider_account_id TEXT NOT NULL DEFAULT '',
            provider_name TEXT NOT NULL DEFAULT '',
            provider_scopes TEXT NOT NULL DEFAULT '',
            email_verified BOOLEAN NOT NULL DEFAULT FALSE,
            auth_created_at TIMESTAMPTZ,
            last_sign_in_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            last_sign_in_ip TEXT NOT NULL DEFAULT '',
            last_user_agent TEXT NOT NULL DEFAULT '',
            provider_raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
            willow_namespace TEXT NOT NULL DEFAULT 'exonovel',
            willow_subspace TEXT NOT NULL DEFAULT '',
            willow_path TEXT NOT NULL DEFAULT '/profile',
            willow_timestamp_us BIGINT NOT NULL DEFAULT 0,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query("ALTER TABLE user_profiles DROP COLUMN IF EXISTS width_mode;")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS active_persona_did TEXT NOT NULL DEFAULT '';")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS avatar_asset_id TEXT NOT NULL DEFAULT '';")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS avatar_thumb_url TEXT NOT NULL DEFAULT '';")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS willow_namespace TEXT NOT NULL DEFAULT 'exonovel';")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS willow_subspace TEXT NOT NULL DEFAULT '';")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS willow_path TEXT NOT NULL DEFAULT '/profile';")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS willow_timestamp_us BIGINT NOT NULL DEFAULT 0;")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS ui_locale TEXT NOT NULL DEFAULT 'en';")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS default_input_locale TEXT NOT NULL DEFAULT 'en';")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS preferred_ui_locales TEXT[] NOT NULL DEFAULT ARRAY['en']::text[];")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS preferred_input_locales TEXT[] NOT NULL DEFAULT ARRAY['en']::text[];")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS sync_plan_tier TEXT NOT NULL DEFAULT 'free';")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS willow_sync_enabled BOOLEAN NOT NULL DEFAULT FALSE;")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles DROP COLUMN IF EXISTS settings_nav_width;")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS profile_nav_width INTEGER NOT NULL DEFAULT 260;")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS preferences_nav_width INTEGER NOT NULL DEFAULT 260;")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS profile_nav_collapsed BOOLEAN NOT NULL DEFAULT FALSE;")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS preferences_nav_collapsed BOOLEAN NOT NULL DEFAULT FALSE;")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS guides_nav_width INTEGER NOT NULL DEFAULT 260;")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS guides_nav_collapsed BOOLEAN NOT NULL DEFAULT FALSE;")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS docs_nav_width INTEGER NOT NULL DEFAULT 320;")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS docs_nav_collapsed BOOLEAN NOT NULL DEFAULT FALSE;")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS scratchpad_collabs_collapsed BOOLEAN NOT NULL DEFAULT FALSE;")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS presence_status TEXT NOT NULL DEFAULT 'Active';")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS show_presence_status BOOLEAN NOT NULL DEFAULT TRUE;")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS presence_statuses TEXT[] NOT NULL DEFAULT ARRAY['Active', 'Working', 'Away']::text[];")
        .execute(pool)
        .await?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS user_personas (
            persona_did TEXT PRIMARY KEY,
            owner_did TEXT NOT NULL REFERENCES user_identities(did_peer) ON DELETE CASCADE,
            public_key TEXT NOT NULL,
            encrypted_private_key TEXT NOT NULL,
            is_default BOOLEAN NOT NULL DEFAULT FALSE,
            display_name TEXT NOT NULL DEFAULT '',
            handle TEXT NOT NULL DEFAULT '',
            bio TEXT NOT NULL DEFAULT '',
            avatar_asset_id TEXT NOT NULL DEFAULT '',
            avatar_url TEXT NOT NULL DEFAULT '',
            avatar_thumb_url TEXT NOT NULL DEFAULT '',
            willow_namespace TEXT NOT NULL DEFAULT 'exonovel',
            willow_subspace TEXT NOT NULL DEFAULT '',
            willow_path TEXT NOT NULL DEFAULT '',
            willow_timestamp_us BIGINT NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query("CREATE INDEX IF NOT EXISTS idx_user_personas_owner ON user_personas(owner_did);")
        .execute(pool)
        .await?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS media_assets (
            asset_id TEXT NOT NULL,
            variant TEXT NOT NULL,
            owner_did TEXT NOT NULL REFERENCES user_identities(did_peer) ON DELETE CASCADE,
            persona_did TEXT NOT NULL DEFAULT '',
            mime_type TEXT NOT NULL,
            width INTEGER NOT NULL,
            height INTEGER NOT NULL,
            byte_length BIGINT NOT NULL,
            payload_digest TEXT NOT NULL,
            willow_namespace TEXT NOT NULL DEFAULT 'exonovel',
            willow_subspace TEXT NOT NULL DEFAULT '',
            willow_path TEXT NOT NULL DEFAULT '',
            willow_timestamp_us BIGINT NOT NULL DEFAULT 0,
            bytes BYTEA NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (asset_id, variant)
        );
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS docs_access_allowlist (
            email TEXT PRIMARY KEY,
            did_peer TEXT,
            status TEXT NOT NULL DEFAULT 'reader',
            enabled BOOLEAN NOT NULL DEFAULT TRUE,
            role TEXT NOT NULL DEFAULT 'reader',
            note TEXT NOT NULL DEFAULT '',
            added_by TEXT NOT NULL DEFAULT 'system',
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query("ALTER TABLE docs_access_allowlist ADD COLUMN IF NOT EXISTS did_peer TEXT;")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE docs_access_allowlist ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'reader';")
        .execute(pool)
        .await?;

    sqlx::query(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_docs_allowlist_did_peer ON docs_access_allowlist(did_peer) WHERE did_peer IS NOT NULL;",
    )
    .execute(pool)
    .await?;

    let _ = sqlx::query(
        r#"
        UPDATE docs_access_allowlist
        SET status = CASE
            WHEN role = 'admin' THEN 'admin'
            WHEN enabled = FALSE THEN 'suspended'
            WHEN role = 'moderator' THEN 'moderator'
            ELSE 'reader'
        END
        WHERE status NOT IN ('admin', 'moderator', 'reader', 'pending', 'suspended');
        "#,
    )
    .execute(pool)
    .await;

    let _ = sqlx::query(
        r#"
        UPDATE docs_access_allowlist a
        SET did_peer = ui.did_peer
        FROM user_identities ui
        WHERE a.did_peer IS NULL
          AND ui.email IS NOT NULL
          AND LOWER(ui.email) = LOWER(a.email);
        "#,
    )
    .execute(pool)
    .await;

    let admin_email = get_admin_email();
    let _ = sqlx::query(
        r#"
        INSERT INTO docs_access_allowlist (email, status, enabled, role, note, added_by)
        SELECT $1, 'admin', TRUE, 'admin', 'Initial documentation access entry', 'system'
        WHERE NOT EXISTS (SELECT 1 FROM docs_access_allowlist)
        ON CONFLICT (email) DO NOTHING;
        "#,
    )
    .bind(&admin_email)
    .execute(pool)
    .await;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS system_admin_allowlist (
            email TEXT PRIMARY KEY,
            did_peer TEXT,
            enabled BOOLEAN NOT NULL DEFAULT TRUE,
            note TEXT NOT NULL DEFAULT '',
            added_by TEXT NOT NULL DEFAULT 'system',
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_system_admin_allowlist_did_peer ON system_admin_allowlist(did_peer) WHERE did_peer IS NOT NULL;",
    )
    .execute(pool)
    .await?;

    let _ = sqlx::query(
        r#"
        UPDATE system_admin_allowlist s
        SET did_peer = ui.did_peer
        FROM user_identities ui
        WHERE s.did_peer IS NULL
          AND ui.email IS NOT NULL
          AND LOWER(ui.email) = LOWER(s.email);
        "#,
    )
    .execute(pool)
    .await;

    // One-time bootstrap when system_admin_allowlist is empty: migrate active DB admins or initial ADMIN_EMAIL.
    // Once populated, admins can rotate/remove any entry (including the initial owner) without forced re-seeding.
    let admin_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM system_admin_allowlist")
        .fetch_one(pool)
        .await
        .unwrap_or(0);
    if admin_count == 0 {
        let _ = sqlx::query(
            r#"
            INSERT INTO system_admin_allowlist (email, did_peer, enabled, note, added_by)
            SELECT LOWER(TRIM(email)), did_peer, TRUE, 'Migrated system administrator account', 'system'
            FROM user_identities
            WHERE account_role = 'admin'
              AND account_status = 'active'
              AND email IS NOT NULL
              AND TRIM(email) <> ''
            ON CONFLICT (email) DO NOTHING;
            "#,
        )
        .execute(pool)
        .await;

        let seeded_after_identities: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM system_admin_allowlist")
                .fetch_one(pool)
                .await
                .unwrap_or(0);
        if seeded_after_identities == 0 {
            let _ = sqlx::query(
                r#"
                INSERT INTO system_admin_allowlist (email, enabled, note, added_by)
                VALUES ($1, TRUE, 'Initial ExoNovel system administrator', 'system')
                ON CONFLICT (email) DO NOTHING;
                "#,
            )
            .bind(&admin_email)
            .execute(pool)
            .await;

            let _ = sqlx::query(
                "UPDATE user_identities SET account_role = 'admin', account_status = 'active' WHERE LOWER(email) = LOWER($1);",
            )
            .bind(&admin_email)
            .execute(pool)
            .await;
        }
    }

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS groups (
            group_id TEXT PRIMARY KEY,
            owner_did TEXT NOT NULL REFERENCES user_identities(did_peer) ON DELETE CASCADE,
            created_by_persona_did TEXT NOT NULL DEFAULT '',
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            group_kind TEXT NOT NULL DEFAULT 'custom',
            context_scope TEXT NOT NULL DEFAULT 'both',
            willow_namespace TEXT NOT NULL DEFAULT 'exonovel',
            willow_subspace TEXT NOT NULL DEFAULT '',
            willow_path TEXT NOT NULL DEFAULT '',
            willow_timestamp_us BIGINT NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query("ALTER TABLE groups ADD COLUMN IF NOT EXISTS group_kind TEXT NOT NULL DEFAULT 'custom';")
        .execute(pool)
        .await?;
    sqlx::query("ALTER TABLE groups ADD COLUMN IF NOT EXISTS context_scope TEXT NOT NULL DEFAULT 'both';")
        .execute(pool)
        .await?;
    sqlx::query(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_groups_system_owner_kind ON groups(owner_did, group_kind) WHERE group_kind IN ('collaborators', 'readers');",
    )
    .execute(pool)
    .await?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS group_members (
            group_id TEXT NOT NULL REFERENCES groups(group_id) ON DELETE CASCADE,
            member_owner_did TEXT NOT NULL REFERENCES user_identities(did_peer) ON DELETE CASCADE,
            member_persona_did TEXT NOT NULL DEFAULT '',
            role TEXT NOT NULL DEFAULT 'member',
            invited_by_did TEXT NOT NULL DEFAULT '',
            willow_namespace TEXT NOT NULL DEFAULT 'exonovel',
            willow_subspace TEXT NOT NULL DEFAULT '',
            willow_path TEXT NOT NULL DEFAULT '',
            willow_timestamp_us BIGINT NOT NULL DEFAULT 0,
            joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (group_id, member_owner_did)
        );
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS invites (
            code TEXT PRIMARY KEY,
            inviter_owner_did TEXT NOT NULL REFERENCES user_identities(did_peer) ON DELETE CASCADE,
            inviter_persona_did TEXT NOT NULL DEFAULT '',
            group_id TEXT REFERENCES groups(group_id) ON DELETE SET NULL,
            extra_group_ids TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
            target_group_role TEXT NOT NULL DEFAULT 'member',
            note TEXT NOT NULL DEFAULT '',
            use_count INTEGER NOT NULL DEFAULT 0,
            active BOOLEAN NOT NULL DEFAULT TRUE,
            willow_namespace TEXT NOT NULL DEFAULT 'exonovel',
            willow_subspace TEXT NOT NULL DEFAULT '',
            willow_path TEXT NOT NULL DEFAULT '',
            willow_timestamp_us BIGINT NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query("ALTER TABLE invites ADD COLUMN IF NOT EXISTS extra_group_ids TEXT[] NOT NULL DEFAULT ARRAY[]::text[];")
        .execute(pool)
        .await?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS referrals (
            id SERIAL PRIMARY KEY,
            referrer_owner_did TEXT NOT NULL REFERENCES user_identities(did_peer) ON DELETE CASCADE,
            referrer_persona_did TEXT NOT NULL DEFAULT '',
            referred_owner_did TEXT NOT NULL REFERENCES user_identities(did_peer) ON DELETE CASCADE,
            referred_persona_did TEXT NOT NULL DEFAULT '',
            invite_code TEXT NOT NULL REFERENCES invites(code) ON DELETE CASCADE,
            group_id TEXT REFERENCES groups(group_id) ON DELETE SET NULL,
            willow_namespace TEXT NOT NULL DEFAULT 'exonovel',
            willow_subspace TEXT NOT NULL DEFAULT '',
            willow_path TEXT NOT NULL DEFAULT '',
            willow_timestamp_us BIGINT NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE (invite_code, referred_owner_did)
        );
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS device_sessions (
            slot_id TEXT PRIMARY KEY,
            slot_token_hash TEXT NOT NULL,
            auth_user_id TEXT NOT NULL,
            did_peer TEXT NOT NULL REFERENCES user_identities(did_peer) ON DELETE CASCADE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
            revoked BOOLEAN NOT NULL DEFAULT FALSE
        );
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query("CREATE INDEX IF NOT EXISTS idx_device_sessions_did ON device_sessions(did_peer);")
        .execute(pool)
        .await?;

    Ok(())
}

fn wrapping_key_bytes() -> [u8; 32] {
    let secret = std::env::var("DID_KEY_ENCRYPTION_SECRET")
        .or_else(|_| std::env::var("NEON_AUTH_COOKIE_SECRET"))
        .or_else(|_| std::env::var("DATABASE_URL_BACKUP"))
        .or_else(|_| std::env::var("DATABASE_URL"))
        .unwrap_or_else(|_| "exonovel-dev-wrapping-fallback".to_string());
    let mut hasher = Sha256::new();
    hasher.update(secret.as_bytes());
    hasher.finalize().into()
}

pub fn random_hex_token(num_bytes: usize) -> String {
    let mut bytes = vec![0_u8; num_bytes];
    OsRng.fill_bytes(&mut bytes);
    let mut out = String::with_capacity(num_bytes * 2);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

pub fn seal_secret(plaintext: &str) -> Result<String, String> {
    let key = wrapping_key_bytes();
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|e| format!("Invalid encryption key length: {e}"))?;
    let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
    let sealed = cipher
        .encrypt(&nonce, plaintext.as_bytes())
        .map_err(|e| format!("Failed to seal secret: {e}"))?;
    let tag_split = sealed.len().saturating_sub(16);
    let (ciphertext, tag) = sealed.split_at(tag_split);
    Ok(format!(
        "{}.{}.{}",
        B64.encode(nonce.as_slice()),
        B64.encode(tag),
        B64.encode(ciphertext)
    ))
}

pub fn open_secret(sealed_str: &str) -> Result<String, String> {
    let parts: Vec<&str> = sealed_str.trim().split('.').collect();
    if parts.len() != 3 {
        return Err("Malformed sealed payload.".to_string());
    }
    let nonce_bytes = B64
        .decode(parts[0])
        .map_err(|_| "Invalid sealed nonce.".to_string())?;
    let tag_bytes = B64
        .decode(parts[1])
        .map_err(|_| "Invalid sealed tag.".to_string())?;
    let ct_bytes = B64
        .decode(parts[2])
        .map_err(|_| "Invalid sealed ciphertext.".to_string())?;
    let nonce_arr: [u8; 12] = nonce_bytes
        .try_into()
        .map_err(|_| "Invalid sealed nonce length.".to_string())?;
    let mut combined = Vec::with_capacity(ct_bytes.len() + tag_bytes.len());
    combined.extend_from_slice(&ct_bytes);
    combined.extend_from_slice(&tag_bytes);

    let key = wrapping_key_bytes();
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|e| format!("Invalid decryption key length: {e}"))?;
    let plaintext = cipher
        .decrypt(aes_gcm::Nonce::from_slice(&nonce_arr), combined.as_slice())
        .map_err(|_| "Secret integrity check failed.".to_string())?;
    String::from_utf8(plaintext).map_err(|_| "Decrypted secret is not valid UTF-8.".to_string())
}

pub fn build_did_peer_4_pair(public_key_multibase: &str) -> Result<(String, String), String> {
    let input_doc = serde_json::json!({
        "@context": [
            "https://www.w3.org/ns/did/v1",
            "https://w3id.org/security/suites/multikey-v1"
        ],
        "verificationMethod": [
            {
                "id": "#key-1",
                "type": "Multikey",
                "publicKeyMultibase": public_key_multibase,
            }
        ],
        "authentication": ["#key-1"],
        "assertionMethod": ["#key-1"],
    });
    let doc_json = serde_json::to_vec(&input_doc)
        .map_err(|e| format!("Failed to serialize did:peer:4 input document: {e}"))?;

    // Unsigned varint 0x0200 (multicodec JSON = 512 -> LEB128 [0x80, 0x04])
    let mut prefixed_doc = Vec::with_capacity(2 + doc_json.len());
    prefixed_doc.extend_from_slice(&[0x80, 0x04]);
    prefixed_doc.extend_from_slice(&doc_json);
    let encoded_doc = format!("z{}", bs58::encode(&prefixed_doc).into_string());

    // SHA2-256 multihash (varint 0x12 + digest len 0x20) of encoded_doc ASCII/UTF-8 bytes
    let digest = Sha256::digest(encoded_doc.as_bytes());
    let mut multihash = Vec::with_capacity(34);
    multihash.extend_from_slice(&[0x12, 0x20]);
    multihash.extend_from_slice(&digest);
    let hash_multibase = format!("z{}", bs58::encode(&multihash).into_string());

    let short_did = format!("did:peer:4{hash_multibase}");
    let long_did = format!("{short_did}:{encoded_doc}");
    Ok((short_did, long_did))
}

pub fn mint_did_peer_keypair() -> Result<(String, String, String), String> {
    let signing_key = SigningKey::generate(&mut OsRng);
    let raw_pub = signing_key.verifying_key().to_bytes();

    let mut multicodec = Vec::with_capacity(34);
    multicodec.extend_from_slice(&[0xed, 0x01]);
    multicodec.extend_from_slice(&raw_pub);

    let multibase = format!("z{}", bs58::encode(&multicodec).into_string());
    let (did_peer, _long_did) = build_did_peer_4_pair(&multibase)?;

    let pem = signing_key
        .to_pkcs8_pem(LineEnding::LF)
        .map_err(|e| format!("Failed to encode PKCS8 key: {e}"))?;

    let encrypted = seal_secret(&pem)?;

    Ok((did_peer, multibase, encrypted))
}

struct NeonAuthSnapshot {
    name: Option<String>,
    email_verified: Option<bool>,
    image: Option<String>,
    auth_created_at: Option<String>,
    provider_id: Option<String>,
    account_id: Option<String>,
    scopes: Option<String>,
    user_json: serde_json::Value,
    account_json: serde_json::Value,
}

fn sanitize_neon_account_json(val: serde_json::Value) -> serde_json::Value {
    match val {
        serde_json::Value::Object(mut map) => {
            for secret_key in ["password", "accessToken", "refreshToken", "idToken"] {
                map.remove(secret_key);
            }
            serde_json::Value::Object(map)
        }
        other => other,
    }
}

async fn fetch_neon_auth_snapshot(pool: &PgPool, auth_user_id: &str) -> Option<NeonAuthSnapshot> {
    let row = sqlx::query(
        r#"
        SELECT
            to_jsonb(u) AS user_json,
            to_jsonb(a) AS account_json
        FROM neon_auth."user" u
        LEFT JOIN neon_auth.account a ON u.id = a."userId"
        WHERE u.id::text = $1
        ORDER BY CASE WHEN COALESCE(a."providerId", '') <> 'credential' THEN 0 ELSE 1 END
        LIMIT 1
        "#,
    )
    .bind(auth_user_id)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten()?;

    let user_json: serde_json::Value = row.try_get("user_json").unwrap_or(serde_json::Value::Null);
    let raw_account: serde_json::Value = row.try_get("account_json").unwrap_or(serde_json::Value::Null);
    let account_json = sanitize_neon_account_json(raw_account);

    let get_str = |v: &serde_json::Value, key: &str| -> Option<String> {
        v.get(key)
            .and_then(|x| x.as_str())
            .map(str::to_string)
    };

    Some(NeonAuthSnapshot {
        name: get_str(&user_json, "name"),
        email_verified: user_json.get("emailVerified").and_then(|x| x.as_bool()),
        image: get_str(&user_json, "image"),
        auth_created_at: get_str(&user_json, "createdAt"),
        provider_id: get_str(&account_json, "providerId"),
        account_id: get_str(&account_json, "accountId"),
        scopes: get_str(&account_json, "scope"),
        user_json,
        account_json,
    })
}

fn default_display_name(ctx: &AuthCaptureContext, snap: Option<&NeonAuthSnapshot>) -> String {
    if let Some(n) = ctx.name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        return n.to_string();
    }
    if let Some(n) = snap.and_then(|s| s.name.as_deref()).map(str::trim).filter(|s| !s.is_empty()) {
        return n.to_string();
    }
    if let Some(email) = ctx.email.as_deref() {
        if let Some(local) = email.split('@').next() {
            if !local.is_empty() {
                return local.to_string();
            }
        }
    }
    "ExoNovel Writer".to_string()
}

pub struct IdentitySyncOutput {
    pub did_peer: String,
    pub email_editable: bool,
    pub account_role: String,
    pub account_status: String,
    pub profile: UserProfile,
    pub personas: Vec<UserPersona>,
}

pub async fn resolve_and_sync_identity(
    pool: &PgPool,
    ctx: &AuthCaptureContext,
) -> Result<IdentitySyncOutput, String> {
    let snap = fetch_neon_auth_snapshot(pool, &ctx.auth_user_id).await;
    let provider_name = snap
        .as_ref()
        .and_then(|s| s.provider_id.clone())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "neon-better-auth".to_string());

    let is_listed_system_admin = if let Some(email) = ctx.email.as_deref() {
        sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM system_admin_allowlist WHERE enabled = TRUE AND LOWER(email) = LOWER($1))",
        )
        .bind(email)
        .fetch_one(pool)
        .await
        .unwrap_or(false)
    } else {
        false
    };

    let existing_row = sqlx::query(
        r#"
        SELECT did_peer, public_key, encrypted_private_key, email, account_role, account_status
        FROM user_identities
        WHERE auth_user_id = $1
        LIMIT 1
        "#,
    )
    .bind(&ctx.auth_user_id)
    .fetch_optional(pool)
    .await
    .map_err(|e| format!("DB lookup failed: {e}"))?;

    let (did_peer, public_key, encrypted_private_key, account_role, account_status) =
        if let Some(row) = existing_row {
            let existing_did: String = row.try_get("did_peer").map_err(|e| e.to_string())?;
            let pub_k: String = row.try_get("public_key").unwrap_or_default();
            let enc_k: String = row.try_get("encrypted_private_key").unwrap_or_default();
            let existing_email: Option<String> = row.try_get("email").unwrap_or(None);
            let mut acc_role: String = row
                .try_get("account_role")
                .unwrap_or_else(|_| "user".to_string());
            let acc_status: String = row
                .try_get("account_status")
                .unwrap_or_else(|_| "active".to_string());
            if is_listed_system_admin && acc_status == "active" {
                acc_role = "admin".to_string();
            }

            let next_email = ctx.email.as_deref().or(existing_email.as_deref());
            let _ = sqlx::query(
                "UPDATE user_identities SET email = COALESCE($1, email), provider = $2, account_role = $3, account_status = $4, updated_at = NOW() WHERE did_peer = $5",
            )
            .bind(next_email)
            .bind(&provider_name)
            .bind(&acc_role)
            .bind(&acc_status)
            .bind(&existing_did)
            .execute(pool)
            .await;

            (existing_did, pub_k, enc_k, acc_role, acc_status)
        } else {
            let (minted_did, pub_b58, encrypted_priv) = mint_did_peer_keypair()?;
            let init_role = if is_listed_system_admin { "admin" } else { "user" };
            let inserted = sqlx::query(
                r#"
                INSERT INTO user_identities (did_peer, public_key, encrypted_private_key, auth_user_id, email, provider, account_role, account_status)
                VALUES ($1, $2, $3, $4, $5, $6, $7, 'active')
                ON CONFLICT (auth_user_id) DO UPDATE
                SET email = COALESCE(EXCLUDED.email, user_identities.email),
                    provider = EXCLUDED.provider,
                    updated_at = NOW()
                RETURNING did_peer, public_key, encrypted_private_key, account_role, account_status
                "#,
            )
            .bind(&minted_did)
            .bind(&pub_b58)
            .bind(&encrypted_priv)
            .bind(&ctx.auth_user_id)
            .bind(ctx.email.as_deref())
            .bind(&provider_name)
            .bind(init_role)
            .fetch_one(pool)
            .await
            .map_err(|e| format!("DB insert failed: {e}"))?;

            (
                inserted.try_get("did_peer").map_err(|e| e.to_string())?,
                inserted.try_get("public_key").unwrap_or(pub_b58),
                inserted.try_get("encrypted_private_key").unwrap_or(encrypted_priv),
                inserted.try_get("account_role").unwrap_or_else(|_| init_role.to_string()),
                inserted.try_get("account_status").unwrap_or_else(|_| "active".to_string()),
            )
        };

    if let Some(email) = ctx.email.as_deref() {
        let _ = sqlx::query(
            "UPDATE docs_access_allowlist SET did_peer = $1 WHERE LOWER(email) = LOWER($2) AND (did_peer IS NULL OR did_peer = '')",
        )
        .bind(&did_peer)
        .bind(email)
        .execute(pool)
        .await;
        let _ = sqlx::query(
            "UPDATE system_admin_allowlist SET did_peer = $1 WHERE LOWER(email) = LOWER($2) AND (did_peer IS NULL OR did_peer = '')",
        )
        .bind(&did_peer)
        .bind(email)
        .execute(pool)
        .await;
    }

    let ts_us = now_timestamp_us();
    let seed_display_name = default_display_name(ctx, snap.as_ref());
    let seed_avatar = ctx
        .picture
        .as_deref()
        .or_else(|| snap.as_ref().and_then(|s| s.image.as_deref()))
        .unwrap_or("")
        .trim()
        .to_string();
    let given_name = ctx.given_name.as_deref().unwrap_or("").trim().to_string();
    let family_name = ctx.family_name.as_deref().unwrap_or("").trim().to_string();
    let locale = ctx.locale.as_deref().unwrap_or("").trim().to_string();
    let email_verified = ctx
        .email_verified
        .or_else(|| snap.as_ref().and_then(|s| s.email_verified))
        .unwrap_or(false);
    let account_id = snap
        .as_ref()
        .and_then(|s| s.account_id.as_deref())
        .unwrap_or("")
        .to_string();
    let scopes = snap
        .as_ref()
        .and_then(|s| s.scopes.as_deref())
        .unwrap_or("")
        .to_string();
    let auth_created_at = snap.as_ref().and_then(|s| s.auth_created_at.clone());
    let raw_json = serde_json::json!({
        "jwtClaims": ctx.raw_claims,
        "neonAuthUser": snap.as_ref().map(|s| &s.user_json),
        "neonAuthAccount": snap.as_ref().map(|s| &s.account_json),
    });

    let mut tx = begin_tenant_tx(pool, &did_peer, &did_peer).await?;

    // Seed default persona anchored on owner's did:peer so every user starts with a default persona
    let _ = sqlx::query(
        r#"
        INSERT INTO user_personas (
            persona_did, owner_did, public_key, encrypted_private_key,
            is_default, display_name, handle, avatar_url, avatar_thumb_url,
            willow_namespace, willow_subspace, willow_path, willow_timestamp_us
        )
        VALUES ($1, $1, $2, $3, TRUE, $4, '', $5, $5, 'exonovel', $1, $6, $7)
        ON CONFLICT (persona_did) DO UPDATE
        SET display_name = CASE WHEN user_personas.display_name = '' THEN EXCLUDED.display_name ELSE user_personas.display_name END,
            avatar_url = CASE WHEN user_personas.avatar_url = '' THEN EXCLUDED.avatar_url ELSE user_personas.avatar_url END,
            avatar_thumb_url = CASE WHEN user_personas.avatar_thumb_url = '' THEN EXCLUDED.avatar_thumb_url ELSE user_personas.avatar_thumb_url END
        "#,
    )
    .bind(&did_peer)
    .bind(&public_key)
    .bind(&encrypted_private_key)
    .bind(&seed_display_name)
    .bind(&seed_avatar)
    .bind(format!("/personas/{did_peer}"))
    .bind(ts_us)
    .execute(&mut *tx)
    .await;

    let row = sqlx::query(
        r#"
        INSERT INTO user_profiles (
            did_peer, active_persona_did, display_name, avatar_url, avatar_thumb_url, locale,
            provider_given_name, provider_family_name, provider_account_id,
            provider_name, provider_scopes, email_verified,
            auth_created_at, last_sign_in_at, last_sign_in_ip, last_user_agent,
            provider_raw_json, willow_namespace, willow_subspace, willow_path, willow_timestamp_us
        )
        VALUES (
            $1, $1, $2, $3, $3, $4,
            $5, $6, $7,
            $8, $9, $10,
            CASE WHEN $11 ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN $11::timestamptz ELSE NULL END, NOW(), $12, $13,
            $14, 'exonovel', $1, '/profile', $15
        )
        ON CONFLICT (did_peer) DO UPDATE
        SET active_persona_did = CASE WHEN user_profiles.active_persona_did = '' THEN $1 ELSE user_profiles.active_persona_did END,
            display_name = CASE WHEN user_profiles.display_name = '' THEN EXCLUDED.display_name ELSE user_profiles.display_name END,
            avatar_url = CASE WHEN user_profiles.avatar_url = '' THEN EXCLUDED.avatar_url ELSE user_profiles.avatar_url END,
            avatar_thumb_url = CASE WHEN user_profiles.avatar_thumb_url = '' THEN EXCLUDED.avatar_thumb_url ELSE user_profiles.avatar_thumb_url END,
            locale = CASE WHEN user_profiles.locale = '' THEN EXCLUDED.locale ELSE user_profiles.locale END,
            provider_given_name = CASE WHEN EXCLUDED.provider_given_name <> '' THEN EXCLUDED.provider_given_name ELSE user_profiles.provider_given_name END,
            provider_family_name = CASE WHEN EXCLUDED.provider_family_name <> '' THEN EXCLUDED.provider_family_name ELSE user_profiles.provider_family_name END,
            provider_account_id = CASE WHEN EXCLUDED.provider_account_id <> '' THEN EXCLUDED.provider_account_id ELSE user_profiles.provider_account_id END,
            provider_name = CASE WHEN EXCLUDED.provider_name <> '' THEN EXCLUDED.provider_name ELSE user_profiles.provider_name END,
            provider_scopes = CASE WHEN EXCLUDED.provider_scopes <> '' THEN EXCLUDED.provider_scopes ELSE user_profiles.provider_scopes END,
            email_verified = EXCLUDED.email_verified OR user_profiles.email_verified,
            auth_created_at = COALESCE(user_profiles.auth_created_at, EXCLUDED.auth_created_at),
            last_sign_in_at = NOW(),
            last_sign_in_ip = EXCLUDED.last_sign_in_ip,
            last_user_agent = EXCLUDED.last_user_agent,
            provider_raw_json = EXCLUDED.provider_raw_json,
            willow_subspace = $1,
            willow_timestamp_us = $15,
            updated_at = NOW()
        RETURNING
            did_peer, active_persona_did, display_name, pen_name, bio,
            avatar_asset_id, avatar_url, avatar_thumb_url, website, location,
            locale, timezone, preferred_format, appearance_mode,
            ui_locale, default_input_locale, preferred_ui_locales, preferred_input_locales,
            sync_plan_tier, willow_sync_enabled,
            profile_nav_width, preferences_nav_width,
            profile_nav_collapsed, preferences_nav_collapsed,
            guides_nav_width, guides_nav_collapsed,
            docs_nav_width, docs_nav_collapsed,
            scratchpad_collabs_collapsed,
            presence_status, show_presence_status, presence_statuses,
            last_active_tab, last_doc_path, provider_given_name, provider_family_name,
            provider_account_id, provider_name, provider_scopes, email_verified,
            to_char(auth_created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS auth_created_at,
            to_char(last_sign_in_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_sign_in_at,
            last_sign_in_ip, last_user_agent, provider_raw_json,
            willow_namespace, willow_subspace, willow_path, willow_timestamp_us
        "#,
    )
    .bind(&did_peer)
    .bind(&seed_display_name)
    .bind(&seed_avatar)
    .bind(&locale)
    .bind(&given_name)
    .bind(&family_name)
    .bind(&account_id)
    .bind(&provider_name)
    .bind(&scopes)
    .bind(email_verified)
    .bind(auth_created_at.as_deref().unwrap_or(""))
    .bind(&ctx.ip_address)
    .bind(&ctx.user_agent)
    .bind(&raw_json)
    .bind(ts_us)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| format!("Profile sync failed: {e}"))?;

    let mut profile = profile_from_row(&row)?;
    let persona_rows = sqlx::query(
        r#"
        SELECT
            persona_did, owner_did, public_key, is_default,
            display_name, handle, bio, avatar_asset_id, avatar_url, avatar_thumb_url,
            willow_namespace, willow_subspace, willow_path, willow_timestamp_us,
            to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
        FROM user_personas
        WHERE owner_did = $1
        ORDER BY is_default DESC, created_at ASC
        "#,
    )
    .bind(&did_peer)
    .fetch_all(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;
    let personas: Vec<UserPersona> = persona_rows
        .into_iter()
        .map(|r| persona_from_row(&r))
        .collect::<Result<Vec<_>, _>>()?;
    if !personas.iter().any(|p| p.persona_did == profile.active_persona_did) {
        profile.active_persona_did = did_peer.clone();
    }
    tx.commit().await.map_err(|e| e.to_string())?;

    let _ = ensure_system_groups_for_user(pool, &did_peer, &profile.active_persona_did).await;
    let email_editable = compute_email_editable(pool, &ctx.auth_user_id, &provider_name).await;

    Ok(IdentitySyncOutput {
        did_peer,
        email_editable,
        account_role,
        account_status,
        profile,
        personas,
    })
}

fn profile_from_row(row: &sqlx::postgres::PgRow) -> Result<UserProfile, String> {
    Ok(UserProfile {
        did_peer: row.try_get("did_peer").map_err(|e| e.to_string())?,
        active_persona_did: row.try_get("active_persona_did").unwrap_or_default(),
        display_name: row.try_get("display_name").unwrap_or_default(),
        pen_name: row.try_get("pen_name").unwrap_or_default(),
        bio: row.try_get("bio").unwrap_or_default(),
        avatar_asset_id: row.try_get("avatar_asset_id").unwrap_or_default(),
        avatar_url: row.try_get("avatar_url").unwrap_or_default(),
        avatar_thumb_url: row.try_get("avatar_thumb_url").unwrap_or_default(),
        website: row.try_get("website").unwrap_or_default(),
        location: row.try_get("location").unwrap_or_default(),
        locale: row.try_get("locale").unwrap_or_default(),
        timezone: row.try_get("timezone").unwrap_or_default(),
        preferred_format: row.try_get("preferred_format").unwrap_or_else(|_| "novel".to_string()),
        appearance_mode: row.try_get("appearance_mode").unwrap_or_else(|_| "system".to_string()),
        ui_locale: row.try_get("ui_locale").unwrap_or_else(|_| "en".to_string()),
        default_input_locale: row.try_get("default_input_locale").unwrap_or_else(|_| "en".to_string()),
        preferred_ui_locales: row.try_get("preferred_ui_locales").unwrap_or_else(|_| vec!["en".to_string()]),
        preferred_input_locales: row.try_get("preferred_input_locales").unwrap_or_else(|_| vec!["en".to_string()]),
        sync_plan_tier: row.try_get("sync_plan_tier").unwrap_or_else(|_| "free".to_string()),
        willow_sync_enabled: row.try_get("willow_sync_enabled").unwrap_or(false),
        profile_nav_width: row.try_get::<i32, _>("profile_nav_width").unwrap_or(260).clamp(200, 1200),
        preferences_nav_width: row.try_get::<i32, _>("preferences_nav_width").unwrap_or(260).clamp(200, 1200),
        profile_nav_collapsed: row.try_get("profile_nav_collapsed").unwrap_or(false),
        preferences_nav_collapsed: row.try_get("preferences_nav_collapsed").unwrap_or(false),
        guides_nav_width: row.try_get::<i32, _>("guides_nav_width").unwrap_or(260).clamp(200, 1200),
        guides_nav_collapsed: row.try_get("guides_nav_collapsed").unwrap_or(false),
        docs_nav_width: row.try_get::<i32, _>("docs_nav_width").unwrap_or(320).clamp(200, 1200),
        docs_nav_collapsed: row.try_get("docs_nav_collapsed").unwrap_or(false),
        scratchpad_collabs_collapsed: row.try_get("scratchpad_collabs_collapsed").unwrap_or(false),
        presence_status: {
            let v: String = row.try_get("presence_status").unwrap_or_else(|_| "Active".to_string());
            if v.trim().is_empty() { "Active".to_string() } else { v }
        },
        show_presence_status: row.try_get("show_presence_status").unwrap_or(true),
        presence_statuses: {
            let mut list: Vec<String> = row.try_get("presence_statuses").unwrap_or_else(|_| vec!["Active".to_string(), "Working".to_string(), "Away".to_string()]);
            if list.is_empty() {
                list = vec!["Active".to_string(), "Working".to_string(), "Away".to_string()];
            }
            list
        },
        last_active_tab: row.try_get("last_active_tab").unwrap_or_else(|_| "workspace".to_string()),
        last_doc_path: row.try_get("last_doc_path").unwrap_or_default(),
        provider_given_name: row.try_get("provider_given_name").unwrap_or_default(),
        provider_family_name: row.try_get("provider_family_name").unwrap_or_default(),
        provider_account_id: row.try_get("provider_account_id").unwrap_or_default(),
        provider_name: row.try_get("provider_name").unwrap_or_default(),
        provider_scopes: row.try_get("provider_scopes").unwrap_or_default(),
        email_verified: row.try_get("email_verified").unwrap_or(false),
        auth_created_at: row.try_get("auth_created_at").unwrap_or(None),
        last_sign_in_at: row.try_get("last_sign_in_at").unwrap_or_default(),
        last_sign_in_ip: row.try_get("last_sign_in_ip").unwrap_or_default(),
        last_user_agent: row.try_get("last_user_agent").unwrap_or_default(),
        provider_raw_json: row.try_get("provider_raw_json").unwrap_or_else(|_| serde_json::json!({})),
        willow_namespace: row.try_get("willow_namespace").unwrap_or_else(|_| "exonovel".to_string()),
        willow_subspace: row.try_get("willow_subspace").unwrap_or_default(),
        willow_path: row.try_get("willow_path").unwrap_or_else(|_| "/profile".to_string()),
        willow_timestamp_us: row.try_get("willow_timestamp_us").unwrap_or(0),
    })
}

fn persona_from_row(row: &sqlx::postgres::PgRow) -> Result<UserPersona, String> {
    Ok(UserPersona {
        persona_did: row.try_get("persona_did").map_err(|e| e.to_string())?,
        owner_did: row.try_get("owner_did").map_err(|e| e.to_string())?,
        public_key: row.try_get("public_key").unwrap_or_default(),
        is_default: row.try_get("is_default").unwrap_or(false),
        display_name: row.try_get("display_name").unwrap_or_default(),
        handle: row.try_get("handle").unwrap_or_default(),
        bio: row.try_get("bio").unwrap_or_default(),
        avatar_asset_id: row.try_get("avatar_asset_id").unwrap_or_default(),
        avatar_url: row.try_get("avatar_url").unwrap_or_default(),
        avatar_thumb_url: row.try_get("avatar_thumb_url").unwrap_or_default(),
        willow_namespace: row.try_get("willow_namespace").unwrap_or_else(|_| "exonovel".to_string()),
        willow_subspace: row.try_get("willow_subspace").unwrap_or_default(),
        willow_path: row.try_get("willow_path").unwrap_or_default(),
        willow_timestamp_us: row.try_get("willow_timestamp_us").unwrap_or(0),
        created_at: row.try_get("created_at").unwrap_or_default(),
    })
}

pub async fn list_personas(pool: &PgPool, owner_did: &str) -> Result<Vec<UserPersona>, String> {
    let mut tx = begin_tenant_tx(pool, owner_did, owner_did).await?;
    let rows = sqlx::query(
        r#"
        SELECT
            persona_did, owner_did, public_key, is_default,
            display_name, handle, bio, avatar_asset_id, avatar_url, avatar_thumb_url,
            willow_namespace, willow_subspace, willow_path, willow_timestamp_us,
            to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
        FROM user_personas
        WHERE owner_did = $1
        ORDER BY is_default DESC, created_at ASC
        "#,
    )
    .bind(owner_did)
    .fetch_all(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;

    rows.into_iter().map(|r| persona_from_row(&r)).collect()
}

pub async fn create_persona(
    pool: &PgPool,
    owner_did: &str,
    display_name: &str,
    handle: &str,
    bio: &str,
) -> Result<UserPersona, String> {
    let clean_name = display_name.trim();
    if clean_name.is_empty() {
        return Err("Persona display name is required.".to_string());
    }
    let (persona_did, public_key, encrypted_private_key) = mint_did_peer_keypair()?;
    let ts_us = now_timestamp_us();
    let willow_path = format!("/personas/{persona_did}");

    let mut tx = begin_tenant_tx(pool, owner_did, &persona_did).await?;
    let row = sqlx::query(
        r#"
        INSERT INTO user_personas (
            persona_did, owner_did, public_key, encrypted_private_key,
            is_default, display_name, handle, bio,
            willow_namespace, willow_subspace, willow_path, willow_timestamp_us
        )
        VALUES ($1, $2, $3, $4, FALSE, $5, $6, $7, 'exonovel', $2, $8, $9)
        RETURNING
            persona_did, owner_did, public_key, is_default,
            display_name, handle, bio, avatar_asset_id, avatar_url, avatar_thumb_url,
            willow_namespace, willow_subspace, willow_path, willow_timestamp_us,
            to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
        "#,
    )
    .bind(&persona_did)
    .bind(owner_did)
    .bind(&public_key)
    .bind(&encrypted_private_key)
    .bind(clean_name)
    .bind(handle.trim())
    .bind(bio.trim())
    .bind(&willow_path)
    .bind(ts_us)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| format!("Failed to create persona: {e}"))?;
    tx.commit().await.map_err(|e| e.to_string())?;

    persona_from_row(&row)
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonaUpdateInput {
    pub persona_did: String,
    pub display_name: Option<String>,
    pub handle: Option<String>,
    pub bio: Option<String>,
    pub avatar_url: Option<String>,
    pub avatar_thumb_url: Option<String>,
    pub avatar_asset_id: Option<String>,
}

pub async fn update_persona(
    pool: &PgPool,
    owner_did: &str,
    input: &PersonaUpdateInput,
) -> Result<UserPersona, String> {
    if let Some(av) = &input.avatar_url {
        if !is_allowed_avatar_url(av) {
            return Err("Avatar URL must start with https://, http://, or /api/media/.".to_string());
        }
    }
    if let Some(th) = &input.avatar_thumb_url {
        if !is_allowed_avatar_url(th) {
            return Err("Thumbnail URL must start with https://, http://, or /api/media/.".to_string());
        }
    }
    let ts_us = now_timestamp_us();
    let mut tx = begin_tenant_tx(pool, owner_did, input.persona_did.trim()).await?;
    let row = sqlx::query(
        r#"
        UPDATE user_personas
        SET display_name = COALESCE(NULLIF($3, ''), display_name),
            handle = COALESCE($4, handle),
            bio = COALESCE($5, bio),
            avatar_url = COALESCE($6, avatar_url),
            avatar_thumb_url = COALESCE($7, avatar_thumb_url),
            avatar_asset_id = COALESCE($8, avatar_asset_id),
            willow_timestamp_us = $9,
            updated_at = NOW()
        WHERE persona_did = $1 AND owner_did = $2
        RETURNING
            persona_did, owner_did, public_key, is_default,
            display_name, handle, bio, avatar_asset_id, avatar_url, avatar_thumb_url,
            willow_namespace, willow_subspace, willow_path, willow_timestamp_us,
            to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
        "#,
    )
    .bind(input.persona_did.trim())
    .bind(owner_did)
    .bind(input.display_name.as_deref().map(str::trim))
    .bind(input.handle.as_deref().map(str::trim))
    .bind(input.bio.as_deref().map(str::trim))
    .bind(input.avatar_url.as_deref().map(str::trim))
    .bind(input.avatar_thumb_url.as_deref().map(str::trim))
    .bind(input.avatar_asset_id.as_deref().map(str::trim))
    .bind(ts_us)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| format!("Failed to update persona: {e}"))?;

    let updated = persona_from_row(&row)?;
    if updated.is_default {
        let _ = sqlx::query(
            r#"
            UPDATE user_profiles
            SET display_name = $2,
                pen_name = $3,
                bio = $4,
                avatar_asset_id = $5,
                avatar_url = $6,
                avatar_thumb_url = $7,
                willow_timestamp_us = $8,
                updated_at = NOW()
            WHERE did_peer = $1
            "#,
        )
        .bind(owner_did)
        .bind(&updated.display_name)
        .bind(&updated.handle)
        .bind(&updated.bio)
        .bind(&updated.avatar_asset_id)
        .bind(&updated.avatar_url)
        .bind(&updated.avatar_thumb_url)
        .bind(ts_us)
        .execute(&mut *tx)
        .await;
    }
    tx.commit().await.map_err(|e| e.to_string())?;

    Ok(updated)
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileUpdateInput {
    pub active_persona_did: Option<String>,
    pub display_name: Option<String>,
    pub pen_name: Option<String>,
    pub bio: Option<String>,
    pub avatar_asset_id: Option<String>,
    pub avatar_url: Option<String>,
    pub avatar_thumb_url: Option<String>,
    pub website: Option<String>,
    pub location: Option<String>,
    pub locale: Option<String>,
    pub timezone: Option<String>,
    pub preferred_format: Option<String>,
    pub appearance_mode: Option<String>,
    pub ui_locale: Option<String>,
    pub default_input_locale: Option<String>,
    pub preferred_ui_locales: Option<Vec<String>>,
    pub preferred_input_locales: Option<Vec<String>>,
    pub willow_sync_enabled: Option<bool>,
    pub profile_nav_width: Option<i32>,
    pub preferences_nav_width: Option<i32>,
    pub profile_nav_collapsed: Option<bool>,
    pub preferences_nav_collapsed: Option<bool>,
    pub guides_nav_width: Option<i32>,
    pub guides_nav_collapsed: Option<bool>,
    pub docs_nav_width: Option<i32>,
    pub docs_nav_collapsed: Option<bool>,
    pub scratchpad_collabs_collapsed: Option<bool>,
    pub presence_status: Option<String>,
    pub show_presence_status: Option<bool>,
    pub presence_statuses: Option<Vec<String>>,
    pub last_active_tab: Option<String>,
    pub last_doc_path: Option<String>,
}

fn is_allowed_avatar_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return true;
    }
    let lower = trimmed.to_ascii_lowercase();
    lower.starts_with("/api/media/")
        || lower.starts_with("https://")
        || lower.starts_with("http://")
}

fn is_allowed_website_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return true;
    }
    let lower = trimmed.to_ascii_lowercase();
    lower.starts_with("https://") || lower.starts_with("http://")
}

pub async fn update_user_profile(
    pool: &PgPool,
    did_peer: &str,
    input: &ProfileUpdateInput,
) -> Result<UserProfile, String> {
    if let Some(avatar) = &input.avatar_url {
        if !is_allowed_avatar_url(avatar) {
            return Err("Avatar must be an http(s) URL or uploaded through ExoNovel media.".to_string());
        }
    }
    if let Some(thumb) = &input.avatar_thumb_url {
        if !is_allowed_avatar_url(thumb) {
            return Err("Thumbnail URL must be valid.".to_string());
        }
    }
    if let Some(site) = &input.website {
        if !is_allowed_website_url(site) {
            return Err("Website must start with https:// or http://.".to_string());
        }
    }
    if let Some(fmt) = &input.preferred_format {
        let v = fmt.trim();
        if !["novel", "article", "short-story", "screenplay", "poetry"].contains(&v) {
            return Err("Unsupported preferred writing format.".to_string());
        }
    }
    if let Some(app) = &input.appearance_mode {
        let v = app.trim();
        if !["system", "light", "dark"].contains(&v) {
            return Err("Unsupported appearance mode.".to_string());
        }
    }
    if let Some(tab) = &input.last_active_tab {
        let v = tab.trim();
        if !["workspace", "guides", "docs", "profile", "preferences"].contains(&v) {
            return Err("Unsupported tab identifier.".to_string());
        }
    }

    let active_p = input
        .active_persona_did
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(did_peer);
    let mut tx = begin_tenant_tx(pool, did_peer, active_p).await?;

    if let Some(target_persona) = input.active_persona_did.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let owns_persona = sqlx::query(
            "SELECT 1 FROM user_personas WHERE persona_did = $1 AND owner_did = $2 LIMIT 1",
        )
        .bind(target_persona)
        .bind(did_peer)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
        if owns_persona.is_none() {
            return Err("Selected persona does not belong to your account.".to_string());
        }
    }

    if let Some(ui_loc) = &input.ui_locale {
        if !crate::i18n::is_supported_locale(ui_loc) {
            return Err("Unsupported UI language code.".to_string());
        }
    }
    if let Some(in_loc) = &input.default_input_locale {
        if !crate::i18n::is_supported_locale(in_loc) {
            return Err("Unsupported input language code.".to_string());
        }
    }
    if let Some(w) = input.profile_nav_width {
        if !(200..=1200).contains(&w) {
            return Err("Profile navigation panel width must be between 200 and 1200 pixels.".to_string());
        }
    }
    if let Some(w) = input.preferences_nav_width {
        if !(200..=1200).contains(&w) {
            return Err("Preferences navigation panel width must be between 200 and 1200 pixels.".to_string());
        }
    }
    if let Some(w) = input.guides_nav_width {
        if !(200..=1200).contains(&w) {
            return Err("Guides navigation panel width must be between 200 and 1200 pixels.".to_string());
        }
    }
    if let Some(w) = input.docs_nav_width {
        if !(200..=1200).contains(&w) {
            return Err("Docs navigation panel width must be between 200 and 1200 pixels.".to_string());
        }
    }

    let clean_presence_status = input
        .presence_status
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(32).collect::<String>());

    let clean_presence_statuses: Option<Vec<String>> = input.presence_statuses.as_ref().map(|items| {
        let mut out = Vec::new();
        for raw in items {
            let trimmed: String = raw.trim().chars().take(32).collect();
            if !trimmed.is_empty() && !out.iter().any(|x: &String| x.eq_ignore_ascii_case(&trimmed)) {
                out.push(trimmed);
                if out.len() >= 24 {
                    break;
                }
            }
        }
        if out.is_empty() {
            out.push("Active".to_string());
        }
        out
    });

    let ts_us = now_timestamp_us();
    let row = sqlx::query(
        r#"
        UPDATE user_profiles
        SET active_persona_did = COALESCE(NULLIF($2, ''), active_persona_did),
            display_name = COALESCE($3, display_name),
            pen_name = COALESCE($4, pen_name),
            bio = COALESCE($5, bio),
            avatar_asset_id = COALESCE($6, avatar_asset_id),
            avatar_url = COALESCE($7, avatar_url),
            avatar_thumb_url = COALESCE($8, avatar_thumb_url),
            website = COALESCE($9, website),
            location = COALESCE($10, location),
            locale = COALESCE($11, locale),
            timezone = COALESCE($12, timezone),
            preferred_format = COALESCE($13, preferred_format),
            appearance_mode = COALESCE($14, appearance_mode),
            last_active_tab = COALESCE($15, last_active_tab),
            last_doc_path = COALESCE($16, last_doc_path),
            ui_locale = COALESCE($18, ui_locale),
            default_input_locale = COALESCE($19, default_input_locale),
            preferred_ui_locales = COALESCE($20, preferred_ui_locales),
            preferred_input_locales = COALESCE($21, preferred_input_locales),
            willow_sync_enabled = COALESCE($22, willow_sync_enabled),
            profile_nav_width = COALESCE($23, profile_nav_width),
            preferences_nav_width = COALESCE($24, preferences_nav_width),
            profile_nav_collapsed = COALESCE($25, profile_nav_collapsed),
            preferences_nav_collapsed = COALESCE($26, preferences_nav_collapsed),
            guides_nav_width = COALESCE($27, guides_nav_width),
            guides_nav_collapsed = COALESCE($28, guides_nav_collapsed),
            docs_nav_width = COALESCE($29, docs_nav_width),
            docs_nav_collapsed = COALESCE($30, docs_nav_collapsed),
            scratchpad_collabs_collapsed = COALESCE($31, scratchpad_collabs_collapsed),
            presence_status = COALESCE($32, presence_status),
            show_presence_status = COALESCE($33, show_presence_status),
            presence_statuses = COALESCE($34, presence_statuses),
            willow_timestamp_us = $17,
            updated_at = NOW()
        WHERE did_peer = $1
        RETURNING
            did_peer, active_persona_did, display_name, pen_name, bio,
            avatar_asset_id, avatar_url, avatar_thumb_url, website, location,
            locale, timezone, preferred_format, appearance_mode,
            ui_locale, default_input_locale, preferred_ui_locales, preferred_input_locales,
            sync_plan_tier, willow_sync_enabled,
            profile_nav_width, preferences_nav_width,
            profile_nav_collapsed, preferences_nav_collapsed,
            guides_nav_width, guides_nav_collapsed,
            docs_nav_width, docs_nav_collapsed,
            scratchpad_collabs_collapsed,
            presence_status, show_presence_status, presence_statuses,
            last_active_tab, last_doc_path, provider_given_name, provider_family_name,
            provider_account_id, provider_name, provider_scopes, email_verified,
            to_char(auth_created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS auth_created_at,
            to_char(last_sign_in_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_sign_in_at,
            last_sign_in_ip, last_user_agent, provider_raw_json,
            willow_namespace, willow_subspace, willow_path, willow_timestamp_us
        "#,
    )
    .bind(did_peer)
    .bind(input.active_persona_did.as_deref().map(str::trim))
    .bind(input.display_name.as_deref().map(str::trim))
    .bind(input.pen_name.as_deref().map(str::trim))
    .bind(input.bio.as_deref().map(str::trim))
    .bind(input.avatar_asset_id.as_deref().map(str::trim))
    .bind(input.avatar_url.as_deref().map(str::trim))
    .bind(input.avatar_thumb_url.as_deref().map(str::trim))
    .bind(input.website.as_deref().map(str::trim))
    .bind(input.location.as_deref().map(str::trim))
    .bind(input.locale.as_deref().map(str::trim))
    .bind(input.timezone.as_deref().map(str::trim))
    .bind(input.preferred_format.as_deref().map(str::trim))
    .bind(input.appearance_mode.as_deref().map(str::trim))
    .bind(input.last_active_tab.as_deref().map(str::trim))
    .bind(input.last_doc_path.as_deref().map(str::trim))
    .bind(ts_us)
    .bind(input.ui_locale.as_deref().map(str::trim))
    .bind(input.default_input_locale.as_deref().map(str::trim))
    .bind(input.preferred_ui_locales.as_deref())
    .bind(input.preferred_input_locales.as_deref())
    .bind(input.willow_sync_enabled)
    .bind(input.profile_nav_width)
    .bind(input.preferences_nav_width)
    .bind(input.profile_nav_collapsed)
    .bind(input.preferences_nav_collapsed)
    .bind(input.guides_nav_width)
    .bind(input.guides_nav_collapsed)
    .bind(input.docs_nav_width)
    .bind(input.docs_nav_collapsed)
    .bind(input.scratchpad_collabs_collapsed)
    .bind(clean_presence_status.as_deref())
    .bind(input.show_presence_status)
    .bind(clean_presence_statuses.as_deref())
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| format!("Failed to update profile: {e}"))?;

    let updated = profile_from_row(&row)?;

    // Keep default persona aligned with primary profile edits
    let _ = sqlx::query(
        r#"
        UPDATE user_personas
        SET display_name = $2,
            handle = $3,
            bio = $4,
            avatar_asset_id = $5,
            avatar_url = $6,
            avatar_thumb_url = $7,
            willow_timestamp_us = $8,
            updated_at = NOW()
        WHERE persona_did = $1 AND owner_did = $1
        "#,
    )
    .bind(did_peer)
    .bind(&updated.display_name)
    .bind(&updated.pen_name)
    .bind(&updated.bio)
    .bind(&updated.avatar_asset_id)
    .bind(&updated.avatar_url)
    .bind(&updated.avatar_thumb_url)
    .bind(ts_us)
    .execute(&mut *tx)
    .await;

    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(updated)
}

pub async fn save_avatar_asset(
    pool: &PgPool,
    owner_did: &str,
    target_persona_did: Option<&str>,
    derivatives: Vec<ImageDerivative>,
) -> Result<AvatarUploadResult, String> {
    let asset_id = random_token("ast", 12);
    let ts_us = now_timestamp_us();
    let persona_did = target_persona_did
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(owner_did);

    let mut tx = begin_tenant_tx(pool, owner_did, persona_did).await?;

    let owns = sqlx::query(
        "SELECT is_default FROM user_personas WHERE persona_did = $1 AND owner_did = $2 LIMIT 1",
    )
    .bind(persona_did)
    .bind(owner_did)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;

    let Some(persona_row) = owns else {
        return Err("Target persona does not belong to your account.".to_string());
    };
    let is_default: bool = persona_row.try_get("is_default").unwrap_or(false);

    for d in &derivatives {
        let willow_path = format!("/media/{asset_id}/{}", d.variant);
        sqlx::query(
            r#"
            INSERT INTO media_assets (
                asset_id, variant, owner_did, persona_did,
                mime_type, width, height, byte_length, payload_digest,
                willow_namespace, willow_subspace, willow_path, willow_timestamp_us,
                bytes
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'exonovel', $3, $10, $11, $12)
            "#,
        )
        .bind(&asset_id)
        .bind(d.variant)
        .bind(owner_did)
        .bind(persona_did)
        .bind(d.mime_type)
        .bind(d.width)
        .bind(d.height)
        .bind(d.bytes.len() as i64)
        .bind(&d.payload_digest)
        .bind(&willow_path)
        .bind(ts_us)
        .bind(&d.bytes)
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("Failed to store image variant: {e}"))?;
    }

    let thumb_url = format!("/api/media/{asset_id}/thumb");
    let medium_url = format!("/api/media/{asset_id}/medium");
    let large_url = format!("/api/media/{asset_id}/large");

    let _ = sqlx::query(
        r#"
        UPDATE user_personas
        SET avatar_asset_id = $2, avatar_url = $3, avatar_thumb_url = $4, willow_timestamp_us = $5, updated_at = NOW()
        WHERE persona_did = $1 AND owner_did = $6
        "#,
    )
    .bind(persona_did)
    .bind(&asset_id)
    .bind(&medium_url)
    .bind(&thumb_url)
    .bind(ts_us)
    .bind(owner_did)
    .execute(&mut *tx)
    .await;

    if is_default {
        let _ = sqlx::query(
            r#"
            UPDATE user_profiles
            SET avatar_asset_id = $2, avatar_url = $3, avatar_thumb_url = $4, willow_timestamp_us = $5, updated_at = NOW()
            WHERE did_peer = $1
            "#,
        )
        .bind(owner_did)
        .bind(&asset_id)
        .bind(&medium_url)
        .bind(&thumb_url)
        .bind(ts_us)
        .execute(&mut *tx)
        .await;
    }

    tx.commit().await.map_err(|e| e.to_string())?;

    Ok(AvatarUploadResult {
        asset_id,
        thumb_url,
        medium_url,
        large_url,
    })
}

pub async fn load_media_variant(
    pool: &PgPool,
    asset_id: &str,
    variant: &str,
) -> Option<(String, String, Vec<u8>)> {
    if !["thumb", "medium", "large"].contains(&variant) {
        return None;
    }
    let row = sqlx::query(
        "SELECT mime_type, payload_digest, bytes FROM exo_load_media_variant($1, $2) LIMIT 1",
    )
    .bind(asset_id)
    .bind(variant)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten()?;

    Some((
        row.try_get("mime_type").ok()?,
        row.try_get("payload_digest").ok()?,
        row.try_get("bytes").ok()?,
    ))
}

async fn count_active_system_admins_excluding(
    pool: &PgPool,
    exclude_email: Option<&str>,
    exclude_did: Option<&str>,
) -> Result<i64, String> {
    let allowlist_remaining: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)
        FROM system_admin_allowlist s
        WHERE s.enabled = TRUE
          AND NOT (
              ($1::text IS NOT NULL AND LOWER(s.email) = LOWER($1))
              OR ($2::text IS NOT NULL AND s.did_peer = $2)
          )
          AND NOT EXISTS (
              SELECT 1 FROM user_identities ui
              WHERE (ui.did_peer = s.did_peer OR (ui.email IS NOT NULL AND LOWER(ui.email) = LOWER(s.email)))
                AND ui.account_status <> 'active'
          )
        "#,
    )
    .bind(exclude_email.map(str::trim).filter(|s| !s.is_empty()))
    .bind(exclude_did.map(str::trim).filter(|s| !s.is_empty()))
    .fetch_one(pool)
    .await
    .map_err(|e| e.to_string())?;

    let identities_remaining: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)
        FROM user_identities ui
        WHERE ui.account_role = 'admin'
          AND ui.account_status = 'active'
          AND NOT (
              ($1::text IS NOT NULL AND ui.email IS NOT NULL AND LOWER(ui.email) = LOWER($1))
              OR ($2::text IS NOT NULL AND ui.did_peer = $2)
          )
        "#,
    )
    .bind(exclude_email.map(str::trim).filter(|s| !s.is_empty()))
    .bind(exclude_did.map(str::trim).filter(|s| !s.is_empty()))
    .fetch_one(pool)
    .await
    .map_err(|e| e.to_string())?;

    Ok(allowlist_remaining + identities_remaining)
}

pub async fn update_identity_account_role(
    pool: &PgPool,
    did_peer: &str,
    account_role: Option<&str>,
    account_status: Option<&str>,
) -> Result<(), String> {
    if let Some(role) = account_role {
        if !["user", "moderator", "admin"].contains(&role.trim()) {
            return Err("Role must be user, moderator, or admin.".to_string());
        }
    }
    if let Some(status) = account_status {
        if !["active", "restricted", "suspended"].contains(&status.trim()) {
            return Err("Account status must be active, restricted, or suspended.".to_string());
        }
    }

    let row = sqlx::query(
        "SELECT email, account_role, account_status FROM user_identities WHERE did_peer = $1 LIMIT 1",
    )
    .bind(did_peer)
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?;

    let Some(r) = row else {
        return Err("Identity record not found.".to_string());
    };
    let existing_email: Option<String> = r.try_get("email").unwrap_or(None);
    let current_role: String = r.try_get("account_role").unwrap_or_else(|_| "user".to_string());
    let current_status: String = r.try_get("account_status").unwrap_or_else(|_| "active".to_string());
    let next_role = account_role.map(str::trim).unwrap_or(current_role.as_str());
    let next_status = account_status.map(str::trim).unwrap_or(current_status.as_str());

    let removing_admin =
        current_role == "admin" && (next_role != "admin" || next_status != "active");
    if removing_admin
        && count_active_system_admins_excluding(pool, existing_email.as_deref(), Some(did_peer)).await?
            == 0
    {
        return Err("Cannot remove or suspend the last remaining active system administrator.".to_string());
    }

    sqlx::query(
        r#"
        UPDATE user_identities
        SET account_role = COALESCE($2, account_role),
            account_status = COALESCE($3, account_status),
            updated_at = NOW()
        WHERE did_peer = $1
        "#,
    )
    .bind(did_peer)
    .bind(account_role.map(str::trim))
    .bind(account_status.map(str::trim))
    .execute(pool)
    .await
    .map_err(|e| e.to_string())?;

    if let Some(em) = existing_email.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if next_role == "admin" && next_status == "active" {
            let _ = sqlx::query(
                r#"
                INSERT INTO system_admin_allowlist (email, did_peer, enabled, note, added_by, updated_at)
                VALUES ($1, $2, TRUE, 'Synced from Registered Accounts role', 'system', NOW())
                ON CONFLICT (email) DO UPDATE
                SET did_peer = COALESCE(EXCLUDED.did_peer, system_admin_allowlist.did_peer),
                    enabled = TRUE,
                    updated_at = NOW()
                "#,
            )
            .bind(em.to_lowercase())
            .bind(did_peer)
            .execute(pool)
            .await;
        } else if removing_admin {
            let _ = sqlx::query(
                "UPDATE system_admin_allowlist SET enabled = FALSE, updated_at = NOW() WHERE did_peer = $1 OR LOWER(email) = LOWER($2)",
            )
            .bind(did_peer)
            .bind(em)
            .execute(pool)
            .await;
        }
    }
    Ok(())
}

pub fn evaluate_allowlist_access(enabled: bool, status: &str) -> bool {
    if !enabled {
        return false;
    }
    let trimmed = status.trim();
    ["admin", "moderator", "reader"].contains(&trimmed)
}

pub async fn is_authorized_for_docs(
    pool: Option<&PgPool>,
    did_peer: Option<&str>,
    email: Option<&str>,
) -> bool {
    let normalized_email = email.map(|e| e.trim().to_lowercase());
    let Some(db) = pool else {
        return false;
    };

    let row = sqlx::query(
        r#"
        SELECT status, enabled
        FROM docs_access_allowlist
        WHERE ($1::text IS NOT NULL AND did_peer = $1)
           OR ($2::text IS NOT NULL AND LOWER(email) = LOWER($2))
        ORDER BY enabled DESC
        LIMIT 1
        "#,
    )
    .bind(did_peer)
    .bind(normalized_email)
    .fetch_optional(db)
    .await
    .ok()
    .flatten();

    match row {
        Some(r) => {
            let status: String = r.try_get("status").unwrap_or_default();
            let enabled: bool = r.try_get("enabled").unwrap_or(false);
            evaluate_allowlist_access(enabled, &status)
        }
        None => false,
    }
}

pub fn evaluate_system_admin_access(
    account_role: &str,
    account_status: &str,
    system_allowlist_enabled: Option<bool>,
) -> bool {
    let status = account_status.trim();
    if status == "suspended" || status == "restricted" {
        return false;
    }
    if let Some(enabled) = system_allowlist_enabled {
        return enabled;
    }
    account_role.trim() == "admin" && (status.is_empty() || status == "active")
}

pub async fn is_system_admin(
    pool: Option<&PgPool>,
    did_peer: Option<&str>,
    email: Option<&str>,
    account_role: &str,
    account_status: &str,
) -> bool {
    let status = account_status.trim();
    if status == "suspended" || status == "restricted" {
        return false;
    }

    let normalized_email = email.map(|e| e.trim().to_lowercase());
    let allowlist_enabled = if let Some(db) = pool {
        sqlx::query_scalar::<_, bool>(
            r#"
            SELECT enabled
            FROM system_admin_allowlist
            WHERE ($1::text IS NOT NULL AND did_peer = $1)
               OR ($2::text IS NOT NULL AND LOWER(email) = LOWER($2))
            ORDER BY enabled DESC
            LIMIT 1
            "#,
        )
        .bind(did_peer)
        .bind(normalized_email)
        .fetch_optional(db)
        .await
        .ok()
        .flatten()
    } else {
        None
    };

    evaluate_system_admin_access(account_role, account_status, allowlist_enabled)
}

pub async fn list_identities(pool: &PgPool) -> Result<Vec<IdentityRecord>, String> {
    let rows = sqlx::query(
        r#"
        SELECT
            ui.did_peer,
            ui.public_key,
            ui.email,
            ui.auth_user_id,
            ui.provider,
            ui.account_role,
            ui.account_status,
            to_char(ui.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS ui_created_at,
            COALESCE(da.status, 'none') AS docs_status,
            COALESCE(da.enabled, FALSE) AS docs_allowed,
            da.role AS docs_role
        FROM user_identities ui
        LEFT JOIN LATERAL (
            SELECT a.status, a.enabled, a.role
            FROM docs_access_allowlist a
            WHERE a.did_peer = ui.did_peer
               OR (ui.email IS NOT NULL AND LOWER(a.email) = LOWER(ui.email))
            ORDER BY a.enabled DESC
            LIMIT 1
        ) da ON TRUE
        ORDER BY ui.created_at DESC
        LIMIT 100
        "#,
    )
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        let did_peer: String = r.try_get("did_peer").map_err(|e| e.to_string())?;
        let provider: String = r.try_get("provider").map_err(|e| e.to_string())?;
        let mut tx = begin_tenant_tx(pool, &did_peer, "").await?;
        let p_row = sqlx::query(
            r#"
            SELECT
                did_peer, active_persona_did, display_name, pen_name, bio,
                avatar_asset_id, avatar_url, avatar_thumb_url, website, location,
                locale, timezone, preferred_format, appearance_mode,
                ui_locale, default_input_locale, preferred_ui_locales, preferred_input_locales,
                sync_plan_tier, willow_sync_enabled,
                profile_nav_width, preferences_nav_width,
                profile_nav_collapsed, preferences_nav_collapsed,
                guides_nav_width, guides_nav_collapsed,
                docs_nav_width, docs_nav_collapsed,
                scratchpad_collabs_collapsed,
                presence_status, show_presence_status, presence_statuses,
                last_active_tab, last_doc_path, provider_given_name, provider_family_name,
                provider_account_id, provider_name, provider_scopes, email_verified,
                to_char(auth_created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS auth_created_at,
                COALESCE(to_char(last_sign_in_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '') AS last_sign_in_at,
                last_sign_in_ip, last_user_agent, provider_raw_json,
                willow_namespace, willow_subspace, willow_path, willow_timestamp_us
            FROM user_profiles
            WHERE did_peer = $1
            LIMIT 1
            "#,
        )
        .bind(&did_peer)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
        tx.commit().await.map_err(|e| e.to_string())?;

        let profile = match p_row {
            Some(pr) => profile_from_row(&pr)?,
            None => UserProfile {
                did_peer: did_peer.clone(),
                active_persona_did: did_peer.clone(),
                preferred_format: "novel".to_string(),
                appearance_mode: "system".to_string(),
                ui_locale: "en".to_string(),
                default_input_locale: "en".to_string(),
                preferred_ui_locales: vec!["en".to_string()],
                preferred_input_locales: vec!["en".to_string()],
                sync_plan_tier: "free".to_string(),
                profile_nav_width: 260,
                preferences_nav_width: 260,
                guides_nav_width: 260,
                docs_nav_width: 320,
                presence_status: "Active".to_string(),
                show_presence_status: true,
                presence_statuses: vec!["Active".to_string(), "Working".to_string(), "Away".to_string()],
                last_active_tab: "workspace".to_string(),
                provider_name: provider.clone(),
                provider_raw_json: serde_json::json!({}),
                willow_namespace: "exonovel".to_string(),
                willow_subspace: did_peer.clone(),
                willow_path: "/profile".to_string(),
                ..Default::default()
            },
        };

        out.push(IdentityRecord {
            did_peer,
            public_key: r.try_get("public_key").unwrap_or_default(),
            email: r.try_get("email").unwrap_or(None),
            auth_user_id: r.try_get("auth_user_id").map_err(|e| e.to_string())?,
            provider,
            account_role: r.try_get("account_role").unwrap_or_else(|_| "user".to_string()),
            account_status: r.try_get("account_status").unwrap_or_else(|_| "active".to_string()),
            created_at: r.try_get("ui_created_at").map_err(|e| e.to_string())?,
            profile,
            docs_status: r.try_get("docs_status").unwrap_or_else(|_| "none".to_string()),
            docs_allowed: r.try_get("docs_allowed").unwrap_or(false),
            docs_role: r.try_get("docs_role").unwrap_or(None),
        });
    }
    Ok(out)
}

pub async fn list_allowlist(pool: &PgPool) -> Result<Vec<AllowlistEntry>, String> {
    let rows = sqlx::query(
        r#"
        SELECT
            COALESCE(a.did_peer, ui.did_peer) AS did_peer,
            COALESCE(NULLIF(wd.display_name, ''), NULLIF(SPLIT_PART(a.email, '@', 1), ''), COALESCE(a.did_peer, ui.did_peer, a.email)) AS display_name,
            COALESCE(wd.avatar_thumb_url, '') AS avatar_thumb_url,
            a.email,
            a.status,
            a.enabled,
            a.role,
            a.note,
            a.added_by,
            to_char(a.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
        FROM docs_access_allowlist a
        LEFT JOIN user_identities ui
            ON (a.did_peer IS NOT NULL AND ui.did_peer = a.did_peer)
            OR (a.did_peer IS NULL AND ui.email IS NOT NULL AND LOWER(ui.email) = LOWER(a.email))
        LEFT JOIN LATERAL exo_writer_display(COALESCE(a.did_peer, ui.did_peer), '') wd ON TRUE
        ORDER BY CASE WHEN a.status = 'admin' THEN 0 ELSE 1 END, display_name ASC
        "#,
    )
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    rows.into_iter()
        .map(|r| {
            Ok(AllowlistEntry {
                did_peer: r.try_get("did_peer").unwrap_or(None),
                display_name: r.try_get("display_name").unwrap_or_default(),
                avatar_thumb_url: r.try_get("avatar_thumb_url").unwrap_or_default(),
                email: r.try_get("email").map_err(|e| e.to_string())?,
                status: r.try_get("status").unwrap_or_else(|_| "reader".to_string()),
                enabled: r.try_get("enabled").map_err(|e| e.to_string())?,
                role: r.try_get("role").map_err(|e| e.to_string())?,
                note: r.try_get("note").map_err(|e| e.to_string())?,
                added_by: r.try_get("added_by").map_err(|e| e.to_string())?,
                updated_at: r.try_get("updated_at").map_err(|e| e.to_string())?,
            })
        })
        .collect()
}

pub async fn upsert_allowlist_entry(
    pool: &PgPool,
    did_peer: Option<&str>,
    email: Option<&str>,
    status: &str,
    note: &str,
    added_by: &str,
) -> Result<AllowlistEntry, String> {
    let clean_status = status.trim().to_lowercase();
    if !["admin", "moderator", "reader", "pending", "suspended"].contains(&clean_status.as_str()) {
        return Err("Status must be admin, moderator, reader, pending, or suspended.".to_string());
    }

    let clean_did = did_peer
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let clean_email = email
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty());

    let (resolved_did, resolved_email) = match (clean_did, clean_email) {
        (Some(did), email_opt) => {
            let row = sqlx::query("SELECT email FROM user_identities WHERE did_peer = $1 LIMIT 1")
                .bind(&did)
                .fetch_optional(pool)
                .await
                .map_err(|e| e.to_string())?;
            let found_email: Option<String> = row.and_then(|r| r.try_get("email").ok().flatten());
            let final_email = email_opt.or(found_email).unwrap_or_else(|| did.clone());
            (Some(did), final_email)
        }
        (None, Some(em)) => {
            let row = sqlx::query(
                "SELECT did_peer FROM user_identities WHERE LOWER(email) = LOWER($1) LIMIT 1",
            )
            .bind(&em)
            .fetch_optional(pool)
            .await
            .map_err(|e| e.to_string())?;
            let found_did: Option<String> = row.and_then(|r| r.try_get("did_peer").ok());
            (found_did, em)
        }
        (None, None) => return Err("Provide a did:peer ID or email address.".to_string()),
    };

    let final_status = clean_status;
    let final_role = match final_status.as_str() {
        "admin" => "admin",
        "moderator" => "moderator",
        _ => "reader",
    };
    let final_enabled = ["admin", "moderator", "reader"].contains(&final_status.as_str());

    let existing_entry = sqlx::query(
        r#"
        SELECT email
        FROM docs_access_allowlist
        WHERE ($1::text IS NOT NULL AND did_peer = $1)
           OR LOWER(email) = LOWER($2)
        LIMIT 1
        "#,
    )
    .bind(resolved_did.as_deref())
    .bind(&resolved_email)
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?;

    if let Some(row) = existing_entry {
        let existing_email: String = row.try_get("email").map_err(|e| e.to_string())?;
        sqlx::query(
            r#"
            UPDATE docs_access_allowlist
            SET did_peer = COALESCE($2, did_peer),
                status = $3,
                enabled = $4,
                role = $5,
                note = COALESCE(NULLIF($6, ''), note),
                updated_at = NOW()
            WHERE email = $1
            "#,
        )
        .bind(&existing_email)
        .bind(resolved_did.as_deref())
        .bind(final_status.as_str())
        .bind(final_enabled)
        .bind(final_role)
        .bind(note.trim())
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    } else {
        sqlx::query(
            r#"
            INSERT INTO docs_access_allowlist (email, did_peer, status, enabled, role, note, added_by, updated_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
            "#,
        )
        .bind(&resolved_email)
        .bind(resolved_did.as_deref())
        .bind(&final_status)
        .bind(final_enabled)
        .bind(final_role)
        .bind(note.trim())
        .bind(added_by)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    }

    let entries = list_allowlist(pool).await?;
    entries
        .into_iter()
        .find(|e| (resolved_did.is_some() && e.did_peer == resolved_did) || e.email == resolved_email)
        .ok_or_else(|| "Allowlist entry saved but could not be reloaded.".to_string())
}

pub async fn delete_allowlist_entry(
    pool: &PgPool,
    did_peer: Option<&str>,
    email: Option<&str>,
) -> Result<bool, String> {
    let res = if let Some(did) = did_peer.map(str::trim).filter(|s| !s.is_empty()) {
        sqlx::query("DELETE FROM docs_access_allowlist WHERE did_peer = $1")
            .bind(did)
            .execute(pool)
            .await
            .map_err(|e| e.to_string())?
    } else if let Some(em) = email.map(str::trim).filter(|s| !s.is_empty()) {
        sqlx::query("DELETE FROM docs_access_allowlist WHERE LOWER(email) = LOWER($1)")
            .bind(em)
            .execute(pool)
            .await
            .map_err(|e| e.to_string())?
    } else {
        return Err("Missing did_peer or email parameter.".to_string());
    };
    Ok(res.rows_affected() > 0)
}

pub async fn list_system_admin_allowlist(pool: &PgPool) -> Result<Vec<SystemAdminEntry>, String> {
    let rows = sqlx::query(
        r#"
        SELECT
            COALESCE(s.did_peer, ui.did_peer) AS did_peer,
            COALESCE(NULLIF(wd.display_name, ''), NULLIF(SPLIT_PART(s.email, '@', 1), ''), COALESCE(s.did_peer, ui.did_peer, s.email)) AS display_name,
            COALESCE(wd.avatar_thumb_url, '') AS avatar_thumb_url,
            s.email,
            s.enabled,
            s.note,
            s.added_by,
            to_char(s.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
        FROM system_admin_allowlist s
        LEFT JOIN user_identities ui
            ON (s.did_peer IS NOT NULL AND ui.did_peer = s.did_peer)
            OR (s.did_peer IS NULL AND ui.email IS NOT NULL AND LOWER(ui.email) = LOWER(s.email))
        LEFT JOIN LATERAL exo_writer_display(COALESCE(s.did_peer, ui.did_peer), '') wd ON TRUE
        ORDER BY s.enabled DESC, display_name ASC
        "#,
    )
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    rows.into_iter()
        .map(|r| {
            Ok(SystemAdminEntry {
                did_peer: r.try_get("did_peer").unwrap_or(None),
                display_name: r.try_get("display_name").unwrap_or_default(),
                avatar_thumb_url: r.try_get("avatar_thumb_url").unwrap_or_default(),
                email: r.try_get("email").map_err(|e| e.to_string())?,
                enabled: r.try_get("enabled").map_err(|e| e.to_string())?,
                note: r.try_get("note").map_err(|e| e.to_string())?,
                added_by: r.try_get("added_by").map_err(|e| e.to_string())?,
                updated_at: r.try_get("updated_at").map_err(|e| e.to_string())?,
            })
        })
        .collect()
}

pub async fn upsert_system_admin_entry(
    pool: &PgPool,
    did_peer: Option<&str>,
    email: Option<&str>,
    enabled: bool,
    note: &str,
    added_by: &str,
) -> Result<SystemAdminEntry, String> {
    let clean_did = did_peer
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let clean_email = email
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty());

    let (resolved_did, resolved_email) = match (clean_did, clean_email) {
        (Some(did), email_opt) => {
            let row = sqlx::query("SELECT email FROM user_identities WHERE did_peer = $1 LIMIT 1")
                .bind(&did)
                .fetch_optional(pool)
                .await
                .map_err(|e| e.to_string())?;
            let found_email: Option<String> = row.and_then(|r| r.try_get("email").ok().flatten());
            let final_email = email_opt.or(found_email).unwrap_or_else(|| did.clone());
            (Some(did), final_email)
        }
        (None, Some(em)) => {
            let row = sqlx::query(
                "SELECT did_peer FROM user_identities WHERE LOWER(email) = LOWER($1) LIMIT 1",
            )
            .bind(&em)
            .fetch_optional(pool)
            .await
            .map_err(|e| e.to_string())?;
            let found_did: Option<String> = row.and_then(|r| r.try_get("did_peer").ok());
            (found_did, em)
        }
        (None, None) => return Err("Provide a did:peer ID or email address.".to_string()),
    };

    if !enabled
        && count_active_system_admins_excluding(
            pool,
            Some(&resolved_email),
            resolved_did.as_deref(),
        )
        .await?
            == 0
    {
        return Err("Cannot disable the last remaining active system administrator.".to_string());
    }

    let existing_entry = sqlx::query(
        r#"
        SELECT email
        FROM system_admin_allowlist
        WHERE ($1::text IS NOT NULL AND did_peer = $1)
           OR LOWER(email) = LOWER($2)
        LIMIT 1
        "#,
    )
    .bind(resolved_did.as_deref())
    .bind(&resolved_email)
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?;

    if let Some(row) = existing_entry {
        let existing_email: String = row.try_get("email").map_err(|e| e.to_string())?;
        sqlx::query(
            r#"
            UPDATE system_admin_allowlist
            SET did_peer = COALESCE($2, did_peer),
                enabled = $3,
                note = COALESCE(NULLIF($4, ''), note),
                updated_at = NOW()
            WHERE email = $1
            "#,
        )
        .bind(&existing_email)
        .bind(resolved_did.as_deref())
        .bind(enabled)
        .bind(note.trim())
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    } else {
        sqlx::query(
            r#"
            INSERT INTO system_admin_allowlist (email, did_peer, enabled, note, added_by, updated_at)
            VALUES ($1, $2, $3, $4, $5, NOW())
            "#,
        )
        .bind(&resolved_email)
        .bind(resolved_did.as_deref())
        .bind(enabled)
        .bind(note.trim())
        .bind(added_by)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    }

    let next_role = if enabled { "admin" } else { "user" };
    let _ = sqlx::query(
        r#"
        UPDATE user_identities
        SET account_role = $1,
            updated_at = NOW()
        WHERE ($2::text IS NOT NULL AND did_peer = $2)
           OR (email IS NOT NULL AND LOWER(email) = LOWER($3))
        "#,
    )
    .bind(next_role)
    .bind(resolved_did.as_deref())
    .bind(&resolved_email)
    .execute(pool)
    .await;

    let entries = list_system_admin_allowlist(pool).await?;
    entries
        .into_iter()
        .find(|e| (resolved_did.is_some() && e.did_peer == resolved_did) || e.email == resolved_email)
        .ok_or_else(|| "System administrator entry saved but could not be reloaded.".to_string())
}

pub async fn delete_system_admin_entry(
    pool: &PgPool,
    did_peer: Option<&str>,
    email: Option<&str>,
) -> Result<bool, String> {
    let clean_did = did_peer.map(str::trim).filter(|s| !s.is_empty());
    let clean_email = email.map(str::trim).filter(|s| !s.is_empty());
    if clean_did.is_none() && clean_email.is_none() {
        return Err("Missing did_peer or email parameter.".to_string());
    }

    if count_active_system_admins_excluding(pool, clean_email, clean_did).await? == 0 {
        return Err("Cannot remove the last remaining active system administrator.".to_string());
    }

    let res = if let Some(did) = clean_did {
        sqlx::query("DELETE FROM system_admin_allowlist WHERE did_peer = $1")
            .bind(did)
            .execute(pool)
            .await
            .map_err(|e| e.to_string())?
    } else {
        sqlx::query("DELETE FROM system_admin_allowlist WHERE LOWER(email) = LOWER($1)")
            .bind(clean_email.unwrap_or_default())
            .execute(pool)
            .await
            .map_err(|e| e.to_string())?
    };

    if res.rows_affected() > 0 {
        let _ = sqlx::query(
            r#"
            UPDATE user_identities
            SET account_role = 'user',
                updated_at = NOW()
            WHERE ($1::text IS NOT NULL AND did_peer = $1)
               OR ($2::text IS NOT NULL AND email IS NOT NULL AND LOWER(email) = LOWER($2))
            "#,
        )
        .bind(clean_did)
        .bind(clean_email)
        .execute(pool)
        .await;
    }

    Ok(res.rows_affected() > 0)
}

pub async fn ensure_system_groups_for_user(
    pool: &PgPool,
    owner_did: &str,
    persona_did: &str,
) -> Result<(String, String), String> {
    let clean_persona = if persona_did.trim().is_empty() {
        owner_did
    } else {
        persona_did.trim()
    };
    let ts_us = now_timestamp_us();
    let specs = [
        (
            "collaborators",
            "Collaborators",
            "Co-writers invited to draft, edit, and remix together.",
            "collaboration",
        ),
        (
            "readers",
            "Readers",
            "Readers invited to follow and read your shared drafts and works.",
            "readership",
        ),
    ];

    let mut tx = begin_tenant_tx(pool, owner_did, clean_persona).await?;
    for (kind, name, desc, scope) in specs {
        let gid = random_token("grp", 12);
        let willow_path = format!("/groups/{gid}");
        let _ = sqlx::query(
            r#"
            INSERT INTO groups (
                group_id, owner_did, created_by_persona_did, name, description,
                group_kind, context_scope,
                willow_namespace, willow_subspace, willow_path, willow_timestamp_us
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, 'exonovel', $2, $8, $9)
            ON CONFLICT (owner_did, group_kind) WHERE group_kind IN ('collaborators', 'readers')
            DO NOTHING
            "#,
        )
        .bind(&gid)
        .bind(owner_did)
        .bind(clean_persona)
        .bind(name)
        .bind(desc)
        .bind(kind)
        .bind(scope)
        .bind(&willow_path)
        .bind(ts_us)
        .execute(&mut *tx)
        .await;
    }

    let rows = sqlx::query(
        r#"
        SELECT group_id, group_kind
        FROM groups
        WHERE owner_did = $1 AND group_kind IN ('collaborators', 'readers')
        "#,
    )
    .bind(owner_did)
    .fetch_all(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;

    let mut collab_id = String::new();
    let mut readers_id = String::new();
    for r in rows {
        let gid: String = r.try_get("group_id").unwrap_or_default();
        let kind: String = r.try_get("group_kind").unwrap_or_default();
        if kind == "collaborators" {
            collab_id = gid.clone();
        } else if kind == "readers" {
            readers_id = gid.clone();
        }
        if !gid.is_empty() {
            let member_path = format!("/groups/{gid}/members/{owner_did}");
            let _ = sqlx::query(
                r#"
                INSERT INTO group_members (
                    group_id, member_owner_did, member_persona_did, role, invited_by_did,
                    willow_namespace, willow_subspace, willow_path, willow_timestamp_us
                )
                VALUES ($1, $2, $3, 'manager', $2, 'exonovel', $2, $4, $5)
                ON CONFLICT (group_id, member_owner_did) DO NOTHING
                "#,
            )
            .bind(&gid)
            .bind(owner_did)
            .bind(clean_persona)
            .bind(&member_path)
            .bind(ts_us)
            .execute(&mut *tx)
            .await;
        }
    }
    tx.commit().await.map_err(|e| e.to_string())?;

    Ok((collab_id, readers_id))
}

pub async fn add_member_to_group(
    pool: &PgPool,
    group_id: &str,
    member_owner_did: &str,
    member_persona_did: &str,
    invited_by_did: &str,
    role: &str,
) -> Result<(), String> {
    let ts_us = now_timestamp_us();
    let member_path = format!("/groups/{group_id}/members/{member_owner_did}");
    let clean_role = if role == "manager" { "manager" } else { "member" };
    let clean_persona = if member_persona_did.trim().is_empty() {
        member_owner_did
    } else {
        member_persona_did.trim()
    };
    let mut tx = begin_tenant_tx(pool, invited_by_did, "").await?;
    sqlx::query(
        r#"
        INSERT INTO group_members (
            group_id, member_owner_did, member_persona_did, role, invited_by_did,
            willow_namespace, willow_subspace, willow_path, willow_timestamp_us
        )
        VALUES ($1, $2, $3, $4, $5, 'exonovel', $2, $6, $7)
        ON CONFLICT (group_id, member_owner_did) DO NOTHING
        "#,
    )
    .bind(group_id)
    .bind(member_owner_did)
    .bind(clean_persona)
    .bind(clean_role)
    .bind(invited_by_did)
    .bind(&member_path)
    .bind(ts_us)
    .execute(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(())
}

pub async fn create_group(
    pool: &PgPool,
    owner_did: &str,
    persona_did: &str,
    name: &str,
    description: &str,
) -> Result<GroupView, String> {
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err("Group name is required.".to_string());
    }
    let group_id = random_token("grp", 12);
    let ts_us = now_timestamp_us();
    let willow_path = format!("/groups/{group_id}");

    let mut tx = begin_tenant_tx(pool, owner_did, persona_did).await?;
    sqlx::query(
        r#"
        INSERT INTO groups (
            group_id, owner_did, created_by_persona_did, name, description,
            group_kind, context_scope,
            willow_namespace, willow_subspace, willow_path, willow_timestamp_us
        )
        VALUES ($1, $2, $3, $4, $5, 'custom', 'both', 'exonovel', $2, $6, $7)
        "#,
    )
    .bind(&group_id)
    .bind(owner_did)
    .bind(persona_did)
    .bind(clean_name)
    .bind(description.trim())
    .bind(&willow_path)
    .bind(ts_us)
    .execute(&mut *tx)
    .await
    .map_err(|e| format!("Failed to create group: {e}"))?;

    let member_path = format!("/groups/{group_id}/members/{owner_did}");
    sqlx::query(
        r#"
        INSERT INTO group_members (
            group_id, member_owner_did, member_persona_did, role, invited_by_did,
            willow_namespace, willow_subspace, willow_path, willow_timestamp_us
        )
        VALUES ($1, $2, $3, 'manager', $2, 'exonovel', $2, $4, $5)
        "#,
    )
    .bind(&group_id)
    .bind(owner_did)
    .bind(persona_did)
    .bind(&member_path)
    .bind(ts_us)
    .execute(&mut *tx)
    .await
    .map_err(|e| format!("Failed to add creator as group manager: {e}"))?;
    tx.commit().await.map_err(|e| e.to_string())?;

    let groups = list_groups_for_user(pool, owner_did).await?;
    groups
        .into_iter()
        .find(|g| g.group_id == group_id)
        .ok_or_else(|| "Group created but could not be reloaded.".to_string())
}

pub async fn list_groups_for_user(pool: &PgPool, owner_did: &str) -> Result<Vec<GroupView>, String> {
    let _ = ensure_system_groups_for_user(pool, owner_did, owner_did).await;
    let mut tx = begin_tenant_tx(pool, owner_did, "").await?;
    let rows = sqlx::query(
        r#"
        SELECT
            g.group_id, g.owner_did, g.created_by_persona_did, g.name, g.description,
            COALESCE(NULLIF(g.group_kind, ''), 'custom') AS group_kind,
            COALESCE(NULLIF(g.context_scope, ''), 'both') AS context_scope,
            g.willow_path, g.willow_timestamp_us,
            to_char(g.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
            COALESCE(my_m.role, CASE WHEN g.owner_did = $1 THEN 'manager' ELSE 'member' END) AS my_role
        FROM groups g
        LEFT JOIN group_members my_m
            ON my_m.group_id = g.group_id AND my_m.member_owner_did = $1
        WHERE g.owner_did = $1 OR my_m.member_owner_did IS NOT NULL
        ORDER BY
            CASE
                WHEN g.owner_did = $1 AND g.group_kind = 'collaborators' THEN 0
                WHEN g.owner_did = $1 AND g.group_kind = 'readers' THEN 1
                ELSE 2
            END,
            g.created_at DESC
        "#,
    )
    .bind(owner_did)
    .fetch_all(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;

    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        let group_id: String = r.try_get("group_id").map_err(|e| e.to_string())?;
        let member_rows = sqlx::query(
            r#"
            SELECT
                gm.member_owner_did,
                gm.member_persona_did,
                COALESCE(NULLIF(wd.display_name, ''), gm.member_owner_did) AS display_name,
                COALESCE(wd.avatar_thumb_url, '') AS avatar_thumb_url,
                gm.role,
                to_char(gm.joined_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS joined_at
            FROM group_members gm
            LEFT JOIN LATERAL exo_writer_display(gm.member_owner_did, gm.member_persona_did) wd ON TRUE
            WHERE gm.group_id = $1
            ORDER BY CASE WHEN gm.role = 'manager' THEN 0 ELSE 1 END, gm.joined_at ASC
            "#,
        )
        .bind(&group_id)
        .fetch_all(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;

        let members = member_rows
            .into_iter()
            .map(|mr| GroupMemberView {
                member_owner_did: mr.try_get("member_owner_did").unwrap_or_default(),
                member_persona_did: mr.try_get("member_persona_did").unwrap_or_default(),
                display_name: mr.try_get("display_name").unwrap_or_default(),
                avatar_thumb_url: mr.try_get("avatar_thumb_url").unwrap_or_default(),
                role: mr.try_get("role").unwrap_or_else(|_| "member".to_string()),
                joined_at: mr.try_get("joined_at").unwrap_or_default(),
            })
            .collect();

        out.push(GroupView {
            group_id,
            owner_did: r.try_get("owner_did").unwrap_or_default(),
            created_by_persona_did: r.try_get("created_by_persona_did").unwrap_or_default(),
            name: r.try_get("name").unwrap_or_default(),
            description: r.try_get("description").unwrap_or_default(),
            group_kind: r.try_get("group_kind").unwrap_or_else(|_| "custom".to_string()),
            context_scope: r.try_get("context_scope").unwrap_or_else(|_| "both".to_string()),
            my_role: r.try_get("my_role").unwrap_or_else(|_| "member".to_string()),
            willow_path: r.try_get("willow_path").unwrap_or_default(),
            willow_timestamp_us: r.try_get("willow_timestamp_us").unwrap_or(0),
            created_at: r.try_get("created_at").unwrap_or_default(),
            members,
        });
    }
    tx.commit().await.map_err(|e| e.to_string())?;

    Ok(out)
}

pub async fn set_group_member_role(
    pool: &PgPool,
    actor_owner_did: &str,
    group_id: &str,
    target_member_did: &str,
    new_role: &str,
) -> Result<(), String> {
    let clean_role = new_role.trim();
    if !["manager", "member"].contains(&clean_role) {
        return Err("Group role must be manager or member.".to_string());
    }

    let mut tx = begin_tenant_tx(pool, actor_owner_did, "").await?;
    let auth_row = sqlx::query(
        r#"
        SELECT g.owner_did, gm.role AS actor_role
        FROM groups g
        LEFT JOIN group_members gm
            ON gm.group_id = g.group_id AND gm.member_owner_did = $2
        WHERE g.group_id = $1
        LIMIT 1
        "#,
    )
    .bind(group_id)
    .bind(actor_owner_did)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;

    let Some(r) = auth_row else {
        return Err("Group not found.".to_string());
    };
    let group_owner: String = r.try_get("owner_did").unwrap_or_default();
    let actor_role: Option<String> = r.try_get("actor_role").unwrap_or(None);
    if group_owner != actor_owner_did && actor_role.as_deref() != Some("manager") {
        return Err("Only a group manager can assign group roles.".to_string());
    }

    if target_member_did == group_owner && clean_role != "manager" {
        return Err("The group creator remains a manager.".to_string());
    }

    sqlx::query(
        "UPDATE group_members SET role = $3, willow_timestamp_us = $4 WHERE group_id = $1 AND member_owner_did = $2",
    )
    .bind(group_id)
    .bind(target_member_did)
    .bind(clean_role)
    .bind(now_timestamp_us())
    .execute(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;

    Ok(())
}

pub async fn create_invite(
    pool: &PgPool,
    inviter_owner_did: &str,
    inviter_persona_did: &str,
    group_id: Option<&str>,
    extra_group_ids: &[String],
    target_group_role: &str,
    note: &str,
) -> Result<InviteView, String> {
    let (collab_gid, readers_gid) =
        ensure_system_groups_for_user(pool, inviter_owner_did, inviter_persona_did).await?;
    let clean_group_id = group_id.map(str::trim).filter(|s| !s.is_empty());
    let clean_role = if target_group_role.trim() == "manager" {
        "manager"
    } else {
        "member"
    };

    let mut tx = begin_tenant_tx(pool, inviter_owner_did, inviter_persona_did).await?;
    let mut primary_kind = String::new();
    if let Some(gid) = clean_group_id {
        let check = sqlx::query(
            r#"
            SELECT g.owner_did, COALESCE(g.group_kind, 'custom') AS group_kind, gm.role
            FROM groups g
            LEFT JOIN group_members gm ON gm.group_id = g.group_id AND gm.member_owner_did = $2
            WHERE g.group_id = $1
            LIMIT 1
            "#,
        )
        .bind(gid)
        .bind(inviter_owner_did)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
        let Some(r) = check else {
            return Err("Group not found.".to_string());
        };
        let owner: String = r.try_get("owner_did").unwrap_or_default();
        let member_role: Option<String> = r.try_get("role").unwrap_or(None);
        primary_kind = r.try_get("group_kind").unwrap_or_else(|_| "custom".to_string());
        if owner != inviter_owner_did && member_role.is_none() {
            return Err("You must belong to a group to create invites for it.".to_string());
        }
    }

    let mut validated_extras: Vec<String> = Vec::new();
    for raw_gid in extra_group_ids {
        let egid = raw_gid.trim();
        if egid.is_empty() || Some(egid) == clean_group_id || validated_extras.iter().any(|x| x == egid) {
            continue;
        }
        let allowed = sqlx::query(
            r#"
            SELECT g.owner_did, gm.role
            FROM groups g
            LEFT JOIN group_members gm ON gm.group_id = g.group_id AND gm.member_owner_did = $2
            WHERE g.group_id = $1
            LIMIT 1
            "#,
        )
        .bind(egid)
        .bind(inviter_owner_did)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
        if let Some(r) = allowed {
            let owner: String = r.try_get("owner_did").unwrap_or_default();
            let role: Option<String> = r.try_get("role").unwrap_or(None);
            if owner == inviter_owner_did || role.is_some() {
                validated_extras.push(egid.to_string());
            }
        }
    }

    // Rule: inviting someone to Collaborate automatically includes Readers access
    let includes_collab = primary_kind == "collaborators"
        || (!collab_gid.is_empty() && validated_extras.iter().any(|x| x == &collab_gid));
    if includes_collab
        && !readers_gid.is_empty()
        && clean_group_id != Some(readers_gid.as_str())
        && !validated_extras.iter().any(|x| x == &readers_gid)
    {
        validated_extras.push(readers_gid);
    }

    let code = random_token("inv", 14);
    let ts_us = now_timestamp_us();
    let willow_path = format!("/invites/{code}");

    sqlx::query(
        r#"
        INSERT INTO invites (
            code, inviter_owner_did, inviter_persona_did, group_id, extra_group_ids,
            target_group_role, note, willow_namespace, willow_subspace, willow_path, willow_timestamp_us
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'exonovel', $2, $8, $9)
        "#,
    )
    .bind(&code)
    .bind(inviter_owner_did)
    .bind(inviter_persona_did)
    .bind(clean_group_id)
    .bind(&validated_extras)
    .bind(clean_role)
    .bind(note.trim())
    .bind(&willow_path)
    .bind(ts_us)
    .execute(&mut *tx)
    .await
    .map_err(|e| format!("Failed to create invite: {e}"))?;
    tx.commit().await.map_err(|e| e.to_string())?;

    let (invites, _, _) = list_invites_and_referrals(pool, inviter_owner_did).await?;
    invites
        .into_iter()
        .find(|i| i.code == code)
        .ok_or_else(|| "Invite created but could not be reloaded.".to_string())
}

pub async fn preview_invite(pool: &PgPool, code: &str) -> Result<InvitePreview, String> {
    let clean = code.trim();
    if clean.is_empty() {
        return Err("Missing invite code.".to_string());
    }
    let row = sqlx::query(
        r#"
        SELECT
            code,
            active,
            inviter_display_name,
            inviter_avatar_thumb_url,
            group_name,
            extra_group_names
        FROM exo_preview_invite($1)
        LIMIT 1
        "#,
    )
    .bind(clean)
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?;

    match row {
        Some(r) => Ok(InvitePreview {
            code: r.try_get("code").unwrap_or_default(),
            valid: r.try_get("active").unwrap_or(false),
            inviter_display_name: r.try_get("inviter_display_name").unwrap_or_default(),
            inviter_avatar_thumb_url: r.try_get("inviter_avatar_thumb_url").unwrap_or_default(),
            group_name: r.try_get("group_name").unwrap_or(None),
            extra_group_names: r.try_get("extra_group_names").unwrap_or_default(),
        }),
        None => Ok(InvitePreview {
            code: clean.to_string(),
            valid: false,
            inviter_display_name: String::new(),
            inviter_avatar_thumb_url: String::new(),
            group_name: None,
            extra_group_names: Vec::new(),
        }),
    }
}

pub async fn claim_invite(
    pool: &PgPool,
    claimer_owner_did: &str,
    claimer_persona_did: &str,
    code: &str,
) -> Result<bool, String> {
    let clean = code.trim();
    if clean.is_empty() {
        return Ok(false);
    }

    let inv_row = sqlx::query(
        r#"
        SELECT inviter_owner_did, inviter_persona_did, group_id, extra_group_ids, target_group_role, active
        FROM exo_lookup_invite($1)
        LIMIT 1
        "#,
    )
    .bind(clean)
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?;

    let Some(r) = inv_row else {
        return Err("Invite link not found.".to_string());
    };
    let active: bool = r.try_get("active").unwrap_or(false);
    if !active {
        return Err("This invite link is no longer active.".to_string());
    }

    let inviter_owner_did: String = r.try_get("inviter_owner_did").map_err(|e| e.to_string())?;
    let inviter_persona_did: String = r.try_get("inviter_persona_did").unwrap_or_default();
    let group_id: Option<String> = r.try_get("group_id").unwrap_or(None);
    let extra_group_ids: Vec<String> = r.try_get("extra_group_ids").unwrap_or_default();
    let target_role: String = r.try_get("target_group_role").unwrap_or_else(|_| "member".to_string());

    if inviter_owner_did == claimer_owner_did {
        return Ok(false);
    }

    let ts_us = now_timestamp_us();
    let ref_path = format!("/referrals/{clean}/{claimer_owner_did}");
    let mut tx = begin_tenant_tx(pool, claimer_owner_did, claimer_persona_did).await?;
    let inserted = sqlx::query(
        r#"
        INSERT INTO referrals (
            referrer_owner_did, referrer_persona_did,
            referred_owner_did, referred_persona_did,
            invite_code, group_id,
            willow_namespace, willow_subspace, willow_path, willow_timestamp_us
        )
        VALUES ($1, $2, $3, $4, $5, $6, 'exonovel', $1, $7, $8)
        ON CONFLICT (invite_code, referred_owner_did) DO NOTHING
        "#,
    )
    .bind(&inviter_owner_did)
    .bind(&inviter_persona_did)
    .bind(claimer_owner_did)
    .bind(claimer_persona_did)
    .bind(clean)
    .bind(group_id.as_deref())
    .bind(&ref_path)
    .bind(ts_us)
    .execute(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;

    if inserted.rows_affected() > 0 {
        let mut inv_tx = begin_tenant_tx(pool, &inviter_owner_did, &inviter_persona_did).await?;
        let _ = sqlx::query("UPDATE invites SET use_count = use_count + 1 WHERE code = $1")
            .bind(clean)
            .execute(&mut *inv_tx)
            .await;
        let _ = inv_tx.commit().await;
    }

    let mut target_gids: Vec<String> = Vec::new();
    if let Some(gid) = group_id {
        target_gids.push(gid);
    }
    for eg in extra_group_ids {
        if !eg.trim().is_empty() && !target_gids.iter().any(|x| x == &eg) {
            target_gids.push(eg);
        }
    }

    let mut joined_collab = false;
    let role_to_grant = if target_role == "manager" { "manager" } else { "member" };
    for gid in &target_gids {
        let mut g_tx = begin_tenant_tx(pool, &inviter_owner_did, &inviter_persona_did).await?;
        let kind_opt: Option<String> = sqlx::query_scalar(
            "SELECT COALESCE(group_kind, 'custom') FROM groups WHERE group_id = $1 LIMIT 1",
        )
        .bind(gid)
        .fetch_optional(&mut *g_tx)
        .await
        .ok()
        .flatten();
        let _ = g_tx.commit().await;
        if kind_opt.as_deref() == Some("collaborators") {
            joined_collab = true;
        }
        let _ = add_member_to_group(
            pool,
            gid,
            claimer_owner_did,
            claimer_persona_did,
            &inviter_owner_did,
            role_to_grant,
        )
        .await;
    }

    if joined_collab {
        if let Ok((_, readers_gid)) =
            ensure_system_groups_for_user(pool, &inviter_owner_did, &inviter_persona_did).await
        {
            if !readers_gid.is_empty() {
                let _ = add_member_to_group(
                    pool,
                    &readers_gid,
                    claimer_owner_did,
                    claimer_persona_did,
                    &inviter_owner_did,
                    "member",
                )
                .await;
            }
        }
    }

    Ok(true)
}

pub async fn list_invites_and_referrals(
    pool: &PgPool,
    owner_did: &str,
) -> Result<(Vec<InviteView>, Vec<ReferralView>, Option<ReferrerInfo>), String> {
    let mut tx = begin_tenant_tx(pool, owner_did, "").await?;
    let inv_rows = sqlx::query(
        r#"
        SELECT
            i.code, i.group_id, g.name AS group_name,
            COALESCE(ARRAY(
                SELECT eg.name FROM groups eg WHERE eg.group_id = ANY(i.extra_group_ids) ORDER BY eg.name ASC
            ), ARRAY[]::text[]) AS extra_group_names,
            i.target_group_role, i.note, i.use_count, i.active,
            to_char(i.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
        FROM invites i
        LEFT JOIN groups g ON g.group_id = i.group_id
        WHERE i.inviter_owner_did = $1
        ORDER BY i.created_at DESC
        "#,
    )
    .bind(owner_did)
    .fetch_all(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;

    let invites = inv_rows
        .into_iter()
        .map(|r| InviteView {
            code: r.try_get("code").unwrap_or_default(),
            group_id: r.try_get("group_id").unwrap_or(None),
            group_name: r.try_get("group_name").unwrap_or(None),
            extra_group_names: r.try_get("extra_group_names").unwrap_or_default(),
            target_group_role: r.try_get("target_group_role").unwrap_or_else(|_| "member".to_string()),
            note: r.try_get("note").unwrap_or_default(),
            use_count: r.try_get("use_count").unwrap_or(0),
            active: r.try_get("active").unwrap_or(true),
            created_at: r.try_get("created_at").unwrap_or_default(),
        })
        .collect();

    let ref_rows = sqlx::query(
        r#"
        SELECT
            rf.referred_owner_did,
            rf.referred_persona_did,
            COALESCE(NULLIF(wd.display_name, ''), rf.referred_owner_did) AS display_name,
            COALESCE(wd.avatar_thumb_url, '') AS avatar_thumb_url,
            rf.invite_code,
            g.name AS group_name,
            to_char(rf.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
        FROM referrals rf
        LEFT JOIN LATERAL exo_writer_display(rf.referred_owner_did, rf.referred_persona_did) wd ON TRUE
        LEFT JOIN groups g ON g.group_id = rf.group_id
        WHERE rf.referrer_owner_did = $1
        ORDER BY rf.created_at DESC
        "#,
    )
    .bind(owner_did)
    .fetch_all(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;

    let referrals = ref_rows
        .into_iter()
        .map(|r| ReferralView {
            referred_owner_did: r.try_get("referred_owner_did").unwrap_or_default(),
            referred_persona_did: r.try_get("referred_persona_did").unwrap_or_default(),
            display_name: r.try_get("display_name").unwrap_or_default(),
            avatar_thumb_url: r.try_get("avatar_thumb_url").unwrap_or_default(),
            invite_code: r.try_get("invite_code").unwrap_or_default(),
            group_name: r.try_get("group_name").unwrap_or(None),
            created_at: r.try_get("created_at").unwrap_or_default(),
        })
        .collect();

    let referred_by_row = sqlx::query(
        r#"
        SELECT
            rf.referrer_owner_did,
            COALESCE(NULLIF(rwd.display_name, ''), rf.referrer_owner_did) AS ref_name,
            ui.email AS ref_email,
            COALESCE(rwd.avatar_thumb_url, '') AS ref_avatar
        FROM referrals rf
        LEFT JOIN LATERAL exo_writer_display(rf.referrer_owner_did, rf.referrer_persona_did) rwd ON TRUE
        LEFT JOIN user_identities ui ON ui.did_peer = rf.referrer_owner_did
        WHERE rf.referred_owner_did = $1
        ORDER BY rf.created_at ASC
        LIMIT 1
        "#,
    )
    .bind(owner_did)
    .fetch_optional(&mut *tx)
    .await
    .ok()
    .flatten();
    tx.commit().await.map_err(|e| e.to_string())?;

    let referred_by = referred_by_row.map(|r| ReferrerInfo {
        did_peer: r.try_get("referrer_owner_did").unwrap_or_default(),
        display_name: r.try_get("ref_name").unwrap_or_default(),
        email: r.try_get("ref_email").unwrap_or(None),
        avatar_thumb_url: r.try_get("ref_avatar").unwrap_or_default(),
    });

    Ok((invites, referrals, referred_by))
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceivedScratchpadInviteView {
    pub scratchpad_id: String,
    pub scratchpad_title: String,
    pub role: String,
    pub invite_note: String,
    pub invited_by_did: String,
    pub inviter_display_name: String,
    pub inviter_avatar_thumb_url: String,
    pub notification_id: Option<String>,
    pub invited_at: String,
}

pub async fn list_received_scratchpad_invites(
    pool: &PgPool,
    caller_did: &str,
) -> Result<Vec<ReceivedScratchpadInviteView>, String> {
    let mut tx = begin_tenant_tx(pool, caller_did, "").await?;
    let rows = sqlx::query(
        r#"
        SELECT
            sc.scratchpad_id,
            COALESCE(NULLIF(trim(s.title), ''), 'Untitled Scratchpad') AS scratchpad_title,
            sc.role,
            sc.invite_note,
            sc.invited_by_did,
            COALESCE(NULLIF(wd.display_name, ''), sc.invited_by_did) AS inviter_display_name,
            COALESCE(wd.avatar_thumb_url, '') AS inviter_avatar_thumb_url,
            NULLIF(sc.notification_id, '') AS notification_id,
            to_char(sc.invited_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS invited_at
        FROM scratchpad_collaborators sc
        JOIN scratchpads s ON s.scratchpad_id = sc.scratchpad_id
        LEFT JOIN LATERAL exo_writer_display(sc.invited_by_did, s.owner_persona_did) wd ON TRUE
        WHERE sc.collaborator_did = $1
          AND sc.status = 'invited'
        ORDER BY sc.invited_at DESC
        LIMIT 50
        "#,
    )
    .bind(caller_did)
    .fetch_all(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;

    Ok(rows
        .into_iter()
        .map(|r| ReceivedScratchpadInviteView {
            scratchpad_id: r.try_get("scratchpad_id").unwrap_or_default(),
            scratchpad_title: r.try_get("scratchpad_title").unwrap_or_default(),
            role: r.try_get("role").unwrap_or_else(|_| "collaborator".to_string()),
            invite_note: r.try_get("invite_note").unwrap_or_default(),
            invited_by_did: r.try_get("invited_by_did").unwrap_or_default(),
            inviter_display_name: r.try_get("inviter_display_name").unwrap_or_default(),
            inviter_avatar_thumb_url: r.try_get("inviter_avatar_thumb_url").unwrap_or_default(),
            notification_id: r.try_get("notification_id").unwrap_or(None),
            invited_at: r.try_get("invited_at").unwrap_or_default(),
        })
        .collect())
}


fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

pub async fn update_user_email(
    pool: &PgPool,
    did_peer: &str,
    new_email: &str,
) -> Result<String, EmailUpdateError> {
    let cleaned = new_email.trim().to_lowercase();
    if cleaned.is_empty() || cleaned.len() > 254 || cleaned.chars().any(char::is_whitespace) {
        return Err(EmailUpdateError::Invalid(
            "Enter a valid email address without spaces.".to_string(),
        ));
    }
    let parts: Vec<&str> = cleaned.split('@').collect();
    if parts.len() != 2 || parts[0].is_empty() || parts[1].is_empty() || !parts[1].contains('.') {
        return Err(EmailUpdateError::Invalid(
            "Enter a valid email address.".to_string(),
        ));
    }

    let id_row = sqlx::query(
        "SELECT auth_user_id, provider FROM user_identities WHERE did_peer = $1 LIMIT 1",
    )
    .bind(did_peer)
    .fetch_optional(pool)
    .await
    .map_err(|e| EmailUpdateError::Db(e.to_string()))?;
    let Some(id_row) = id_row else {
        return Err(EmailUpdateError::NotFound);
    };
    let auth_user_id: String = id_row.try_get("auth_user_id").unwrap_or_default();
    let provider: String = id_row.try_get("provider").unwrap_or_default();
    if !compute_email_editable(pool, &auth_user_id, &provider).await {
        return Err(EmailUpdateError::SsoImmutable(
            "Email is managed by your sign-in provider and cannot be edited in ExoNovel."
                .to_string(),
        ));
    }

    let dup = sqlx::query(
        "SELECT 1 FROM user_identities WHERE LOWER(email) = LOWER($1) AND did_peer <> $2 LIMIT 1",
    )
    .bind(&cleaned)
    .bind(did_peer)
    .fetch_optional(pool)
    .await
    .map_err(|e| EmailUpdateError::Db(format!("Failed to check email uniqueness: {e}")))?;
    if dup.is_some() {
        return Err(EmailUpdateError::Duplicate(
            "That email address is already registered to another account.".to_string(),
        ));
    }

    let res = sqlx::query(
        "UPDATE user_identities SET email = $2, updated_at = NOW() WHERE did_peer = $1",
    )
    .bind(did_peer)
    .bind(&cleaned)
    .execute(pool)
    .await
    .map_err(|e| EmailUpdateError::Db(format!("Failed to update email: {e}")))?;
    if res.rows_affected() == 0 {
        return Err(EmailUpdateError::NotFound);
    }

    let _ = sqlx::query(
        "UPDATE docs_access_allowlist SET email = $2, updated_at = NOW() WHERE did_peer = $1 AND NOT EXISTS (SELECT 1 FROM docs_access_allowlist d2 WHERE LOWER(d2.email) = LOWER($2) AND (d2.did_peer IS NULL OR d2.did_peer <> $1))",
    )
    .bind(did_peer)
    .bind(&cleaned)
    .execute(pool)
    .await;

    let _ = sqlx::query(
        "UPDATE system_admin_allowlist SET email = $2, updated_at = NOW() WHERE did_peer = $1 AND NOT EXISTS (SELECT 1 FROM system_admin_allowlist s2 WHERE LOWER(s2.email) = LOWER($2) AND (s2.did_peer IS NULL OR s2.did_peer <> $1))",
    )
    .bind(did_peer)
    .bind(&cleaned)
    .execute(pool)
    .await;

    Ok(cleaned)
}

pub async fn load_identity_sync_by_did(
    pool: &PgPool,
    did_peer: &str,
) -> Result<Option<(String, Option<String>, Option<String>, IdentitySyncOutput)>, String> {
    let id_row = sqlx::query(
        r#"
        SELECT auth_user_id, email, provider, account_role, account_status
        FROM user_identities
        WHERE did_peer = $1
        LIMIT 1
        "#,
    )
    .bind(did_peer)
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?;

    let Some(ir) = id_row else {
        return Ok(None);
    };

    let auth_user_id: String = ir.try_get("auth_user_id").unwrap_or_default();
    let email: Option<String> = ir.try_get("email").unwrap_or(None);
    let provider: String = ir.try_get("provider").unwrap_or_default();
    let account_role: String = ir.try_get("account_role").unwrap_or_else(|_| "user".to_string());
    let account_status: String = ir.try_get("account_status").unwrap_or_else(|_| "active".to_string());

    let mut tx = begin_tenant_tx(pool, did_peer, did_peer).await?;
    let p_row = sqlx::query(
        r#"
        SELECT
            did_peer, active_persona_did, display_name, pen_name, bio,
            avatar_asset_id, avatar_url, avatar_thumb_url, website, location,
            locale, timezone, preferred_format, appearance_mode,
            ui_locale, default_input_locale, preferred_ui_locales, preferred_input_locales,
            sync_plan_tier, willow_sync_enabled,
            profile_nav_width, preferences_nav_width,
            profile_nav_collapsed, preferences_nav_collapsed,
            guides_nav_width, guides_nav_collapsed,
            docs_nav_width, docs_nav_collapsed,
            scratchpad_collabs_collapsed,
            presence_status, show_presence_status, presence_statuses,
            last_active_tab, last_doc_path, provider_given_name, provider_family_name,
            provider_account_id, provider_name, provider_scopes, email_verified,
            to_char(auth_created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS auth_created_at,
            COALESCE(to_char(last_sign_in_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '') AS last_sign_in_at,
            last_sign_in_ip, last_user_agent, provider_raw_json,
            willow_namespace, willow_subspace, willow_path, willow_timestamp_us
        FROM user_profiles
        WHERE did_peer = $1
        LIMIT 1
        "#,
    )
    .bind(did_peer)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;

    let mut profile = match p_row {
        Some(r) => profile_from_row(&r)?,
        None => UserProfile {
            did_peer: did_peer.to_string(),
            active_persona_did: did_peer.to_string(),
            preferred_format: "novel".to_string(),
            appearance_mode: "system".to_string(),
            ui_locale: "en".to_string(),
            default_input_locale: "en".to_string(),
            preferred_ui_locales: vec!["en".to_string()],
            preferred_input_locales: vec!["en".to_string()],
            sync_plan_tier: "free".to_string(),
            profile_nav_width: 260,
            preferences_nav_width: 260,
            guides_nav_width: 260,
            docs_nav_width: 320,
            presence_status: "Active".to_string(),
            show_presence_status: true,
            presence_statuses: vec!["Active".to_string(), "Working".to_string(), "Away".to_string()],
            last_active_tab: "workspace".to_string(),
            provider_name: provider.clone(),
            provider_raw_json: serde_json::json!({}),
            willow_namespace: "exonovel".to_string(),
            willow_subspace: did_peer.to_string(),
            willow_path: "/profile".to_string(),
            ..Default::default()
        },
    };
    let personas = list_personas(pool, did_peer).await?;
    if !personas.iter().any(|p| p.persona_did == profile.active_persona_did) {
        profile.active_persona_did = did_peer.to_string();
    }
    let name = (!profile.display_name.trim().is_empty()).then(|| profile.display_name.clone());
    let email_editable = compute_email_editable(pool, &auth_user_id, &provider).await;

    Ok(Some((
        auth_user_id,
        email,
        name,
        IdentitySyncOutput {
            did_peer: did_peer.to_string(),
            email_editable,
            account_role,
            account_status,
            profile,
            personas,
        },
    )))
}

pub async fn remember_device_session(
    pool: &PgPool,
    auth_user_id: &str,
    did_peer: &str,
    existing_slots: &[(String, String)],
) -> Result<(String, String), String> {
    let mut tx = begin_tenant_tx(pool, did_peer, "").await?;
    for (slot_id, raw_token) in existing_slots {
        let token_hash = sha256_hex(raw_token);
        let row = sqlx::query(
            r#"
            UPDATE device_sessions
            SET last_used_at = NOW(), expires_at = NOW() + INTERVAL '30 days'
            WHERE slot_id = $1
              AND slot_token_hash = $2
              AND did_peer = $3
              AND revoked = FALSE
              AND expires_at > NOW()
            RETURNING slot_id
            "#,
        )
        .bind(slot_id)
        .bind(&token_hash)
        .bind(did_peer)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
        if row.is_some() {
            tx.commit().await.map_err(|e| e.to_string())?;
            return Ok((slot_id.clone(), raw_token.clone()));
        }
    }

    let slot_id = random_token("dvs", 12);
    let raw_token = random_hex_token(32);
    let token_hash = sha256_hex(&raw_token);

    sqlx::query(
        r#"
        INSERT INTO device_sessions (slot_id, slot_token_hash, auth_user_id, did_peer)
        VALUES ($1, $2, $3, $4)
        "#,
    )
    .bind(&slot_id)
    .bind(&token_hash)
    .bind(auth_user_id)
    .bind(did_peer)
    .execute(&mut *tx)
    .await
    .map_err(|e| format!("Failed to remember device session: {e}"))?;
    tx.commit().await.map_err(|e| e.to_string())?;

    Ok((slot_id, raw_token))
}

pub async fn verify_device_slot(
    pool: &PgPool,
    slot_id: &str,
    raw_token: &str,
) -> Result<Option<(String, String)>, String> {
    let token_hash = sha256_hex(raw_token);
    let row = sqlx::query(
        "SELECT auth_user_id, did_peer FROM exo_verify_device_slot($1, $2) LIMIT 1",
    )
    .bind(slot_id)
    .bind(&token_hash)
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?;

    let Some(r) = row else {
        return Ok(None);
    };
    Ok(Some((
        r.try_get("auth_user_id").unwrap_or_default(),
        r.try_get("did_peer").unwrap_or_default(),
    )))
}

pub async fn touch_device_slot(pool: &PgPool, slot_id: &str) {
    let _ = sqlx::query("SELECT exo_touch_device_slot($1)")
        .bind(slot_id)
        .execute(pool)
        .await;
}

pub async fn list_device_sessions_for_slots(
    pool: &PgPool,
    slots: &[(String, String)],
    active_did: Option<&str>,
) -> Result<Vec<RememberedAccountView>, String> {
    if slots.is_empty() {
        return Ok(Vec::new());
    }
    let slot_ids: Vec<String> = slots.iter().map(|(id, _)| id.clone()).collect();
    let token_hashes: Vec<String> = slots.iter().map(|(_, tok)| sha256_hex(tok)).collect();

    let rows = sqlx::query(
        r#"
        SELECT
            slot_id,
            slot_token_hash,
            did_peer,
            display_name,
            email,
            avatar_thumb_url,
            last_used_at
        FROM exo_list_device_sessions($1)
        "#,
    )
    .bind(&slot_ids)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    let mut seen_dids = std::collections::HashSet::new();
    let mut out = Vec::new();
    for r in rows {
        let sid: String = r.try_get("slot_id").unwrap_or_default();
        let db_hash: String = r.try_get("slot_token_hash").unwrap_or_default();
        let did: String = r.try_get("did_peer").unwrap_or_default();
        let matches = slots
            .iter()
            .zip(token_hashes.iter())
            .any(|((s, _), h)| s == &sid && h == &db_hash);
        if !matches || !seen_dids.insert(did.clone()) {
            continue;
        }
        out.push(RememberedAccountView {
            slot_id: sid,
            is_current: active_did == Some(did.as_str()),
            did_peer: did,
            display_name: r.try_get("display_name").unwrap_or_default(),
            email: r.try_get("email").unwrap_or(None),
            avatar_thumb_url: r.try_get("avatar_thumb_url").unwrap_or_default(),
            last_used_at: r.try_get("last_used_at").unwrap_or_default(),
        });
    }
    Ok(out)
}

pub async fn forget_device_session(
    pool: &PgPool,
    slot_id: &str,
    raw_token: &str,
) -> Result<bool, String> {
    let token_hash = sha256_hex(raw_token);
    let revoked: Option<bool> = sqlx::query_scalar("SELECT exo_forget_device_slot($1, $2)")
        .bind(slot_id)
        .bind(&token_hash)
        .fetch_optional(pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok(revoked.unwrap_or(false))
}

pub fn build_rls_statements() -> Vec<String> {
    let current_did = "(SELECT NULLIF(current_setting('app.current_did_peer', true), ''))";

    let mut stmts = vec![
        // 1. Trigger preventing persona reassignment across tenants (ADR 002-006)
        r#"
        CREATE OR REPLACE FUNCTION exo_prevent_persona_owner_change()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        AS $$
        BEGIN
            IF NEW.owner_did <> OLD.owner_did THEN
                RAISE EXCEPTION 'user_personas.owner_did is immutable';
            END IF;
            RETURN NEW;
        END;
        $$;
        "#.to_string(),
        "DROP TRIGGER IF EXISTS trg_user_personas_immutable_owner ON user_personas;".to_string(),
        r#"
        CREATE TRIGGER trg_user_personas_immutable_owner
            BEFORE UPDATE ON user_personas
            FOR EACH ROW
            EXECUTE FUNCTION exo_prevent_persona_owner_change();
        "#.to_string(),

        // 2. Narrow SECURITY DEFINER helpers (pinned search_path = pg_catalog, public)
        r#"
        CREATE OR REPLACE FUNCTION exo_writer_display(p_did_peer TEXT, p_persona_did TEXT DEFAULT '')
        RETURNS TABLE (display_name TEXT, handle TEXT, avatar_thumb_url TEXT)
        LANGUAGE sql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
            SELECT
                COALESCE(NULLIF(up_p.display_name, ''), NULLIF(up.display_name, ''), p_did_peer) AS display_name,
                COALESCE(up_p.handle, '') AS handle,
                COALESCE(NULLIF(up_p.avatar_thumb_url, ''), COALESCE(up.avatar_thumb_url, '')) AS avatar_thumb_url
            FROM user_identities ui
            LEFT JOIN user_profiles up ON up.did_peer = ui.did_peer
            LEFT JOIN user_personas up_p
                ON up_p.persona_did = COALESCE(NULLIF(p_persona_did, ''), NULLIF(up.active_persona_did, ''), ui.did_peer)
            WHERE ui.did_peer = p_did_peer
            LIMIT 1;
        $$;
        "#.to_string(),
        r#"
        CREATE OR REPLACE FUNCTION exo_list_scratchpad_candidates(
            p_collab_group_id TEXT,
            p_scratchpad_id TEXT,
            p_caller_did TEXT,
            p_owner_did TEXT
        )
        RETURNS TABLE (
            did_peer TEXT,
            display_name TEXT,
            handle TEXT,
            avatar_thumb_url TEXT,
            in_collaborators BOOLEAN,
            scratchpad_status TEXT
        )
        LANGUAGE sql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
            SELECT
                ui.did_peer,
                COALESCE(NULLIF(up.display_name, ''), NULLIF(up_p.display_name, ''), ui.did_peer) AS display_name,
                COALESCE(up_p.handle, '') AS handle,
                COALESCE(NULLIF(up.avatar_thumb_url, ''), COALESCE(up_p.avatar_thumb_url, '')) AS avatar_thumb_url,
                (gm.member_owner_did IS NOT NULL) AS in_collaborators,
                COALESCE(sc.status, '') AS scratchpad_status
            FROM user_identities ui
            LEFT JOIN user_profiles up ON up.did_peer = ui.did_peer
            LEFT JOIN user_personas up_p
                ON up_p.persona_did = COALESCE(NULLIF(up.active_persona_did, ''), ui.did_peer)
            LEFT JOIN group_members gm
                ON gm.group_id = p_collab_group_id AND gm.member_owner_did = ui.did_peer
            LEFT JOIN scratchpad_collaborators sc
                ON sc.scratchpad_id = p_scratchpad_id AND sc.collaborator_did = ui.did_peer
            WHERE ui.did_peer <> p_caller_did
              AND ui.did_peer <> p_owner_did
              AND ui.account_status = 'active'
            ORDER BY
                (gm.member_owner_did IS NOT NULL) DESC,
                up.last_sign_in_at DESC NULLS LAST,
                display_name ASC
            LIMIT 40;
        $$;
        "#.to_string(),
        r#"
        CREATE OR REPLACE FUNCTION exo_load_media_variant(p_asset_id TEXT, p_variant TEXT)
        RETURNS TABLE (mime_type TEXT, payload_digest TEXT, bytes BYTEA)
        LANGUAGE sql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
            SELECT mime_type, payload_digest, bytes
            FROM media_assets
            WHERE asset_id = p_asset_id AND variant = p_variant
            LIMIT 1;
        $$;
        "#.to_string(),
        r#"
        CREATE OR REPLACE FUNCTION exo_verify_device_slot(p_slot_id TEXT, p_token_hash TEXT)
        RETURNS TABLE (auth_user_id TEXT, did_peer TEXT)
        LANGUAGE sql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
            SELECT auth_user_id, did_peer
            FROM device_sessions
            WHERE slot_id = p_slot_id
              AND slot_token_hash = p_token_hash
              AND revoked = FALSE
              AND expires_at > NOW()
            LIMIT 1;
        $$;
        "#.to_string(),
        r#"
        CREATE OR REPLACE FUNCTION exo_touch_device_slot(p_slot_id TEXT)
        RETURNS VOID
        LANGUAGE sql
        SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
            UPDATE device_sessions
            SET last_used_at = NOW()
            WHERE slot_id = p_slot_id AND revoked = FALSE;
        $$;
        "#.to_string(),
        r#"
        CREATE OR REPLACE FUNCTION exo_list_device_sessions(p_slot_ids TEXT[])
        RETURNS TABLE (
            slot_id TEXT,
            slot_token_hash TEXT,
            did_peer TEXT,
            display_name TEXT,
            email TEXT,
            avatar_thumb_url TEXT,
            last_used_at TEXT
        )
        LANGUAGE sql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
            SELECT
                ds.slot_id,
                ds.slot_token_hash,
                ds.did_peer,
                COALESCE(NULLIF(up.display_name, ''), NULLIF(SPLIT_PART(ui.email, '@', 1), ''), ds.did_peer) AS display_name,
                ui.email,
                COALESCE(up.avatar_thumb_url, '') AS avatar_thumb_url,
                to_char(ds.last_used_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_used_at
            FROM device_sessions ds
            JOIN user_identities ui ON ui.did_peer = ds.did_peer
            LEFT JOIN user_profiles up ON up.did_peer = ds.did_peer
            WHERE ds.slot_id = ANY(p_slot_ids)
              AND ds.revoked = FALSE
              AND ds.expires_at > NOW()
            ORDER BY ds.last_used_at DESC;
        $$;
        "#.to_string(),
        r#"
        CREATE OR REPLACE FUNCTION exo_forget_device_slot(p_slot_id TEXT, p_token_hash TEXT)
        RETURNS BOOLEAN
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
        DECLARE updated_count INTEGER := 0;
        BEGIN
            UPDATE device_sessions
            SET revoked = TRUE
            WHERE slot_id = p_slot_id AND slot_token_hash = p_token_hash;
            GET DIAGNOSTICS updated_count = ROW_COUNT;
            RETURN updated_count > 0;
        END;
        $$;
        "#.to_string(),
        r#"
        CREATE OR REPLACE FUNCTION exo_preview_invite(p_code TEXT)
        RETURNS TABLE (
            code TEXT,
            active BOOLEAN,
            inviter_display_name TEXT,
            inviter_avatar_thumb_url TEXT,
            group_name TEXT,
            extra_group_names TEXT[]
        )
        LANGUAGE sql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
            SELECT
                i.code,
                i.active,
                COALESCE(NULLIF(p.display_name, ''), NULLIF(up.display_name, ''), 'An ExoNovel Writer') AS inviter_display_name,
                COALESCE(NULLIF(p.avatar_thumb_url, ''), COALESCE(up.avatar_thumb_url, '')) AS inviter_avatar_thumb_url,
                g.name AS group_name,
                COALESCE(ARRAY(
                    SELECT eg.name FROM groups eg WHERE eg.group_id = ANY(i.extra_group_ids) ORDER BY eg.name ASC
                ), ARRAY[]::text[]) AS extra_group_names
            FROM invites i
            LEFT JOIN user_personas p ON p.persona_did = i.inviter_persona_did
            LEFT JOIN user_profiles up ON up.did_peer = i.inviter_owner_did
            LEFT JOIN groups g ON g.group_id = i.group_id
            WHERE i.code = p_code
            LIMIT 1;
        $$;
        "#.to_string(),
        r#"
        CREATE OR REPLACE FUNCTION exo_lookup_invite(p_code TEXT)
        RETURNS TABLE (
            inviter_owner_did TEXT,
            inviter_persona_did TEXT,
            group_id TEXT,
            extra_group_ids TEXT[],
            target_group_role TEXT,
            active BOOLEAN
        )
        LANGUAGE sql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
            SELECT inviter_owner_did, inviter_persona_did, group_id, extra_group_ids, target_group_role, active
            FROM invites
            WHERE code = p_code
            LIMIT 1;
        $$;
        "#.to_string(),

        // 3. Anti-recursion SECURITY DEFINER policy predicates for Category B tables
        r#"
        CREATE OR REPLACE FUNCTION exo_is_scratchpad_owner(p_pad_id TEXT, p_did TEXT)
        RETURNS BOOLEAN
        LANGUAGE sql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
            SELECT p_did IS NOT NULL AND EXISTS (
                SELECT 1 FROM scratchpads s WHERE s.scratchpad_id = p_pad_id AND s.owner_did = p_did
            );
        $$;
        "#.to_string(),
        r#"
        CREATE OR REPLACE FUNCTION exo_can_view_scratchpad(p_pad_id TEXT, p_did TEXT)
        RETURNS BOOLEAN
        LANGUAGE sql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
            SELECT p_did IS NOT NULL AND (
                EXISTS (SELECT 1 FROM scratchpads s WHERE s.scratchpad_id = p_pad_id AND s.owner_did = p_did)
                OR EXISTS (
                    SELECT 1 FROM scratchpad_collaborators sc
                    WHERE sc.scratchpad_id = p_pad_id
                      AND sc.collaborator_did = p_did
                      AND sc.status IN ('invited', 'active')
                )
            );
        $$;
        "#.to_string(),
        r#"
        CREATE OR REPLACE FUNCTION exo_can_edit_scratchpad(p_pad_id TEXT, p_did TEXT)
        RETURNS BOOLEAN
        LANGUAGE sql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
            SELECT p_did IS NOT NULL AND (
                EXISTS (SELECT 1 FROM scratchpads s WHERE s.scratchpad_id = p_pad_id AND s.owner_did = p_did)
                OR EXISTS (
                    SELECT 1 FROM scratchpad_collaborators sc
                    WHERE sc.scratchpad_id = p_pad_id
                      AND sc.collaborator_did = p_did
                      AND sc.status = 'active'
                      AND COALESCE(sc.role, 'collaborator') IN ('owner', 'collaborator')
                )
            );
        $$;
        "#.to_string(),
        r#"
        CREATE OR REPLACE FUNCTION exo_is_work_owner(p_work_id TEXT, p_did TEXT)
        RETURNS BOOLEAN
        LANGUAGE sql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
            SELECT p_did IS NOT NULL AND EXISTS (
                SELECT 1 FROM works w WHERE w.work_id = p_work_id AND w.owner_did = p_did
            );
        $$;
        "#.to_string(),
        r#"
        CREATE OR REPLACE FUNCTION exo_is_work_member(p_work_id TEXT, p_did TEXT)
        RETURNS BOOLEAN
        LANGUAGE sql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
            SELECT p_did IS NOT NULL AND (
                EXISTS (SELECT 1 FROM works w WHERE w.work_id = p_work_id AND w.owner_did = p_did)
                OR EXISTS (
                    SELECT 1 FROM work_collaborators wc
                    WHERE wc.work_id = p_work_id AND wc.collaborator_did = p_did
                )
            );
        $$;
        "#.to_string(),
        r#"
        CREATE OR REPLACE FUNCTION exo_is_group_manager(p_group_id TEXT, p_did TEXT)
        RETURNS BOOLEAN
        LANGUAGE sql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
            SELECT p_did IS NOT NULL AND (
                EXISTS (SELECT 1 FROM groups g WHERE g.group_id = p_group_id AND g.owner_did = p_did)
                OR EXISTS (
                    SELECT 1 FROM group_members gm
                    WHERE gm.group_id = p_group_id AND gm.member_owner_did = p_did AND gm.role = 'manager'
                )
            );
        $$;
        "#.to_string(),
        r#"
        CREATE OR REPLACE FUNCTION exo_is_group_member(p_group_id TEXT, p_did TEXT)
        RETURNS BOOLEAN
        LANGUAGE sql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, public
        AS $$
            SELECT p_did IS NOT NULL AND (
                EXISTS (SELECT 1 FROM groups g WHERE g.group_id = p_group_id AND g.owner_did = p_did)
                OR EXISTS (
                    SELECT 1 FROM group_members gm
                    WHERE gm.group_id = p_group_id AND gm.member_owner_did = p_did
                )
            );
        $$;
        "#.to_string(),
    ];

    // 4. Category A strictly private tables (FORCE ROW LEVEL SECURITY + InitPlan)
    let category_a = [
        ("user_profiles", "did_peer"),
        ("user_personas", "owner_did"),
        ("device_sessions", "did_peer"),
        ("connected_apps", "owner_did"),
        ("notification_preferences", "did_peer"),
        ("notification_devices", "did_peer"),
        ("notifications", "recipient_did"),
        ("billing_ledger", "owner_did"),
        ("media_assets", "owner_did"),
    ];
    for (table, col) in category_a {
        stmts.push(format!("ALTER TABLE {table} ENABLE ROW LEVEL SECURITY;"));
        stmts.push(format!("ALTER TABLE {table} FORCE ROW LEVEL SECURITY;"));
        stmts.push(format!("DROP POLICY IF EXISTS {table}_tenant_isolation ON {table};"));
        stmts.push(format!(
            "CREATE POLICY {table}_tenant_isolation ON {table} FOR ALL \
             USING ({col} = {current_did}) \
             WITH CHECK ({col} = {current_did});"
        ));
    }

    // 5. Category B collaborative & capability-shared tables
    let category_b = [
        "scratchpads",
        "scratchpad_collaborators",
        "scratchpad_updates",
        "works",
        "work_collaborators",
        "groups",
        "group_members",
        "invites",
        "referrals",
    ];
    for table in category_b {
        stmts.push(format!("ALTER TABLE {table} ENABLE ROW LEVEL SECURITY;"));
        stmts.push(format!("ALTER TABLE {table} FORCE ROW LEVEL SECURITY;"));
    }

    stmts.extend([
        // scratchpads
        "DROP POLICY IF EXISTS scratchpads_select ON scratchpads;".to_string(),
        format!(
            "CREATE POLICY scratchpads_select ON scratchpads FOR SELECT \
             USING (owner_did = {current_did} OR exo_can_view_scratchpad(scratchpad_id, {current_did}));"
        ),
        "DROP POLICY IF EXISTS scratchpads_insert ON scratchpads;".to_string(),
        format!(
            "CREATE POLICY scratchpads_insert ON scratchpads FOR INSERT \
             WITH CHECK (owner_did = {current_did});"
        ),
        "DROP POLICY IF EXISTS scratchpads_update ON scratchpads;".to_string(),
        format!(
            "CREATE POLICY scratchpads_update ON scratchpads FOR UPDATE \
             USING (owner_did = {current_did} OR exo_can_edit_scratchpad(scratchpad_id, {current_did})) \
             WITH CHECK (owner_did = {current_did} OR exo_can_edit_scratchpad(scratchpad_id, {current_did}));"
        ),
        "DROP POLICY IF EXISTS scratchpads_delete ON scratchpads;".to_string(),
        format!(
            "CREATE POLICY scratchpads_delete ON scratchpads FOR DELETE \
             USING (owner_did = {current_did});"
        ),

        // scratchpad_collaborators
        "DROP POLICY IF EXISTS scratchpad_collaborators_select ON scratchpad_collaborators;".to_string(),
        format!(
            "CREATE POLICY scratchpad_collaborators_select ON scratchpad_collaborators FOR SELECT \
             USING (collaborator_did = {current_did} OR exo_can_view_scratchpad(scratchpad_id, {current_did}));"
        ),
        "DROP POLICY IF EXISTS scratchpad_collaborators_write ON scratchpad_collaborators;".to_string(),
        format!(
            "CREATE POLICY scratchpad_collaborators_write ON scratchpad_collaborators FOR INSERT \
             WITH CHECK (exo_can_edit_scratchpad(scratchpad_id, {current_did}));"
        ),
        "DROP POLICY IF EXISTS scratchpad_collaborators_update ON scratchpad_collaborators;".to_string(),
        format!(
            "CREATE POLICY scratchpad_collaborators_update ON scratchpad_collaborators FOR UPDATE \
             USING (collaborator_did = {current_did} OR exo_can_edit_scratchpad(scratchpad_id, {current_did})) \
             WITH CHECK (collaborator_did = {current_did} OR exo_can_edit_scratchpad(scratchpad_id, {current_did}));"
        ),
        "DROP POLICY IF EXISTS scratchpad_collaborators_delete ON scratchpad_collaborators;".to_string(),
        format!(
            "CREATE POLICY scratchpad_collaborators_delete ON scratchpad_collaborators FOR DELETE \
             USING (exo_is_scratchpad_owner(scratchpad_id, {current_did}));"
        ),

        // scratchpad_updates (enforces reader write denial at DB level)
        "DROP POLICY IF EXISTS scratchpad_updates_select ON scratchpad_updates;".to_string(),
        format!(
            "CREATE POLICY scratchpad_updates_select ON scratchpad_updates FOR SELECT \
             USING (exo_can_view_scratchpad(scratchpad_id, {current_did}));"
        ),
        "DROP POLICY IF EXISTS scratchpad_updates_insert ON scratchpad_updates;".to_string(),
        format!(
            "CREATE POLICY scratchpad_updates_insert ON scratchpad_updates FOR INSERT \
             WITH CHECK (author_did = {current_did} AND exo_can_edit_scratchpad(scratchpad_id, {current_did}));"
        ),
        "DROP POLICY IF EXISTS scratchpad_updates_delete ON scratchpad_updates;".to_string(),
        format!(
            "CREATE POLICY scratchpad_updates_delete ON scratchpad_updates FOR DELETE \
             USING (exo_is_scratchpad_owner(scratchpad_id, {current_did}));"
        ),

        // works
        "DROP POLICY IF EXISTS works_select ON works;".to_string(),
        format!(
            "CREATE POLICY works_select ON works FOR SELECT \
             USING (owner_did = {current_did} OR exo_is_work_member(work_id, {current_did}));"
        ),
        "DROP POLICY IF EXISTS works_write ON works;".to_string(),
        format!(
            "CREATE POLICY works_write ON works FOR ALL \
             USING (owner_did = {current_did}) \
             WITH CHECK (owner_did = {current_did});"
        ),

        // work_collaborators
        "DROP POLICY IF EXISTS work_collaborators_select ON work_collaborators;".to_string(),
        format!(
            "CREATE POLICY work_collaborators_select ON work_collaborators FOR SELECT \
             USING (collaborator_did = {current_did} OR exo_is_work_member(work_id, {current_did}));"
        ),
        "DROP POLICY IF EXISTS work_collaborators_write ON work_collaborators;".to_string(),
        format!(
            "CREATE POLICY work_collaborators_write ON work_collaborators FOR ALL \
             USING (exo_is_work_owner(work_id, {current_did})) \
             WITH CHECK (exo_is_work_owner(work_id, {current_did}));"
        ),

        // groups
        "DROP POLICY IF EXISTS groups_select ON groups;".to_string(),
        format!(
            "CREATE POLICY groups_select ON groups FOR SELECT \
             USING (owner_did = {current_did} OR exo_is_group_member(group_id, {current_did}));"
        ),
        "DROP POLICY IF EXISTS groups_write ON groups;".to_string(),
        format!(
            "CREATE POLICY groups_write ON groups FOR ALL \
             USING (owner_did = {current_did}) \
             WITH CHECK (owner_did = {current_did});"
        ),

        // group_members
        "DROP POLICY IF EXISTS group_members_select ON group_members;".to_string(),
        format!(
            "CREATE POLICY group_members_select ON group_members FOR SELECT \
             USING (member_owner_did = {current_did} OR exo_is_group_member(group_id, {current_did}));"
        ),
        "DROP POLICY IF EXISTS group_members_write ON group_members;".to_string(),
        format!(
            "CREATE POLICY group_members_write ON group_members FOR ALL \
             USING (exo_is_group_manager(group_id, {current_did})) \
             WITH CHECK (exo_is_group_manager(group_id, {current_did}));"
        ),

        // invites
        "DROP POLICY IF EXISTS invites_tenant_isolation ON invites;".to_string(),
        format!(
            "CREATE POLICY invites_tenant_isolation ON invites FOR ALL \
             USING (inviter_owner_did = {current_did}) \
             WITH CHECK (inviter_owner_did = {current_did});"
        ),

        // referrals
        "DROP POLICY IF EXISTS referrals_select ON referrals;".to_string(),
        format!(
            "CREATE POLICY referrals_select ON referrals FOR SELECT \
             USING (referrer_owner_did = {current_did} OR referred_owner_did = {current_did});"
        ),
        "DROP POLICY IF EXISTS referrals_insert ON referrals;".to_string(),
        format!(
            "CREATE POLICY referrals_insert ON referrals FOR INSERT \
             WITH CHECK (referred_owner_did = {current_did});"
        ),
    ]);

    stmts
}

pub async fn ensure_rls_policies(pool: &PgPool) -> Result<(), sqlx::Error> {
    for stmt in build_rls_statements() {
        sqlx::query(&stmt).execute(pool).await?;
    }

    if let Ok(raw_role) = std::env::var("DATABASE_RUNTIME_ROLE") {
        let runtime_role = raw_role.trim();
        let valid_ident = !runtime_role.is_empty()
            && runtime_role
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_');
        if valid_ident {
            let role_sql = format!(
                r#"
                DO $$
                BEGIN
                    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{runtime_role}') THEN
                        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND rolsuper) THEN
                            EXECUTE 'ALTER ROLE {runtime_role} NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS';
                        ELSE
                            EXECUTE 'ALTER ROLE {runtime_role} NOCREATEROLE NOCREATEDB NOBYPASSRLS';
                        END IF;
                        EXECUTE 'GRANT USAGE ON SCHEMA public TO {runtime_role}';
                        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO {runtime_role}';
                        EXECUTE 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO {runtime_role}';
                        BEGIN
                            EXECUTE format('GRANT {runtime_role} TO %I WITH SET TRUE', current_user);
                        EXCEPTION WHEN OTHERS THEN
                            NULL;
                        END;
                    END IF;
                END $$;
                "#
            );
            let _ = sqlx::query(&role_sql).execute(pool).await;
        }
    }

    Ok(())
}

#[derive(Clone, Debug)]
pub struct PoolSecretCandidate {
    pub entry_id: String,
    pub service_kind: String,
    pub provider: String,
    pub label: String,
    pub endpoint_url: Option<String>,
    pub secret: String,
    pub priority: i32,
}

fn pool_wrapping_key_bytes() -> [u8; 32] {
    let explicit = [
        "EXO_POOL_KEY",
        "DID_KEY_ENCRYPTION_SECRET",
        "ADMIN_SESSION_SECRET",
        "SESSION_SIGNING_SECRET",
        "GITHUB_PAT",
    ]
    .into_iter()
    .find_map(|k| {
        std::env::var(k)
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
    })
    .unwrap_or_else(|| "exonovel-local-pool-fallback-key".to_string());

    let mut hasher = Sha256::new();
    hasher.update(format!("exonovel-pool-v1:{explicit}").as_bytes());
    hasher.finalize().into()
}

pub fn decrypt_pool_secret(secret_ref: Option<&str>) -> Option<String> {
    let raw = secret_ref.map(str::trim).unwrap_or("");
    if raw.is_empty() {
        return None;
    }
    if let Some(var_name) = raw.strip_prefix("env:") {
        let var_trimmed = var_name.trim();
        if var_trimmed.is_empty() {
            return None;
        }
        return std::env::var(var_trimmed)
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());
    }
    if let Some(payload) = raw.strip_prefix("enc:v1:") {
        let parts: Vec<&str> = payload.split(':').collect();
        if parts.len() != 3 {
            return None;
        }
        let iv_bytes = B64.decode(parts[0]).ok()?;
        let tag_bytes = B64.decode(parts[1]).ok()?;
        let ct_bytes = B64.decode(parts[2]).ok()?;
        let iv_arr: [u8; 12] = iv_bytes.try_into().ok()?;
        let mut combined = Vec::with_capacity(ct_bytes.len() + tag_bytes.len());
        combined.extend_from_slice(&ct_bytes);
        combined.extend_from_slice(&tag_bytes);
        let key = pool_wrapping_key_bytes();
        let cipher = Aes256Gcm::new_from_slice(&key).ok()?;
        let plain = cipher
            .decrypt(aes_gcm::Nonce::from_slice(&iv_arr), combined.as_slice())
            .ok()?;
        return String::from_utf8(plain)
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
    }
    None
}

pub async fn list_provider_pool_secrets(
    pool: &PgPool,
    service_kind: &str,
    provider_opt: Option<&str>,
) -> Vec<PoolSecretCandidate> {
    let rows = sqlx::query(
        r#"
        SELECT entry_id, service_kind, provider, label, endpoint_url, secret_ref, priority
        FROM sync_console.provider_pool
        WHERE service_kind = $1
          AND enabled = TRUE
          AND status = 'healthy'
          AND (cooldown_until IS NULL OR cooldown_until <= NOW())
        ORDER BY priority ASC, failure_count ASC, last_used_at ASC NULLS FIRST, created_at ASC
        "#,
    )
    .bind(service_kind.trim())
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let prov_filter = provider_opt.map(str::trim).filter(|s| !s.is_empty());
    let mut out = Vec::new();
    for r in rows {
        let provider: String = r.try_get("provider").unwrap_or_default();
        if let Some(pf) = prov_filter {
            if provider != pf {
                continue;
            }
        }
        let secret_ref: Option<String> = r.try_get("secret_ref").ok().flatten();
        let Some(secret) = decrypt_pool_secret(secret_ref.as_deref()) else {
            continue;
        };
        out.push(PoolSecretCandidate {
            entry_id: r.try_get("entry_id").unwrap_or_default(),
            service_kind: r.try_get("service_kind").unwrap_or_default(),
            provider,
            label: r.try_get("label").unwrap_or_default(),
            endpoint_url: r.try_get("endpoint_url").ok().flatten(),
            secret,
            priority: r.try_get("priority").unwrap_or(100),
        });
    }
    out
}

pub async fn mark_pool_entry_outcome(pool: &PgPool, entry_id: &str, outcome: &str, reason: &str) {
    let eid = entry_id.trim();
    if eid.is_empty() {
        return;
    }
    let clean_reason: String = reason.trim().chars().take(500).collect();
    let (sql, to_status) = match outcome.trim() {
        "ok" => (
            r#"
            UPDATE sync_console.provider_pool
            SET status = 'healthy',
                cooldown_until = NULL,
                next_probe_at = NULL,
                failure_count = 0,
                last_error = NULL,
                last_used_at = NOW(),
                last_success_at = NOW(),
                last_checked_at = NOW(),
                updated_at = NOW()
            WHERE entry_id = $1
            "#,
            "healthy",
        ),
        "rate_limited" => (
            r#"
            UPDATE sync_console.provider_pool
            SET status = 'rate_limited',
                cooldown_until = NOW() + INTERVAL '5 minutes',
                next_probe_at = NOW() + INTERVAL '5 minutes',
                failure_count = failure_count + 1,
                last_error = NULLIF($2, ''),
                last_used_at = NOW(),
                last_checked_at = NOW(),
                updated_at = NOW()
            WHERE entry_id = $1
            "#,
            "rate_limited",
        ),
        "exhausted" => (
            r#"
            UPDATE sync_console.provider_pool
            SET status = 'exhausted',
                cooldown_until = NOW() + INTERVAL '1 hour',
                next_probe_at = NOW() + INTERVAL '1 hour',
                quota_reset_at = COALESCE(quota_reset_at, NOW() + INTERVAL '1 hour'),
                failure_count = failure_count + 1,
                last_error = NULLIF($2, ''),
                last_used_at = NOW(),
                last_checked_at = NOW(),
                updated_at = NOW()
            WHERE entry_id = $1
            "#,
            "exhausted",
        ),
        _ => (
            r#"
            UPDATE sync_console.provider_pool
            SET status = 'offline',
                cooldown_until = NOW() + INTERVAL '5 minutes',
                next_probe_at = NOW() + INTERVAL '5 minutes',
                failure_count = failure_count + 1,
                last_error = NULLIF($2, ''),
                last_used_at = NOW(),
                last_checked_at = NOW(),
                updated_at = NOW()
            WHERE entry_id = $1
            "#,
            "offline",
        ),
    };

    if to_status == "healthy" {
        let _ = sqlx::query(sql).bind(eid).execute(pool).await;
    } else {
        let _ = sqlx::query(sql).bind(eid).bind(&clean_reason).execute(pool).await;
    }

    let _ = sqlx::query(
        r#"
        INSERT INTO sync_console.provider_pool_events (entry_id, event_kind, to_status, detail)
        VALUES ($1, 'outcome', $2, NULLIF($3, ''))
        "#,
    )
    .bind(eid)
    .bind(to_status)
    .bind(&clean_reason)
    .execute(pool)
    .await;
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SiblingAccountRow {
    pub author_email: String,
    pub account_label: Option<String>,
    pub client_host: Option<String>,
    pub last_onboarded_at: String,
}

pub async fn upsert_and_list_siblings(
    pool: &PgPool,
    author_email: &str,
    account_label: Option<&str>,
    client_host: Option<&str>,
) -> Result<Vec<SiblingAccountRow>, String> {
    let email = author_email.trim().to_ascii_lowercase();
    if email.is_empty() || !email.contains('@') {
        return Err("Valid authorEmail is required.".to_string());
    }

    sqlx::query("CREATE SCHEMA IF NOT EXISTS sync_console")
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS sync_console.sibling_accounts (
            author_email TEXT PRIMARY KEY,
            account_label TEXT,
            client_host TEXT,
            last_onboarded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            metadata JSONB NOT NULL DEFAULT '{}'::jsonb
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| e.to_string())?;

    let label_opt = account_label.map(str::trim).filter(|s| !s.is_empty());
    let host_opt = client_host.map(str::trim).filter(|s| !s.is_empty());

    sqlx::query(
        r#"
        INSERT INTO sync_console.sibling_accounts (
            author_email, account_label, client_host, last_onboarded_at
        )
        VALUES ($1, $2, $3, NOW())
        ON CONFLICT (author_email) DO UPDATE SET
            account_label = COALESCE(EXCLUDED.account_label, sync_console.sibling_accounts.account_label),
            client_host = COALESCE(EXCLUDED.client_host, sync_console.sibling_accounts.client_host),
            last_onboarded_at = NOW()
        "#,
    )
    .bind(&email)
    .bind(label_opt)
    .bind(host_opt)
    .execute(pool)
    .await
    .map_err(|e| e.to_string())?;

    let rows = sqlx::query(
        r#"
        SELECT author_email, account_label, client_host, last_onboarded_at::TEXT AS onboarded_text
        FROM sync_console.sibling_accounts
        ORDER BY last_onboarded_at DESC
        "#,
    )
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    Ok(rows
        .into_iter()
        .map(|r| SiblingAccountRow {
            author_email: r.try_get("author_email").unwrap_or_default(),
            account_label: r.try_get("account_label").ok().flatten(),
            client_host: r.try_get("client_host").ok().flatten(),
            last_onboarded_at: r.try_get("onboarded_text").unwrap_or_default(),
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::{
        build_did_peer_4_pair, build_rls_statements, is_credential_only_provider,
        mint_did_peer_keypair, parse_neon_usage, select_dual_neon_routing, NeonNodeRole,
        NeonNodeTelemetry, NeonReadStrategy,
    };

    #[test]
    fn mints_valid_did_peer_four_matching_dif_spec() {
        let (did, pub_b58, sealed) = mint_did_peer_keypair().expect("mint should succeed");
        assert!(did.starts_with("did:peer:4zQm"), "unexpected did: {did}");
        assert!(pub_b58.starts_with("z6Mk"), "unexpected pubkey: {pub_b58}");
        assert_eq!(sealed.split('.').count(), 3);

        let (short_again, long_did) =
            build_did_peer_4_pair(&pub_b58).expect("long form derivation should succeed");
        assert_eq!(short_again, did);
        let (_, encoded_doc) = long_did
            .strip_prefix("did:peer:4")
            .and_then(|rest| rest.split_once(':'))
            .expect("long-form did:peer:4 must separate hash and encoded document with ':'");
        assert!(encoded_doc.starts_with('z'));

        let decoded = bs58::decode(&encoded_doc[1..])
            .into_vec()
            .expect("encoded doc must be valid base58btc");
        assert!(decoded.starts_with(&[0x80, 0x04]));
        let parsed: serde_json::Value =
            serde_json::from_slice(&decoded[2..]).expect("payload after 0x0200 must be JSON");
        assert!(parsed.get("id").is_none());
        assert_eq!(
            parsed["verificationMethod"][0]["publicKeyMultibase"].as_str(),
            Some(pub_b58.as_str())
        );
    }

    #[test]
    fn credential_only_check_locks_external_sso_providers() {
        assert!(is_credential_only_provider("credential", &[]));
        assert!(is_credential_only_provider(
            "credential",
            &["credential".to_string()]
        ));
        assert!(!is_credential_only_provider("google", &[]));
        assert!(!is_credential_only_provider("better-auth", &[]));
        assert!(!is_credential_only_provider(
            "credential",
            &["credential".to_string(), "google".to_string()]
        ));
    }

    #[test]
    fn rls_statements_cover_all_tenant_and_collaborative_tables_with_force_and_initplan() {
        let joined = build_rls_statements().join("\n");
        let required_tables = [
            "user_profiles",
            "user_personas",
            "device_sessions",
            "connected_apps",
            "notification_preferences",
            "notification_devices",
            "notifications",
            "billing_ledger",
            "media_assets",
            "scratchpads",
            "scratchpad_collaborators",
            "scratchpad_updates",
            "works",
            "work_collaborators",
            "groups",
            "group_members",
            "invites",
            "referrals",
        ];
        for tbl in required_tables {
            assert!(
                joined.contains(&format!("ALTER TABLE {tbl} ENABLE ROW LEVEL SECURITY")),
                "Missing ENABLE ROW LEVEL SECURITY for {tbl}"
            );
            assert!(
                joined.contains(&format!("ALTER TABLE {tbl} FORCE ROW LEVEL SECURITY")),
                "Missing FORCE ROW LEVEL SECURITY for {tbl}"
            );
        }
        assert!(joined.contains("(SELECT NULLIF(current_setting('app.current_did_peer', true), ''))"));
        assert!(joined.contains("SET search_path = pg_catalog, public"));
        assert!(joined.contains("exo_prevent_persona_owner_change"));
        assert!(joined.contains("exo_can_edit_scratchpad"));
    }

    #[tokio::test]
    async fn postgres_18_schema_rls_and_tenant_isolation_hold() {
        let Ok(db_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        if db_url.trim().is_empty() {
            return;
        }

        let pool = super::PgPoolOptions::new()
            .max_connections(4)
            .connect(&db_url)
            .await
            .expect("connect to CI PostgreSQL 18 instance");

        let version_num: i32 = sqlx::query_scalar("SELECT current_setting('server_version_num')::int")
            .fetch_one(&pool)
            .await
            .expect("query PostgreSQL server_version_num");
        assert!(
            version_num >= 180000,
            "CI PostgreSQL must be major version 18+ to match Neon production, got {version_num}"
        );

        sqlx::query(
            r#"
            DO $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'exonovel_app_test') THEN
                    CREATE ROLE exonovel_app_test LOGIN NOSUPERUSER NOBYPASSRLS;
                ELSE
                    ALTER ROLE exonovel_app_test NOSUPERUSER NOBYPASSRLS;
                END IF;
            END $$;
            "#,
        )
        .execute(&pool)
        .await
        .expect("create non-bypass runtime role");

        super::ensure_schema(&pool)
            .await
            .expect("ensure_schema succeeds on PostgreSQL 18");
        crate::notify::ensure_notify_and_billing_schema(&pool)
            .await
            .expect("ensure_notify_and_billing_schema succeeds on PostgreSQL 18");
        crate::cms::ensure_cms_schema(&pool)
            .await
            .expect("ensure_cms_schema succeeds on PostgreSQL 18");
        crate::connected_apps::ensure_connected_apps_schema(&pool)
            .await
            .expect("ensure_connected_apps_schema succeeds on PostgreSQL 18");
        crate::guides::ensure_guides_schema(&pool)
            .await
            .expect("ensure_guides_schema succeeds on PostgreSQL 18");
        crate::scratchpad::ensure_scratchpad_schema(&pool)
            .await
            .expect("ensure_scratchpad_schema succeeds on PostgreSQL 18");
        super::ensure_rls_policies(&pool)
            .await
            .expect("ensure_rls_policies succeeds on PostgreSQL 18");

        sqlx::query("GRANT USAGE ON SCHEMA public TO exonovel_app_test;")
            .execute(&pool)
            .await
            .expect("grant schema usage");
        sqlx::query(
            "GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO exonovel_app_test;",
        )
        .execute(&pool)
        .await
        .expect("grant table permissions");
        sqlx::query("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO exonovel_app_test;")
            .execute(&pool)
            .await
            .expect("grant sequence permissions");

        let bypass: bool =
            sqlx::query_scalar("SELECT rolbypassrls FROM pg_roles WHERE rolname = 'exonovel_app_test'")
                .fetch_one(&pool)
                .await
                .expect("query rolbypassrls");
        assert!(!bypass, "runtime role must never have BYPASSRLS");

        for tbl in [
            "user_profiles",
            "user_personas",
            "connected_apps",
            "scratchpads",
            "notifications",
            "billing_ledger",
        ] {
            let rls_enabled: bool = sqlx::query_scalar(
                "SELECT rowsecurity FROM pg_tables WHERE schemaname = 'public' AND tablename = $1",
            )
            .bind(tbl)
            .fetch_one(&pool)
            .await
            .expect("query pg_tables.rowsecurity");
            assert!(rls_enabled, "RLS must be enabled on {tbl}");
        }

        let (alice_did, alice_pub, alice_priv) =
            mint_did_peer_keypair().expect("mint alice did:peer:4");
        let (bob_did, bob_pub, bob_priv) = mint_did_peer_keypair().expect("mint bob did:peer:4");
        let nonce = super::random_token("ci", 6);
        let alice_sp_id = format!("sp_ci_{nonce}");

        for (did, pk, sk, disp) in [
            (&alice_did, &alice_pub, &alice_priv, "Alice CI"),
            (&bob_did, &bob_pub, &bob_priv, "Bob CI"),
        ] {
            sqlx::query(
                "INSERT INTO user_identities (did_peer, public_key, encrypted_private_key, provider) VALUES ($1, $2, $3, 'credential') ON CONFLICT (did_peer) DO NOTHING",
            )
            .bind(did)
            .bind(pk)
            .bind(sk)
            .execute(&pool)
            .await
            .expect("insert test identity");

            sqlx::query(
                "INSERT INTO user_profiles (did_peer, display_name) VALUES ($1, $2) ON CONFLICT (did_peer) DO NOTHING",
            )
            .bind(did)
            .bind(disp)
            .execute(&pool)
            .await
            .expect("insert test profile");
        }

        sqlx::query(
            "INSERT INTO scratchpads (scratchpad_id, owner_did, title, body) VALUES ($1, $2, 'Alice Secret', 'Draft body')",
        )
        .bind(&alice_sp_id)
        .bind(&alice_did)
        .execute(&pool)
        .await
        .expect("insert alice scratchpad");

        // Verify Alice sees her own scratchpad and profile under NOBYPASSRLS role.
        let mut alice_tx = pool.begin().await.expect("begin alice tx");
        sqlx::query("SET LOCAL ROLE exonovel_app_test")
            .execute(&mut *alice_tx)
            .await
            .expect("set local role for alice");
        sqlx::query("SELECT set_config('app.current_did_peer', $1, true)")
            .bind(&alice_did)
            .execute(&mut *alice_tx)
            .await
            .expect("set alice tenant context");
        let alice_seen: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM scratchpads WHERE scratchpad_id = $1")
                .bind(&alice_sp_id)
                .fetch_one(&mut *alice_tx)
                .await
                .expect("alice scratchpad query");
        assert_eq!(alice_seen, 1, "Alice must see her own scratchpad under RLS");
        alice_tx.rollback().await.expect("rollback alice tx");

        // Verify Bob sees zero rows from Alice's scratchpad or profile under NOBYPASSRLS role.
        let mut bob_tx = pool.begin().await.expect("begin bob tx");
        sqlx::query("SET LOCAL ROLE exonovel_app_test")
            .execute(&mut *bob_tx)
            .await
            .expect("set local role for bob");
        sqlx::query("SELECT set_config('app.current_did_peer', $1, true)")
            .bind(&bob_did)
            .execute(&mut *bob_tx)
            .await
            .expect("set bob tenant context");
        let bob_sp_seen: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM scratchpads WHERE scratchpad_id = $1")
                .bind(&alice_sp_id)
                .fetch_one(&mut *bob_tx)
                .await
                .expect("bob scratchpad query");
        assert_eq!(
            bob_sp_seen, 0,
            "Bob must see zero rows of Alice's private scratchpad under NOBYPASSRLS RLS"
        );
        let bob_prof_seen: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM user_profiles WHERE did_peer = $1")
                .bind(&alice_did)
                .fetch_one(&mut *bob_tx)
                .await
                .expect("bob profile query");
        assert_eq!(
            bob_prof_seen, 0,
            "Bob must see zero rows of Alice's private profile under NOBYPASSRLS RLS"
        );
        bob_tx.rollback().await.expect("rollback bob tx");

        let _ = sqlx::query("DELETE FROM scratchpads WHERE scratchpad_id = $1")
            .bind(&alice_sp_id)
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM user_identities WHERE did_peer IN ($1, $2)")
            .bind(&alice_did)
            .bind(&bob_did)
            .execute(&pool)
            .await;
    }

    #[test]
    fn dual_neon_routing_prefers_backup_unconditionally_and_isolates_reads_to_backup() {
        let mut primary = NeonNodeTelemetry::empty(NeonNodeRole::Primary, true, 100.0, 5.0);
        let mut backup = NeonNodeTelemetry::empty(NeonNodeRole::Backup, true, 100.0, 5.0);

        primary.compute_hours_used = 10.0;
        primary.compute_usage_ratio = 0.10;
        primary.within_budget = true;

        backup.compute_hours_used = 2.85;
        backup.compute_usage_ratio = 0.0285;
        backup.within_budget = true;

        let balanced = select_dual_neon_routing(
            &primary,
            &backup,
            NeonNodeRole::Primary,
            1.0,
            NeonReadStrategy::Balanced,
            None,
        );
        assert_eq!(balanced.active_writer, NeonNodeRole::Backup);
        assert!(balanced.failed_over);
        assert_eq!(balanced.read_nodes, vec![NeonNodeRole::Backup]);

        let writer_first = select_dual_neon_routing(
            &primary,
            &backup,
            NeonNodeRole::Primary,
            1.0,
            NeonReadStrategy::WriterFirst,
            None,
        );
        assert_eq!(writer_first.active_writer, NeonNodeRole::Backup);
        assert_eq!(writer_first.read_nodes, vec![NeonNodeRole::Backup]);

        // Unconfigured Primary -> Backup still operates normally without error
        let primary_missing = NeonNodeTelemetry::empty(NeonNodeRole::Primary, false, 100.0, 5.0);
        let backup_only = select_dual_neon_routing(
            &primary_missing,
            &backup,
            NeonNodeRole::Backup,
            1.0,
            NeonReadStrategy::Balanced,
            None,
        );
        assert_eq!(backup_only.active_writer, NeonNodeRole::Backup);
        assert_eq!(backup_only.read_nodes, vec![NeonNodeRole::Backup]);

        // Only when Backup is unconfigured or unreachable does Primary serve traffic
        let backup_unconfigured = NeonNodeTelemetry::empty(NeonNodeRole::Backup, false, 100.0, 5.0);
        let primary_fallback = select_dual_neon_routing(
            &primary,
            &backup_unconfigured,
            NeonNodeRole::Primary,
            1.0,
            NeonReadStrategy::WriterFirst,
            None,
        );
        assert_eq!(primary_fallback.active_writer, NeonNodeRole::Primary);
        assert!(!primary_fallback.failed_over);
        assert_eq!(primary_fallback.read_nodes, vec![NeonNodeRole::Primary]);
    }

    #[test]
    fn parse_neon_usage_reads_project_seconds_and_defaults_free_tier_cap() {
        let json = serde_json::json!({
            "project": {
                "id": "frosty-smoke-40063762",
                "compute_time_seconds": 10260,
                "data_transfer_bytes": 86192947_u64
            }
        });
        let usage = parse_neon_usage(&json, 100.0, 5.0);
        assert!((usage.compute_hours_used - 2.85).abs() < 0.01);
        assert!((usage.compute_usage_ratio - 0.0285).abs() < 0.001);
        assert!(usage.data_transfer_gb_used > 0.07 && usage.data_transfer_gb_used < 0.09);
    }

    #[test]
    fn dual_neon_boot_coordinator_prioritizes_backup_whenever_configured() {
        let primary = NeonNodeTelemetry::empty(NeonNodeRole::Primary, true, 100.0, 5.0);
        let mut backup = NeonNodeTelemetry::empty(NeonNodeRole::Backup, true, 100.0, 5.0);

        backup.compute_hours_used = 2.85;
        backup.compute_usage_ratio = 0.0285;
        backup.within_budget = true;

        assert_eq!(
            super::select_boot_base_writer(
                false,
                NeonNodeRole::Primary,
                &primary,
                true,
                true,
                &backup,
                true,
            ),
            NeonNodeRole::Backup
        );

        let backup_unconfigured = NeonNodeTelemetry::empty(NeonNodeRole::Backup, false, 100.0, 5.0);
        assert_eq!(
            super::select_boot_base_writer(
                false,
                NeonNodeRole::Primary,
                &primary,
                true,
                true,
                &backup_unconfigured,
                false,
            ),
            NeonNodeRole::Primary
        );
    }

    #[test]
    fn dual_neon_auth_candidates_prioritize_active_writer_and_gate_exhausted_standby_fetches() {
        let mut primary = NeonNodeTelemetry::empty(NeonNodeRole::Primary, true, 100.0, 5.0);
        let mut backup = NeonNodeTelemetry::empty(NeonNodeRole::Backup, true, 100.0, 5.0);
        primary.within_budget = false;
        primary.reachable = false;
        backup.within_budget = true;
        backup.reachable = true;

        let p_pair = Some((
            "https://primary.example/auth".to_string(),
            "https://primary.example/auth/.well-known/jwks.json".to_string(),
        ));
        let b_pair = Some((
            "https://backup.example/auth".to_string(),
            "https://backup.example/auth/.well-known/jwks.json".to_string(),
        ));

        let candidates = super::build_auth_verification_candidates(
            NeonNodeRole::Backup,
            p_pair.clone(),
            &primary,
            b_pair.clone(),
            &backup,
        );
        assert_eq!(candidates.len(), 2);
        assert_eq!(candidates[0].0, "https://backup.example/auth");
        assert!(candidates[0].2, "active writer allows live JWKS fetches");
        assert_eq!(candidates[1].0, "https://primary.example/auth");
        assert!(
            !candidates[1].2,
            "exhausted/suspended standby must only validate from in-memory cached JWKS"
        );

        primary.within_budget = true;
        primary.reachable = true;
        let primary_active = super::build_auth_verification_candidates(
            NeonNodeRole::Primary,
            p_pair,
            &primary,
            b_pair,
            &backup,
        );
        assert_eq!(primary_active[0].0, "https://primary.example/auth");
        assert!(primary_active[0].2);
        assert_eq!(primary_active[1].0, "https://backup.example/auth");
        assert!(primary_active[1].2);
    }

    #[test]
    fn allowlist_and_system_admin_access_are_strictly_orthogonal() {
        // Docs allowlist governs Docs access only
        assert!(super::evaluate_allowlist_access(true, "admin"));
        assert!(!super::evaluate_allowlist_access(false, "admin"));
        assert!(super::evaluate_allowlist_access(true, "reader"));
        assert!(!super::evaluate_allowlist_access(false, "moderator"));

        // System admin access is governed independently by system_admin_allowlist + active account status
        assert!(super::evaluate_system_admin_access("user", "active", Some(true)));
        assert!(!super::evaluate_system_admin_access("admin", "active", Some(false)));
        assert!(!super::evaluate_system_admin_access("admin", "suspended", Some(true)));
        assert!(!super::evaluate_system_admin_access("admin", "restricted", Some(true)));
        assert!(super::evaluate_system_admin_access("admin", "active", None));
        assert!(!super::evaluate_system_admin_access("user", "active", None));
    }
}
