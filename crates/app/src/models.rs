use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use gloo_net::http::Request;
use leptos::prelude::*;
use loro::{
    cursor::{Cursor, Side},
    LoroDoc, LoroText,
};
use serde::{Deserialize, Serialize};
#[cfg(all(target_arch = "wasm32", not(feature = "ssr")))]
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::pin::Pin;
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc, Mutex, OnceLock,
};
use std::task::{Context, Poll, Waker};
use wasm_bindgen::JsCast;
use web_sys::{RequestCache, RequestCredentials};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthConfigResponse {
    pub auth_configured: bool,
    pub auth_url: Option<String>,
    pub admin_email: String,
}

fn default_presence_status() -> String {
    "Active".to_string()
}

fn default_true() -> bool {
    true
}

fn default_presence_statuses() -> Vec<String> {
    vec![
        "Active".to_string(),
        "Working".to_string(),
        "Away".to_string(),
    ]
}

fn default_nav_width() -> i32 {
    260
}

fn default_docs_nav_width() -> i32 {
    320
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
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
    #[serde(default)]
    pub profile_nav_collapsed: bool,
    #[serde(default)]
    pub preferences_nav_collapsed: bool,
    #[serde(default = "default_nav_width")]
    pub guides_nav_width: i32,
    #[serde(default)]
    pub guides_nav_collapsed: bool,
    #[serde(default = "default_docs_nav_width")]
    pub docs_nav_width: i32,
    #[serde(default)]
    pub docs_nav_collapsed: bool,
    #[serde(default)]
    pub scratchpad_collabs_collapsed: bool,
    #[serde(default = "default_presence_status")]
    pub presence_status: String,
    #[serde(default = "default_true")]
    pub show_presence_status: bool,
    #[serde(default = "default_presence_statuses")]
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

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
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

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifiedUser {
    pub auth_user_id: String,
    pub email: Option<String>,
    #[serde(default)]
    pub email_editable: bool,
    pub name: Option<String>,
    pub did_peer: Option<String>,
    pub account_role: String,
    pub account_status: String,
    pub authorized: bool,
    pub is_admin: bool,
    #[serde(default = "default_true")]
    pub is_primary_session: bool,
    pub profile: Option<UserProfile>,
    pub personas: Vec<UserPersona>,
    pub active_persona: Option<UserPersona>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct MeResponse {
    pub authenticated: bool,
    pub user: VerifiedUser,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SwitchAccountResponse {
    pub ok: bool,
    pub authenticated: bool,
    #[serde(default = "default_true")]
    pub matches_primary_session: bool,
    pub user: VerifiedUser,
    pub accounts: Vec<RememberedAccountView>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfilePatchResponse {
    pub profile: UserProfile,
    pub personas: Vec<UserPersona>,
    pub active_persona: Option<UserPersona>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonasResponse {
    pub personas: Vec<UserPersona>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AvatarUploadResponse {
    pub asset_id: String,
    pub thumb_url: String,
    pub medium_url: String,
    pub large_url: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupMemberView {
    pub member_owner_did: String,
    pub member_persona_did: String,
    pub display_name: String,
    pub avatar_thumb_url: String,
    pub role: String,
    pub joined_at: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupView {
    pub group_id: String,
    pub owner_did: String,
    pub created_by_persona_did: String,
    pub name: String,
    pub description: String,
    #[serde(default)]
    pub group_kind: String,
    #[serde(default)]
    pub context_scope: String,
    pub my_role: String,
    pub willow_path: String,
    pub willow_timestamp_us: i64,
    pub created_at: String,
    pub members: Vec<GroupMemberView>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GroupsResponse {
    pub groups: Vec<GroupView>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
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

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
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

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferrerInfo {
    pub did_peer: String,
    pub display_name: String,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub avatar_thumb_url: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceivedScratchpadInviteView {
    pub scratchpad_id: String,
    pub scratchpad_title: String,
    pub role: String,
    pub invite_note: String,
    pub invited_by_did: String,
    pub inviter_display_name: String,
    #[serde(default)]
    pub inviter_avatar_thumb_url: String,
    #[serde(default)]
    pub notification_id: Option<String>,
    pub invited_at: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvitesResponse {
    pub invites: Vec<InviteView>,
    pub referrals: Vec<ReferralView>,
    pub referred_by: Option<ReferrerInfo>,
    #[serde(default)]
    pub scratchpad_invites: Vec<ReceivedScratchpadInviteView>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RememberedAccountView {
    pub slot_id: String,
    pub did_peer: String,
    pub display_name: String,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub avatar_thumb_url: String,
    pub is_current: bool,
    pub last_used_at: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceAccountsResponse {
    pub accounts: Vec<RememberedAccountView>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RememberDeviceResponse {
    pub ok: bool,
    pub slot_id: String,
    pub active_slot_id: String,
    pub did_peer: String,
    #[serde(default = "default_true")]
    pub matches_primary_session: bool,
    #[serde(default)]
    pub active_user: Option<VerifiedUser>,
    pub accounts: Vec<RememberedAccountView>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoroSyncPayload {
    pub scratchpad_id: String,
    pub update_b64: String,
    pub input_locale: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expected_did: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateInviteResponse {
    pub invite: InviteView,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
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

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocHeading {
    pub id: String,
    pub text: String,
    pub level: u8,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdrToolDependencyView {
    pub tool_key: String,
    pub tool_name: String,
    pub installed_version: String,
    pub latest_version: String,
    pub required_constraint: String,
    pub blocking_capability: String,
    pub is_satisfied: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdrRecord {
    pub id: i32,
    pub adr_number: Option<String>,
    pub parent_adr_id: Option<i32>,
    pub doc_kind: String,
    pub title: String,
    pub slug: String,
    pub rel_path: String,
    pub status: String,
    pub superseded_by_id: Option<i32>,
    pub context_problem: String,
    pub decision_drivers: String,
    pub considered_options: serde_json::Value,
    pub decision_outcome: String,
    pub consequences_pros_cons: String,
    pub confirmation_criteria: String,
    pub decision_makers: String,
    pub consulted: String,
    pub informed: String,
    pub raw_markdown: String,
    pub html: String,
    pub word_count: usize,
    pub reading_minutes: usize,
    pub headings: Vec<DocHeading>,
    pub author_did: String,
    pub dependencies: Vec<AdrToolDependencyView>,
    #[serde(default)]
    pub locale: String,
    #[serde(default)]
    pub translation_status: String,
    #[serde(default)]
    pub willow_namespace: String,
    #[serde(default)]
    pub willow_subspace: String,
    #[serde(default)]
    pub willow_path: String,
    #[serde(default)]
    pub willow_timestamp_us: i64,
    pub updated_at: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CmsAdrsResponse {
    pub adrs: Vec<AdrRecord>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolCatalogItem {
    pub tool_key: String,
    pub name: String,
    pub ecosystem: String,
    pub package_name: String,
    pub repo_url: String,
    pub installed_version: String,
    pub latest_version: String,
    pub release_notes_url: String,
    pub purpose: String,
    pub last_checked_at: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MaturityNoteItem {
    pub id: i32,
    pub adr_id: Option<i32>,
    pub adr_title: Option<String>,
    pub tool_key: String,
    pub target_version: String,
    pub note_kind: String,
    pub title: String,
    pub rationale: String,
    pub proposed_feature_changes: String,
    pub provider_used: String,
    pub model_used: String,
    pub status: String,
    pub created_at: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderModelInfo {
    pub provider: String,
    pub model_id: String,
    pub display_name: String,
    pub is_free: bool,
    pub supports_tools: bool,
    pub is_active: bool,
    pub key_configured: bool,
    pub cooldown_until: Option<String>,
    pub deprecated_at: Option<String>,
    pub last_verified_at: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DependabotPrItem {
    pub number: u64,
    pub title: String,
    pub html_url: String,
    pub head_ref: String,
    pub head_sha: String,
    pub author_login: String,
    pub mergeable_state: String,
    pub updated_at: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DependabotBranchItem {
    pub branch: String,
    pub sha: String,
    pub has_open_pr: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpgradeAuditItem {
    pub id: i32,
    pub approved_by_did: String,
    pub approved_by_email: String,
    pub action_kind: String,
    pub ecosystem: String,
    pub tool_key: String,
    pub from_version: String,
    pub to_version: String,
    pub target_ref: String,
    pub github_run_id: Option<i64>,
    pub github_html_url: String,
    pub status: String,
    pub error_detail: String,
    pub created_at: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WillowCoordinatesView {
    pub namespace: String,
    pub subspace: String,
    pub path: String,
    pub timestamp_us: i64,
    pub entry_uri: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdrExportResponse {
    pub id: i32,
    pub filename: String,
    pub markdown: String,
    pub willow: WillowCoordinatesView,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CmsToolingResponse {
    pub tools: Vec<ToolCatalogItem>,
    pub notes: Vec<MaturityNoteItem>,
    pub provider_models: Vec<ProviderModelInfo>,
    #[serde(default)]
    pub dependabot_prs: Vec<DependabotPrItem>,
    #[serde(default)]
    pub dependabot_branches: Vec<DependabotBranchItem>,
    #[serde(default)]
    pub upgrade_audits: Vec<UpgradeAuditItem>,
    #[serde(default)]
    pub github_actions_configured: bool,
    #[serde(default)]
    pub github_repo: String,
    #[serde(default)]
    pub dependabot_status_note: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnerExternalTask {
    pub task_key: String,
    pub category: String,
    pub owner_actor: String,
    pub title: String,
    pub step_by_step: String,
    pub copy_snippet: String,
    pub is_done: bool,
    pub completed_by: String,
    pub completed_at: Option<String>,
    pub sort_order: i32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CmsTasksResponse {
    pub tasks: Vec<OwnerExternalTask>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocaleDescriptor {
    pub code: String,
    pub native_name: String,
    pub english_name: String,
    pub dir: String,
    pub region: String,
    pub pack_url: String,
    pub willow_path: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct I18nCatalogResponse {
    pub count: usize,
    pub public_willow_namespace: String,
    pub locales: Vec<LocaleDescriptor>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationPreferences {
    pub did_peer: String,
    pub in_app_enabled: bool,
    pub web_push_enabled: bool,
    pub native_push_enabled: bool,
    pub email_enabled: bool,
    pub email_digest_mode: String,
    pub notify_author_earnings: bool,
    pub notify_reader_purchases: bool,
    pub notify_group_invites: bool,
    pub notify_referral_signups: bool,
    pub notify_moderator_comments: bool,
    pub notify_collaborator_comments: bool,
    pub notify_mentions_and_forks: bool,
    pub notify_security_signins: bool,
    pub notify_maturity_releases: bool,
    pub notify_maturity_unblocked: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationDevice {
    pub device_id: String,
    pub platform: String,
    pub transport: String,
    pub endpoint_or_token: String,
    pub device_label: String,
    pub last_seen_at: String,
    pub created_at: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationItem {
    pub id: String,
    pub recipient_did: String,
    pub kind: String,
    pub title: String,
    pub body: String,
    pub action_url: String,
    pub is_read: bool,
    pub email_sent: bool,
    #[serde(default)]
    pub meta_json: serde_json::Value,
    pub willow_namespace: String,
    pub willow_subspace: String,
    pub willow_path: String,
    pub willow_timestamp_us: i64,
    pub created_at: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScratchpadSummary {
    pub scratchpad_id: String,
    pub owner_did: String,
    pub owner_name: String,
    pub title: String,
    pub is_owner: bool,
    pub my_status: String,
    pub updated_at: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScratchpadCollaboratorView {
    pub did_peer: String,
    pub persona_did: String,
    pub display_name: String,
    pub handle: String,
    pub avatar_thumb_url: String,
    pub status: String,
    pub note: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScratchpadReaderView {
    pub did_peer: String,
    pub display_name: String,
    pub handle: String,
    pub avatar_thumb_url: String,
    pub status: String,
    pub note: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CollaboratorCandidate {
    pub did_peer: String,
    pub display_name: String,
    pub handle: String,
    pub avatar_thumb_url: String,
    pub in_collaborators: bool,
    pub scratchpad_status: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScratchpadStateView {
    pub scratchpad_id: String,
    pub owner_did: String,
    pub is_owner: bool,
    #[serde(default = "default_true")]
    pub can_edit: bool,
    #[serde(default)]
    pub my_role: String,
    pub title: String,
    pub body: String,
    pub input_locale: String,
    pub snapshot_b64: String,
    pub promoted_work_id: Option<String>,
    pub promoted_work_title: Option<String>,
    pub collaborators: Vec<ScratchpadCollaboratorView>,
    #[serde(default)]
    pub readers: Vec<ScratchpadReaderView>,
    pub candidates: Vec<CollaboratorCandidate>,
    pub updated_at: String,
}

impl ScratchpadStateView {
    pub fn is_read_only(&self) -> bool {
        !self.can_edit
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScratchpadWorkspaceResponse {
    pub scratchpads: Vec<ScratchpadSummary>,
    pub active: ScratchpadStateView,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkCollaboratorView {
    pub did_peer: String,
    pub display_name: String,
    pub avatar_thumb_url: String,
    pub role: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkSummaryView {
    pub work_id: String,
    pub owner_did: String,
    pub source_scratchpad_id: Option<String>,
    pub title: String,
    pub format: String,
    pub excerpt: String,
    pub willow_path: String,
    pub created_at: String,
    pub updated_at: String,
    pub collaborators: Vec<WorkCollaboratorView>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorksResponse {
    pub works: Vec<WorkSummaryView>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationsListResponse {
    pub notifications: Vec<NotificationItem>,
    pub unread_count: usize,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationPrefsResponse {
    pub preferences: NotificationPreferences,
    pub devices: Vec<NotificationDevice>,
    pub email_configured: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BillingLedgerItem {
    pub id: String,
    pub kind: String,
    pub currency: String,
    pub amount_cents: i64,
    pub billing_cycle: String,
    pub status: String,
    pub counterparty_did: String,
    pub note: String,
    pub willow_path: String,
    pub willow_timestamp_us: i64,
    pub created_at: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BillingResponse {
    pub entries: Vec<BillingLedgerItem>,
    pub exonovel_sync_peer_did: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LivePatchEvent {
    pub seq: u64,
    pub scope_did: String,
    pub entity_kind: String,
    pub entity_id: String,
    pub op: String,
    pub changed_fields: Vec<String>,
    pub payload: serde_json::Value,
    pub origin: String,
    pub emitted_at_ms: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AllowlistEntry {
    pub did_peer: Option<String>,
    pub display_name: String,
    #[serde(default)]
    pub avatar_thumb_url: String,
    pub email: String,
    pub status: String,
    pub enabled: bool,
    pub role: String,
    pub note: String,
    pub added_by: String,
    pub updated_at: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct AllowlistResponse {
    pub entries: Vec<AllowlistEntry>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemAdminEntry {
    pub did_peer: Option<String>,
    pub display_name: String,
    #[serde(default)]
    pub avatar_thumb_url: String,
    pub email: String,
    pub enabled: bool,
    pub note: String,
    pub added_by: String,
    pub updated_at: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SystemAdminsResponse {
    pub entries: Vec<SystemAdminEntry>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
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

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct IdentitiesResponse {
    pub identities: Vec<IdentityRecord>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GuideChapterSummary {
    pub slug: String,
    pub chapter_order: i32,
    pub locale: String,
    pub title: String,
    pub summary: String,
    pub audience: String,
    pub reading_minutes: usize,
    pub word_count: usize,
    pub translation_status: String,
    pub willow_namespace: String,
    pub willow_subspace: String,
    pub willow_path: String,
    pub willow_timestamp_us: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GuideChapterDetail {
    pub slug: String,
    pub chapter_order: i32,
    pub locale: String,
    pub title: String,
    pub summary: String,
    pub audience: String,
    pub raw_markdown: String,
    pub html: String,
    pub headings: Vec<DocHeading>,
    pub reading_minutes: usize,
    pub word_count: usize,
    pub translation_status: String,
    pub willow_namespace: String,
    pub willow_subspace: String,
    pub willow_path: String,
    pub willow_timestamp_us: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GuidesListResponse {
    pub guides: Vec<GuideChapterSummary>,
    pub willow_namespace: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ActiveTab {
    Workspace,
    Guides,
    Docs,
    Profile,
    Preferences,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ProfileTab {
    Overview,
    Works,
    Groups,
    Wallet,
    Paywalls,
    Plans,
    Personas,
    LanguagesAndAlerts,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SsoAccountSummary {
    pub provider_id: String,
    pub account_id: String,
    pub scopes: String,
    pub updated_at: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectedAppItem {
    pub provider: String,
    pub status: String,
    pub provider_email: String,
    pub provider_account_id: String,
    pub scopes: String,
    pub connected_at: String,
    pub revoked_at: Option<String>,
    pub willow_path: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectedAppsResponse {
    pub sso_accounts: Vec<SsoAccountSummary>,
    pub connected_apps: Vec<ConnectedAppItem>,
    pub oauth_configured: bool,
    pub redirect_uri: String,
    pub recommended_scopes: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveFileItem {
    pub id: String,
    pub name: String,
    pub mime_type: String,
    pub modified_time: Option<String>,
    pub size: Option<String>,
    pub web_view_link: Option<String>,
    pub trashed: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveFilesResponse {
    pub files: Vec<DriveFileItem>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveFolderCreateResponse {
    pub folder: DriveFileItem,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveContentResponse {
    pub id: String,
    pub content: String,
    pub exported_mime_type: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveSaveResponse {
    pub file: DriveFileItem,
    pub action: String,
    pub folder: Option<DriveFileItem>,
    pub format: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveBackupResponse {
    pub archive_folder: DriveFileItem,
    pub created_count: usize,
    pub updated_count: usize,
    pub total: usize,
    pub format: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PreferencesSection {
    Account,
    ConnectedApps,
    AppearanceAndLanguages,
    SyncAndStorage,
    NotificationChannels,
    AdminDocsAndMaturity,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AppearanceMode {
    System,
    Light,
    Dark,
}

impl AppearanceMode {
    pub fn as_str(self) -> &'static str {
        match self {
            AppearanceMode::System => "system",
            AppearanceMode::Light => "light",
            AppearanceMode::Dark => "dark",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            AppearanceMode::System => "System theme",
            AppearanceMode::Light => "Light theme",
            AppearanceMode::Dark => "Dark theme",
        }
    }

    pub fn label_key(self) -> &'static str {
        match self {
            AppearanceMode::System => "theme_system_label",
            AppearanceMode::Light => "theme_light_label",
            AppearanceMode::Dark => "theme_dark_label",
        }
    }

    pub fn next(self) -> Self {
        match self {
            AppearanceMode::System => AppearanceMode::Light,
            AppearanceMode::Light => AppearanceMode::Dark,
            AppearanceMode::Dark => AppearanceMode::System,
        }
    }

    pub fn from_str(raw: &str) -> Self {
        match raw {
            "light" => AppearanceMode::Light,
            "dark" => AppearanceMode::Dark,
            _ => AppearanceMode::System,
        }
    }
}

static JWT_CACHE: OnceLock<Mutex<Option<(String, String, f64)>>> = OnceLock::new();
const JWT_CACHE_TTL_MS: f64 = 25_000.0;

pub fn invalidate_jwt_cache() {
    if let Some(cell) = JWT_CACHE.get() {
        if let Ok(mut guard) = cell.lock() {
            *guard = None;
        }
    }
}

fn cache_jwt(base: &str, jwt: &str, now_ms: f64) {
    if jwt.trim().is_empty() || base.trim().is_empty() {
        return;
    }
    let cell = JWT_CACHE.get_or_init(|| Mutex::new(None));
    if let Ok(mut guard) = cell.lock() {
        *guard = Some((base.to_string(), jwt.to_string(), now_ms));
    }
}

pub async fn fetch_session_jwt(auth_url: &str, verifier: Option<&str>) -> Option<String> {
    let base = auth_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return None;
    }
    let now_ms = js_sys::Date::now();
    if verifier.is_none() {
        if let Some(cell) = JWT_CACHE.get() {
            if let Ok(guard) = cell.lock() {
                if let Some((c_base, c_jwt, c_ts)) = guard.as_ref() {
                    if c_base == base
                        && JWT_CACHE_TTL_MS > (now_ms - *c_ts)
                        && !c_jwt.trim().is_empty()
                    {
                        return Some(c_jwt.clone());
                    }
                }
            }
        }
    }
    let ts = now_ms as u64;
    let session_url = match verifier {
        Some(v) => format!("{base}/get-session?neon_auth_session_verifier={v}&ts={ts}"),
        None => format!("{base}/get-session?ts={ts}"),
    };
    if let Ok(s_resp) = Request::get(&session_url)
        .cache(RequestCache::NoStore)
        .credentials(RequestCredentials::Include)
        .send()
        .await
    {
        if s_resp.ok() {
            if let Some(hdr_jwt) = s_resp
                .headers()
                .get("set-auth-jwt")
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
            {
                cache_jwt(base, &hdr_jwt, js_sys::Date::now());
                return Some(hdr_jwt);
            }
        }
    }

    let token_url = format!("{base}/token?ts={ts}");
    let resp = Request::get(&token_url)
        .cache(RequestCache::NoStore)
        .credentials(RequestCredentials::Include)
        .send()
        .await
        .ok()?;
    if !resp.ok() {
        return None;
    }
    #[derive(Deserialize)]
    struct TokenBody {
        token: Option<String>,
    }
    let body = resp.json::<TokenBody>().await.ok()?;
    let tok = body.token.filter(|t| !t.trim().is_empty())?;
    cache_jwt(base, &tok, js_sys::Date::now());
    Some(tok)
}

static CLIENT_EXPECTED_DID: OnceLock<Mutex<Option<String>>> = OnceLock::new();

pub fn set_client_expected_did(did: Option<&str>) {
    let cell = CLIENT_EXPECTED_DID.get_or_init(|| Mutex::new(None));
    if let Ok(mut guard) = cell.lock() {
        *guard = did
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
    }
}

pub fn current_client_expected_did() -> Option<String> {
    CLIENT_EXPECTED_DID
        .get()
        .and_then(|cell| cell.lock().ok())
        .and_then(|guard| guard.clone())
}

/// Switched device slots authenticate exclusively via HttpOnly partition cookies (`"cookie-session"`)
/// and must never fetch Neon Auth's primary-account JWT as fallback.
pub fn should_fetch_primary_jwt_for_slot(fallback_jwt: Option<&str>) -> bool {
    !matches!(fallback_jwt.map(str::trim), Some("cookie-session"))
}

fn apply_authed_headers(
    mut req: gloo_net::http::RequestBuilder,
    jwt: Option<&str>,
    expected_did: Option<&str>,
) -> gloo_net::http::RequestBuilder {
    req = req
        .cache(RequestCache::NoStore)
        .credentials(RequestCredentials::Include);
    if let Some(tok) = jwt
        .map(str::trim)
        .filter(|t| !t.is_empty() && *t != "cookie-session")
    {
        req = req.header("Authorization", &format!("Bearer {tok}"));
    }
    if let Some(did) = expected_did.map(str::trim).filter(|d| !d.is_empty()) {
        req = req.header("X-Expected-Did", did);
    }
    req
}

pub fn authed_get(url: &str, jwt: Option<&str>) -> gloo_net::http::RequestBuilder {
    let did = current_client_expected_did();
    apply_authed_headers(Request::get(url), jwt, did.as_deref())
}

pub fn authed_post(url: &str, jwt: Option<&str>) -> gloo_net::http::RequestBuilder {
    let did = current_client_expected_did();
    apply_authed_headers(Request::post(url), jwt, did.as_deref())
}

pub fn authed_put(url: &str, jwt: Option<&str>) -> gloo_net::http::RequestBuilder {
    let did = current_client_expected_did();
    apply_authed_headers(Request::put(url), jwt, did.as_deref())
}

pub fn authed_delete(url: &str, jwt: Option<&str>) -> gloo_net::http::RequestBuilder {
    let did = current_client_expected_did();
    apply_authed_headers(Request::delete(url), jwt, did.as_deref())
}

pub fn unpinned_authed_get(url: &str, jwt: Option<&str>) -> gloo_net::http::RequestBuilder {
    apply_authed_headers(Request::get(url), jwt, None)
}

pub fn unpinned_authed_post(url: &str, jwt: Option<&str>) -> gloo_net::http::RequestBuilder {
    apply_authed_headers(Request::post(url), jwt, None)
}

pub async fn resolve_fresh_jwt(
    auth_config: ReadSignal<Option<AuthConfigResponse>>,
    initial_jwt: ReadSignal<Option<String>>,
) -> Option<String> {
    let auth_url = auth_config
        .try_get_untracked()
        .flatten()
        .and_then(|c| c.auth_url);
    let fallback_jwt = initial_jwt.try_get_untracked().flatten();
    if !should_fetch_primary_jwt_for_slot(fallback_jwt.as_deref()) {
        return Some("cookie-session".to_string());
    }
    if let Some(url) = auth_url {
        if let Some(fresh) = fetch_session_jwt(&url, None).await {
            return Some(fresh);
        }
    }
    fallback_jwt
}

pub async fn load_authenticated_user(
    auth_url: &str,
    verifier: Option<&str>,
) -> Option<(VerifiedUser, String)> {
    let jwt_opt = fetch_session_jwt(auth_url, verifier).await;
    if verifier.is_some() && jwt_opt.is_none() {
        return None;
    }
    let ts = js_sys::Date::now() as u64;
    let me_url = format!("/api/me?ts={ts}");
    let req = unpinned_authed_get(&me_url, jwt_opt.as_deref());
    let resp = req.send().await.ok()?;
    if !resp.ok() {
        return None;
    }
    let me = resp.json::<MeResponse>().await.ok()?;
    set_client_expected_did(me.user.did_peer.as_deref());
    let resolved_token = if !me.user.is_primary_session {
        invalidate_jwt_cache();
        "cookie-session".to_string()
    } else {
        jwt_opt.unwrap_or_else(|| "cookie-session".to_string())
    };
    Some((me.user, resolved_token))
}

pub async fn save_profile_patch(
    auth_url: Option<&str>,
    fallback_jwt: Option<&str>,
    patch: serde_json::Value,
) -> Result<ProfilePatchResponse, String> {
    let fresh = if should_fetch_primary_jwt_for_slot(fallback_jwt) {
        match auth_url {
            Some(url) => fetch_session_jwt(url, None).await,
            None => None,
        }
    } else {
        Some("cookie-session".to_string())
    };
    let Some(jwt) = fresh.or_else(|| fallback_jwt.map(str::to_string)) else {
        return Err("Missing session token.".to_string());
    };
    let req = authed_put("/api/profile", Some(&jwt))
        .json(&patch)
        .map_err(|e| e.to_string())?;
    let resp = req.send().await.map_err(|e| e.to_string())?;
    if !resp.ok() {
        let msg = resp
            .text()
            .await
            .unwrap_or_else(|_| "Failed to save profile.".to_string());
        return Err(msg);
    }
    resp.json::<ProfilePatchResponse>()
        .await
        .map_err(|e| e.to_string())
}

pub async fn upload_avatar_file(
    auth_url: Option<&str>,
    fallback_jwt: Option<&str>,
    data_url: String,
    persona_did: Option<String>,
) -> Result<AvatarUploadResponse, String> {
    let fresh = if should_fetch_primary_jwt_for_slot(fallback_jwt) {
        match auth_url {
            Some(url) => fetch_session_jwt(url, None).await,
            None => None,
        }
    } else {
        Some("cookie-session".to_string())
    };
    let Some(jwt) = fresh.or_else(|| fallback_jwt.map(str::to_string)) else {
        return Err("Missing session token.".to_string());
    };
    let req = authed_post("/api/media/avatar", Some(&jwt))
        .json(&serde_json::json!({
            "dataUrl": data_url,
            "personaDid": persona_did,
        }))
        .map_err(|e| e.to_string())?;
    let resp = req.send().await.map_err(|e| e.to_string())?;
    if !resp.ok() {
        let msg = resp
            .text()
            .await
            .unwrap_or_else(|_| "Avatar upload failed.".to_string());
        return Err(msg);
    }
    resp.json::<AvatarUploadResponse>()
        .await
        .map_err(|e| e.to_string())
}

pub fn extract_api_error_message(raw: &str, fallback: &str) -> String {
    #[derive(Deserialize)]
    struct ErrObj {
        error: Option<String>,
    }
    if let Ok(parsed) = serde_json::from_str::<ErrObj>(raw) {
        if let Some(msg) = parsed.error {
            if !msg.trim().is_empty() {
                return msg;
            }
        }
    }
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.to_string()
    }
}

pub async fn start_google_connect_flow(
    auth_config: ReadSignal<Option<AuthConfigResponse>>,
    initial_jwt: ReadSignal<Option<String>>,
    return_tab: &str,
    return_doc_path: Option<&str>,
) -> Result<(), String> {
    let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
        return Err("Missing active session token. Please sign in again.".to_string());
    };
    let req = authed_post("/api/oauth/google/start", Some(&jwt))
        .json(&serde_json::json!({
            "returnTab": return_tab,
            "returnDocPath": return_doc_path,
        }))
        .map_err(|e| e.to_string())?;
    let resp = req.send().await.map_err(|e| e.to_string())?;
    if !resp.ok() {
        let txt = resp.text().await.unwrap_or_default();
        return Err(extract_api_error_message(
            &txt,
            "Failed to start Google authorization.",
        ));
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct StartRes {
        auth_url: String,
    }
    let parsed = resp.json::<StartRes>().await.map_err(|e| e.to_string())?;
    if let Some(win) = web_sys::window() {
        let _ = win.location().assign(&parsed.auth_url);
    }
    Ok(())
}

// Pre-auth temporary invite persistence across OAuth redirects
pub fn read_session_storage(key: &str) -> Option<String> {
    web_sys::window()
        .and_then(|w| w.session_storage().ok().flatten())
        .and_then(|s| s.get_item(key).ok().flatten())
}

pub fn write_session_storage(key: &str, value: &str) {
    if let Some(storage) = web_sys::window().and_then(|w| w.session_storage().ok().flatten()) {
        let _ = storage.set_item(key, value);
    }
}

pub fn remove_session_storage(key: &str) {
    if let Some(storage) = web_sys::window().and_then(|w| w.session_storage().ok().flatten()) {
        let _ = storage.remove_item(key);
    }
}

pub fn copy_text_to_clipboard(text: &str) {
    if let Some(win) = web_sys::window() {
        let nav = win.navigator();
        if let Ok(clip) = js_sys::Reflect::get(&nav, &wasm_bindgen::JsValue::from_str("clipboard")) {
            if let Ok(write_fn) =
                js_sys::Reflect::get(&clip, &wasm_bindgen::JsValue::from_str("writeText"))
            {
                if let Ok(func) = write_fn.dyn_into::<js_sys::Function>() {
                    let _ = func.call1(&clip, &wasm_bindgen::JsValue::from_str(text));
                }
            }
        }
    }
}

pub fn trigger_markdown_download(filename: &str, markdown: &str) {
    let parts = js_sys::Array::new();
    parts.push(&wasm_bindgen::JsValue::from_str(markdown));
    let bag = web_sys::BlobPropertyBag::new();
    bag.set_type("text/markdown;charset=utf-8");
    if let Ok(blob) = web_sys::Blob::new_with_str_sequence_and_options(&parts, &bag) {
        if let Ok(url) = web_sys::Url::create_object_url_with_blob(&blob) {
            if let Some(doc) = web_sys::window().and_then(|w| w.document()) {
                if let Ok(el) = doc.create_element("a") {
                    if let Ok(a) = el.dyn_into::<web_sys::HtmlAnchorElement>() {
                        a.set_href(&url);
                        a.set_download(filename);
                        let _ = a.set_attribute("style", "display:none");
                        if let Some(body) = doc.body() {
                            let _ = body.append_child(&a);
                            a.click();
                            let _ = body.remove_child(&a);
                        }
                    }
                }
            }
            let _ = web_sys::Url::revoke_object_url(&url);
        }
    }
}

pub async fn sleep_ms(ms: i32) {
    let promise = js_sys::Promise::new(&mut |resolve, _| {
        if let Some(win) = web_sys::window() {
            let _ = win.set_timeout_with_callback_and_timeout_and_arguments_0(&resolve, ms);
        }
    });
    let _ = wasm_bindgen_futures::JsFuture::from(promise).await;
}

pub fn detect_browser_timezone() -> String {
    if let Some(win) = web_sys::window() {
        if let Ok(intl) = js_sys::Reflect::get(&win, &wasm_bindgen::JsValue::from_str("Intl")) {
            if let Ok(dtf_ctor) =
                js_sys::Reflect::get(&intl, &wasm_bindgen::JsValue::from_str("DateTimeFormat"))
            {
                if let Ok(func) = dtf_ctor.dyn_into::<js_sys::Function>() {
                    if let Ok(dtf) = func.call0(&intl) {
                        if let Ok(ro_fn) = js_sys::Reflect::get(
                            &dtf,
                            &wasm_bindgen::JsValue::from_str("resolvedOptions"),
                        ) {
                            if let Ok(ro) = ro_fn.dyn_into::<js_sys::Function>() {
                                if let Ok(opts) = ro.call0(&dtf) {
                                    if let Ok(tz) = js_sys::Reflect::get(
                                        &opts,
                                        &wasm_bindgen::JsValue::from_str("timeZone"),
                                    ) {
                                        if let Some(s) = tz.as_string() {
                                            return s;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    String::new()
}

pub fn is_safe_avatar_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    lower.starts_with("/api/media/")
        || lower.starts_with("https://")
        || lower.starts_with("http://")
        || lower.starts_with("data:image/png;base64,")
        || lower.starts_with("data:image/jpeg;base64,")
        || lower.starts_with("data:image/jpg;base64,")
        || lower.starts_with("data:image/webp;base64,")
        || lower.starts_with("data:image/gif;base64,")
}

pub fn active_persona_for_user(user: &VerifiedUser) -> UserPersona {
    if let Some(ap) = &user.active_persona {
        return ap.clone();
    }
    if let Some(prof) = &user.profile {
        if let Some(found) = user
            .personas
            .iter()
            .find(|p| p.persona_did == prof.active_persona_did)
        {
            return found.clone();
        }
        return UserPersona {
            persona_did: prof.did_peer.clone(),
            owner_did: prof.did_peer.clone(),
            is_default: true,
            display_name: prof.display_name.clone(),
            handle: prof.pen_name.clone(),
            bio: prof.bio.clone(),
            avatar_asset_id: prof.avatar_asset_id.clone(),
            avatar_url: prof.avatar_url.clone(),
            avatar_thumb_url: prof.avatar_thumb_url.clone(),
            ..Default::default()
        };
    }
    UserPersona::default()
}

pub fn display_name_for_user(user: &VerifiedUser) -> String {
    let ap = active_persona_for_user(user);
    if !ap.display_name.trim().is_empty() {
        return ap.display_name;
    }
    if let Some(p) = &user.profile {
        if !p.display_name.trim().is_empty() {
            return p.display_name.clone();
        }
    }
    if let Some(name) = &user.name {
        if !name.trim().is_empty() {
            return name.clone();
        }
    }
    if let Some(email) = &user.email {
        if let Some(local) = email.split('@').next() {
            if !local.is_empty() {
                return local.to_string();
            }
        }
        return email.clone();
    }
    "Writer".to_string()
}

pub fn apply_persona_to_user(user: &mut VerifiedUser, new_persona_did: &str) -> bool {
    let target = new_persona_did.trim();
    if target.is_empty() {
        return false;
    }
    let Some(persona) = user
        .personas
        .iter()
        .find(|p| p.persona_did == target)
        .cloned()
    else {
        return false;
    };
    user.active_persona = Some(persona);
    if let Some(prof) = user.profile.as_mut() {
        prof.active_persona_did = target.to_string();
    }
    true
}

pub fn format_document_header_title(
    base_title: &str,
    is_owner: bool,
    can_edit: bool,
    owner_name: &str,
    reading_prefix: &str,
    writing_with_prefix: &str,
) -> String {
    let clean_title = base_title.trim();
    let effective_title = if clean_title.is_empty() {
        "Untitled"
    } else {
        clean_title
    };
    if is_owner {
        return effective_title.to_string();
    }
    let owner = owner_name.trim();
    let owner_label = if owner.is_empty() { "Owner" } else { owner };
    if !can_edit {
        let rp = reading_prefix.trim();
        if rp.is_empty() {
            format!("Reading {owner_label} - {effective_title}")
        } else {
            format!("{rp} {owner_label} - {effective_title}")
        }
    } else {
        let wp = writing_with_prefix.trim();
        if wp.is_empty() {
            format!("Writing w/{owner_label} - {effective_title}")
        } else if wp.ends_with('/') {
            format!("{wp}{owner_label} - {effective_title}")
        } else {
            format!("{wp} {owner_label} - {effective_title}")
        }
    }
}

pub fn invite_url_for_code(code: &str) -> String {
    let origin = web_sys::window()
        .and_then(|w| w.location().origin().ok())
        .unwrap_or_else(|| "https://exonovel.exosystems.net".to_string());
    format!("{origin}/?invite={code}")
}

pub fn short_did_preview(did: &str) -> String {
    let trimmed = did.trim();
    let count = trimmed.chars().count();
    if count <= 18 {
        trimmed.to_string()
    } else {
        let prefix: String = trimmed.chars().take(16).collect();
        format!("{prefix}…")
    }
}

pub fn format_allowlist_status(status: &str) -> &'static str {
    match status {
        "admin" => "Admin",
        "moderator" => "Moderator",
        "reader" => "Reader",
        "pending" => "Pending",
        "suspended" => "Suspended",
        _ => "Reader",
    }
}

pub fn allowlist_status_key(status: &str) -> &'static str {
    match status {
        "admin" => "role_admin",
        "moderator" => "role_moderator",
        "reader" => "status_reader",
        "pending" => "status_pending",
        "suspended" => "status_suspended",
        _ => "status_reader",
    }
}

pub fn format_account_role(role: &str) -> &'static str {
    match role {
        "admin" => "Admin",
        "moderator" => "Moderator",
        _ => "User",
    }
}

pub fn account_role_key(role: &str) -> &'static str {
    match role {
        "admin" => "role_admin",
        "moderator" => "role_moderator",
        _ => "role_user",
    }
}

pub fn account_status_key(status: &str) -> &'static str {
    match status {
        "restricted" => "status_restricted",
        "suspended" => "status_suspended",
        _ => "active_badge",
    }
}

#[component]
pub fn CopyIcon() -> impl IntoView {
    view! {
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect width="14" height="14" x="8" y="8" rx="2" ry="2"/>
            <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>
        </svg>
    }
}

#[component]
pub fn BellIcon() -> impl IntoView {
    view! {
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/>
            <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>
        </svg>
    }
}

#[component]
pub fn GoogleLogoIcon() -> impl IntoView {
    view! {
        <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
            <path
                fill="#EA4335"
                d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
            />
            <path
                fill="#4285F4"
                d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
            />
            <path
                fill="#FBBC05"
                d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
            />
            <path
                fill="#34A853"
                d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
            />
        </svg>
    }
}

#[component]
pub fn GitHubLogoIcon() -> impl IntoView {
    view! {
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path
                fill-rule="evenodd"
                clip-rule="evenodd"
                d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
            />
        </svg>
    }
}

#[component]
pub fn SunIcon() -> impl IntoView {
    view! {
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="4"/>
            <path d="M12 2v2"/><path d="M12 20v2"/>
            <path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/>
            <path d="M2 12h2"/><path d="M20 12h2"/>
            <path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>
        </svg>
    }
}

#[component]
pub fn MoonIcon() -> impl IntoView {
    view! {
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/>
        </svg>
    }
}

#[component]
pub fn MonitorIcon() -> impl IntoView {
    view! {
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect width="20" height="14" x="2" y="3" rx="2"/>
            <line x1="8" x2="16" y1="21" y2="21"/>
            <line x1="12" x2="12" y1="17" y2="21"/>
        </svg>
    }
}

#[component]
pub fn MaximizeIcon() -> impl IntoView {
    view! {
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M8 3H5a2 2 0 0 0-2 2v3"/>
            <path d="M21 8V5a2 2 0 0 0-2-2h-3"/>
            <path d="M3 16v3a2 2 0 0 0 2 2h3"/>
            <path d="M16 21h3a2 2 0 0 0 2-2v-3"/>
        </svg>
    }
}

#[component]
pub fn MinimizeIcon() -> impl IntoView {
    view! {
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M8 3v3a2 2 0 0 1-2 2H3"/>
            <path d="M21 8h-3a2 2 0 0 1-2-2V3"/>
            <path d="M3 16h3a2 2 0 0 1 2 2v3"/>
            <path d="M16 21v-3a2 2 0 0 1 2-2h3"/>
        </svg>
    }
}

#[component]
pub fn GlobeIcon() -> impl IntoView {
    view! {
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10"/>
            <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/>
            <path d="M2 12h20"/>
        </svg>
    }
}

pub fn locale_flag_emoji(code: &str) -> &'static str {
    match code.trim() {
        "en" => "🇬🇧",
        "de" => "🇩🇪",
        "pl" => "🇵🇱",
        "fr" => "🇫🇷",
        "es" => "🇪🇸",
        "it" => "🇮🇹",
        "nl" => "🇳🇱",
        "pt" => "🇵🇹",
        "hu" => "🇭🇺",
        "ro" => "🇷🇴",
        "uk" => "🇺🇦",
        "ru" => "🇷🇺",
        "sr" => "🇷🇸",
        "el" => "🇬🇷",
        "ar" => "🇸🇦",
        "he" => "🇮🇱",
        "fa" => "🇮🇷",
        "zh-Hans" => "🇨🇳",
        "zh-Hant" => "🇹🇼",
        "hi" | "mr" | "te" | "ta" => "🇮🇳",
        "bn" => "🇧🇩",
        "sw" => "🇹🇿",
        "ha" | "yo" | "ig" => "🇳🇬",
        "am" => "🇪🇹",
        "zu" => "🇿🇦",
        _ => "🌐",
    }
}

#[component]
pub fn LocaleFlag(#[prop(into)] code: String) -> impl IntoView {
    match code.trim() {
        "en" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="20" height="14" fill="#012169"/>
                <path d="M0 0 L20 14 M20 0 L0 14" stroke="#ffffff" stroke-width="2.6"/>
                <path d="M0 0 L20 14 M20 0 L0 14" stroke="#c8102e" stroke-width="1.3"/>
                <path d="M10 0 V14 M0 7 H20" stroke="#ffffff" stroke-width="4"/>
                <path d="M10 0 V14 M0 7 H20" stroke="#c8102e" stroke-width="2.4"/>
            </svg>
        }.into_any(),
        "de" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="20" height="4.67" y="0" fill="#111111"/>
                <rect width="20" height="4.67" y="4.67" fill="#dd0000"/>
                <rect width="20" height="4.67" y="9.33" fill="#ffce00"/>
            </svg>
        }.into_any(),
        "pl" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="20" height="7" y="0" fill="#ffffff"/>
                <rect width="20" height="7" y="7" fill="#dc143c"/>
            </svg>
        }.into_any(),
        "fr" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="6.67" height="14" x="0" fill="#0055a4"/>
                <rect width="6.67" height="14" x="6.67" fill="#ffffff"/>
                <rect width="6.67" height="14" x="13.33" fill="#ef4135"/>
            </svg>
        }.into_any(),
        "es" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="20" height="3.5" y="0" fill="#aa151b"/>
                <rect width="20" height="7" y="3.5" fill="#f1bf00"/>
                <rect width="20" height="3.5" y="10.5" fill="#aa151b"/>
                <rect x="4.2" y="5.1" width="2.4" height="3.8" rx="0.5" fill="#aa151b"/>
            </svg>
        }.into_any(),
        "it" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="6.67" height="14" x="0" fill="#009246"/>
                <rect width="6.67" height="14" x="6.67" fill="#ffffff"/>
                <rect width="6.67" height="14" x="13.33" fill="#ce2b37"/>
            </svg>
        }.into_any(),
        "nl" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="20" height="4.67" y="0" fill="#ae1c28"/>
                <rect width="20" height="4.67" y="4.67" fill="#ffffff"/>
                <rect width="20" height="4.67" y="9.33" fill="#21468b"/>
            </svg>
        }.into_any(),
        "pt" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="8" height="14" x="0" fill="#006600"/>
                <rect width="12" height="14" x="8" fill="#ff0000"/>
                <circle cx="8" cy="7" r="2.6" fill="#ffcc00"/>
                <circle cx="8" cy="7" r="1.4" fill="#003399"/>
            </svg>
        }.into_any(),
        "hu" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="20" height="4.67" y="0" fill="#cd2a3e"/>
                <rect width="20" height="4.67" y="4.67" fill="#ffffff"/>
                <rect width="20" height="4.67" y="9.33" fill="#436f4d"/>
            </svg>
        }.into_any(),
        "ro" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="6.67" height="14" x="0" fill="#002b7f"/>
                <rect width="6.67" height="14" x="6.67" fill="#fcd116"/>
                <rect width="6.67" height="14" x="13.33" fill="#ce1126"/>
            </svg>
        }.into_any(),
        "uk" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="20" height="7" y="0" fill="#0057b7"/>
                <rect width="20" height="7" y="7" fill="#ffd700"/>
            </svg>
        }.into_any(),
        "ru" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="20" height="4.67" y="0" fill="#ffffff"/>
                <rect width="20" height="4.67" y="4.67" fill="#0039a6"/>
                <rect width="20" height="4.67" y="9.33" fill="#d52b1e"/>
            </svg>
        }.into_any(),
        "sr" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="20" height="4.67" y="0" fill="#c6363c"/>
                <rect width="20" height="4.67" y="4.67" fill="#0c4076"/>
                <rect width="20" height="4.67" y="9.33" fill="#ffffff"/>
                <rect x="4.8" y="4" width="2.8" height="4.4" rx="0.6" fill="#edb92e"/>
            </svg>
        }.into_any(),
        "el" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="20" height="14" fill="#0d5eaf"/>
                <rect width="20" height="1.55" y="1.55" fill="#ffffff"/>
                <rect width="20" height="1.55" y="4.66" fill="#ffffff"/>
                <rect width="20" height="1.55" y="7.77" fill="#ffffff"/>
                <rect width="20" height="1.55" y="10.88" fill="#ffffff"/>
                <rect width="8" height="7.77" x="0" y="0" fill="#0d5eaf"/>
                <rect width="1.6" height="7.77" x="3.2" y="0" fill="#ffffff"/>
                <rect width="8" height="1.6" x="0" y="3.08" fill="#ffffff"/>
            </svg>
        }.into_any(),
        "ar" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="20" height="14" fill="#006c35"/>
                <path d="M4.5 5.4 H15.5 M5.5 7.4 H14.5" stroke="#ffffff" stroke-width="1.2" stroke-linecap="round"/>
                <path d="M5 10 H14.5" stroke="#ffffff" stroke-width="1.1" stroke-linecap="round"/>
            </svg>
        }.into_any(),
        "he" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="20" height="14" fill="#ffffff"/>
                <rect width="20" height="2.2" y="1.4" fill="#0038b8"/>
                <rect width="20" height="2.2" y="10.4" fill="#0038b8"/>
                <polygon points="10,4.2 12.4,8.4 7.6,8.4" fill="none" stroke="#0038b8" stroke-width="0.9"/>
                <polygon points="10,9.8 12.4,5.6 7.6,5.6" fill="none" stroke="#0038b8" stroke-width="0.9"/>
            </svg>
        }.into_any(),
        "fa" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="20" height="4.67" y="0" fill="#239f40"/>
                <rect width="20" height="4.67" y="4.67" fill="#ffffff"/>
                <rect width="20" height="4.67" y="9.33" fill="#da0000"/>
                <circle cx="10" cy="7" r="1.4" fill="none" stroke="#da0000" stroke-width="0.9"/>
            </svg>
        }.into_any(),
        "zh-Hans" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="20" height="14" fill="#de2910"/>
                <polygon points="4.2,2.2 4.8,4 6.6,4 5.1,5 5.7,6.8 4.2,5.7 2.7,6.8 3.3,5 1.8,4 3.6,4" fill="#ffde00"/>
                <circle cx="8" cy="2.5" r="0.65" fill="#ffde00"/>
                <circle cx="9.2" cy="4" r="0.65" fill="#ffde00"/>
                <circle cx="9.1" cy="5.8" r="0.65" fill="#ffde00"/>
                <circle cx="7.8" cy="7.2" r="0.65" fill="#ffde00"/>
            </svg>
        }.into_any(),
        "zh-Hant" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="20" height="14" fill="#fe0000"/>
                <rect width="10" height="7" x="0" y="0" fill="#000095"/>
                <circle cx="5" cy="3.5" r="1.9" fill="#ffffff"/>
            </svg>
        }.into_any(),
        "hi" | "mr" | "te" | "ta" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="20" height="4.67" y="0" fill="#ff9933"/>
                <rect width="20" height="4.67" y="4.67" fill="#ffffff"/>
                <rect width="20" height="4.67" y="9.33" fill="#138808"/>
                <circle cx="10" cy="7" r="1.7" fill="none" stroke="#000080" stroke-width="0.8"/>
            </svg>
        }.into_any(),
        "bn" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="20" height="14" fill="#006a4e"/>
                <circle cx="9" cy="7" r="3.8" fill="#f42a41"/>
            </svg>
        }.into_any(),
        "sw" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <polygon points="0,0 20,0 0,14" fill="#1eb53a"/>
                <polygon points="20,0 20,14 0,14" fill="#00a3dd"/>
                <path d="M-2 15 L22 -1" stroke="#fcd116" stroke-width="4.6"/>
                <path d="M-2 15 L22 -1" stroke="#111111" stroke-width="3"/>
            </svg>
        }.into_any(),
        "ha" | "yo" | "ig" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="6.67" height="14" x="0" fill="#008751"/>
                <rect width="6.67" height="14" x="6.67" fill="#ffffff"/>
                <rect width="6.67" height="14" x="13.33" fill="#008751"/>
            </svg>
        }.into_any(),
        "am" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="20" height="4.67" y="0" fill="#078930"/>
                <rect width="20" height="4.67" y="4.67" fill="#fcdd09"/>
                <rect width="20" height="4.67" y="9.33" fill="#da121a"/>
                <circle cx="10" cy="7" r="2.7" fill="#0f47af"/>
                <circle cx="10" cy="7" r="1.2" fill="#fcdd09"/>
            </svg>
        }.into_any(),
        "zu" => view! {
            <svg viewBox="0 0 20 14" width="20" height="14" class="exo-locale-flag" aria-hidden="true">
                <rect width="20" height="7" y="0" fill="#e03c31"/>
                <rect width="20" height="7" y="7" fill="#001489"/>
                <path d="M0 0 L9 7 L0 14 Z" fill="#ffb81c"/>
                <path d="M0 1.4 L7.2 7 L0 12.6 Z" fill="#111111"/>
                <path d="M0 0 L9.5 7 L20 7 M0 14 L9.5 7" stroke="#ffffff" stroke-width="3.2" fill="none"/>
                <path d="M0 0 L9.5 7 L20 7 M0 14 L9.5 7" stroke="#007749" stroke-width="2" fill="none"/>
            </svg>
        }.into_any(),
        _ => view! {
            <GlobeIcon />
        }.into_any(),
    }
}

static NEXT_ALIVE_GUARD_ID: AtomicU64 = AtomicU64::new(1);
static LIVE_ALIVE_GUARDS: OnceLock<Mutex<HashSet<u64>>> = OnceLock::new();

fn live_alive_guards() -> &'static Mutex<HashSet<u64>> {
    LIVE_ALIVE_GUARDS.get_or_init(|| Mutex::new(HashSet::new()))
}

/// Owner-scoped Copy reactive liveness token registered with Leptos `on_cleanup` (ADR 006-stack).
/// Safe to construct in both Leptos component scopes and pure-Rust tests without a reactive Owner.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct AliveGuard(u64);

impl AliveGuard {
    pub fn new() -> Self {
        let id = NEXT_ALIVE_GUARD_ID.fetch_add(1, Ordering::Relaxed);
        live_alive_guards()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id);
        if Owner::current().is_some() {
            on_cleanup(move || {
                live_alive_guards()
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .remove(&id);
            });
        }
        Self(id)
    }

    pub fn is_alive(&self) -> bool {
        live_alive_guards()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .contains(&self.0)
    }

    pub fn mark_disposed(&self) {
        live_alive_guards()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&self.0);
    }
}

impl Default for AliveGuard {
    fn default() -> Self {
        Self::new()
    }
}

pub fn use_alive_guard() -> AliveGuard {
    AliveGuard::new()
}

struct ScopeTimerEntry {
    completed: Arc<AtomicBool>,
    cancelled: Arc<AtomicBool>,
    waker: Arc<Mutex<Option<Waker>>>,
}

#[derive(Default)]
struct ScopeRecord {
    alive: bool,
    children: Vec<u64>,
    debounce_slots: HashMap<u64, u64>,
    active_timers: HashMap<u64, ScopeTimerEntry>,
    visibility_wakers: Vec<Arc<Mutex<Option<Waker>>>>,
}

struct ScopeRegistry {
    next_id: u64,
    scopes: HashMap<u64, ScopeRecord>,
}

impl Default for ScopeRegistry {
    fn default() -> Self {
        Self {
            next_id: 1,
            scopes: HashMap::new(),
        }
    }
}

static SCOPE_REGISTRY: OnceLock<Mutex<ScopeRegistry>> = OnceLock::new();

fn scope_registry() -> &'static Mutex<ScopeRegistry> {
    SCOPE_REGISTRY.get_or_init(|| Mutex::new(ScopeRegistry::default()))
}

#[cfg(all(target_arch = "wasm32", not(feature = "ssr")))]
#[derive(Default)]
struct WasmScopeResources {
    abort_ctrl: Option<web_sys::AbortController>,
    timers: HashMap<u64, (i32, wasm_bindgen::closure::Closure<dyn FnMut()>)>,
    doc_listeners: Vec<(String, wasm_bindgen::closure::Closure<dyn FnMut(web_sys::Event)>)>,
}

#[cfg(all(target_arch = "wasm32", not(feature = "ssr")))]
thread_local! {
    static WASM_SCOPE_RESOURCES: RefCell<HashMap<u64, WasmScopeResources>> =
        RefCell::new(HashMap::new());
}

#[cfg(all(target_arch = "wasm32", not(feature = "ssr")))]
fn wasm_clear_timer_entry(scope_id: u64, entry_id: u64) {
    let removed = WASM_SCOPE_RESOURCES.with(|cell| {
        let mut map = cell.borrow_mut();
        map.get_mut(&scope_id)
            .and_then(|res| res.timers.remove(&entry_id))
    });
    if let Some((tid, _closure)) = removed {
        if let Some(win) = web_sys::window() {
            win.clear_timeout_with_handle(tid);
        }
    }
}

#[cfg(not(all(target_arch = "wasm32", not(feature = "ssr"))))]
fn wasm_clear_timer_entry(_scope_id: u64, _entry_id: u64) {}

#[cfg(all(target_arch = "wasm32", not(feature = "ssr")))]
fn wasm_dispose_scope_resources(scope_id: u64) {
    let removed = WASM_SCOPE_RESOURCES.with(|cell| cell.borrow_mut().remove(&scope_id));
    if let Some(mut res) = removed {
        if let Some(ctrl) = res.abort_ctrl.take() {
            ctrl.abort();
        }
        if let Some(win) = web_sys::window() {
            for (_entry_id, (tid, _closure)) in res.timers.drain() {
                win.clear_timeout_with_handle(tid);
            }
            if let Some(doc) = win.document() {
                for (ev_name, closure) in res.doc_listeners.drain(..) {
                    let _ = doc.remove_event_listener_with_callback(
                        &ev_name,
                        closure.as_ref().unchecked_ref(),
                    );
                }
            }
        }
    }
}

#[cfg(not(all(target_arch = "wasm32", not(feature = "ssr"))))]
fn wasm_dispose_scope_resources(_scope_id: u64) {}

fn dispose_scope_tree(root_id: u64) {
    let mut disposed_ids = Vec::new();
    let mut wakers_to_wake = Vec::new();
    {
        let mut reg = scope_registry()
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let mut stack = vec![root_id];
        while let Some(id) = stack.pop() {
            if let Some(mut rec) = reg.scopes.remove(&id) {
                rec.alive = false;
                stack.extend(rec.children.into_iter());
                for (_entry_id, entry) in rec.active_timers.into_iter() {
                    entry.cancelled.store(true, Ordering::SeqCst);
                    if let Ok(mut wg) = entry.waker.lock() {
                        if let Some(w) = wg.take() {
                            wakers_to_wake.push(w);
                        }
                    }
                }
                for vw in rec.visibility_wakers.into_iter() {
                    if let Ok(mut wg) = vw.lock() {
                        if let Some(w) = wg.take() {
                            wakers_to_wake.push(w);
                        }
                    }
                }
                disposed_ids.push(id);
            }
        }
    }
    for w in wakers_to_wake {
        w.wake();
    }
    for id in disposed_ids {
        wasm_dispose_scope_resources(id);
    }
}

fn schedule_scope_timer(scope_id: u64, debounce_slot: Option<u64>, ms: i32) -> ScopeTimerFuture {
    let completed = Arc::new(AtomicBool::new(false));
    let cancelled = Arc::new(AtomicBool::new(false));
    let waker: Arc<Mutex<Option<Waker>>> = Arc::new(Mutex::new(None));

    let mut superseded: Option<(u64, Option<Waker>)> = None;
    let entry_id_opt: Option<u64>;

    {
        let mut reg = scope_registry()
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let is_alive = reg.scopes.get(&scope_id).is_some_and(|r| r.alive);
        if !is_alive {
            cancelled.store(true, Ordering::SeqCst);
            return ScopeTimerFuture {
                scope_id,
                entry_id: 0,
                completed,
                cancelled,
                waker,
            };
        }
        let eid = reg.next_id;
        reg.next_id = reg.next_id.saturating_add(1);
        if let Some(rec) = reg.scopes.get_mut(&scope_id) {
            if let Some(slot_id) = debounce_slot {
                if let Some(prev_eid) = rec.debounce_slots.insert(slot_id, eid) {
                    if let Some(prev_entry) = rec.active_timers.remove(&prev_eid) {
                        prev_entry.cancelled.store(true, Ordering::SeqCst);
                        let prev_waker = prev_entry.waker.lock().ok().and_then(|mut wg| wg.take());
                        superseded = Some((prev_eid, prev_waker));
                    } else {
                        superseded = Some((prev_eid, None));
                    }
                }
            }
            rec.active_timers.insert(
                eid,
                ScopeTimerEntry {
                    completed: Arc::clone(&completed),
                    cancelled: Arc::clone(&cancelled),
                    waker: Arc::clone(&waker),
                },
            );
        }
        entry_id_opt = Some(eid);
    }

    if let Some((prev_eid, prev_waker)) = superseded {
        wasm_clear_timer_entry(scope_id, prev_eid);
        if let Some(w) = prev_waker {
            w.wake();
        }
    }

    let entry_id = entry_id_opt.unwrap_or(0);
    #[cfg(all(target_arch = "wasm32", not(feature = "ssr")))]
    {
        let comp_cb = Arc::clone(&completed);
        let cancel_cb = Arc::clone(&cancelled);
        let waker_cb = Arc::clone(&waker);
        let cb = wasm_bindgen::closure::Closure::wrap(Box::new(move || {
            let still_live = !cancel_cb.load(Ordering::SeqCst)
                && scope_registry()
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .scopes
                    .get_mut(&scope_id)
                    .is_some_and(|rec| {
                        rec.active_timers.remove(&entry_id);
                        rec.alive
                    });
            if still_live {
                comp_cb.store(true, Ordering::SeqCst);
            } else {
                cancel_cb.store(true, Ordering::SeqCst);
            }
            if let Ok(mut wg) = waker_cb.lock() {
                if let Some(w) = wg.take() {
                    w.wake();
                }
            }
            WASM_SCOPE_RESOURCES.with(|cell| {
                let mut map = cell.borrow_mut();
                if let Some(res) = map.get_mut(&scope_id) {
                    res.timers.remove(&entry_id);
                }
            });
        }) as Box<dyn FnMut()>);

        let scheduled = web_sys::window().and_then(|win| {
            win.set_timeout_with_callback_and_timeout_and_arguments_0(
                cb.as_ref().unchecked_ref(),
                ms.max(0),
            )
            .ok()
        });
        if let Some(tid) = scheduled {
            WASM_SCOPE_RESOURCES.with(|cell| {
                let mut map = cell.borrow_mut();
                map.entry(scope_id)
                    .or_default()
                    .timers
                    .insert(entry_id, (tid, cb));
            });
        } else {
            cancelled.store(true, Ordering::SeqCst);
            if let Ok(mut reg) = scope_registry().lock() {
                if let Some(rec) = reg.scopes.get_mut(&scope_id) {
                    rec.active_timers.remove(&entry_id);
                }
            }
        }
    }
    #[cfg(not(all(target_arch = "wasm32", not(feature = "ssr"))))]
    let _ = ms;

    ScopeTimerFuture {
        scope_id,
        entry_id,
        completed,
        cancelled,
        waker,
    }
}

pub struct ScopeTimerFuture {
    scope_id: u64,
    entry_id: u64,
    completed: Arc<AtomicBool>,
    cancelled: Arc<AtomicBool>,
    waker: Arc<Mutex<Option<Waker>>>,
}

impl Future for ScopeTimerFuture {
    type Output = bool;

    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        if self.cancelled.load(Ordering::SeqCst) {
            return Poll::Ready(false);
        }
        if self.completed.load(Ordering::SeqCst) {
            let alive = scope_registry()
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .scopes
                .get(&self.scope_id)
                .is_some_and(|r| r.alive);
            return Poll::Ready(alive);
        }
        if let Ok(mut wg) = self.waker.lock() {
            *wg = Some(cx.waker().clone());
        }
        // Re-check after storing waker to prevent missed wakeups.
        if self.cancelled.load(Ordering::SeqCst) {
            Poll::Ready(false)
        } else if self.completed.load(Ordering::SeqCst) {
            Poll::Ready(
                scope_registry()
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .scopes
                    .get(&self.scope_id)
                    .is_some_and(|r| r.alive),
            )
        } else {
            Poll::Pending
        }
    }
}

impl Drop for ScopeTimerFuture {
    fn drop(&mut self) {
        if self.entry_id != 0 && !self.completed.load(Ordering::SeqCst) {
            self.cancelled.store(true, Ordering::SeqCst);
            if let Ok(mut reg) = scope_registry().lock() {
                if let Some(rec) = reg.scopes.get_mut(&self.scope_id) {
                    rec.active_timers.remove(&self.entry_id);
                }
            }
            wasm_clear_timer_entry(self.scope_id, self.entry_id);
        }
    }
}

/// Owner-bound RAII scope managing child cleanup, cancellable timers, and browser `AbortController`
/// HTTP fetch cancellation aligned with Leptos 0.8 `Owner` lifetimes (ADR 006-stack).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct OwnerScope(u64);

impl OwnerScope {
    pub fn new() -> Self {
        let id = {
            let mut reg = scope_registry()
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            let id = reg.next_id;
            reg.next_id = reg.next_id.saturating_add(1);
            reg.scopes.insert(
                id,
                ScopeRecord {
                    alive: true,
                    ..Default::default()
                },
            );
            id
        };
        if Owner::current().is_some() {
            on_cleanup(move || {
                dispose_scope_tree(id);
            });
        }
        Self(id)
    }

    pub fn child_of(parent: OwnerScope) -> Self {
        let mut reg = scope_registry()
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let id = reg.next_id;
        reg.next_id = reg.next_id.saturating_add(1);
        let parent_alive = reg.scopes.get(&parent.0).is_some_and(|r| r.alive);
        if parent_alive {
            reg.scopes.insert(
                id,
                ScopeRecord {
                    alive: true,
                    ..Default::default()
                },
            );
            if let Some(p_rec) = reg.scopes.get_mut(&parent.0) {
                p_rec.children.push(id);
            }
        }
        Self(id)
    }

    pub fn is_alive(&self) -> bool {
        scope_registry()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .scopes
            .get(&self.0)
            .is_some_and(|r| r.alive)
    }

    pub fn dispose(&self) {
        dispose_scope_tree(self.0);
    }

    pub fn sleep_ms(&self, ms: i32) -> ScopeTimerFuture {
        schedule_scope_timer(self.0, None, ms)
    }

    #[cfg(all(target_arch = "wasm32", not(feature = "ssr")))]
    pub fn abort_signal(&self) -> Option<web_sys::AbortSignal> {
        if !self.is_alive() {
            return None;
        }
        WASM_SCOPE_RESOURCES.with(|cell| {
            let mut map = cell.borrow_mut();
            let res = map.entry(self.0).or_default();
            if res.abort_ctrl.is_none() {
                res.abort_ctrl = web_sys::AbortController::new().ok();
            }
            res.abort_ctrl.as_ref().map(|c| c.signal())
        })
    }

    #[cfg(not(all(target_arch = "wasm32", not(feature = "ssr"))))]
    pub fn abort_signal(&self) -> Option<web_sys::AbortSignal> {
        None
    }

    #[cfg(all(target_arch = "wasm32", not(feature = "ssr")))]
    pub fn abort_and_reset(&self) {
        let old = WASM_SCOPE_RESOURCES.with(|cell| {
            let mut map = cell.borrow_mut();
            map.get_mut(&self.0).and_then(|res| res.abort_ctrl.take())
        });
        if let Some(ctrl) = old {
            ctrl.abort();
        }
    }

    #[cfg(not(all(target_arch = "wasm32", not(feature = "ssr"))))]
    pub fn abort_and_reset(&self) {}
}

impl Default for OwnerScope {
    fn default() -> Self {
        Self::new()
    }
}

pub fn use_owner_scope() -> OwnerScope {
    OwnerScope::new()
}

#[cfg(all(target_arch = "wasm32", not(feature = "ssr")))]
fn is_document_visible_now() -> bool {
    web_sys::window()
        .and_then(|w| w.document())
        .is_none_or(|d| !d.hidden())
}

pub struct VisibilityWaitFuture {
    scope_id: u64,
    waker: Arc<Mutex<Option<Waker>>>,
    #[cfg(all(target_arch = "wasm32", not(feature = "ssr")))]
    listener: Option<wasm_bindgen::closure::Closure<dyn FnMut(web_sys::Event)>>,
}

impl Future for VisibilityWaitFuture {
    type Output = bool;

    #[cfg_attr(not(all(target_arch = "wasm32", not(feature = "ssr"))), allow(unused_mut))]
    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        let alive = scope_registry()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .scopes
            .get(&self.scope_id)
            .is_some_and(|r| r.alive);
        if !alive {
            return Poll::Ready(false);
        }

        #[cfg(all(target_arch = "wasm32", not(feature = "ssr")))]
        {
            if is_document_visible_now() {
                return Poll::Ready(true);
            }
            if let Ok(mut wg) = self.waker.lock() {
                *wg = Some(cx.waker().clone());
            }
            if self.listener.is_none() {
                let waker_cb = Arc::clone(&self.waker);
                let cb = wasm_bindgen::closure::Closure::wrap(Box::new(move |_ev: web_sys::Event| {
                    if let Ok(mut wg) = waker_cb.lock() {
                        if let Some(w) = wg.take() {
                            w.wake();
                        }
                    }
                }) as Box<dyn FnMut(web_sys::Event)>);
                if let Some(doc) = web_sys::window().and_then(|w| w.document()) {
                    let _ = doc.add_event_listener_with_callback(
                        "visibilitychange",
                        cb.as_ref().unchecked_ref(),
                    );
                }
                self.listener = Some(cb);
            }
            // Re-check visibility & scope liveness after attaching listener to prevent missed wakeups.
            let still_alive = scope_registry()
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .scopes
                .get(&self.scope_id)
                .is_some_and(|r| r.alive);
            if !still_alive {
                return Poll::Ready(false);
            }
            if is_document_visible_now() {
                return Poll::Ready(true);
            }
            Poll::Pending
        }

        #[cfg(not(all(target_arch = "wasm32", not(feature = "ssr"))))]
        {
            let _ = cx;
            Poll::Ready(true)
        }
    }
}

impl Drop for VisibilityWaitFuture {
    fn drop(&mut self) {
        #[cfg(all(target_arch = "wasm32", not(feature = "ssr")))]
        if let Some(cb) = self.listener.take() {
            if let Some(doc) = web_sys::window().and_then(|w| w.document()) {
                let _ = doc.remove_event_listener_with_callback(
                    "visibilitychange",
                    cb.as_ref().unchecked_ref(),
                );
            }
        }
    }
}

pub fn wait_until_document_visible(scope: OwnerScope) -> VisibilityWaitFuture {
    let waker = Arc::new(Mutex::new(None));
    if let Ok(mut reg) = scope_registry().lock() {
        if let Some(rec) = reg.scopes.get_mut(&scope.0) {
            if rec.alive {
                rec.visibility_wakers.push(Arc::clone(&waker));
            }
        }
    }
    VisibilityWaitFuture {
        scope_id: scope.0,
        waker,
        #[cfg(all(target_arch = "wasm32", not(feature = "ssr")))]
        listener: None,
    }
}

#[cfg(all(target_arch = "wasm32", not(feature = "ssr")))]
pub fn is_document_fullscreen() -> bool {
    web_sys::window()
        .and_then(|w| w.document())
        .is_some_and(|doc| {
            if doc.fullscreen_element().is_some() {
                return true;
            }
            js_sys::Reflect::get(&doc, &wasm_bindgen::JsValue::from_str("webkitFullscreenElement"))
                .ok()
                .is_some_and(|v| !v.is_null() && !v.is_undefined())
        })
}

#[cfg(not(all(target_arch = "wasm32", not(feature = "ssr"))))]
pub fn is_document_fullscreen() -> bool {
    false
}

#[cfg(all(target_arch = "wasm32", not(feature = "ssr")))]
pub fn is_fullscreen_supported() -> bool {
    web_sys::window()
        .and_then(|w| w.document())
        .is_some_and(|doc| {
            doc.fullscreen_enabled()
                || js_sys::Reflect::get(
                    &doc,
                    &wasm_bindgen::JsValue::from_str("webkitFullscreenEnabled"),
                )
                .ok()
                .and_then(|v| v.as_bool())
                .unwrap_or(false)
        })
}

#[cfg(not(all(target_arch = "wasm32", not(feature = "ssr"))))]
pub fn is_fullscreen_supported() -> bool {
    false
}

#[cfg(all(target_arch = "wasm32", not(feature = "ssr")))]
pub fn toggle_document_fullscreen() -> bool {
    let Some(doc) = web_sys::window().and_then(|w| w.document()) else {
        return false;
    };
    if is_document_fullscreen() {
        if doc.fullscreen_element().is_some() {
            doc.exit_fullscreen();
            return true;
        }
        if let Ok(func) =
            js_sys::Reflect::get(&doc, &wasm_bindgen::JsValue::from_str("webkitExitFullscreen"))
        {
            if let Some(f) = func.dyn_ref::<js_sys::Function>() {
                return f.call0(&doc).is_ok();
            }
        }
        return false;
    }
    if !is_fullscreen_supported() {
        return false;
    }
    let Some(root) = doc.document_element() else {
        return false;
    };
    if root.request_fullscreen().is_ok() {
        return true;
    }
    if let Ok(func) = js_sys::Reflect::get(
        &root,
        &wasm_bindgen::JsValue::from_str("webkitRequestFullscreen"),
    ) {
        if let Some(f) = func.dyn_ref::<js_sys::Function>() {
            return f.call0(&root).is_ok();
        }
    }
    false
}

#[cfg(not(all(target_arch = "wasm32", not(feature = "ssr"))))]
pub fn toggle_document_fullscreen() -> bool {
    false
}

#[cfg(all(target_arch = "wasm32", not(feature = "ssr")))]
pub fn bind_fullscreen_listener(scope: OwnerScope, set_active: WriteSignal<bool>) {
    if !scope.is_alive() {
        return;
    }
    let _ = set_active.try_set(is_document_fullscreen());
    let Some(doc) = web_sys::window().and_then(|w| w.document()) else {
        return;
    };
    let events = ["fullscreenchange", "webkitfullscreenchange", "fullscreenerror"];
    for ev_name in events {
        let cb = wasm_bindgen::closure::Closure::wrap(Box::new(move |_ev: web_sys::Event| {
            if scope.is_alive() {
                let _ = set_active.try_set(is_document_fullscreen());
            }
        }) as Box<dyn FnMut(web_sys::Event)>);
        if doc
            .add_event_listener_with_callback(ev_name, cb.as_ref().unchecked_ref())
            .is_ok()
        {
            WASM_SCOPE_RESOURCES.with(|cell| {
                let mut map = cell.borrow_mut();
                map.entry(scope.0)
                    .or_default()
                    .doc_listeners
                    .push((ev_name.to_string(), cb));
            });
        }
    }
}

#[cfg(not(all(target_arch = "wasm32", not(feature = "ssr"))))]
pub fn bind_fullscreen_listener(_scope: OwnerScope, _set_active: WriteSignal<bool>) {}

/// Owner-bound superseding debounce timer that immediately cancels prior pending browser
/// timeouts via `clear_timeout_with_handle` whenever re-armed or disposed (ADR 006-stack).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DebounceTimer {
    scope: OwnerScope,
    slot_id: u64,
}

impl DebounceTimer {
    pub fn new(scope: OwnerScope) -> Self {
        let slot_id = {
            let mut reg = scope_registry()
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            let sid = reg.next_id;
            reg.next_id = reg.next_id.saturating_add(1);
            sid
        };
        Self { scope, slot_id }
    }

    pub fn cancel(&self) {
        let mut removed_eid: Option<(u64, Option<Waker>)> = None;
        {
            let mut reg = scope_registry()
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            if let Some(rec) = reg.scopes.get_mut(&self.scope.0) {
                if let Some(prev_eid) = rec.debounce_slots.remove(&self.slot_id) {
                    if let Some(prev_entry) = rec.active_timers.remove(&prev_eid) {
                        prev_entry.cancelled.store(true, Ordering::SeqCst);
                        let w = prev_entry.waker.lock().ok().and_then(|mut wg| wg.take());
                        removed_eid = Some((prev_eid, w));
                    } else {
                        removed_eid = Some((prev_eid, None));
                    }
                }
            }
        }
        if let Some((prev_eid, w_opt)) = removed_eid {
            wasm_clear_timer_entry(self.scope.0, prev_eid);
            if let Some(w) = w_opt {
                w.wake();
            }
        }
    }

    pub fn wait_ms(&self, ms: i32) -> ScopeTimerFuture {
        schedule_scope_timer(self.scope.0, Some(self.slot_id), ms)
    }
}

/// Explicit session finite-state machine (ADR 001-005 & 001-006).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SessionPhase {
    Bootstrapping,
    Anonymous,
    Authenticated {
        owner_did: String,
        active_persona_did: String,
        slot_id: String,
    },
    SwitchingAccount {
        from_did: String,
        target_slot_id: String,
        epoch: u64,
    },
    AddingAccount {
        return_did: String,
    },
}

impl SessionPhase {
    pub fn owner_did(&self) -> Option<&str> {
        match self {
            SessionPhase::Authenticated { owner_did, .. } => Some(owner_did.as_str()),
            SessionPhase::SwitchingAccount { from_did, .. } => Some(from_did.as_str()),
            SessionPhase::AddingAccount { return_did } if !return_did.is_empty() => {
                Some(return_did.as_str())
            }
            _ => None,
        }
    }

    pub fn is_switching(&self) -> bool {
        matches!(self, SessionPhase::SwitchingAccount { .. })
    }

    pub fn is_adding_account(&self) -> bool {
        matches!(self, SessionPhase::AddingAccount { .. })
    }
}

/// Persistent root-shell public Dear World catalog cache (ADR 010-dear-world & 001-005).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct DearWorldCache {
    pub locale: String,
    pub guides: Vec<GuideChapterSummary>,
    pub selected_slug: String,
    pub detail: Option<GuideChapterDetail>,
    pub detail_locale: String,
    pub willow_namespace: String,
}

/// Pure-Rust epoch-fenced session transition model used both by `<App/>` logic and Tier 1 tests.
#[derive(Clone, Debug, PartialEq)]
pub struct EpochSessionModel {
    pub phase: SessionPhase,
    pub identity_epoch: u64,
    pub active_slot_id: Option<String>,
    pub device_accounts: Vec<RememberedAccountView>,
    pub dear_world: DearWorldCache,
}

impl Default for EpochSessionModel {
    fn default() -> Self {
        Self::new()
    }
}

impl EpochSessionModel {
    pub fn new() -> Self {
        Self {
            phase: SessionPhase::Bootstrapping,
            identity_epoch: 1,
            active_slot_id: None,
            device_accounts: Vec::new(),
            dear_world: DearWorldCache::default(),
        }
    }

    pub fn is_epoch_current(&self, captured_epoch: u64) -> bool {
        self.identity_epoch == captured_epoch
    }

    pub fn bump_epoch(&mut self) -> u64 {
        self.identity_epoch = self.identity_epoch.saturating_add(1);
        self.identity_epoch
    }

    pub fn set_authenticated(
        &mut self,
        owner_did: String,
        active_persona_did: String,
        slot_id: String,
    ) {
        if !slot_id.trim().is_empty() {
            self.active_slot_id = Some(slot_id.clone());
        }
        self.phase = SessionPhase::Authenticated {
            owner_did,
            active_persona_did,
            slot_id,
        };
    }

    pub fn begin_account_switch(&mut self, target_slot_id: &str) -> Result<u64, String> {
        let trimmed = target_slot_id.trim();
        if trimmed.is_empty() {
            return Err("Missing target account slot.".to_string());
        }
        if self.phase.is_switching() {
            return Err("Account switch already in progress.".to_string());
        }
        let from_did = self.phase.owner_did().unwrap_or_default().to_string();
        let next_epoch = self.bump_epoch();
        self.phase = SessionPhase::SwitchingAccount {
            from_did,
            target_slot_id: trimmed.to_string(),
            epoch: next_epoch,
        };
        Ok(next_epoch)
    }

    pub fn commit_account_switch(
        &mut self,
        captured_epoch: u64,
        owner_did: String,
        active_persona_did: String,
        slot_id: String,
        accounts: Vec<RememberedAccountView>,
    ) -> bool {
        if !self.is_epoch_current(captured_epoch) {
            return false;
        }
        self.device_accounts = accounts;
        self.set_authenticated(owner_did, active_persona_did, slot_id);
        true
    }

    pub fn recover_failed_switch(
        &mut self,
        captured_epoch: u64,
        fallback_phase: SessionPhase,
    ) -> bool {
        if !self.is_epoch_current(captured_epoch) {
            return false;
        }
        self.phase = fallback_phase;
        true
    }

    pub fn begin_add_account(&mut self) -> u64 {
        let return_did = self.phase.owner_did().unwrap_or_default().to_string();
        let next_epoch = self.bump_epoch();
        self.phase = SessionPhase::AddingAccount { return_did };
        next_epoch
    }

    pub fn complete_add_account(
        &mut self,
        captured_epoch: u64,
        owner_did: String,
        active_persona_did: String,
        remembered: RememberDeviceResponse,
    ) -> bool {
        if !self.is_epoch_current(captured_epoch) {
            return false;
        }
        self.device_accounts = remembered.accounts;
        let resolved_slot = if !remembered.active_slot_id.trim().is_empty() {
            remembered.active_slot_id
        } else {
            remembered.slot_id
        };
        self.set_authenticated(owner_did, active_persona_did, resolved_slot);
        true
    }

    pub fn cancel_add_account(
        &mut self,
        owner_did: Option<String>,
        active_persona_did: Option<String>,
    ) -> u64 {
        let next_epoch = self.bump_epoch();
        if let (Some(odid), Some(pdid)) = (owner_did.filter(|s| !s.is_empty()), active_persona_did) {
            let slot_id = self.active_slot_id.clone().unwrap_or_default();
            self.set_authenticated(odid, pdid, slot_id);
        } else {
            self.phase = SessionPhase::Anonymous;
        }
        next_epoch
    }

    /// Intra-tenant persona switch keeps `owner_did` and `identity_epoch` intact (ADR 001-006).
    pub fn switch_persona(&mut self, new_persona_did: String) -> bool {
        match &mut self.phase {
            SessionPhase::Authenticated {
                active_persona_did, ..
            } => {
                *active_persona_did = new_persona_did;
                true
            }
            _ => false,
        }
    }

    pub fn sign_out(&mut self) -> u64 {
        let next_epoch = self.bump_epoch();
        self.active_slot_id = None;
        self.phase = SessionPhase::Anonymous;
        next_epoch
    }
}

/// Wire payload persisted per peer key inside Scratchpad `loro::awareness::EphemeralStore` (ADR 012-scratchpad & 002-005).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScratchpadCursorPayload {
    pub client_id: String,
    pub did_peer: String,
    pub persona_did: String,
    pub display_name: String,
    pub avatar_thumb_url: String,
    pub color: String,
    pub field: String,
    pub head_cursor_b64: String,
    pub anchor_cursor_b64: String,
    #[serde(default)]
    pub fallback_head_char: usize,
    #[serde(default)]
    pub fallback_anchor_char: usize,
    pub is_typing: bool,
    pub updated_at_ms: i64,
}

/// Default green color reserved exclusively for the Scratchpad owner (`--ok-text` light contrast).
pub const OWNER_CURSOR_COLOR: &str = "#047857";

/// Curated 16-color Google-Docs-inspired non-green collaborator palette (WCAG >= 4.5:1 on white label text).
const COLLABORATOR_PALETTE: [&str; 16] = [
    "#1a73e8", // blue
    "#d93025", // coral red
    "#b45309", // warm amber
    "#7e22ce", // royal purple
    "#c2185b", // magenta pink
    "#0284c7", // cerulean sky
    "#c2410c", // burnt orange
    "#4338ca", // indigo
    "#0369a1", // ocean blue
    "#9333ea", // vivid violet
    "#be123c", // crimson rose
    "#1d4ed8", // cobalt blue
    "#9a3412", // terracotta
    "#6d28d9", // deep iris
    "#a21caf", // fuchsia plum
    "#334155", // slate charcoal
];

fn hsl_to_hex(h_deg: f64, s_pct: f64, l_pct: f64) -> String {
    let h = ((h_deg % 360.0) + 360.0) % 360.0;
    let s = (s_pct / 100.0).clamp(0.0, 1.0);
    let l = (l_pct / 100.0).clamp(0.0, 1.0);
    let c = (1.0 - (2.0 * l - 1.0).abs()) * s;
    let x = c * (1.0 - ((h / 60.0) % 2.0 - 1.0).abs());
    let m = l - c / 2.0;
    let (r1, g1, b1) = if h < 60.0 {
        (c, x, 0.0)
    } else if h < 120.0 {
        (x, c, 0.0)
    } else if h < 180.0 {
        (0.0, c, x)
    } else if h < 240.0 {
        (0.0, x, c)
    } else if h < 300.0 {
        (x, 0.0, c)
    } else {
        (c, 0.0, x)
    };
    let r = ((r1 + m) * 255.0).round().clamp(0.0, 255.0) as u8;
    let g = ((g1 + m) * 255.0).round().clamp(0.0, 255.0) as u8;
    let b = ((b1 + m) * 255.0).round().clamp(0.0, 255.0) as u8;
    format!("#{r:02x}{g:02x}{b:02x}")
}

/// Randomly selects a high-contrast non-green collaborator color guaranteed distinct
/// from the owner's green (`OWNER_CURSOR_COLOR`) and all `used_colors` of currently
/// engaged collaborators.
pub fn pick_distinct_collaborator_color(used_colors: &[String], rand_seed: u64) -> String {
    let is_taken = |candidate: &str| {
        if candidate.eq_ignore_ascii_case(OWNER_CURSOR_COLOR) {
            return true;
        }
        used_colors
            .iter()
            .any(|u| u.trim().eq_ignore_ascii_case(candidate))
    };

    let available: Vec<&str> = COLLABORATOR_PALETTE
        .iter()
        .copied()
        .filter(|c| !is_taken(c))
        .collect();

    if !available.is_empty() {
        let idx = (rand_seed as usize) % available.len();
        return available[idx].to_string();
    }

    let mut step = rand_seed;
    for attempt in 0..48_u64 {
        step = step
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407 ^ attempt);
        let raw_deg = ((step >> 32) % 275) as f64;
        let hue = if raw_deg < 80.0 { raw_deg } else { raw_deg + 85.0 };
        let hex = hsl_to_hex(hue, 76.0, 38.0);
        if !is_taken(&hex) {
            return hex;
        }
    }
    "#1a73e8".to_string()
}

/// Deterministic fallback collaborator color derived from `(did_peer, persona_did)`.
pub fn collaborator_color_for_did(identity_key: &str) -> &'static str {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in identity_key.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    let idx = (hash as usize) % COLLABORATOR_PALETTE.len();
    COLLABORATOR_PALETTE[idx]
}

/// Converts a DOM UTF-16 selection offset into a Unicode char offset used by `LoroText`.
pub fn utf16_to_char_offset(text: &str, utf16_offset: usize) -> usize {
    let mut u16_acc = 0_usize;
    let mut char_acc = 0_usize;
    for ch in text.chars() {
        let step = ch.len_utf16();
        if u16_acc + step > utf16_offset {
            break;
        }
        u16_acc += step;
        char_acc += 1;
    }
    char_acc
}

/// Converts a Unicode char offset from `LoroDoc::get_cursor_pos` into a DOM UTF-16 offset.
pub fn char_to_utf16_offset(text: &str, char_offset: usize) -> usize {
    text.chars().take(char_offset).map(|c| c.len_utf16()).sum()
}

pub fn encode_loro_cursor_b64(text: &LoroText, char_pos: usize, side: Side) -> String {
    let clamped = char_pos.min(text.len_unicode());
    match text.get_cursor(clamped, side) {
        Some(cursor) => B64.encode(cursor.encode()),
        None => String::new(),
    }
}

pub fn decode_loro_cursor_char_pos(doc: &LoroDoc, b64_bytes: &str) -> Option<usize> {
    let trimmed = b64_bytes.trim();
    if trimmed.is_empty() {
        return None;
    }
    let raw = B64.decode(trimmed).ok()?;
    let cursor = Cursor::decode(&raw).ok()?;
    let resolved = doc.get_cursor_pos(&cursor).ok()?;
    Some(resolved.current.pos)
}

#[cfg(test)]
mod tests {
    use super::*;
    use loro::{awareness::EphemeralStore, LoroValue};

    fn sample_guide(slug: &str, locale: &str) -> GuideChapterSummary {
        GuideChapterSummary {
            slug: slug.to_string(),
            chapter_order: 1,
            locale: locale.to_string(),
            title: "Your Writing Desk".to_string(),
            summary: "Intro".to_string(),
            audience: "Writers".to_string(),
            reading_minutes: 3,
            word_count: 250,
            translation_status: "ready".to_string(),
            willow_namespace: "exonovel".to_string(),
            willow_subspace: "public/dear-world".to_string(),
            willow_path: format!("/dear-world/{slug}"),
            willow_timestamp_us: 100,
        }
    }

    fn sample_account_view(slot_id: &str, did_peer: &str, avatar: &str, current: bool) -> RememberedAccountView {
        RememberedAccountView {
            slot_id: slot_id.to_string(),
            did_peer: did_peer.to_string(),
            display_name: did_peer.to_string(),
            email: Some(format!("{slot_id}@example.com")),
            avatar_thumb_url: avatar.to_string(),
            is_current: current,
            last_used_at: "2026-11-30T10:00:00Z".to_string(),
        }
    }

    #[test]
    fn tier1_session_fsm_epoch_rejects_stale_a_b_a_responses() {
        let mut model = EpochSessionModel::new();
        model.set_authenticated(
            "did:peer:alice".to_string(),
            "did:peer:alice-p1".to_string(),
            "slot-a".to_string(),
        );
        let initial_epoch = model.identity_epoch;

        // Start switch A -> B
        let epoch_b = model.begin_account_switch("slot-b").expect("switch A->B");
        assert!(epoch_b > initial_epoch);
        assert!(model.phase.is_switching());

        // Start superseding switch -> A before B finishes (e.g. rapid cancel/override)
        model.recover_failed_switch(
            epoch_b,
            SessionPhase::Authenticated {
                owner_did: "did:peer:alice".to_string(),
                active_persona_did: "did:peer:alice-p1".to_string(),
                slot_id: "slot-a".to_string(),
            },
        );
        let epoch_a2 = model.begin_account_switch("slot-c").expect("switch A->C");
        assert!(epoch_a2 > epoch_b);

        // Stale B response arrives late -> must be ignored
        let committed_stale = model.commit_account_switch(
            epoch_b,
            "did:peer:bob".to_string(),
            "did:peer:bob-p1".to_string(),
            "slot-b".to_string(),
            vec![],
        );
        assert!(!committed_stale);
        assert_eq!(model.identity_epoch, epoch_a2);

        // Current response C commits cleanly
        let committed_curr = model.commit_account_switch(
            epoch_a2,
            "did:peer:carol".to_string(),
            "did:peer:carol-p1".to_string(),
            "slot-c".to_string(),
            vec![sample_account_view("slot-c", "did:peer:carol", "/api/media/carol", true)],
        );
        assert!(committed_curr);
        assert_eq!(model.phase.owner_did(), Some("did:peer:carol"));
    }

    #[test]
    fn tier1_non_sticky_switch_recovery_and_add_account_sequence() {
        let mut model = EpochSessionModel::new();
        let prev = SessionPhase::Authenticated {
            owner_did: "did:peer:alice".to_string(),
            active_persona_did: "did:peer:alice-p1".to_string(),
            slot_id: "slot-a".to_string(),
        };
        model.phase = prev.clone();

        let err_epoch = model.begin_account_switch("slot-b").expect("begin switch");
        assert!(model.phase.is_switching());
        // Failure restores previous valid phase without getting stuck in SwitchingAccount
        assert!(model.recover_failed_switch(err_epoch, prev.clone()));
        assert_eq!(model.phase, prev);
        assert!(!model.phase.is_switching());

        // Add Account -> sequential remember-device updates active slot and avatar list in one commit
        let add_epoch = model.begin_add_account();
        assert!(model.phase.is_adding_account());
        let remembered = RememberDeviceResponse {
            ok: true,
            slot_id: "slot-new".to_string(),
            active_slot_id: "slot-new".to_string(),
            did_peer: "did:peer:bob".to_string(),
            matches_primary_session: true,
            active_user: None,
            accounts: vec![
                sample_account_view("slot-a", "did:peer:alice", "/api/media/a", false),
                sample_account_view("slot-new", "did:peer:bob", "/api/media/b", true),
            ],
        };
        assert!(model.complete_add_account(
            add_epoch,
            "did:peer:bob".to_string(),
            "did:peer:bob-p1".to_string(),
            remembered,
        ));
        assert_eq!(model.active_slot_id.as_deref(), Some("slot-new"));
        assert_eq!(model.device_accounts.len(), 2);
        assert_eq!(model.device_accounts[1].avatar_thumb_url, "/api/media/b");

        // Cancelling Add Account restores Authenticated phase cleanly without getting stuck
        let _cancel_begin = model.begin_add_account();
        assert!(model.phase.is_adding_account());
        model.cancel_add_account(
            Some("did:peer:bob".to_string()),
            Some("did:peer:bob-p1".to_string()),
        );
        assert_eq!(model.phase.owner_did(), Some("did:peer:bob"));
        assert!(!model.phase.is_adding_account());
    }

    #[test]
    fn tier1_persona_switch_preserves_owner_epoch_and_dear_world_cache() {
        let mut model = EpochSessionModel::new();
        model.dear_world.locale = "en".to_string();
        model.dear_world.selected_slug = "01-dear-world".to_string();
        model.dear_world.guides = vec![sample_guide("01-dear-world", "en")];

        model.set_authenticated(
            "did:peer:alice".to_string(),
            "did:peer:alice-p1".to_string(),
            "slot-a".to_string(),
        );
        let epoch_before = model.identity_epoch;

        // Persona switch leaves owner_did, identity_epoch, and DearWorldCache completely untouched
        assert!(model.switch_persona("did:peer:alice-p2".to_string()));
        assert_eq!(model.identity_epoch, epoch_before);
        assert_eq!(model.phase.owner_did(), Some("did:peer:alice"));
        assert_eq!(
            model.phase,
            SessionPhase::Authenticated {
                owner_did: "did:peer:alice".to_string(),
                active_persona_did: "did:peer:alice-p2".to_string(),
                slot_id: "slot-a".to_string(),
            }
        );

        // Even full account switch and sign_out preserve root-shell DearWorldCache
        let switch_epoch = model.begin_account_switch("slot-b").expect("switch");
        assert!(model.commit_account_switch(
            switch_epoch,
            "did:peer:bob".to_string(),
            "did:peer:bob-p1".to_string(),
            "slot-b".to_string(),
            vec![],
        ));
        assert_eq!(model.dear_world.guides.len(), 1);
        assert_eq!(model.dear_world.selected_slug, "01-dear-world");

        model.sign_out();
        assert_eq!(model.phase, SessionPhase::Anonymous);
        assert_eq!(model.dear_world.guides.len(), 1);
    }

    #[test]
    fn tier1_alive_guard_cleanup_prevents_late_mutation() {
        let guard = AliveGuard::new();
        assert!(guard.is_alive());
        let cloned = guard.clone();
        guard.mark_disposed();
        assert!(!guard.is_alive());
        assert!(!cloned.is_alive());
    }

    #[test]
    fn tier1_utf16_char_roundtrip_handles_emoji_and_rtl_persian() {
        // Surrogate-pair emoji (2 UTF-16 units, 1 Unicode scalar) + Persian RTL text
        let sample = "Hi 😀 سلام دنیا";
        let after_emoji_u16 = "Hi 😀".encode_utf16().count(); // 3 + 2 = 5
        let after_emoji_chars = utf16_to_char_offset(sample, after_emoji_u16);
        assert_eq!(after_emoji_chars, 4); // 'H', 'i', ' ', '😀'
        assert_eq!(char_to_utf16_offset(sample, after_emoji_chars), after_emoji_u16);

        let end_chars = sample.chars().count();
        let end_u16 = sample.encode_utf16().count();
        assert_eq!(utf16_to_char_offset(sample, end_u16), end_chars);
        assert_eq!(char_to_utf16_offset(sample, end_chars), end_u16);
    }

    #[test]
    fn tier1_loro_cursor_anchors_track_concurrent_prefix_insertions() {
        let doc_a = LoroDoc::new();
        let text_a = doc_a.get_text("body");
        text_a.insert(0, "world").expect("seed text");
        doc_a.commit();

        // Peer B creates cursor right before 'w' (offset 0, Right affinity) and after 'w' (offset 5)
        let cursor_b64 = encode_loro_cursor_b64(&text_a, 3, Side::Right);
        assert!(!cursor_b64.is_empty());

        // Concurrent insertion at offset 0 shifts text by +6 chars
        text_a.insert(0, "Hello ").expect("prefix insert");
        doc_a.commit();

        let shifted_pos = decode_loro_cursor_char_pos(&doc_a, &cursor_b64).expect("resolve cursor");
        assert_eq!(shifted_pos, 9);
    }

    #[test]
    fn tier1_ephemeral_store_syncs_and_evicts_collaborator_cursors() {
        let store_a = EphemeralStore::new(30_000);
        let store_b = EphemeralStore::new(30_000);

        let payload = ScratchpadCursorPayload {
            client_id: "peer-a".to_string(),
            did_peer: "did:peer:alice".to_string(),
            persona_did: "did:peer:alice-p1".to_string(),
            display_name: "Alice".to_string(),
            avatar_thumb_url: String::new(),
            color: collaborator_color_for_did("did:peer:alice:did:peer:alice-p1").to_string(),
            field: "body".to_string(),
            head_cursor_b64: "abc".to_string(),
            anchor_cursor_b64: "abc".to_string(),
            fallback_head_char: 0,
            fallback_anchor_char: 0,
            is_typing: true,
            updated_at_ms: 1_700_000_000_000,
        };
        let key = "did:peer:alice:did:peer:alice-p1";
        let serialized = serde_json::to_string(&payload).expect("serialize cursor");
        store_a.set(key, LoroValue::from(serialized));

        let encoded = store_a.encode(key);
        store_b.apply(&encoded).expect("apply ephemeral cursor frame");

        let states = store_b.get_all_states();
        let val = states.get(key).expect("cursor present in store B");
        let parsed_json = match val {
            LoroValue::String(s) => s.as_str(),
            _ => panic!("expected string ephemeral value"),
        };
        let decoded: ScratchpadCursorPayload =
            serde_json::from_str(parsed_json).expect("deserialize cursor");
        assert_eq!(decoded.display_name, "Alice");
        assert!(decoded.is_typing);

        // Deletion frame removes collaborator caret cleanly
        store_a.delete(key);
        let del_bytes = store_a.encode(key);
        store_b.apply(&del_bytes).expect("apply delete frame");
        assert!(!store_b.get_all_states().contains_key(key));
    }

    #[test]
    fn tier1_distinct_collaborator_color_excludes_owner_green_and_engaged_colors() {
        let mut used = Vec::new();
        for seed in 0..24_u64 {
            let next = pick_distinct_collaborator_color(&used, seed * 7919 + 13);
            assert_ne!(next.to_ascii_lowercase(), OWNER_CURSOR_COLOR.to_ascii_lowercase());
            assert!(
                !used.iter().any(|u| u.eq_ignore_ascii_case(&next)),
                "duplicate color picked: {next}"
            );
            used.push(next);
        }
    }

    fn sample_verified_user(did_peer: &str, active_persona_did: &str, is_primary: bool) -> VerifiedUser {
        let p1 = UserPersona {
            persona_did: format!("{did_peer}:p1"),
            owner_did: did_peer.to_string(),
            display_name: "Primary Pen".to_string(),
            is_default: true,
            ..Default::default()
        };
        let p2 = UserPersona {
            persona_did: format!("{did_peer}:p2"),
            owner_did: did_peer.to_string(),
            display_name: "Mystery Alias".to_string(),
            is_default: false,
            ..Default::default()
        };
        let active = if active_persona_did == p2.persona_did {
            p2.clone()
        } else {
            p1.clone()
        };
        VerifiedUser {
            auth_user_id: format!("auth-{did_peer}"),
            email: Some(format!("{did_peer}@example.com")),
            email_editable: true,
            name: Some(active.display_name.clone()),
            did_peer: Some(did_peer.to_string()),
            account_role: "user".to_string(),
            account_status: "active".to_string(),
            authorized: true,
            is_admin: false,
            is_primary_session: is_primary,
            profile: Some(UserProfile {
                did_peer: did_peer.to_string(),
                active_persona_did: active.persona_did.clone(),
                display_name: active.display_name.clone(),
                ..Default::default()
            }),
            personas: vec![p1, p2],
            active_persona: Some(active),
        }
    }

    #[test]
    fn feature_switch_contracts_pin_slot_b_and_block_primary_jwt_fallback() {
        assert!(!should_fetch_primary_jwt_for_slot(Some("cookie-session")));
        assert!(should_fetch_primary_jwt_for_slot(None));
        assert!(should_fetch_primary_jwt_for_slot(Some("jwt-primary-token")));

        set_client_expected_did(Some("did:peer:bob"));
        assert_eq!(current_client_expected_did().as_deref(), Some("did:peer:bob"));
        set_client_expected_did(None);
        assert_eq!(current_client_expected_did(), None);
    }

    #[test]
    fn feature_switch_contracts_persona_updates_active_persona_without_touching_tenant_did() {
        let mut user = sample_verified_user("did:peer:bob", "did:peer:bob:p1", false);
        assert_eq!(display_name_for_user(&user), "Primary Pen");
        assert!(apply_persona_to_user(&mut user, "did:peer:bob:p2"));
        assert_eq!(user.did_peer.as_deref(), Some("did:peer:bob"));
        assert_eq!(display_name_for_user(&user), "Mystery Alias");
        assert_eq!(
            user.profile.as_ref().map(|p| p.active_persona_did.as_str()),
            Some("did:peer:bob:p2")
        );
        assert!(!apply_persona_to_user(&mut user, "did:peer:bob:missing"));
    }

    #[test]
    fn feature_switch_contracts_document_header_titles_distinguish_owner_collaborator_and_reader() {
        assert_eq!(
            format_document_header_title(
                "Scratchpad",
                true,
                true,
                "Tamir Halperin",
                "Reading",
                "Writing w/",
            ),
            "Scratchpad"
        );
        assert_eq!(
            format_document_header_title(
                "Scratchpad",
                false,
                true,
                "Tamir Halperin",
                "Reading",
                "Writing w/",
            ),
            "Writing w/Tamir Halperin - Scratchpad"
        );
        assert_eq!(
            format_document_header_title(
                "Brainstorm my website",
                false,
                false,
                "Isabella",
                "Reading",
                "Writing w/",
            ),
            "Reading Isabella - Brainstorm my website"
        );

        let reader_state = ScratchpadStateView {
            can_edit: false,
            my_role: "reader".to_string(),
            ..Default::default()
        };
        assert!(reader_state.is_read_only());

        let collab_state = ScratchpadStateView {
            can_edit: true,
            my_role: "collaborator".to_string(),
            ..Default::default()
        };
        assert!(!collab_state.is_read_only());
    }

    #[test]
    fn tier1_owner_scope_hierarchy_and_debounce_supersession() {
        use std::task::{RawWaker, RawWakerVTable, Waker};

        unsafe fn noop_clone(p: *const ()) -> RawWaker {
            RawWaker::new(p, &VTABLE)
        }
        unsafe fn noop(_: *const ()) {}
        static VTABLE: RawWakerVTable = RawWakerVTable::new(noop_clone, noop, noop, noop);
        let raw = RawWaker::new(std::ptr::null(), &VTABLE);
        let waker = unsafe { Waker::from_raw(raw) };
        let mut cx = Context::from_waker(&waker);

        let parent = OwnerScope::new();
        let child = OwnerScope::child_of(parent);
        let debounce = DebounceTimer::new(child);

        assert!(parent.is_alive());
        assert!(child.is_alive());

        // Arm debounce #1, then immediately supersede with debounce #2
        let mut fut1 = debounce.wait_ms(160);
        let mut fut2 = debounce.wait_ms(160);
        assert_eq!(Pin::new(&mut fut1).poll(&mut cx), Poll::Ready(false));
        assert_eq!(Pin::new(&mut fut2).poll(&mut cx), Poll::Pending);

        // Disposing parent recursively disposes child and cancels all pending waits
        parent.dispose();
        assert!(!parent.is_alive());
        assert!(!child.is_alive());
        assert_eq!(Pin::new(&mut fut2).poll(&mut cx), Poll::Ready(false));

        // New child attached to already-disposed parent starts disposed
        let dead_child = OwnerScope::child_of(parent);
        assert!(!dead_child.is_alive());
        let mut dead_sleep = dead_child.sleep_ms(50);
        assert_eq!(Pin::new(&mut dead_sleep).poll(&mut cx), Poll::Ready(false));
    }
}



