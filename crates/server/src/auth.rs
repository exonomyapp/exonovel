use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, Instant},
};

use axum::{
    extract::FromRequestParts,
    http::{
        header::{
            self, ACCEPT_LANGUAGE, AUTHORIZATION, COOKIE, HOST, ORIGIN, REFERER, USER_AGENT,
        },
        request::Parts,
        HeaderMap, HeaderValue, StatusCode,
    },
    Json,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use jsonwebtoken::{decode, decode_header, jwk::JwkSet, DecodingKey, Validation};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::RwLock;

use crate::{
    db::{
        is_authorized_for_docs, is_system_admin, load_identity_sync_by_did,
        resolve_and_sync_identity, touch_device_slot, verify_device_slot, AuthCaptureContext,
        UserPersona, UserProfile,
    },
    AppState,
};

pub const DEVICE_ACCOUNTS_COOKIE: &str = "exo_device_accounts_v2";
pub const ACTIVE_ACCOUNT_COOKIE: &str = "exo_active_account_v2";
pub const LEGACY_DEVICE_ACCOUNTS_COOKIE: &str = "exo_device_accounts";
pub const LEGACY_ACTIVE_ACCOUNT_COOKIE: &str = "exo_active_account";

fn cookie_hmac_key() -> [u8; 32] {
    let secret = std::env::var("DID_KEY_ENCRYPTION_SECRET")
        .or_else(|_| std::env::var("NEON_AUTH_COOKIE_SECRET"))
        .or_else(|_| std::env::var("DATABASE_URL_BACKUP"))
        .or_else(|_| std::env::var("DATABASE_URL"))
        .unwrap_or_else(|_| "exonovel-dev-cookie-hmac-fallback".to_string());
    let mut hasher = Sha256::new();
    hasher.update(b"exonovel-device-cookie-v1:");
    hasher.update(secret.as_bytes());
    hasher.finalize().into()
}

fn hmac_sha256(key: &[u8; 32], message: &[u8]) -> [u8; 32] {
    let mut ipad = [0x36_u8; 64];
    let mut opad = [0x5c_u8; 64];
    for i in 0..32 {
        ipad[i] ^= key[i];
        opad[i] ^= key[i];
    }
    let mut inner = Sha256::new();
    inner.update(ipad);
    inner.update(message);
    let inner_digest = inner.finalize();

    let mut outer = Sha256::new();
    outer.update(opad);
    outer.update(inner_digest);
    outer.finalize().into()
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0_u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn sign_token_payload(payload: &str) -> String {
    let key = cookie_hmac_key();
    let encoded = URL_SAFE_NO_PAD.encode(payload.as_bytes());
    let mac = hmac_sha256(&key, encoded.as_bytes());
    format!("{encoded}.{}", URL_SAFE_NO_PAD.encode(mac))
}

fn verify_signed_token(token: &str) -> Option<String> {
    let (encoded, sig_b64) = token.trim().split_once('.')?;
    let sig_bytes = URL_SAFE_NO_PAD.decode(sig_b64).ok()?;
    let key = cookie_hmac_key();
    let expected = hmac_sha256(&key, encoded.as_bytes());
    if !constant_time_eq(&sig_bytes, &expected) {
        return None;
    }
    let raw = URL_SAFE_NO_PAD.decode(encoded).ok()?;
    String::from_utf8(raw).ok()
}

pub fn extract_cookie_values(headers: &HeaderMap, name: &str) -> Vec<String> {
    let mut values = Vec::new();
    for hdr_val in headers.get_all(COOKIE) {
        let Ok(cookie_hdr) = hdr_val.to_str() else {
            continue;
        };
        for part in cookie_hdr.split(';') {
            let trimmed = part.trim();
            if let Some((k, v)) = trimmed.split_once('=') {
                if k.trim() == name {
                    let val = v.trim();
                    if !val.is_empty() {
                        values.push(val.to_string());
                    }
                }
            }
        }
    }
    values
}

#[allow(dead_code)]
pub fn extract_cookie_value(headers: &HeaderMap, name: &str) -> Option<String> {
    extract_cookie_values(headers, name).into_iter().last()
}

#[derive(Serialize, Deserialize)]
struct CookieSlotEntry {
    slot_id: String,
    slot_token: String,
}

fn decode_device_slots_token(raw: &str) -> Option<Vec<(String, String)>> {
    let json_str = verify_signed_token(raw)?;
    let entries = serde_json::from_str::<Vec<CookieSlotEntry>>(&json_str).ok()?;
    Some(
        entries
            .into_iter()
            .filter(|e| !e.slot_id.is_empty() && !e.slot_token.is_empty())
            .map(|e| (e.slot_id, e.slot_token))
            .collect(),
    )
}

pub fn parse_device_slots(headers: &HeaderMap) -> Vec<(String, String)> {
    for raw in extract_cookie_values(headers, DEVICE_ACCOUNTS_COOKIE)
        .into_iter()
        .rev()
    {
        if let Some(slots) = decode_device_slots_token(&raw) {
            return slots;
        }
    }
    for raw in extract_cookie_values(headers, LEGACY_DEVICE_ACCOUNTS_COOKIE)
        .into_iter()
        .rev()
    {
        if let Some(slots) = decode_device_slots_token(&raw) {
            return slots;
        }
    }
    Vec::new()
}

pub fn encode_device_slots(slots: &[(String, String)]) -> Result<String, String> {
    let entries: Vec<CookieSlotEntry> = slots
        .iter()
        .take(12)
        .map(|(slot_id, slot_token)| CookieSlotEntry {
            slot_id: slot_id.clone(),
            slot_token: slot_token.clone(),
        })
        .collect();
    let json_str = serde_json::to_string(&entries).map_err(|e| e.to_string())?;
    Ok(sign_token_payload(&json_str))
}

fn decode_active_slot_token(raw: &str) -> Option<String> {
    let slot_id = verify_signed_token(raw)?;
    let trimmed = slot_id.trim().to_string();
    (!trimmed.is_empty()).then_some(trimmed)
}

pub fn parse_active_slot(headers: &HeaderMap) -> Option<String> {
    for raw in extract_cookie_values(headers, ACTIVE_ACCOUNT_COOKIE)
        .into_iter()
        .rev()
    {
        if let Some(slot_id) = decode_active_slot_token(&raw) {
            return Some(slot_id);
        }
    }
    for raw in extract_cookie_values(headers, LEGACY_ACTIVE_ACCOUNT_COOKIE)
        .into_iter()
        .rev()
    {
        if let Some(slot_id) = decode_active_slot_token(&raw) {
            return Some(slot_id);
        }
    }
    None
}

pub fn encode_active_slot(slot_id: &str) -> String {
    sign_token_payload(slot_id.trim())
}

pub fn is_https_request(headers: &HeaderMap) -> bool {
    headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|p| {
            p.split(',')
                .any(|seg| seg.trim().eq_ignore_ascii_case("https"))
        })
        || headers
            .get("forwarded")
            .and_then(|v| v.to_str().ok())
            .is_some_and(|f| f.to_ascii_lowercase().contains("proto=https"))
        || headers
            .get(ORIGIN)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|o| o.trim().to_ascii_lowercase().starts_with("https://"))
        || headers
            .get(REFERER)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|r| r.trim().to_ascii_lowercase().starts_with("https://"))
        || std::env::var("FORCE_SECURE_COOKIES")
            .ok()
            .is_some_and(|v| v == "1" || v.eq_ignore_ascii_case("true"))
}

