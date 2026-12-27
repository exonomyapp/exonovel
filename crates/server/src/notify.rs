use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::IntoResponse,
    Json,
};
use serde::{Deserialize, Serialize};
use crate::platform::{ExoDataPool, ExoError};

use crate::{
    auth::AuthUser,
    db::{begin_tenant_tx, now_timestamp_us},
    live::{emit_live_patch, LiveBus},
    AppState,
};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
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

#[derive(Clone, Debug, Serialize, Deserialize)]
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

#[derive(Clone, Debug, Serialize, Deserialize)]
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

#[derive(Clone, Debug, Serialize, Deserialize)]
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

pub async fn ensure_notify_and_billing_schema(pool: &ExoDataPool) -> Result<(), ExoError> {
    crate::platform::query(
        r#"
        CREATE TABLE IF NOT EXISTS notification_preferences (
            did_peer TEXT PRIMARY KEY REFERENCES user_identities(did_peer) ON DELETE CASCADE,
            in_app_enabled BOOLEAN NOT NULL DEFAULT TRUE,
            web_push_enabled BOOLEAN NOT NULL DEFAULT FALSE,
            native_push_enabled BOOLEAN NOT NULL DEFAULT TRUE,
            email_enabled BOOLEAN NOT NULL DEFAULT TRUE,
            email_digest_mode TEXT NOT NULL DEFAULT 'instant',
            notify_author_earnings BOOLEAN NOT NULL DEFAULT TRUE,
            notify_reader_purchases BOOLEAN NOT NULL DEFAULT TRUE,
            notify_group_invites BOOLEAN NOT NULL DEFAULT TRUE,
            notify_referral_signups BOOLEAN NOT NULL DEFAULT TRUE,
            notify_moderator_comments BOOLEAN NOT NULL DEFAULT TRUE,
            notify_collaborator_comments BOOLEAN NOT NULL DEFAULT TRUE,
            notify_mentions_and_forks BOOLEAN NOT NULL DEFAULT TRUE,
            notify_security_signins BOOLEAN NOT NULL DEFAULT TRUE,
            notify_maturity_releases BOOLEAN NOT NULL DEFAULT TRUE,
            notify_maturity_unblocked BOOLEAN NOT NULL DEFAULT TRUE,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        "#,
    )
    .execute(pool)
    .await?;

    crate::platform::query(
        r#"
        CREATE TABLE IF NOT EXISTS notification_devices (
            device_id TEXT PRIMARY KEY,
            did_peer TEXT NOT NULL REFERENCES user_identities(did_peer) ON DELETE CASCADE,
            platform TEXT NOT NULL,
            transport TEXT NOT NULL,
            endpoint_or_token TEXT NOT NULL,
            p256dh TEXT NOT NULL DEFAULT '',
            auth_secret TEXT NOT NULL DEFAULT '',
            device_label TEXT NOT NULL DEFAULT '',
            last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        "#,
    )
    .execute(pool)
    .await?;

    crate::platform::query(
        r#"
        CREATE TABLE IF NOT EXISTS notifications (
            id TEXT PRIMARY KEY,
            recipient_did TEXT NOT NULL REFERENCES user_identities(did_peer) ON DELETE CASCADE,
            kind TEXT NOT NULL,
            title TEXT NOT NULL,
            body TEXT NOT NULL DEFAULT '',
            action_url TEXT NOT NULL DEFAULT '/',
            is_read BOOLEAN NOT NULL DEFAULT FALSE,
            email_sent BOOLEAN NOT NULL DEFAULT FALSE,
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

    crate::platform::query(
        "ALTER TABLE notifications ADD COLUMN IF NOT EXISTS meta_json JSONB NOT NULL DEFAULT '{}'::jsonb;",
    )
    .execute(pool)
    .await?;

    crate::platform::query(
        "CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_did, created_at DESC);",
    )
    .execute(pool)
    .await?;

    crate::platform::query(
        r#"
        CREATE TABLE IF NOT EXISTS billing_ledger (
            id TEXT PRIMARY KEY,
            owner_did TEXT NOT NULL REFERENCES user_identities(did_peer) ON DELETE CASCADE,
            kind TEXT NOT NULL,
            currency TEXT NOT NULL DEFAULT 'USD',
            amount_cents BIGINT NOT NULL DEFAULT 0,
            billing_cycle TEXT NOT NULL DEFAULT 'one-time',
            status TEXT NOT NULL DEFAULT 'active',
            counterparty_did TEXT NOT NULL DEFAULT '',
            note TEXT NOT NULL DEFAULT '',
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

    Ok(())
}

pub async fn get_or_init_preferences(
    pool: &ExoDataPool,
    did_peer: &str,
) -> Result<NotificationPreferences, String> {
    let mut tx = begin_tenant_tx(pool, did_peer, "").await?;
    let _ = crate::platform::query(
        "INSERT INTO notification_preferences (did_peer) VALUES ($1) ON CONFLICT (did_peer) DO NOTHING",
    )
    .bind(did_peer)
    .execute(&mut tx)
    .await;

    let r = crate::platform::query(
        r#"
        SELECT
            did_peer, in_app_enabled, web_push_enabled, native_push_enabled,
            email_enabled, email_digest_mode,
            notify_author_earnings, notify_reader_purchases,
            notify_group_invites, notify_referral_signups,
            notify_moderator_comments, notify_collaborator_comments,
            notify_mentions_and_forks, notify_security_signins,
            notify_maturity_releases, notify_maturity_unblocked
        FROM notification_preferences
        WHERE did_peer = $1
        LIMIT 1
        "#,
    )
    .bind(did_peer)
    .fetch_one(&mut tx)
    .await
    .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;

    Ok(NotificationPreferences {
        did_peer: r.try_get("did_peer").unwrap_or_default(),
        in_app_enabled: r.try_get("in_app_enabled").unwrap_or(true),
        web_push_enabled: r.try_get("web_push_enabled").unwrap_or(false),
        native_push_enabled: r.try_get("native_push_enabled").unwrap_or(true),
        email_enabled: r.try_get("email_enabled").unwrap_or(true),
        email_digest_mode: r
            .try_get("email_digest_mode")
            .unwrap_or_else(|_| "instant".to_string()),
        notify_author_earnings: r.try_get("notify_author_earnings").unwrap_or(true),
        notify_reader_purchases: r.try_get("notify_reader_purchases").unwrap_or(true),
        notify_group_invites: r.try_get("notify_group_invites").unwrap_or(true),
        notify_referral_signups: r.try_get("notify_referral_signups").unwrap_or(true),
        notify_moderator_comments: r.try_get("notify_moderator_comments").unwrap_or(true),
        notify_collaborator_comments: r.try_get("notify_collaborator_comments").unwrap_or(true),
        notify_mentions_and_forks: r.try_get("notify_mentions_and_forks").unwrap_or(true),
        notify_security_signins: r.try_get("notify_security_signins").unwrap_or(true),
        notify_maturity_releases: r.try_get("notify_maturity_releases").unwrap_or(true),
        notify_maturity_unblocked: r.try_get("notify_maturity_unblocked").unwrap_or(true),
    })
}

#[allow(dead_code)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BrevoSenderRole {
    /// Notification-domain emails ("Notes from ExoNovel" <notes@exosystems.net>)
    Notes,
    /// General automated emails outside notifications ("Exosystems" <noreply@exosystems.net>)
    Noreply,
    /// User support issue threads ("ExoSupport" <support@exosystems.net>)
    Support,
}

impl BrevoSenderRole {
    pub fn resolve(self) -> (String, String) {
        let env_or = |key: &str| {
            std::env::var(key)
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        };
        match self {
            BrevoSenderRole::Notes => (
                env_or("BREVO_SENDER_NOTES_EMAIL")
                    .or_else(|| env_or("BREVO_SENDER_EMAIL"))
                    .unwrap_or_else(|| "notes@exosystems.net".to_string()),
                env_or("BREVO_SENDER_NOTES_NAME")
                    .or_else(|| env_or("BREVO_SENDER_NAME"))
                    .unwrap_or_else(|| "Notes from ExoNovel".to_string()),
            ),
            BrevoSenderRole::Noreply => (
                env_or("BREVO_SENDER_NOREPLY_EMAIL")
                    .unwrap_or_else(|| "noreply@exosystems.net".to_string()),
                env_or("BREVO_SENDER_NOREPLY_NAME")
                    .unwrap_or_else(|| "Exosystems".to_string()),
            ),
            BrevoSenderRole::Support => (
                env_or("BREVO_SENDER_SUPPORT_EMAIL")
                    .unwrap_or_else(|| "support@exosystems.net".to_string()),
                env_or("BREVO_SENDER_SUPPORT_NAME")
                    .unwrap_or_else(|| "ExoSupport".to_string()),
            ),
        }
    }
}

pub fn resolve_public_app_url() -> String {
    for key in ["PRODUCTION_APP_URL", "APP_URL"] {
        if let Ok(raw) = std::env::var(key) {
            let trimmed = raw.trim().trim_end_matches('/');
            if !trimmed.is_empty()
                && trimmed != "MY_APP_URL"
                && (trimmed.starts_with("https://") || trimmed.starts_with("http://"))
            {
                return trimmed.to_string();
            }
        }
    }
    "https://exonovel.exosystems.net".to_string()
}

pub fn resolve_absolute_app_url(action_url: &str) -> String {
    let base = resolve_public_app_url();
    let trimmed = action_url.trim();
    if trimmed.is_empty() {
        return base;
    }
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        return trimmed.to_string();
    }
    if trimmed.starts_with('/') {
        format!("{base}{trimmed}")
    } else {
        format!("{base}/{trimmed}")
    }
}

pub fn html_escape(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 16);
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

pub struct BrandedEmailOpts<'a> {
    pub category_eyebrow: &'a str,
    pub heading: &'a str,
    pub body: &'a str,
    pub quote_note: Option<&'a str>,
    pub cta_label: &'a str,
    pub action_url: &'a str,
}

pub fn build_branded_email(opts: &BrandedEmailOpts<'_>) -> (String, String) {
    let app_base = resolve_public_app_url();
    let abs_cta_url = resolve_absolute_app_url(opts.action_url);
    let prefs_url = format!("{app_base}/?tab=preferences&section=notification-channels");
    let guides_url = format!("{app_base}/?tab=guides");
    let logo_url = format!("{app_base}/exonovel-logo.png");

    let safe_eyebrow = html_escape(opts.category_eyebrow.trim());
    let safe_heading = html_escape(opts.heading.trim());
    let safe_body_html = html_escape(opts.body.trim()).replace('\n', "<br/>");
    let safe_cta_label = html_escape(opts.cta_label.trim());
    let safe_cta_url = html_escape(&abs_cta_url);
    let safe_prefs_url = html_escape(&prefs_url);
    let safe_guides_url = html_escape(&guides_url);
    let safe_app_base = html_escape(&app_base);
    let safe_logo_url = html_escape(&logo_url);

    let clean_note = opts
        .quote_note
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let note_html = match clean_note {
        Some(n) => {
            let safe_note = html_escape(n).replace('\n', "<br/>");
            format!(
                r#"<div style="margin:18px 0 0;padding:12px 14px;background-color:#f6f5f1;border-left:3px solid #2b6cb0;border-radius:6px;color:#1f2937;font-size:14px;line-height:1.55;">"{safe_note}"</div>"#
            )
        }
        None => String::new(),
    };

    let cta_html = if !safe_cta_label.is_empty() {
        format!(
            r#"<div style="margin:24px 0 8px;">
                <a href="{safe_cta_url}" style="display:inline-block;background-color:#1d4ed8;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;line-height:1.2;padding:12px 22px;border-radius:8px;">{safe_cta_label}</a>
              </div>
              <p style="margin:10px 0 0;font-size:12px;line-height:1.5;color:#6b7280;word-break:break-all;">Or open this link directly: <a href="{safe_cta_url}" style="color:#1d4ed8;text-decoration:underline;">{safe_cta_url}</a></p>"#
        )
    } else {
        String::new()
    };

    let html = format!(
        r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1.0" />
<title>{safe_heading}</title>
</head>
<body style="margin:0;padding:0;background-color:#ece9e3;color:#111827;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background-color:#ece9e3;padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:580px;background-color:#ffffff;border:1px solid #e3e7ee;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="padding:22px 28px 16px;border-bottom:1px solid #eef0f4;background-color:#fcfbf9;">
              <a href="{safe_app_base}" style="text-decoration:none;display:inline-block;">
                <img src="{safe_logo_url}" alt="ExoNovel" width="132" style="display:block;height:auto;max-width:132px;border:0;" />
              </a>
            </td>
          </tr>
          <tr>
            <td style="padding:26px 28px 24px;">
              <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#1d4ed8;margin:0 0 8px;">{safe_eyebrow}</div>
              <h1 style="margin:0 0 14px;font-size:21px;line-height:1.3;font-weight:700;color:#111827;">{safe_heading}</h1>
              <p style="margin:0;font-size:15px;line-height:1.65;color:#374151;">{safe_body_html}</p>
              {note_html}
              {cta_html}
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px 22px;background-color:#f9f8f5;border-top:1px solid #eef0f4;font-size:12px;line-height:1.6;color:#6b7280;">
              <div style="font-weight:600;color:#374151;margin-bottom:4px;">ExoNovel · Exosystems</div>
              <div>
                <a href="{safe_prefs_url}" style="color:#1d4ed8;text-decoration:underline;">Manage Email Preferences</a>
                &nbsp;·&nbsp;
                <a href="{safe_guides_url}" style="color:#1d4ed8;text-decoration:underline;">Dear World Guides</a>
                &nbsp;·&nbsp;
                <a href="mailto:support@exosystems.net" style="color:#1d4ed8;text-decoration:underline;">support@exosystems.net</a>
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"#
    );

    let mut text = format!(
        "{}\n{}\n\n{}",
        opts.category_eyebrow.trim(),
        opts.heading.trim(),
        opts.body.trim()
    );
    if let Some(n) = clean_note {
        text.push_str(&format!("\n\nPersonal note:\n\"{n}\""));
    }
    if !opts.cta_label.trim().is_empty() {
        text.push_str(&format!("\n\n{}: {}", opts.cta_label.trim(), abs_cta_url));
    }
    text.push_str(&format!(
        "\n\n--\nExoNovel · Exosystems ({app_base})\nManage Email Preferences: {prefs_url}\nSupport: support@exosystems.net\n"
    ));

    (html, text)
}

pub async fn send_brevo_email(
    to_email: &str,
    to_name: &str,
    subject: &str,
    html_content: &str,
) -> Result<bool, String> {
    send_brevo_email_as(BrevoSenderRole::Notes, to_email, to_name, subject, html_content).await
}

pub async fn send_brevo_email_as(
    role: BrevoSenderRole,
    to_email: &str,
    to_name: &str,
    subject: &str,
    html_content: &str,
) -> Result<bool, String> {
    send_brevo_email_full(role, to_email, to_name, subject, html_content, "").await
}

pub async fn send_brevo_email_full(
    role: BrevoSenderRole,
    to_email: &str,
    to_name: &str,
    subject: &str,
    html_content: &str,
    text_content: &str,
) -> Result<bool, String> {
    let api_key = std::env::var("BREVO_API_KEY")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let Some(key) = api_key else {
        return Ok(false);
    };

    let (sender_email, sender_name) = role.resolve();

    let client = reqwest::Client::new();
    let mut payload = serde_json::json!({
        "sender": {
            "name": sender_name,
            "email": sender_email
        },
        "to": [{
            "email": to_email,
            "name": if to_name.trim().is_empty() { "ExoNovel Member" } else { to_name.trim() }
        }],
        "subject": subject,
        "htmlContent": html_content
    });
    if !text_content.trim().is_empty() {
        if let Some(obj) = payload.as_object_mut() {
            obj.insert(
                "textContent".to_string(),
                serde_json::Value::String(text_content.to_string()),
            );
        }
    }

    let resp = client
        .post("https://api.brevo.com/v3/smtp/email")
        .header("api-key", key)
        .header("accept", "application/json")
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Email delivery request failed: {e}"))?;

    if !resp.status().is_success() {
        let txt = resp.text().await.unwrap_or_default();
        return Err(format!("Email delivery error: {txt}"));
    }
    Ok(true)
}

pub async fn dispatch_notification(
    pool: &ExoDataPool,
    bus: &LiveBus,
    recipient_did: &str,
    kind: &str,
    title: &str,
    body: &str,
    action_url: &str,
) -> Result<NotificationItem, String> {
    dispatch_notification_with_meta(
        pool,
        bus,
        recipient_did,
        kind,
        title,
        body,
        action_url,
        serde_json::json!({}),
    )
    .await
}

pub async fn dispatch_notification_with_meta(
    pool: &ExoDataPool,
    bus: &LiveBus,
    recipient_did: &str,
    kind: &str,
    title: &str,
    body: &str,
    action_url: &str,
    meta_json: serde_json::Value,
) -> Result<NotificationItem, String> {
    dispatch_notification_full(
        pool,
        bus,
        recipient_did,
        kind,
        title,
        body,
        action_url,
        meta_json,
        None,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn dispatch_notification_full(
    pool: &ExoDataPool,
    bus: &LiveBus,
    recipient_did: &str,
    kind: &str,
    title: &str,
    body: &str,
    action_url: &str,
    meta_json: serde_json::Value,
    email_override: Option<bool>,
) -> Result<NotificationItem, String> {
    let prefs = get_or_init_preferences(pool, recipient_did).await?;
    let id = format!("ntf_{}", now_timestamp_us());
    let ts_us = now_timestamp_us();
    let willow_path = format!("/notifications/{id}");

    let mut email_sent = false;
    let should_email = match email_override {
        Some(v) => v,
        None => prefs.email_enabled && prefs.email_digest_mode == "instant",
    };
    if should_email {
        let mut r_tx = begin_tenant_tx(pool, recipient_did, "").await?;
        let opt_row = crate::platform::query(
            r#"
            SELECT ui.email, COALESCE(up.display_name, '') AS display_name
            FROM user_identities ui
            LEFT JOIN user_profiles up ON up.did_peer = ui.did_peer
            WHERE ui.did_peer = $1
            LIMIT 1
            "#,
        )
        .bind(recipient_did)
        .fetch_optional(&mut r_tx)
        .await
        .ok()
        .flatten();
        let _ = r_tx.commit().await;
        if let Some(row) = opt_row {
            let email: Option<String> = row.try_get("email").unwrap_or(None);
            let name: String = row.try_get("display_name").unwrap_or_default();
            if let Some(to_addr) = email.filter(|s| s.contains('@')) {
                let (category_eyebrow, cta_label) = match kind {
                    "scratchpad_invite" => ("Scratchpad Collaboration", "Accept Invitation"),
                    "reader_invite" => ("Scratchpad Reader Invitation", "Accept & Read"),
                    "work_created" => ("Collaborative Work", "Open ExoNovel"),
                    "security_signin" => ("Account & Delivery", "Open ExoNovel"),
                    _ => ("ExoNovel Notification", "Open ExoNovel"),
                };
                let quote_note = meta_json
                    .get("note")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let (html, text) = build_branded_email(&BrandedEmailOpts {
                    category_eyebrow,
                    heading: title,
                    body,
                    quote_note,
                    cta_label,
                    action_url,
                });
                if let Ok(sent) =
                    send_brevo_email_full(BrevoSenderRole::Notes, &to_addr, &name, title, &html, &text)
                        .await
                {
                    email_sent = sent;
                }
            }
        }
    }

    let mut tx = begin_tenant_tx(pool, recipient_did, "").await?;
    let row = crate::platform::query(
        r#"
        INSERT INTO notifications (
            id, recipient_did, kind, title, body, action_url,
            is_read, email_sent, meta_json, willow_namespace, willow_subspace, willow_path, willow_timestamp_us
        )
        VALUES ($1, $2, $3, $4, $5, $6, FALSE, $7, $8, 'exonovel', $2, $9, $10)
        RETURNING
            id, recipient_did, kind, title, body, action_url, is_read, email_sent,
            COALESCE(meta_json, '{}'::jsonb) AS meta_json,
            willow_namespace, willow_subspace, willow_path, willow_timestamp_us,
            to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
        "#,
    )
    .bind(&id)
    .bind(recipient_did)
    .bind(kind)
    .bind(title)
    .bind(body)
    .bind(action_url)
    .bind(email_sent)
    .bind(&meta_json)
    .bind(&willow_path)
    .bind(ts_us)
    .fetch_one(&mut tx)
    .await
    .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;

    let item = NotificationItem {
        id: row.try_get("id").unwrap_or_default(),
        recipient_did: row.try_get("recipient_did").unwrap_or_default(),
        kind: row.try_get("kind").unwrap_or_default(),
        title: row.try_get("title").unwrap_or_default(),
        body: row.try_get("body").unwrap_or_default(),
        action_url: row.try_get("action_url").unwrap_or_default(),
        is_read: row.try_get("is_read").unwrap_or(false),
        email_sent: row.try_get("email_sent").unwrap_or(false),
        meta_json: row
            .try_get("meta_json")
            .unwrap_or_else(|_| serde_json::json!({})),
        willow_namespace: row
            .try_get("willow_namespace")
            .unwrap_or_else(|_| "exonovel".to_string()),
        willow_subspace: row.try_get("willow_subspace").unwrap_or_default(),
        willow_path: row.try_get("willow_path").unwrap_or_default(),
        willow_timestamp_us: row.try_get("willow_timestamp_us").unwrap_or(0),
        created_at: row.try_get("created_at").unwrap_or_default(),
    };

    emit_live_patch(
        Some(pool),
        bus,
        format!("user:{recipient_did}"),
        "notification",
        &item.id,
        "insert",
        vec!["id".to_string(), "title".to_string(), "isRead".to_string()],
        serde_json::json!(item),
    )
    .await;

    Ok(item)
}

pub async fn api_list_notifications(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let Some(pool_handle) = state.data_service().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;
    let Some(did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };

    let mut tx = begin_tenant_tx(pool, did, "").await.map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
    })?;
    let rows = crate::platform::query(
        r#"
        SELECT
            id, recipient_did, kind, title, body, action_url, is_read, email_sent,
            COALESCE(meta_json, '{}'::jsonb) AS meta_json,
            willow_namespace, willow_subspace, willow_path, willow_timestamp_us,
            to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
        FROM notifications
        WHERE recipient_did = $1
        ORDER BY created_at DESC
        LIMIT 50
        "#,
    )
    .bind(did)
    .fetch_all(&mut tx)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;
    let _ = tx.commit().await;

    let items: Vec<NotificationItem> = rows
        .into_iter()
        .map(|row| NotificationItem {
            id: row.try_get("id").unwrap_or_default(),
            recipient_did: row.try_get("recipient_did").unwrap_or_default(),
            kind: row.try_get("kind").unwrap_or_default(),
            title: row.try_get("title").unwrap_or_default(),
            body: row.try_get("body").unwrap_or_default(),
            action_url: row.try_get("action_url").unwrap_or_default(),
            is_read: row.try_get("is_read").unwrap_or(false),
            email_sent: row.try_get("email_sent").unwrap_or(false),
            meta_json: row
                .try_get("meta_json")
                .unwrap_or_else(|_| serde_json::json!({})),
            willow_namespace: row
                .try_get("willow_namespace")
                .unwrap_or_else(|_| "exonovel".to_string()),
            willow_subspace: row.try_get("willow_subspace").unwrap_or_default(),
            willow_path: row.try_get("willow_path").unwrap_or_default(),
            willow_timestamp_us: row.try_get("willow_timestamp_us").unwrap_or(0),
            created_at: row.try_get("created_at").unwrap_or_default(),
        })
        .collect();

    let unread_count = items.iter().filter(|n| !n.is_read).count();
    Ok(Json(serde_json::json!({
        "notifications": items,
        "unreadCount": unread_count,
    })))
}

pub async fn api_mark_notification_read(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let Some(pool_handle) = state.data_service().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;
    let Some(did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };

    if let Ok(mut tx) = begin_tenant_tx(pool, did, "").await {
        if id == "all" {
            let _ = crate::platform::query("UPDATE notifications SET is_read = TRUE WHERE recipient_did = $1")
                .bind(did)
                .execute(&mut tx)
                .await;
        } else {
            let _ = crate::platform::query(
                "UPDATE notifications SET is_read = TRUE WHERE id = $1 AND recipient_did = $2",
            )
            .bind(&id)
            .bind(did)
            .execute(&mut tx)
            .await;
        }
        let _ = tx.commit().await;
    }

    emit_live_patch(
        Some(pool),
        &state.live_bus,
        format!("user:{did}"),
        "notification",
        &id,
        "update",
        vec!["isRead".to_string()],
        serde_json::json!({ "id": id, "isRead": true }),
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn api_get_notification_prefs(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let Some(pool_handle) = state.data_service().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;
    let Some(did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };
    let prefs = get_or_init_preferences(pool, did).await.map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
    })?;

    let devices_rows = match begin_tenant_tx(pool, did, "").await {
        Ok(mut tx) => {
            let rows = crate::platform::query(
                r#"
                SELECT device_id, platform, transport, endpoint_or_token, device_label,
                       to_char(last_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_seen_at,
                       to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
                FROM notification_devices
                WHERE did_peer = $1
                ORDER BY last_seen_at DESC
                "#,
            )
            .bind(did)
            .fetch_all(&mut tx)
            .await
            .unwrap_or_default();
            let _ = tx.commit().await;
            rows
        }
        Err(_) => Vec::new(),
    };

    let devices: Vec<NotificationDevice> = devices_rows
        .into_iter()
        .map(|r| NotificationDevice {
            device_id: r.try_get("device_id").unwrap_or_default(),
            platform: r.try_get("platform").unwrap_or_default(),
            transport: r.try_get("transport").unwrap_or_default(),
            endpoint_or_token: r.try_get("endpoint_or_token").unwrap_or_default(),
            device_label: r.try_get("device_label").unwrap_or_default(),
            last_seen_at: r.try_get("last_seen_at").unwrap_or_default(),
            created_at: r.try_get("created_at").unwrap_or_default(),
        })
        .collect();

    let email_configured = std::env::var("BREVO_API_KEY")
        .map(|v| !v.trim().is_empty())
        .unwrap_or(false);

    Ok(Json(serde_json::json!({
        "preferences": prefs,
        "devices": devices,
        "emailConfigured": email_configured,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateNotificationPrefsBody {
    pub in_app_enabled: Option<bool>,
    pub web_push_enabled: Option<bool>,
    pub native_push_enabled: Option<bool>,
    pub email_enabled: Option<bool>,
    pub email_digest_mode: Option<String>,
    pub notify_author_earnings: Option<bool>,
    pub notify_reader_purchases: Option<bool>,
    pub notify_group_invites: Option<bool>,
    pub notify_referral_signups: Option<bool>,
    pub notify_moderator_comments: Option<bool>,
    pub notify_collaborator_comments: Option<bool>,
    pub notify_mentions_and_forks: Option<bool>,
    pub notify_security_signins: Option<bool>,
    pub notify_maturity_releases: Option<bool>,
    pub notify_maturity_unblocked: Option<bool>,
}

pub async fn api_update_notification_prefs(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<UpdateNotificationPrefsBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let Some(pool_handle) = state.data_service().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;
    let Some(did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };
    let _ = get_or_init_preferences(pool, did).await;
    if let Some(m) = &body.email_digest_mode {
        if !["instant", "daily", "off"].contains(&m.as_str()) {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": "Digest mode must be instant, daily, or off." })),
            ));
        }
    }

    let mut tx = begin_tenant_tx(pool, did, "").await.map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
    })?;
    crate::platform::query(
        r#"
        UPDATE notification_preferences
        SET in_app_enabled = COALESCE($2, in_app_enabled),
            web_push_enabled = COALESCE($3, web_push_enabled),
            native_push_enabled = COALESCE($4, native_push_enabled),
            email_enabled = COALESCE($5, email_enabled),
            email_digest_mode = COALESCE($6, email_digest_mode),
            notify_author_earnings = COALESCE($7, notify_author_earnings),
            notify_reader_purchases = COALESCE($8, notify_reader_purchases),
            notify_group_invites = COALESCE($9, notify_group_invites),
            notify_referral_signups = COALESCE($10, notify_referral_signups),
            notify_moderator_comments = COALESCE($11, notify_moderator_comments),
            notify_collaborator_comments = COALESCE($12, notify_collaborator_comments),
            notify_mentions_and_forks = COALESCE($13, notify_mentions_and_forks),
            notify_security_signins = COALESCE($14, notify_security_signins),
            notify_maturity_releases = COALESCE($15, notify_maturity_releases),
            notify_maturity_unblocked = COALESCE($16, notify_maturity_unblocked),
            updated_at = NOW()
        WHERE did_peer = $1
        "#,
    )
    .bind(did)
    .bind(body.in_app_enabled)
    .bind(body.web_push_enabled)
    .bind(body.native_push_enabled)
    .bind(body.email_enabled)
    .bind(body.email_digest_mode.as_deref())
    .bind(body.notify_author_earnings)
    .bind(body.notify_reader_purchases)
    .bind(body.notify_group_invites)
    .bind(body.notify_referral_signups)
    .bind(body.notify_moderator_comments)
    .bind(body.notify_collaborator_comments)
    .bind(body.notify_mentions_and_forks)
    .bind(body.notify_security_signins)
    .bind(body.notify_maturity_releases)
    .bind(body.notify_maturity_unblocked)
    .execute(&mut tx)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;
    let _ = tx.commit().await;

    let updated = get_or_init_preferences(pool, did).await.map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
    })?;

    emit_live_patch(
        Some(pool),
        &state.live_bus,
        format!("user:{did}"),
        "notification_prefs",
        did,
        "update",
        vec!["preferences".to_string()],
        serde_json::json!(updated),
    )
    .await;

    Ok(Json(serde_json::json!({ "preferences": updated })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisterDeviceBody {
    pub platform: String,
    pub transport: String,
    pub endpoint_or_token: String,
    pub p256dh: Option<String>,
    pub auth_secret: Option<String>,
    pub device_label: Option<String>,
}

pub async fn api_register_notification_device(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<RegisterDeviceBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let Some(pool_handle) = state.data_service().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;
    let Some(did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };

    if !["web", "linux", "macos", "windows", "android", "ios"].contains(&body.platform.as_str()) {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Unsupported platform." })),
        ));
    }
    if !["web_push", "unifiedpush", "fcm", "apns", "wns"].contains(&body.transport.as_str()) {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Unsupported push transport." })),
        ));
    }
    if body.endpoint_or_token.trim().is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Device token or endpoint URL required." })),
        ));
    }

    let device_id = format!("dev_{}", now_timestamp_us());
    let mut tx = begin_tenant_tx(pool, did, "").await.map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
    })?;
    crate::platform::query(
        r#"
        INSERT INTO notification_devices (
            device_id, did_peer, platform, transport, endpoint_or_token, p256dh, auth_secret, device_label
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        "#,
    )
    .bind(&device_id)
    .bind(did)
    .bind(&body.platform)
    .bind(&body.transport)
    .bind(body.endpoint_or_token.trim())
    .bind(body.p256dh.as_deref().unwrap_or(""))
    .bind(body.auth_secret.as_deref().unwrap_or(""))
    .bind(body.device_label.as_deref().unwrap_or("Registered Device"))
    .execute(&mut tx)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;
    let _ = tx.commit().await;

    emit_live_patch(
        Some(pool),
        &state.live_bus,
        format!("user:{did}"),
        "notification_device",
        &device_id,
        "insert",
        vec!["platform".to_string(), "transport".to_string()],
        serde_json::json!({
            "deviceId": device_id,
            "platform": body.platform,
            "transport": body.transport,
            "deviceLabel": body.device_label.unwrap_or_else(|| "Registered Device".to_string()),
        }),
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true, "deviceId": device_id })))
}