pub fn build_cookie_header(name: &str, value: &str, max_age_secs: i64, is_https: bool) -> String {
    let mut parts = vec![
        format!("{name}={value}"),
        "Path=/".to_string(),
        "HttpOnly".to_string(),
        if is_https {
            "SameSite=None".to_string()
        } else {
            "SameSite=Lax".to_string()
        },
        format!("Max-Age={max_age_secs}"),
    ];
    if is_https {
        parts.push("Secure".to_string());
        parts.push("Partitioned".to_string());
    }
    parts.join("; ")
}

fn push_expire_legacy_cookie(resp_headers: &mut HeaderMap, name: &str, is_https: bool) {
    // Expire unpartitioned SameSite=Lax, unpartitioned SameSite=None; Secure, and Partitioned variants
    // so browsers discard any older same-named jar entries created before cookie partitioning.
    let lax_clear = build_cookie_header(name, "", 0, false);
    if let Ok(hv) = HeaderValue::from_str(&lax_clear) {
        resp_headers.append(header::SET_COOKIE, hv);
    }
    if is_https {
        let secure_unpartitioned_clear =
            format!("{name}=; Path=/; HttpOnly; SameSite=None; Max-Age=0; Secure");
        if let Ok(hv) = HeaderValue::from_str(&secure_unpartitioned_clear) {
            resp_headers.append(header::SET_COOKIE, hv);
        }
        let partitioned_clear = build_cookie_header(name, "", 0, true);
        if let Ok(hv) = HeaderValue::from_str(&partitioned_clear) {
            resp_headers.append(header::SET_COOKIE, hv);
        }
    }
}

pub fn append_session_cookies(
    resp_headers: &mut HeaderMap,
    is_https: bool,
    device_slots_val: Option<&str>,
    active_slot_val: Option<&str>,
) {
    if let Some(val) = device_slots_val {
        let hdr = build_cookie_header(DEVICE_ACCOUNTS_COOKIE, val, 2_592_000, is_https);
        if let Ok(hv) = HeaderValue::from_str(&hdr) {
            resp_headers.append(header::SET_COOKIE, hv);
        }
        push_expire_legacy_cookie(resp_headers, LEGACY_DEVICE_ACCOUNTS_COOKIE, is_https);
    }
    if let Some(val) = active_slot_val {
        let max_age = if val.trim().is_empty() { 0 } else { 2_592_000 };
        let hdr = build_cookie_header(ACTIVE_ACCOUNT_COOKIE, val, max_age, is_https);
        if let Ok(hv) = HeaderValue::from_str(&hdr) {
            resp_headers.append(header::SET_COOKIE, hv);
        }
        push_expire_legacy_cookie(resp_headers, LEGACY_ACTIVE_ACCOUNT_COOKIE, is_https);
    }
}

pub fn verify_expected_did_header(
    headers: &HeaderMap,
    active_did: Option<&str>,
) -> Result<(), (StatusCode, Json<serde_json::Value>)> {
    let Some(expected) = headers
        .get("x-expected-did")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return Ok(());
    };
    if active_did != Some(expected) {
        return Err((
            StatusCode::CONFLICT,
            Json(serde_json::json!({
                "error": "Active session account changed on this device. Reloading active account.",
                "code": "tenant_mismatch",
            })),
        ));
    }
    Ok(())
}

pub fn verify_same_origin(headers: &HeaderMap) -> bool {
    let Some(origin) = headers.get(ORIGIN).and_then(|v| v.to_str().ok()) else {
        return true;
    };
    let Some(host) = headers
        .get("x-forwarded-host")
        .or_else(|| headers.get(HOST))
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(',').next())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return true;
    };
    reqwest::Url::parse(origin)
        .ok()
        .and_then(|u| {
            let h = u.host_str()?.to_string();
            Some(match u.port() {
                Some(p) => format!("{h}:{p}").eq_ignore_ascii_case(host),
                None => h.eq_ignore_ascii_case(host.split(':').next().unwrap_or(host)),
            })
        })
        .unwrap_or(false)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifiedSessionUser {
    pub auth_user_id: String,
    pub email: Option<String>,
    #[serde(default)]
    pub email_editable: bool,
    pub name: Option<String>,
    pub did_peer: Option<String>,
    #[serde(default)]
    pub is_primary_session: bool,
    pub account_role: String,
    pub account_status: String,
    pub authorized: bool,
    pub is_admin: bool,
    pub profile: Option<UserProfile>,
    pub personas: Vec<UserPersona>,
    pub active_persona: Option<UserPersona>,
}

#[derive(Clone)]
pub struct JwksCache {
    http: reqwest::Client,
    inner: Arc<RwLock<HashMap<String, (Instant, JwkSet)>>>,
}

impl JwksCache {
    pub fn new() -> Self {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            http,
            inner: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    pub async fn get_cached_jwks(&self, url: &str) -> Option<JwkSet> {
        let key = url.trim();
        if key.is_empty() {
            return None;
        }
        let guard = self.inner.read().await;
        guard
            .get(key)
            .filter(|(fetched_at, _)| fetched_at.elapsed() < Duration::from_secs(3600))
            .map(|(_, set)| set.clone())
    }

    pub async fn get_jwks(&self, url: &str, force_refresh: bool) -> Result<JwkSet, String> {
        let key = url.trim().to_string();
        if key.is_empty() {
            return Err("Empty JWKS URL.".to_string());
        }
        if !force_refresh {
            if let Some(cached) = self.get_cached_jwks(&key).await {
                return Ok(cached);
            }
        }

        let jwks = self
            .http
            .get(&key)
            .send()
            .await
            .map_err(|e| format!("Failed to fetch JWKS: {e}"))?
            .error_for_status()
            .map_err(|e| format!("JWKS endpoint error: {e}"))?
            .json::<JwkSet>()
            .await
            .map_err(|e| format!("Invalid JWKS payload: {e}"))?;

        let mut guard = self.inner.write().await;
        guard.insert(key, (Instant::now(), jwks.clone()));
        Ok(jwks)
    }
}

const PRIMARY_AUTH_CACHE_TTL: Duration = Duration::from_secs(120);
const SLOT_AUTH_CACHE_TTL: Duration = Duration::from_secs(120);
const SLOT_TOUCH_THROTTLE: Duration = Duration::from_secs(900);
const AUTH_CACHE_MAX_ENTRIES: usize = 1024;

#[derive(Default)]
struct AuthCacheInner {
    primary: HashMap<String, (Instant, VerifiedSessionUser)>,
    slots: HashMap<String, (Instant, String, VerifiedSessionUser)>,
    touches: HashMap<String, Instant>,
}

#[derive(Clone, Default)]
pub struct AuthCache {
    inner: Arc<RwLock<AuthCacheInner>>,
}

impl AuthCache {
    pub fn new() -> Self {
        Self::default()
    }

    fn hash_key(raw: &str) -> String {
        let digest = Sha256::digest(raw.as_bytes());
        let mut out = String::with_capacity(digest.len() * 2);
        for b in digest {
            out.push_str(&format!("{b:02x}"));
        }
        out
    }

    pub async fn get_primary(&self, key: &str) -> Option<VerifiedSessionUser> {
        let guard = self.inner.read().await;
        let (ts, user) = guard.primary.get(key)?;
        if ts.elapsed() < PRIMARY_AUTH_CACHE_TTL {
            Some(user.clone())
        } else {
            None
        }
    }

    pub async fn put_primary(&self, key: String, user: VerifiedSessionUser) {
        let mut guard = self.inner.write().await;
        if guard.primary.len() >= AUTH_CACHE_MAX_ENTRIES {
            guard
                .primary
                .retain(|_, (ts, _)| ts.elapsed() < PRIMARY_AUTH_CACHE_TTL);
            if guard.primary.len() >= AUTH_CACHE_MAX_ENTRIES {
                guard.primary.clear();
            }
        }
        guard.primary.insert(key, (Instant::now(), user));
    }

    pub async fn get_slot(&self, key: &str) -> Option<(String, VerifiedSessionUser)> {
        let guard = self.inner.read().await;
        let (ts, slot_id, user) = guard.slots.get(key)?;
        if ts.elapsed() < SLOT_AUTH_CACHE_TTL {
            Some((slot_id.clone(), user.clone()))
        } else {
            None
        }
    }

    pub async fn put_slot(&self, key: String, slot_id: String, user: VerifiedSessionUser) {
        let mut guard = self.inner.write().await;
        if guard.slots.len() >= AUTH_CACHE_MAX_ENTRIES {
            guard
                .slots
                .retain(|_, (ts, _, _)| ts.elapsed() < SLOT_AUTH_CACHE_TTL);
            if guard.slots.len() >= AUTH_CACHE_MAX_ENTRIES {
                guard.slots.clear();
            }
        }
        guard.slots.insert(key, (Instant::now(), slot_id, user));
    }

    pub async fn should_touch_slot(&self, slot_id: &str) -> bool {
        let now = Instant::now();
        let mut guard = self.inner.write().await;
        if guard.touches.len() >= AUTH_CACHE_MAX_ENTRIES {
            guard
                .touches
                .retain(|_, ts| now.saturating_duration_since(*ts) < SLOT_TOUCH_THROTTLE);
        }
        let due = guard
            .touches
            .get(slot_id)
            .is_none_or(|last| now.saturating_duration_since(*last) >= SLOT_TOUCH_THROTTLE);
        if due {
            guard.touches.insert(slot_id.to_string(), now);
        }
        due
    }

    pub async fn invalidate_did(&self, did_peer: &str) {
        let mut guard = self.inner.write().await;
        guard
            .primary
            .retain(|_, (_, u)| u.did_peer.as_deref() != Some(did_peer));
        guard
            .slots
            .retain(|_, (_, _, u)| u.did_peer.as_deref() != Some(did_peer));
    }

    pub async fn invalidate_slot(&self, slot_id: &str) {
        let mut guard = self.inner.write().await;
        guard.slots.retain(|_, (_, sid, _)| sid != slot_id);
        guard.touches.remove(slot_id);
    }