pub async fn api_test_notification(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let Some(pool_handle) = state.data_service().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;
    let Some(did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };

    let item = dispatch_notification(
        pool,
        &state.live_bus,
        did,
        "security_signin",
        "ExoNovel Live Notification Test",
        "Real-time live stream delivery and transactional email routing verified.",
        "/",
    )
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
    })?;

    Ok(Json(serde_json::json!({ "notification": item })))
}

// =========================================================================
// Billing, Wallets, Paywalls, Reader Purchases & Personal Sync Subscription
// Strict architectural rule (ADR 004 / 008): Owned exclusively by Profile page
// =========================================================================

pub async fn api_list_billing(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let Some(pool_handle) = state.data_service().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;
    let Some(did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };

    let mut tx = begin_tenant_tx(pool, did, "").await.map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
    })?;
    let rows = crate::platform::query(
        r#"
        SELECT id, kind, currency, amount_cents, billing_cycle, status, counterparty_did,
               note, willow_path, willow_timestamp_us,
               to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
        FROM billing_ledger
        WHERE owner_did = $1
        ORDER BY created_at DESC
        LIMIT 100
        "#,
    )
    .bind(did)
    .fetch_all(&mut tx)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;
    let _ = tx.commit().await;

    let items: Vec<BillingLedgerItem> = rows
        .into_iter()
        .map(|r| BillingLedgerItem {
            id: r.try_get("id").unwrap_or_default(),
            kind: r.try_get("kind").unwrap_or_default(),
            currency: r.try_get("currency").unwrap_or_else(|_| "USD".to_string()),
            amount_cents: r.try_get("amount_cents").unwrap_or(0),
            billing_cycle: r
                .try_get("billing_cycle")
                .unwrap_or_else(|_| "one-time".to_string()),
            status: r.try_get("status").unwrap_or_else(|_| "active".to_string()),
            counterparty_did: r.try_get("counterparty_did").unwrap_or_default(),
            note: r.try_get("note").unwrap_or_default(),
            willow_path: r.try_get("willow_path").unwrap_or_default(),
            willow_timestamp_us: r.try_get("willow_timestamp_us").unwrap_or(0),
            created_at: r.try_get("created_at").unwrap_or_default(),
        })
        .collect();

    Ok(Json(serde_json::json!({
        "entries": items,
        "exonovelSyncPeerDid": "did:peer:0zExoNovelRelaySyncService",
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivateSyncPlanBody {
    pub plan_tier: String,
    pub currency: String,
    pub local_amount_cents: Option<i64>,
    pub payment_rail: String,
}

pub async fn api_activate_sync_plan(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<ActivateSyncPlanBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let Some(pool_handle) = state.data_service().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;
    let Some(did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };

    let (cycle, default_usd_cents, willow_enabled) = match body.plan_tier.as_str() {
        "sync-monthly" => ("monthly", 900_i64, true),
        "sync-annual" => ("annual", 9000_i64, true),
        "free" => ("free", 0_i64, false),
        _ => {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": "Plan tier must be free, sync-monthly, or sync-annual." })),
            ))
        }
    };

    let amount_cents = body.local_amount_cents.unwrap_or(default_usd_cents);
    let currency = body.currency.trim().to_uppercase();
    let currency = if currency.is_empty() {
        "USD".to_string()
    } else {
        currency.chars().take(8).collect()
    };

    let ts_us = now_timestamp_us();
    let mut tx = begin_tenant_tx(pool, did, "").await.map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
    })?;
    crate::platform::query(
        r#"
        UPDATE user_profiles
        SET sync_plan_tier = $2,
            willow_sync_enabled = $3,
            willow_timestamp_us = $4,
            updated_at = NOW()
        WHERE did_peer = $1
        "#,
    )
    .bind(did)
    .bind(&body.plan_tier)
    .bind(willow_enabled)
    .bind(ts_us)
    .execute(&mut tx)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    let entry_id = format!("bil_{ts_us}");
    let note = format!(
        "ExoNovel Personal Web-Device Sync ({}) via {}",
        body.plan_tier,
        body.payment_rail.trim()
    );
    let willow_path = format!("/billing/{entry_id}");
    crate::platform::query(
        r#"
        INSERT INTO billing_ledger (
            id, owner_did, kind, currency, amount_cents, billing_cycle, status,
            counterparty_did, note, willow_namespace, willow_subspace, willow_path, willow_timestamp_us
        )
        VALUES ($1, $2, 'sync_subscription', $3, $4, $5, 'active', 'did:peer:0zExoNovelRelaySyncService', $6, 'exonovel', $2, $7, $8)
        "#,
    )
    .bind(&entry_id)
    .bind(did)
    .bind(&currency)
    .bind(amount_cents)
    .bind(cycle)
    .bind(&note)
    .bind(&willow_path)
    .bind(ts_us)
    .execute(&mut tx)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;
    tx.commit().await.map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;
    state.auth_cache.invalidate_did(did).await;

    emit_live_patch(
        Some(pool),
        &state.live_bus,
        format!("user:{did}"),
        "billing",
        &entry_id,
        "insert",
        vec!["planTier".to_string(), "willowSyncEnabled".to_string()],
        serde_json::json!({
            "id": entry_id,
            "syncPlanTier": body.plan_tier,
            "willowSyncEnabled": willow_enabled,
        }),
    )
    .await;

    let _ = dispatch_notification(
        pool,
        &state.live_bus,
        did,
        "author_earnings",
        "ExoNovel Sync Subscription Updated",
        &format!(
            "Personal Sync plan '{}' recorded ({} {:.2}). Active under Profile -> Plans.",
            body.plan_tier,
            currency,
            amount_cents as f64 / 100.0
        ),
        "/?tab=profile",
    )
    .await;

    Ok(Json(serde_json::json!({
        "ok": true,
        "syncPlanTier": body.plan_tier,
        "willowSyncEnabled": willow_enabled,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_branded_email_escapes_html_and_builds_absolute_urls() {
        let (html, text) = build_branded_email(&BrandedEmailOpts {
            category_eyebrow: "Collaboration Invite <Test>",
            heading: "Write <script>alert(1)</script> together",
            body: "Tamir invited you to \"Draft & Notes\".",
            quote_note: Some("Read <b>chapter 1</b> before edits"),
            cta_label: "Accept Invitation",
            action_url: "/?accept_scratchpad=pad-123",
        });

        assert!(!html.contains("<script>"));
        assert!(!html.contains("<b>chapter 1</b>"));
        assert!(html.contains("&lt;script&gt;alert(1)&lt;/script&gt;"));
        assert!(html.contains("&lt;b&gt;chapter 1&lt;/b&gt;"));
        assert!(html.contains("https://exonovel.exosystems.net/exonovel-logo.png"));
        assert!(html.contains("https://exonovel.exosystems.net/?accept_scratchpad=pad-123"));
        assert!(html.contains(
            "https://exonovel.exosystems.net/?tab=preferences&amp;section=notification-channels"
        ));
        assert!(text.contains("https://exonovel.exosystems.net/?accept_scratchpad=pad-123"));
        assert!(text.contains(
            "https://exonovel.exosystems.net/?tab=preferences&section=notification-channels"
        ));
    }
}