    pub async fn invalidate_all(&self) {
        let mut guard = self.inner.write().await;
        guard.primary.clear();
        guard.slots.clear();
    }
}

#[derive(Debug, Deserialize)]
struct TokenClaims {
    sub: String,
    email: Option<String>,
    #[serde(alias = "emailVerified")]
    email_verified: Option<bool>,
    name: Option<String>,
    given_name: Option<String>,
    family_name: Option<String>,
    picture: Option<String>,
    image: Option<String>,
    locale: Option<String>,
    #[serde(flatten)]
    extra: HashMap<String, serde_json::Value>,
}

pub async fn verify_neon_auth_token(
    state: &AppState,
    token: &str,
    ip_address: String,
    user_agent: String,
    accept_language: Option<String>,
) -> Result<VerifiedSessionUser, (StatusCode, Json<serde_json::Value>)> {
    let candidates = state.auth_verification_candidates().await;
    if candidates.is_empty() {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Authentication service is not configured." })),
        ));
    }

    let header = decode_header(token).map_err(|_| {
        (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({ "error": "Malformed session token." })),
        )
    })?;

    let mut decoded_claims: Option<TokenClaims> = None;
    let mut last_err: Option<(StatusCode, Json<serde_json::Value>)> = None;

    for (base_url, jwks_url, allow_fetch) in candidates {
        let jwks = if allow_fetch {
            match state.jwks_cache.get_jwks(&jwks_url, false).await {
                Ok(set) => set,
                Err(_) => {
                    last_err.get_or_insert_with(|| {
                        (
                            StatusCode::UNAUTHORIZED,
                            Json(serde_json::json!({ "error": "Unable to load auth keys." })),
                        )
                    });
                    continue;
                }
            }
        } else {
            match state.jwks_cache.get_cached_jwks(&jwks_url).await {
                Some(set) => set,
                None => continue,
            }
        };

        let mut matched = header
            .kid
            .as_deref()
            .and_then(|kid| jwks.find(kid))
            .or_else(|| jwks.keys.first())
            .cloned();

        if matched.is_none() && allow_fetch {
            if let Ok(fresh) = state.jwks_cache.get_jwks(&jwks_url, true).await {
                matched = header
                    .kid
                    .as_deref()
                    .and_then(|kid| fresh.find(kid))
                    .or_else(|| fresh.keys.first())
                    .cloned();
            }
        }

        let Some(jwk) = matched else {
            last_err.get_or_insert_with(|| {
                (
                    StatusCode::UNAUTHORIZED,
                    Json(serde_json::json!({ "error": "No matching signing key." })),
                )
            });
            continue;
        };

        let Ok(decoding_key) = DecodingKey::from_jwk(&jwk) else {
            last_err.get_or_insert_with(|| {
                (
                    StatusCode::UNAUTHORIZED,
                    Json(serde_json::json!({ "error": "Invalid JWK key." })),
                )
            });
            continue;
        };

        let mut validation = Validation::new(header.alg);
        validation.validate_aud = false;
        if let Ok(parsed) = reqwest::Url::parse(&base_url) {
            let origin = parsed.origin().ascii_serialization();
            validation.set_issuer(&[base_url.as_str(), origin.as_str()]);
        }

        match decode::<TokenClaims>(token, &decoding_key, &validation) {
            Ok(data) => {
                decoded_claims = Some(data.claims);
                break;
            }
            Err(_) => {
                last_err = Some((
                    StatusCode::UNAUTHORIZED,
                    Json(serde_json::json!({ "error": "Invalid or expired session token." })),
                ));
            }
        }
    }

    let claims = match decoded_claims {
        Some(c) => c,
        None => {
            return Err(last_err.unwrap_or_else(|| {
                (
                    StatusCode::UNAUTHORIZED,
                    Json(serde_json::json!({ "error": "Invalid or expired session token." })),
                )
            }));
        }
    };
    let email = claims
        .email
        .as_deref()
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty());

    let primary_cache_key = AuthCache::hash_key(&format!(
        "{}:{}:{}",
        claims.sub,
        email.as_deref().unwrap_or(""),
        claims.email_verified.unwrap_or(false)
    ));
    if let Some(cached) = state.auth_cache.get_primary(&primary_cache_key).await {
        return Ok(cached);
    }

    let locale = claims
        .locale
        .clone()
        .or_else(|| {
            accept_language
                .as_deref()
                .and_then(|s| s.split(',').next())
                .map(|s| s.trim().to_string())
        })
        .filter(|s| !s.is_empty());

    let mut raw_claims = serde_json::Map::new();
    for (k, v) in claims.extra {
        raw_claims.insert(k, v);
    }
    raw_claims.insert("sub".to_string(), serde_json::Value::String(claims.sub.clone()));
    if let Some(em) = &email {
        raw_claims.insert("email".to_string(), serde_json::Value::String(em.clone()));
    }
    if let Some(ev) = claims.email_verified {
        raw_claims.insert("email_verified".to_string(), serde_json::Value::Bool(ev));
    }
    if let Some(nm) = &claims.name {
        raw_claims.insert("name".to_string(), serde_json::Value::String(nm.clone()));
    }
    if let Some(gn) = &claims.given_name {
        raw_claims.insert("given_name".to_string(), serde_json::Value::String(gn.clone()));
    }
    if let Some(fnm) = &claims.family_name {
        raw_claims.insert("family_name".to_string(), serde_json::Value::String(fnm.clone()));
    }
    if let Some(loc) = &locale {
        raw_claims.insert("locale".to_string(), serde_json::Value::String(loc.clone()));
    }

    let capture = AuthCaptureContext {
        auth_user_id: claims.sub.clone(),
        email: email.clone(),
        email_verified: claims.email_verified,
        name: claims.name.clone(),
        given_name: claims.given_name.clone(),
        family_name: claims.family_name.clone(),
        picture: claims.picture.clone().or(claims.image.clone()),
        locale,
        ip_address,
        user_agent,
        raw_claims: serde_json::Value::Object(raw_claims),
    };

    let writer_pool_handle = state.writer_db().await;
    let sync_out = if let Some(pool) = writer_pool_handle.as_ref() {
        match resolve_and_sync_identity(pool, &capture).await {
            Ok(out) => Some(out),
            Err(err) => {
                if let Some(router) = &state.db_router {
                    router.report_db_error(&err);
                }
                eprintln!("resolve_and_sync_identity warning: {err}");
                None
            }
        }
    } else {
        None
    };

    let (did_peer, email_editable, account_role, account_status, profile, personas, active_persona) =
        match sync_out {
            Some(out) => {
                let active_did = out.profile.active_persona_did.clone();
                let active_p = out
                    .personas
                    .iter()
                    .find(|p| p.persona_did == active_did)
                    .or_else(|| out.personas.first())
                    .cloned();
                (
                    Some(out.did_peer),
                    out.email_editable,
                    out.account_role,
                    out.account_status,
                    Some(out.profile),
                    out.personas,
                    active_p,
                )
            }
            None => (
                None,
                false,
                "user".to_string(),
                "active".to_string(),
                None,
                Vec::new(),
                None,
            ),
        };

    let authorized = is_authorized_for_docs(
        writer_pool_handle.as_ref(),
        did_peer.as_deref(),
        email.as_deref(),
    )
    .await;
    let is_admin = is_system_admin(
        writer_pool_handle.as_ref(),
        did_peer.as_deref(),
        email.as_deref(),
        &account_role,
        &account_status,
    )
    .await;

    let verified_user = VerifiedSessionUser {
        auth_user_id: claims.sub,
        email,
        email_editable,
        name: claims.name,
        did_peer,
        is_primary_session: true,
        account_role,
        account_status,
        authorized,
        is_admin,
        profile,
        personas,
        active_persona,
    };
    if verified_user.did_peer.is_some() {
        state
            .auth_cache
            .put_primary(primary_cache_key, verified_user.clone())
            .await;
    }
    Ok(verified_user)
}

pub async fn build_verified_user_from_did(
    pool: &sqlx::PgPool,
    target_did: &str,
) -> Result<Option<VerifiedSessionUser>, (StatusCode, Json<serde_json::Value>)> {
    let loaded = load_identity_sync_by_did(pool, target_did)
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e })),
            )
        })?;
    let Some((t_auth_id, t_email, t_name, out)) = loaded else {
        return Ok(None);
    };
    let authorized =
        is_authorized_for_docs(Some(pool), Some(&out.did_peer), t_email.as_deref()).await;
    let is_admin = is_system_admin(
        Some(pool),
        Some(&out.did_peer),
        t_email.as_deref(),
        &out.account_role,
        &out.account_status,
    )
    .await;
    let active_did = out.profile.active_persona_did.clone();
    let active_p = out
        .personas
        .iter()
        .find(|p| p.persona_did == active_did)
        .or_else(|| out.personas.first())
        .cloned();
    Ok(Some(VerifiedSessionUser {
        auth_user_id: t_auth_id,
        email: t_email,
        email_editable: out.email_editable,
        name: t_name,
        did_peer: Some(out.did_peer),
        is_primary_session: false,
        account_role: out.account_role,
        account_status: out.account_status,
        authorized,
        is_admin,
        profile: Some(out.profile),
        personas: out.personas,
        active_persona: active_p,
    }))
}

pub async fn resolve_active_device_user(
    state: &AppState,
    pool: &sqlx::PgPool,
    headers: &HeaderMap,
    require_same_origin: bool,
) -> Result<Option<(String, VerifiedSessionUser)>, (StatusCode, Json<serde_json::Value>)> {
    let Some(active_slot) = parse_active_slot(headers) else {
        return Ok(None);
    };
    let slots = parse_device_slots(headers);
    let Some((_, raw_token)) = slots.iter().find(|(id, _)| id == &active_slot) else {
        return Ok(None);
    };
    if require_same_origin && !verify_same_origin(headers) {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Cross-origin request rejected." })),
        ));
    }
    let slot_cache_key = AuthCache::hash_key(&format!("{active_slot}:{raw_token}"));
    if let Some((cached_slot, cached_user)) = state.auth_cache.get_slot(&slot_cache_key).await {
        if cached_slot == active_slot {
            if state.auth_cache.should_touch_slot(&active_slot).await {
                touch_device_slot(pool, &active_slot).await;
            }
            return Ok(Some((active_slot, cached_user)));
        }
    }
    let Ok(Some((_, target_did))) = verify_device_slot(pool, &active_slot, raw_token).await else {
        return Ok(None);
    };
    let Some(user) = build_verified_user_from_did(pool, &target_did).await? else {
        return Ok(None);
    };
    state
        .auth_cache
        .put_slot(slot_cache_key, active_slot.clone(), user.clone())
        .await;
    if state.auth_cache.should_touch_slot(&active_slot).await {
        touch_device_slot(pool, &active_slot).await;
    }
    Ok(Some((active_slot, user)))
}

pub async fn verify_any_device_slot(
    pool: &sqlx::PgPool,
    headers: &HeaderMap,
) -> Option<(String, String)> {
    let slots = parse_device_slots(headers);
    for (sid, raw_token) in slots {
        if let Ok(Some((_, did))) = verify_device_slot(pool, &sid, &raw_token).await {
            return Some((sid, did));
        }
    }
    None
}

async fn try_bearer_primary_user(
    parts: &Parts,
    state: &AppState,
) -> Option<Result<VerifiedSessionUser, (StatusCode, Json<serde_json::Value>)>> {
    let header_val = parts
        .headers
        .get(AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let token = header_val
        .strip_prefix("Bearer ")
        .map(str::trim)
        .unwrap_or("");

    if token.is_empty() || token == "cookie-session" {
        return None;
    }

    let ip_address = parts
        .headers
        .get("x-forwarded-for")
        .or_else(|| parts.headers.get("x-real-ip"))
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(',').next())
        .map(str::trim)
        .unwrap_or("")
        .to_string();

    let user_agent = parts
        .headers
        .get(USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();

    let accept_language = parts
        .headers
        .get(ACCEPT_LANGUAGE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);

    Some(verify_neon_auth_token(state, token, ip_address, user_agent, accept_language).await)
}

#[allow(dead_code)]
pub struct PrimaryAuthUser(pub VerifiedSessionUser);

impl FromRequestParts<AppState> for PrimaryAuthUser {
    type Rejection = (StatusCode, Json<serde_json::Value>);

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        match try_bearer_primary_user(parts, state).await {
            Some(res) => res.map(PrimaryAuthUser),
            None => Err((
                StatusCode::UNAUTHORIZED,
                Json(serde_json::json!({ "error": "Authentication required." })),
            )),
        }
    }
}

pub struct OptionalPrimaryAuthUser(pub Option<VerifiedSessionUser>);

impl FromRequestParts<AppState> for OptionalPrimaryAuthUser {
    type Rejection = (StatusCode, Json<serde_json::Value>);

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let user = match try_bearer_primary_user(parts, state).await {
            Some(Ok(u)) => Some(u),
            _ => None,
        };
        Ok(OptionalPrimaryAuthUser(user))
    }
}

pub struct OptionalAuthUser(pub Option<VerifiedSessionUser>);

impl FromRequestParts<AppState> for OptionalAuthUser {
    type Rejection = (StatusCode, Json<serde_json::Value>);

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let is_mutation = !matches!(
            parts.method,
            axum::http::Method::GET | axum::http::Method::HEAD | axum::http::Method::OPTIONS
        );
        let bearer_attempt = try_bearer_primary_user(parts, state).await;
        let auth_pool_handle = if is_mutation {
            state.writer_db().await
        } else {
            state.reader_db().await
        };

        if let Some(Ok(mut primary_user)) = bearer_attempt {
            if let Some(pool) = auth_pool_handle.as_ref() {
                if let Ok(Some((_, mut switched_user))) =
                    resolve_active_device_user(state, pool, &parts.headers, is_mutation).await
                {
                    if switched_user.did_peer != primary_user.did_peer {
                        switched_user.is_primary_session = false;
                        return Ok(OptionalAuthUser(Some(switched_user)));
                    }
                }
            }
            primary_user.is_primary_session = true;
            return Ok(OptionalAuthUser(Some(primary_user)));
        }

        if let Some(pool) = auth_pool_handle.as_ref() {
            if let Ok(Some((_, cookie_user))) =
                resolve_active_device_user(state, pool, &parts.headers, is_mutation).await
            {
                return Ok(OptionalAuthUser(Some(cookie_user)));
            }
        }

        Ok(OptionalAuthUser(None))
    }
}

pub struct AuthUser(pub VerifiedSessionUser);

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = (StatusCode, Json<serde_json::Value>);

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let is_mutation = !matches!(
            parts.method,
            axum::http::Method::GET | axum::http::Method::HEAD | axum::http::Method::OPTIONS
        );
        let bearer_attempt = try_bearer_primary_user(parts, state).await;

        let auth_pool_handle = if is_mutation {
            state.writer_db().await
        } else {
            state.reader_db().await
        };

        if let Some(Ok(mut primary_user)) = bearer_attempt {
            if let Some(pool) = auth_pool_handle.as_ref() {
                if let Some((_, mut switched_user)) =
                    resolve_active_device_user(state, pool, &parts.headers, is_mutation).await?
                {
                    if switched_user.did_peer != primary_user.did_peer {
                        switched_user.is_primary_session = false;
                        verify_expected_did_header(&parts.headers, switched_user.did_peer.as_deref())?;
                        return Ok(AuthUser(switched_user));
                    }
                }
            }
            primary_user.is_primary_session = true;
            verify_expected_did_header(&parts.headers, primary_user.did_peer.as_deref())?;
            return Ok(AuthUser(primary_user));
        }

        if let Some(pool) = auth_pool_handle.as_ref() {
            if let Some((_, cookie_user)) =
                resolve_active_device_user(state, pool, &parts.headers, is_mutation).await?
            {
                verify_expected_did_header(&parts.headers, cookie_user.did_peer.as_deref())?;
                return Ok(AuthUser(cookie_user));
            }
        }

        match bearer_attempt {
            Some(Err(err)) => Err(err),
            _ => Err((
                StatusCode::UNAUTHORIZED,
                Json(serde_json::json!({ "error": "Authentication required." })),
            )),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use axum::{
        extract::FromRequestParts,
        http::{
            header::{self, AUTHORIZATION, COOKIE, HOST, ORIGIN},
            HeaderMap, HeaderValue, Request, StatusCode,
        },
    };
    use leptos::prelude::LeptosOptions;

    use super::{
        append_session_cookies, build_cookie_header, encode_active_slot, encode_device_slots,
        is_https_request, parse_active_slot, parse_device_slots, verify_expected_did_header,
        verify_same_origin, AuthCache, AuthUser, JwksCache, VerifiedSessionUser,
        ACTIVE_ACCOUNT_COOKIE, DEVICE_ACCOUNTS_COOKIE, LEGACY_ACTIVE_ACCOUNT_COOKIE,
        LEGACY_DEVICE_ACCOUNTS_COOKIE,
    };
    use crate::{live::LiveBus, scratchpad::ScratchpadPresenceHub, AppState, HealthDbCache};

    fn test_app_state() -> AppState {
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

    #[test]
    fn signed_device_and_active_cookies_round_trip_and_reject_tampering() {
        let slots = vec![
            ("dvs_slot_a".to_string(), "tok_alpha_1".to_string()),
            ("dvs_slot_b".to_string(), "tok_beta_2".to_string()),
        ];
        let encoded_slots = encode_device_slots(&slots).expect("encode slots");
        let encoded_active = encode_active_slot("dvs_slot_b");

        let mut headers = HeaderMap::new();
        let cookie_str = format!(
            "{DEVICE_ACCOUNTS_COOKIE}={encoded_slots}; {ACTIVE_ACCOUNT_COOKIE}={encoded_active}"
        );
        headers.insert(COOKIE, HeaderValue::from_str(&cookie_str).unwrap());

        assert_eq!(parse_device_slots(&headers), slots);
        assert_eq!(parse_active_slot(&headers).as_deref(), Some("dvs_slot_b"));

        // Tampered HMAC signature must fail closed
        let mut bad_headers = HeaderMap::new();
        let tampered_active = format!("{encoded_active}x");
        bad_headers.insert(
            COOKIE,
            HeaderValue::from_str(&format!("{ACTIVE_ACCOUNT_COOKIE}={tampered_active}")).unwrap(),
        );
        assert_eq!(parse_active_slot(&bad_headers), None);
    }

    #[test]
    fn duplicate_and_legacy_cookies_prefer_v2_and_latest_valid_value() {
        let slots_v1 = vec![("dvs_slot_a".to_string(), "tok_alpha_1".to_string())];
        let slots_v2 = vec![
            ("dvs_slot_b".to_string(), "tok_beta_2".to_string()),
            ("dvs_slot_a".to_string(), "tok_alpha_1".to_string()),
        ];
        let legacy_slots = encode_device_slots(&slots_v1).unwrap();
        let new_slots = encode_device_slots(&slots_v2).unwrap();
        let old_active = encode_active_slot("dvs_slot_a");
        let new_active = encode_active_slot("dvs_slot_b");

        // Case 1: Same-name duplicate cookies (stale unpartitioned first, fresh Partitioned second)
        let mut dup_headers = HeaderMap::new();
        dup_headers.insert(
            COOKIE,
            HeaderValue::from_str(&format!(
                "{ACTIVE_ACCOUNT_COOKIE}={old_active}; {ACTIVE_ACCOUNT_COOKIE}={new_active}; {ACTIVE_ACCOUNT_COOKIE}=tampered.sig"
            ))
            .unwrap(),
        );
        assert_eq!(
            parse_active_slot(&dup_headers).as_deref(),
            Some("dvs_slot_b"),
            "newest HMAC-verified cookie must beat both older duplicates and trailing tampered entries"
        );

        // Case 2: Stale legacy v1 cookies coexisting with v2 Partitioned cookies
        let mut mixed_headers = HeaderMap::new();
        mixed_headers.insert(
            COOKIE,
            HeaderValue::from_str(&format!(
                "{LEGACY_ACTIVE_ACCOUNT_COOKIE}={old_active}; {LEGACY_DEVICE_ACCOUNTS_COOKIE}={legacy_slots}; {ACTIVE_ACCOUNT_COOKIE}={new_active}; {DEVICE_ACCOUNTS_COOKIE}={new_slots}"
            ))
            .unwrap(),
        );
        assert_eq!(parse_active_slot(&mixed_headers).as_deref(), Some("dvs_slot_b"));
        assert_eq!(parse_device_slots(&mixed_headers), slots_v2);

        // Case 3: Pure legacy browser cookies still read cleanly until migrated
        let mut legacy_only = HeaderMap::new();
        legacy_only.insert(
            COOKIE,
            HeaderValue::from_str(&format!(
                "{LEGACY_ACTIVE_ACCOUNT_COOKIE}={old_active}; {LEGACY_DEVICE_ACCOUNTS_COOKIE}={legacy_slots}"
            ))
            .unwrap(),
        );
        assert_eq!(parse_active_slot(&legacy_only).as_deref(), Some("dvs_slot_a"));
        assert_eq!(parse_device_slots(&legacy_only), slots_v1);
    }

    #[test]
    fn append_session_cookies_sets_v2_partitioned_and_expires_legacy_cookies() {
        let mut resp = HeaderMap::new();
        let slots = encode_device_slots(&[("dvs_a".into(), "tok_a".into())]).unwrap();
        let active = encode_active_slot("dvs_b");
        append_session_cookies(&mut resp, true, Some(&slots), Some(&active));

        let set_cookies: Vec<String> = resp
            .get_all(header::SET_COOKIE)
            .iter()
            .filter_map(|v| v.to_str().ok().map(str::to_string))
            .collect();

        assert!(
            set_cookies.iter().any(|c| c.starts_with(&format!("{DEVICE_ACCOUNTS_COOKIE}="))
                && c.contains("Partitioned")
                && c.contains("Max-Age=2592000")),
            "expected active v2 device cookie: {set_cookies:?}"
        );
        assert!(
            set_cookies.iter().any(|c| c.starts_with(&format!("{ACTIVE_ACCOUNT_COOKIE}={active}"))
                && c.contains("Partitioned")
                && c.contains("Max-Age=2592000")),
            "expected active v2 active-slot cookie: {set_cookies:?}"
        );
        assert!(
            set_cookies.iter().any(|c| c.starts_with(&format!("{LEGACY_ACTIVE_ACCOUNT_COOKIE}="))
                && c.contains("Max-Age=0")
                && !c.contains("Partitioned")),
            "expected unpartitioned Max-Age=0 cleanup for legacy active cookie: {set_cookies:?}"
        );
        assert!(
            set_cookies.iter().any(|c| c.starts_with(&format!("{LEGACY_DEVICE_ACCOUNTS_COOKIE}="))
                && c.contains("Max-Age=0")
                && !c.contains("Partitioned")),
            "expected unpartitioned Max-Age=0 cleanup for legacy device cookie: {set_cookies:?}"
        );
    }

    #[test]
    fn is_https_request_detects_forwarded_and_origin_headers() {
        let mut h_origin = HeaderMap::new();
        h_origin.insert(ORIGIN, HeaderValue::from_static("https://exonovel.exosystems.net"));
        assert!(is_https_request(&h_origin));

        let mut h_proto = HeaderMap::new();
        h_proto.insert("x-forwarded-proto", HeaderValue::from_static("https, http"));
        assert!(is_https_request(&h_proto));

        let h_empty = HeaderMap::new();
        assert!(!is_https_request(&h_empty));
    }

    #[test]
    fn chips_cookie_attributes_require_samesite_none_secure_partitioned_over_https_and_lax_over_http() {
        let https_hdr = build_cookie_header(ACTIVE_ACCOUNT_COOKIE, "signed_val", 3600, true);
        assert!(https_hdr.contains("HttpOnly"), "missing HttpOnly: {https_hdr}");
        assert!(https_hdr.contains("Path=/"), "missing Path=/: {https_hdr}");
        assert!(https_hdr.contains("SameSite=None"), "missing SameSite=None: {https_hdr}");
        assert!(https_hdr.contains("Secure"), "missing Secure: {https_hdr}");
        assert!(https_hdr.contains("Partitioned"), "missing Partitioned: {https_hdr}");
        assert!(!https_hdr.contains("SameSite=Lax"), "unexpected SameSite=Lax: {https_hdr}");

        let http_hdr = build_cookie_header(ACTIVE_ACCOUNT_COOKIE, "signed_val", 3600, false);
        assert!(http_hdr.contains("SameSite=Lax"), "local HTTP should use SameSite=Lax: {http_hdr}");
        assert!(!http_hdr.contains("Secure"));
        assert!(!http_hdr.contains("Partitioned"));
    }

    #[test]
    fn verify_same_origin_accepts_matching_and_rejects_foreign_origin() {
        let mut same = HeaderMap::new();
        same.insert(HOST, HeaderValue::from_static("exonovel.exosystems.net"));
        same.insert(ORIGIN, HeaderValue::from_static("https://exonovel.exosystems.net"));
        assert!(verify_same_origin(&same));

        let mut foreign = HeaderMap::new();
        foreign.insert(HOST, HeaderValue::from_static("exonovel.exosystems.net"));
        foreign.insert(ORIGIN, HeaderValue::from_static("https://evil.example"));
        assert!(!verify_same_origin(&foreign));
    }

    #[test]
    fn verify_expected_did_header_rejects_mismatch_with_409_conflict() {
        let empty = HeaderMap::new();
        assert!(verify_expected_did_header(&empty, Some("did:peer:alice")).is_ok());

        let mut matched = HeaderMap::new();
        matched.insert("x-expected-did", HeaderValue::from_static("did:peer:alice"));
        assert!(verify_expected_did_header(&matched, Some("did:peer:alice")).is_ok());

        let mut mismatch = HeaderMap::new();
        mismatch.insert("x-expected-did", HeaderValue::from_static("did:peer:bob"));
        let err = verify_expected_did_header(&mismatch, Some("did:peer:alice"))
            .expect_err("mismatched x-expected-did must reject");
        assert_eq!(err.0, StatusCode::CONFLICT);
        assert_eq!(err.1 .0["code"], "tenant_mismatch");
    }

    #[tokio::test]
    async fn auth_user_rejects_cookie_session_bearer_without_valid_device_cookie() {
        let state = test_app_state();
        let req = Request::builder()
            .method("GET")
            .uri("/api/me")
            .header(AUTHORIZATION, "Bearer cookie-session")
            .body(())
            .unwrap();
        let (mut parts, _) = req.into_parts();
        let res = AuthUser::from_request_parts(&mut parts, &state).await;
        match res {
            Err((status, _)) => assert_eq!(status, StatusCode::UNAUTHORIZED),
            Ok(_) => panic!("cookie-session Bearer token must never authenticate without a verified device cookie"),
        }
    }

    #[tokio::test]
    async fn auth_cache_throttles_slot_touches_and_invalidates_by_did_or_slot() {
        let cache = AuthCache::new();
        assert!(cache.should_touch_slot("slot_a").await);
        assert!(!cache.should_touch_slot("slot_a").await);

        let user = VerifiedSessionUser {
            auth_user_id: "uid_1".into(),
            email: Some("writer@example.com".into()),
            email_editable: false,
            name: Some("Writer".into()),
            did_peer: Some("did:peer:0zWriter".into()),
            is_primary_session: true,
            account_role: "user".into(),
            account_status: "active".into(),
            authorized: false,
            is_admin: false,
            profile: None,
            personas: vec![],
            active_persona: None,
        };
        cache.put_primary("k1".into(), user.clone()).await;
        cache
            .put_slot("s1".into(), "slot_a".into(), user.clone())
            .await;
        assert!(cache.get_primary("k1").await.is_some());
        assert!(cache.get_slot("s1").await.is_some());

        cache.invalidate_slot("slot_a").await;
        assert!(cache.get_slot("s1").await.is_none());
        assert!(cache.should_touch_slot("slot_a").await);

        cache.invalidate_did("did:peer:0zWriter").await;
        assert!(cache.get_primary("k1").await.is_none());
    }

    #[tokio::test]
    async fn jwks_cache_indexes_keysets_independently_by_url() {
        let cache = JwksCache::new();
        let set_primary: jsonwebtoken::jwk::JwkSet =
            serde_json::from_value(serde_json::json!({ "keys": [] })).unwrap();
        let set_backup: jsonwebtoken::jwk::JwkSet =
            serde_json::from_value(serde_json::json!({ "keys": [] })).unwrap();
        {
            let mut guard = cache.inner.write().await;
            guard.insert(
                "https://primary.example/.well-known/jwks.json".to_string(),
                (std::time::Instant::now(), set_primary),
            );
            guard.insert(
                "https://backup.example/.well-known/jwks.json".to_string(),
                (std::time::Instant::now(), set_backup),
            );
        }
        assert!(cache
            .get_cached_jwks("https://primary.example/.well-known/jwks.json")
            .await
            .is_some());
        assert!(cache
            .get_cached_jwks("https://backup.example/.well-known/jwks.json")
            .await
            .is_some());
        assert!(cache
            .get_cached_jwks("https://unknown.example/.well-known/jwks.json")
            .await
            .is_none());
    }
}


