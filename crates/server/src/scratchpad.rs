use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    time::Duration,
};

use axum::{
    body::Bytes,
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Path, Query, State,
    },
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use futures_util::{sink::SinkExt, stream::StreamExt};
use loro::{ExportMode, LoroDoc};
use serde::{Deserialize, Serialize};
use crate::platform::{ExoDataPool, ExoError};
use tokio::sync::{broadcast, RwLock};

use crate::{
    auth::{verify_same_origin, AuthUser},
    db::{
        add_member_to_group, begin_tenant_tx, ensure_system_groups_for_user, now_timestamp_us,
        random_token,
    },
    live::{emit_live_patch, LiveBus},
    notify::{dispatch_notification_full, dispatch_notification_with_meta, get_or_init_preferences},
    AppState,
};

#[derive(Clone, Debug)]
pub enum PresenceWireMsg {
    Binary { sender_conn: u64, bytes: Vec<u8> },
    Text { sender_conn: u64, json: String },
}

#[derive(Clone, Default)]
pub struct ScratchpadPresenceHub {
    rooms: Arc<RwLock<HashMap<String, broadcast::Sender<PresenceWireMsg>>>>,
    conn_seq: Arc<AtomicU64>,
}

impl ScratchpadPresenceHub {
    pub fn new() -> Self {
        Self {
            rooms: Arc::new(RwLock::new(HashMap::new())),
            conn_seq: Arc::new(AtomicU64::new(1)),
        }
    }

    pub fn next_conn_id(&self) -> u64 {
        self.conn_seq.fetch_add(1, Ordering::Relaxed)
    }

    pub async fn get_or_create_room(&self, scratchpad_id: &str) -> broadcast::Sender<PresenceWireMsg> {
        let mut guard = self.rooms.write().await;
        if let Some(tx) = guard.get(scratchpad_id) {
            return tx.clone();
        }
        let (tx, _) = broadcast::channel(256);
        guard.insert(scratchpad_id.to_string(), tx.clone());
        tx
    }

    pub async fn maybe_prune_room(&self, scratchpad_id: &str) {
        let mut guard = self.rooms.write().await;
        if let Some(tx) = guard.get(scratchpad_id) {
            if tx.receiver_count() == 0 {
                guard.remove(scratchpad_id);
            }
        }
    }
}

pub fn check_expected_did(caller_did: &str, expected: Option<&str>) -> Result<(), &'static str> {
    if let Some(exp) = expected.map(str::trim).filter(|s| !s.is_empty()) {
        if exp != caller_did {
            return Err("Active account changed before save completed; reload active workspace.");
        }
    }
    Ok(())
}

#[derive(Clone, Debug, Serialize, Deserialize)]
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

#[derive(Clone, Debug, Serialize, Deserialize)]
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

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScratchpadReaderView {
    pub did_peer: String,
    pub display_name: String,
    pub handle: String,
    pub avatar_thumb_url: String,
    pub status: String,
    pub note: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CollaboratorCandidate {
    pub did_peer: String,
    pub display_name: String,
    pub handle: String,
    pub avatar_thumb_url: String,
    pub in_collaborators: bool,
    pub scratchpad_status: String,
}

fn default_true() -> bool {
    true
}

#[derive(Clone, Debug, Serialize, Deserialize)]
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

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScratchpadWorkspaceResponse {
    pub scratchpads: Vec<ScratchpadSummary>,
    pub active: ScratchpadStateView,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkCollaboratorView {
    pub did_peer: String,
    pub display_name: String,
    pub avatar_thumb_url: String,
    pub role: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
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

pub async fn ensure_scratchpad_schema(pool: &ExoDataPool) -> Result<(), ExoError> {
    crate::platform::query(
        r#"
        CREATE TABLE IF NOT EXISTS scratchpads (
            scratchpad_id TEXT PRIMARY KEY,
            owner_did TEXT NOT NULL REFERENCES user_identities(did_peer) ON DELETE CASCADE,
            owner_persona_did TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL DEFAULT '',
            body TEXT NOT NULL DEFAULT '',
            input_locale TEXT NOT NULL DEFAULT 'en',
            loro_snapshot BYTEA NOT NULL DEFAULT '\x'::bytea,
            promoted_work_id TEXT,
            promoted_work_title TEXT,
            willow_namespace TEXT NOT NULL DEFAULT 'exonovel',
            willow_subspace TEXT NOT NULL DEFAULT '',
            willow_path TEXT NOT NULL DEFAULT '',
            willow_timestamp_us BIGINT NOT NULL DEFAULT 0,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        "#,
    )
    .execute(pool)
    .await?;

    crate::platform::query(
        "CREATE INDEX IF NOT EXISTS idx_scratchpads_owner ON scratchpads(owner_did, updated_at DESC);",
    )
    .execute(pool)
    .await?;

    crate::platform::query(
        r#"
        CREATE TABLE IF NOT EXISTS scratchpad_collaborators (
            scratchpad_id TEXT NOT NULL REFERENCES scratchpads(scratchpad_id) ON DELETE CASCADE,
            collaborator_did TEXT NOT NULL REFERENCES user_identities(did_peer) ON DELETE CASCADE,
            collaborator_persona_did TEXT NOT NULL DEFAULT '',
            role TEXT NOT NULL DEFAULT 'collaborator',
            status TEXT NOT NULL DEFAULT 'invited',
            invite_note TEXT NOT NULL DEFAULT '',
            invited_by_did TEXT NOT NULL DEFAULT '',
            notification_id TEXT NOT NULL DEFAULT '',
            willow_namespace TEXT NOT NULL DEFAULT 'exonovel',
            willow_subspace TEXT NOT NULL DEFAULT '',
            willow_path TEXT NOT NULL DEFAULT '',
            willow_timestamp_us BIGINT NOT NULL DEFAULT 0,
            invited_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            accepted_at TIMESTAMPTZ,
            PRIMARY KEY (scratchpad_id, collaborator_did)
        );
        "#,
    )
    .execute(pool)
    .await?;

    crate::platform::query(
        "ALTER TABLE scratchpad_collaborators ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'collaborator';",
    )
    .execute(pool)
    .await?;

    crate::platform::query(
        "CREATE INDEX IF NOT EXISTS idx_scratchpad_collabs_member ON scratchpad_collaborators(collaborator_did, status);",
    )
    .execute(pool)
    .await?;

    crate::platform::query(
        r#"
        CREATE TABLE IF NOT EXISTS scratchpad_updates (
            seq BIGSERIAL PRIMARY KEY,
            scratchpad_id TEXT NOT NULL REFERENCES scratchpads(scratchpad_id) ON DELETE CASCADE,
            author_did TEXT NOT NULL DEFAULT '',
            author_persona_did TEXT NOT NULL DEFAULT '',
            loro_update BYTEA NOT NULL,
            willow_timestamp_us BIGINT NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        "#,
    )
    .execute(pool)
    .await?;

    crate::platform::query(
        "ALTER TABLE scratchpad_updates ADD COLUMN IF NOT EXISTS author_persona_did TEXT NOT NULL DEFAULT '';",
    )
    .execute(pool)
    .await?;

    crate::platform::query(
        "CREATE INDEX IF NOT EXISTS idx_scratchpad_updates_pad ON scratchpad_updates(scratchpad_id, seq DESC);",
    )
    .execute(pool)
    .await?;

    crate::platform::query(
        r#"
        CREATE TABLE IF NOT EXISTS works (
            work_id TEXT PRIMARY KEY,
            owner_did TEXT NOT NULL REFERENCES user_identities(did_peer) ON DELETE CASCADE,
            source_scratchpad_id TEXT,
            title TEXT NOT NULL,
            format TEXT NOT NULL DEFAULT 'novel',
            body TEXT NOT NULL DEFAULT '',
            loro_snapshot BYTEA NOT NULL DEFAULT '\x'::bytea,
            willow_namespace TEXT NOT NULL DEFAULT 'exonovel',
            willow_subspace TEXT NOT NULL DEFAULT '',
            willow_path TEXT NOT NULL DEFAULT '',
            willow_timestamp_us BIGINT NOT NULL DEFAULT 0,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        "#,
    )
    .execute(pool)
    .await?;

    crate::platform::query(
        "CREATE INDEX IF NOT EXISTS idx_works_owner ON works(owner_did, updated_at DESC);",
    )
    .execute(pool)
    .await?;

    crate::platform::query(
        r#"
        CREATE TABLE IF NOT EXISTS work_collaborators (
            work_id TEXT NOT NULL REFERENCES works(work_id) ON DELETE CASCADE,
            collaborator_did TEXT NOT NULL REFERENCES user_identities(did_peer) ON DELETE CASCADE,
            role TEXT NOT NULL DEFAULT 'co-writer',
            willow_namespace TEXT NOT NULL DEFAULT 'exonovel',
            willow_subspace TEXT NOT NULL DEFAULT '',
            willow_path TEXT NOT NULL DEFAULT '',
            willow_timestamp_us BIGINT NOT NULL DEFAULT 0,
            joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (work_id, collaborator_did)
        );
        "#,
    )
    .execute(pool)
    .await?;

    Ok(())
}

fn empty_loro_snapshot() -> Vec<u8> {
    let doc = LoroDoc::new();
    let _ = doc.get_text("title");
    let _ = doc.get_text("body");
    doc.commit();
    doc.export(ExportMode::Snapshot).unwrap_or_default()
}

fn doc_from_snapshot(bytes: &[u8]) -> LoroDoc {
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

async fn ensure_personal_scratchpad(
    pool: &ExoDataPool,
    owner_did: &str,
    persona_did: &str,
) -> Result<String, String> {
    let mut tx = begin_tenant_tx(pool, owner_did, persona_did)
        .await
        .map_err(|e| e.to_string())?;
    if let Some(existing) = crate::platform::query_scalar::<String>(
        "SELECT scratchpad_id FROM scratchpads WHERE owner_did = $1 ORDER BY updated_at DESC, created_at ASC LIMIT 1",
    )
    .bind(owner_did)
    .fetch_optional(&mut tx)
    .await
    .map_err(|e| e.to_string())?
    {
        tx.commit().await.map_err(|e| e.to_string())?;
        return Ok(existing);
    }

    let pad_id = random_token("pad", 12);
    let ts_us = now_timestamp_us();
    let willow_path = format!("/scratchpads/{pad_id}");
    let snapshot = empty_loro_snapshot();
    let clean_persona = if persona_did.trim().is_empty() {
        owner_did
    } else {
        persona_did.trim()
    };
    let default_locale: String = crate::platform::query_scalar(
        "SELECT COALESCE(NULLIF(default_input_locale, ''), 'en') FROM user_profiles WHERE did_peer = $1 LIMIT 1",
    )
    .bind(owner_did)
    .fetch_optional(&mut tx)
    .await
    .ok()
    .flatten()
    .unwrap_or_else(|| "en".to_string());

    crate::platform::query(
        r#"
        INSERT INTO scratchpads (
            scratchpad_id, owner_did, owner_persona_did, title, body, input_locale,
            loro_snapshot, willow_namespace, willow_subspace, willow_path, willow_timestamp_us
        )
        VALUES ($1, $2, $3, '', '', $4, $5, 'exonovel', $2, $6, $7)
        "#,
    )
    .bind(&pad_id)
    .bind(owner_did)
    .bind(clean_persona)
    .bind(&default_locale)
    .bind(&snapshot)
    .bind(&willow_path)
    .bind(ts_us)
    .execute(&mut tx)
    .await
    .map_err(|e| e.to_string())?;

    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(pad_id)
}

async fn user_can_read_or_edit_scratchpad(
    pool: &ExoDataPool,
    scratchpad_id: &str,
    caller_did: &str,
) -> Result<(bool, bool, String), String> {
    let mut tx = begin_tenant_tx(pool, caller_did, "")
        .await
        .map_err(|e| e.to_string())?;
    let row = crate::platform::query(
        r#"
        SELECT
            s.owner_did,
            sc.status AS member_status,
            COALESCE(sc.role, 'collaborator') AS member_role
        FROM scratchpads s
        LEFT JOIN scratchpad_collaborators sc
            ON sc.scratchpad_id = s.scratchpad_id AND sc.collaborator_did = $2
        WHERE s.scratchpad_id = $1
        LIMIT 1
        "#,
    )
    .bind(scratchpad_id)
    .bind(caller_did)
    .fetch_optional(&mut tx)
    .await
    .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;

    let Some(r) = row else {
        return Err("Scratchpad not found.".to_string());
    };
    let owner_did: String = r.try_get("owner_did").unwrap_or_default();
    let member_status: Option<String> = r.try_get("member_status").unwrap_or(None);
    let member_role: String = r
        .try_get("member_role")
        .unwrap_or_else(|_| "collaborator".to_string());
    if owner_did == caller_did {
        return Ok((true, true, owner_did));
    }
    if member_status.as_deref() == Some("active") {
        let can_edit = member_role != "reader";
        return Ok((true, can_edit, owner_did));
    }
    Ok((false, false, owner_did))
}

async fn active_recipient_dids_for_scratchpad(
    pool: &ExoDataPool,
    caller_did: &str,
    scratchpad_id: &str,
) -> Vec<String> {
    let mut targets: Vec<String> = Vec::new();
    let Ok(mut tx) = begin_tenant_tx(pool, caller_did, "").await else {
        return targets;
    };
    if let Ok(Some(owner)) = crate::platform::query_scalar::<String>(
        "SELECT owner_did FROM scratchpads WHERE scratchpad_id = $1 LIMIT 1",
    )
    .bind(scratchpad_id)
    .fetch_optional(&mut tx)
    .await
    {
        targets.push(owner);
    }
    if let Ok(rows) = crate::platform::query_scalar::<String>(
        "SELECT collaborator_did FROM scratchpad_collaborators WHERE scratchpad_id = $1 AND status = 'active'",
    )
    .bind(scratchpad_id)
    .fetch_all(&mut tx)
    .await
    {
        for d in rows {
            if !targets.iter().any(|x| x == &d) {
                targets.push(d);
            }
        }
    }
    let _ = tx.commit().await;
    targets
}

async fn emit_scratchpad_live_patch(
    pool: &ExoDataPool,
    bus: &LiveBus,
    caller_did: &str,
    scratchpad_id: &str,
    action: &str,
    payload: serde_json::Value,
) {
    let recipients = active_recipient_dids_for_scratchpad(pool, caller_did, scratchpad_id).await;
    for target_did in recipients {
        emit_live_patch(
            Some(pool),
            bus,
            format!("user:{target_did}"),
            "scratchpad",
            scratchpad_id,
            action,
            vec!["scratchpad".to_string()],
            payload.clone(),
        )
        .await;
    }
}

async fn list_scratchpads_for_user(
    pool: &ExoDataPool,
    caller_did: &str,
) -> Result<Vec<ScratchpadSummary>, String> {
    let mut tx = begin_tenant_tx(pool, caller_did, "")
        .await
        .map_err(|e| e.to_string())?;
    let rows = crate::platform::query(
        r#"
        SELECT
            s.scratchpad_id,
            s.owner_did,
            COALESCE(NULLIF(wd.display_name, ''), s.owner_did) AS owner_name,
            s.title,
            (s.owner_did = $1) AS is_owner,
            CASE
                WHEN s.owner_did = $1 THEN 'owner'
                WHEN sc.status = 'active' AND COALESCE(sc.role, 'collaborator') = 'reader' THEN 'reader'
                WHEN sc.status = 'active' THEN 'collaborator'
                ELSE COALESCE(sc.status, 'invited')
            END AS my_status,
            to_char(s.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
        FROM scratchpads s
        LEFT JOIN scratchpad_collaborators sc
            ON sc.scratchpad_id = s.scratchpad_id AND sc.collaborator_did = $1
        LEFT JOIN LATERAL exo_writer_display(s.owner_did, s.owner_persona_did) wd ON TRUE
        WHERE s.owner_did = $1 OR sc.status = 'active'
        ORDER BY
            CASE WHEN sc.status = 'active' AND s.owner_did <> $1 THEN 0 ELSE 1 END,
            s.updated_at DESC
        "#,
    )
    .bind(caller_did)
    .fetch_all(&mut tx)
    .await
    .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;

    Ok(rows
        .into_iter()
        .map(|r| ScratchpadSummary {
            scratchpad_id: r.try_get("scratchpad_id").unwrap_or_default(),
            owner_did: r.try_get("owner_did").unwrap_or_default(),
            owner_name: r.try_get("owner_name").unwrap_or_default(),
            title: r.try_get("title").unwrap_or_default(),
            is_owner: r.try_get("is_owner").unwrap_or(false),
            my_status: r.try_get("my_status").unwrap_or_else(|_| "owner".to_string()),
            updated_at: r.try_get("updated_at").unwrap_or_default(),
        })
        .collect())
}

async fn load_scratchpad_state(
    pool: &ExoDataPool,
    scratchpad_id: &str,
    caller_did: &str,
) -> Result<ScratchpadStateView, String> {
    let (collab_gid, _) = ensure_system_groups_for_user(pool, caller_did, caller_did).await?;
    let mut tx = begin_tenant_tx(pool, caller_did, "")
        .await
        .map_err(|e| e.to_string())?;

    let row = crate::platform::query(
        r#"
        SELECT
            s.scratchpad_id, s.owner_did, s.owner_persona_did, s.title, s.body,
            s.input_locale, s.loro_snapshot, s.promoted_work_id, s.promoted_work_title,
            to_char(s.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
        FROM scratchpads s
        WHERE s.scratchpad_id = $1
        LIMIT 1
        "#,
    )
    .bind(scratchpad_id)
    .fetch_optional(&mut tx)
    .await
    .map_err(|e| e.to_string())?
    .ok_or_else(|| "Scratchpad not found.".to_string())?;

    let owner_did: String = row.try_get("owner_did").unwrap_or_default();
    let owner_persona_did: String = row.try_get("owner_persona_did").unwrap_or_default();
    let raw_snapshot: Vec<u8> = row.try_get("loro_snapshot").unwrap_or_default();
    let doc = doc_from_snapshot(&raw_snapshot);
    let snapshot_bytes = doc.export(ExportMode::Snapshot).unwrap_or(raw_snapshot);
    let doc_title = doc.get_text("title").to_string();
    let doc_body = doc.get_text("body").to_string();

    let title = if doc_title.is_empty() {
        row.try_get::<String, _>("title").unwrap_or_default()
    } else {
        doc_title
    };
    let body = if doc_body.is_empty() {
        row.try_get::<String, _>("body").unwrap_or_default()
    } else {
        doc_body
    };

    let owner_profile = crate::platform::query(
        "SELECT display_name, handle, avatar_thumb_url FROM exo_writer_display($1, $2)",
    )
    .bind(&owner_did)
    .bind(if owner_persona_did.is_empty() {
        &owner_did
    } else {
        &owner_persona_did
    })
    .fetch_optional(&mut tx)
    .await
    .ok()
    .flatten();

    let mut collaborators = Vec::new();
    let mut readers = Vec::new();
    if let Some(op) = owner_profile {
        collaborators.push(ScratchpadCollaboratorView {
            did_peer: owner_did.clone(),
            persona_did: owner_persona_did.clone(),
            display_name: op.try_get("display_name").unwrap_or_default(),
            handle: op.try_get("handle").unwrap_or_default(),
            avatar_thumb_url: op.try_get("avatar_thumb_url").unwrap_or_default(),
            status: "owner".to_string(),
            note: String::new(),
        });
    }

    let collab_rows = crate::platform::query(
        r#"
        SELECT
            sc.collaborator_did,
            sc.collaborator_persona_did,
            COALESCE(NULLIF(wd.display_name, ''), sc.collaborator_did) AS display_name,
            COALESCE(wd.handle, '') AS handle,
            COALESCE(wd.avatar_thumb_url, '') AS avatar_thumb_url,
            COALESCE(sc.role, 'collaborator') AS role,
            sc.status,
            sc.invite_note
        FROM scratchpad_collaborators sc
        LEFT JOIN LATERAL exo_writer_display(sc.collaborator_did, sc.collaborator_persona_did) wd ON TRUE
        WHERE sc.scratchpad_id = $1 AND sc.collaborator_did <> $2
        ORDER BY CASE WHEN sc.status = 'active' THEN 0 ELSE 1 END, sc.invited_at ASC
        "#,
    )
    .bind(scratchpad_id)
    .bind(&owner_did)
    .fetch_all(&mut tx)
    .await
    .map_err(|e| e.to_string())?;

    let mut caller_role = if owner_did == caller_did {
        "owner".to_string()
    } else {
        "invited".to_string()
    };
    let mut caller_can_edit = owner_did == caller_did;

    for r in collab_rows {
        let collab_did: String = r.try_get("collaborator_did").unwrap_or_default();
        let role: String = r
            .try_get("role")
            .unwrap_or_else(|_| "collaborator".to_string());
        let status: String = r.try_get("status").unwrap_or_else(|_| "invited".to_string());
        if collab_did == caller_did && owner_did != caller_did {
            if status == "active" {
                if role == "reader" {
                    caller_role = "reader".to_string();
                    caller_can_edit = false;
                } else {
                    caller_role = "collaborator".to_string();
                    caller_can_edit = true;
                }
            } else {
                caller_role = status.clone();
                caller_can_edit = false;
            }
        }
        if role == "reader" {
            readers.push(ScratchpadReaderView {
                did_peer: collab_did,
                display_name: r.try_get("display_name").unwrap_or_default(),
                handle: r.try_get("handle").unwrap_or_default(),
                avatar_thumb_url: r.try_get("avatar_thumb_url").unwrap_or_default(),
                status,
                note: r.try_get("invite_note").unwrap_or_default(),
            });
        } else {
            collaborators.push(ScratchpadCollaboratorView {
                did_peer: collab_did,
                persona_did: r.try_get("collaborator_persona_did").unwrap_or_default(),
                display_name: r.try_get("display_name").unwrap_or_default(),
                handle: r.try_get("handle").unwrap_or_default(),
                avatar_thumb_url: r.try_get("avatar_thumb_url").unwrap_or_default(),
                status,
                note: r.try_get("invite_note").unwrap_or_default(),
            });
        }
    }

    let candidate_rows = crate::platform::query(
        "SELECT did_peer, display_name, handle, avatar_thumb_url, in_collaborators, scratchpad_status FROM exo_list_scratchpad_candidates($1, $2, $3, $4)",
    )
    .bind(&collab_gid)
    .bind(scratchpad_id)
    .bind(caller_did)
    .bind(&owner_did)
    .fetch_all(&mut tx)
    .await
    .map_err(|e| e.to_string())?;

    tx.commit().await.map_err(|e| e.to_string())?;

    let candidates = candidate_rows
        .into_iter()
        .map(|r| CollaboratorCandidate {
            did_peer: r.try_get("did_peer").unwrap_or_default(),
            display_name: r.try_get("display_name").unwrap_or_default(),
            handle: r.try_get("handle").unwrap_or_default(),
            avatar_thumb_url: r.try_get("avatar_thumb_url").unwrap_or_default(),
            in_collaborators: r.try_get("in_collaborators").unwrap_or(false),
            scratchpad_status: r.try_get("scratchpad_status").unwrap_or_default(),
        })
        .collect();

    Ok(ScratchpadStateView {
        scratchpad_id: row.try_get("scratchpad_id").unwrap_or_default(),
        owner_did: owner_did.clone(),
        is_owner: owner_did == caller_did,
        can_edit: caller_can_edit,
        my_role: caller_role,
        title,
        body,
        input_locale: row
            .try_get("input_locale")
            .unwrap_or_else(|_| "en".to_string()),
        snapshot_b64: B64.encode(&snapshot_bytes),
        promoted_work_id: row.try_get("promoted_work_id").unwrap_or(None),
        promoted_work_title: row.try_get("promoted_work_title").unwrap_or(None),
        collaborators,
        readers,
        candidates,
        updated_at: row.try_get("updated_at").unwrap_or_default(),
    })
}

async fn build_workspace_response(
    pool: &ExoDataPool,
    caller_did: &str,
    caller_persona_did: &str,
    requested_id: Option<&str>,
) -> Result<ScratchpadWorkspaceResponse, String> {
    let personal_id = ensure_personal_scratchpad(pool, caller_did, caller_persona_did).await?;
    let summaries = list_scratchpads_for_user(pool, caller_did).await?;

    let target_id = if let Some(req) = requested_id.map(str::trim).filter(|s| !s.is_empty()) {
        if summaries.iter().any(|s| s.scratchpad_id == req) {
            req.to_string()
        } else {
            summaries
                .first()
                .map(|s| s.scratchpad_id.clone())
                .unwrap_or(personal_id)
        }
    } else {
        summaries
            .first()
            .map(|s| s.scratchpad_id.clone())
            .unwrap_or(personal_id)
    };

    let active = load_scratchpad_state(pool, &target_id, caller_did).await?;
    Ok(ScratchpadWorkspaceResponse {
        scratchpads: summaries,
        active,
    })
}

#[derive(Deserialize)]
pub struct ScratchpadQuery {
    #[serde(default)]
    pub id: Option<String>,
}

pub async fn api_get_scratchpad(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Query(query): Query<ScratchpadQuery>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let Some(pool_handle) = state.data_service().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;
    let Some(caller_did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };
    let caller_persona = user
        .active_persona
        .as_ref()
        .map(|p| p.persona_did.as_str())
        .unwrap_or(caller_did);

    let resp = build_workspace_response(pool, caller_did, caller_persona, query.id.as_deref())
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e })),
            )
        })?;
    Ok(Json(resp))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoroSyncBody {
    pub scratchpad_id: String,
    pub update_b64: String,
    #[serde(default)]
    pub input_locale: Option<String>,
    #[serde(default)]
    pub expected_did: Option<String>,
    #[serde(default)]
    pub sender_client_id: Option<String>,
    #[serde(default)]
    pub cursor: Option<serde_json::Value>,
}

pub async fn api_loro_sync_scratchpad(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<LoroSyncBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let Some(pool_handle) = state.data_service().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;
    let Some(caller_did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };
    let caller_persona = user
        .active_persona
        .as_ref()
        .map(|p| p.persona_did.as_str())
        .unwrap_or(caller_did);

    if let Err(msg) = check_expected_did(caller_did, body.expected_did.as_deref()) {
        return Err((
            StatusCode::CONFLICT,
            Json(serde_json::json!({ "error": msg, "code": "tenant_mismatch" })),
        ));
    }

    let pad_id = body.scratchpad_id.trim();
    if pad_id.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Scratchpad ID is required." })),
        ));
    }

    let (_can_read, can_edit, _owner) = user_can_read_or_edit_scratchpad(pool, pad_id, caller_did)
        .await
        .map_err(|e| (StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": e }))))?;
    if !can_edit {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "You do not have active collaborator edit access to this Scratchpad." })),
        ));
    }

    let delta_bytes = B64.decode(body.update_b64.trim()).map_err(|_| {
        (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Invalid Loro binary encoding." })),
        )
    })?;
    if delta_bytes.len() > 512 * 1024 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Loro update exceeds 512 KB limit." })),
        ));
    }

    let mut tx = begin_tenant_tx(pool, caller_did, caller_persona)
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
        })?;

    let row = crate::platform::query(
        "SELECT loro_snapshot, input_locale FROM scratchpads WHERE scratchpad_id = $1 FOR UPDATE",
    )
    .bind(pad_id)
    .fetch_one(&mut tx)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    let existing_snap: Vec<u8> = row.try_get("loro_snapshot").unwrap_or_default();
    let existing_loc: String = row
        .try_get("input_locale")
        .unwrap_or_else(|_| "en".to_string());
    let next_loc = body
        .input_locale
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 16)
        .unwrap_or(&existing_loc)
        .to_string();

    let doc = doc_from_snapshot(&existing_snap);
    if !delta_bytes.is_empty() {
        doc.import(&delta_bytes).map_err(|e| {
            (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": format!("Loro CRDT merge failed: {e}") })),
            )
        })?;
    }

    let merged_title = doc.get_text("title").to_string();
    let merged_body = doc.get_text("body").to_string();
    let next_snap = doc
        .export(ExportMode::Snapshot)
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": format!("Snapshot export failed: {e}") })),
            )
        })?;
    let ts_us = now_timestamp_us();

    let updated_row = crate::platform::query(
        r#"
        UPDATE scratchpads
        SET title = $2,
            body = $3,
            input_locale = $4,
            loro_snapshot = $5,
            willow_timestamp_us = $6,
            updated_at = NOW()
        WHERE scratchpad_id = $1
        RETURNING to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
        "#,
    )
    .bind(pad_id)
    .bind(&merged_title)
    .bind(&merged_body)
    .bind(&next_loc)
    .bind(&next_snap)
    .bind(ts_us)
    .fetch_one(&mut tx)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    if !delta_bytes.is_empty() {
        let _ = crate::platform::query(
            "INSERT INTO scratchpad_updates (scratchpad_id, author_did, author_persona_did, loro_update, willow_timestamp_us) VALUES ($1, $2, $3, $4, $5)",
        )
        .bind(pad_id)
        .bind(caller_did)
        .bind(caller_persona)
        .bind(&delta_bytes)
        .bind(ts_us)
        .execute(&mut tx)
        .await;
    }

    tx.commit().await.map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    let editor_name: String = user
        .active_persona
        .as_ref()
        .map(|p| p.display_name.clone())
        .filter(|s| !s.is_empty())
        .or_else(|| user.name.clone())
        .unwrap_or_else(|| "Collaborator".to_string());

    let inline_b64 = if body.update_b64.len() <= 5200 {
        body.update_b64.clone()
    } else {
        String::new()
    };

    let sanitized_cursor = body.cursor.clone().map(|mut c| {
        if let Some(obj) = c.as_object_mut() {
            obj.insert("didPeer".to_string(), serde_json::json!(caller_did));
            obj.insert("personaDid".to_string(), serde_json::json!(caller_persona));
        }
        c
    });

    emit_scratchpad_live_patch(
        pool,
        &state.live_bus,
        caller_did,
        pad_id,
        "loro_delta",
        serde_json::json!({
            "scratchpadId": pad_id,
            "editorDid": caller_did,
            "authorPersonaDid": caller_persona,
            "editorName": editor_name,
            "senderClientId": body.sender_client_id.as_deref().unwrap_or(""),
            "cursor": sanitized_cursor,
            "updateB64": inline_b64,
            "inputLocale": next_loc,
        }),
    )
    .await;

    let updated_at: String = updated_row.try_get("updated_at").unwrap_or_default();
    Ok(Json(serde_json::json!({
        "ok": true,
        "scratchpadId": pad_id,
        "title": merged_title,
        "body": merged_body,
        "inputLocale": next_loc,
        "updatedAt": updated_at,
        "snapshotB64": B64.encode(&next_snap),
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScratchpadPresenceBody {
    pub scratchpad_id: String,
    #[serde(default)]
    pub expected_did: Option<String>,
    #[serde(default)]
    pub cursor: Option<serde_json::Value>,
    #[serde(default)]
    pub leave_client_id: Option<String>,
}

pub async fn api_post_scratchpad_presence(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<ScratchpadPresenceBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let Some(pool_handle) = state.data_service().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;
    let Some(caller_did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };
    if let Err(msg) = check_expected_did(caller_did, body.expected_did.as_deref()) {
        return Err((
            StatusCode::CONFLICT,
            Json(serde_json::json!({ "error": msg, "code": "tenant_mismatch" })),
        ));
    }

    let pad_id = body.scratchpad_id.trim();
    if pad_id.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Scratchpad ID is required." })),
        ));
    }

    let (can_read, _can_edit, _owner) = user_can_read_or_edit_scratchpad(pool, pad_id, caller_did)
        .await
        .map_err(|e| (StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": e }))))?;
    if !can_read {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Access denied for Scratchpad presence." })),
        ));
    }

    let caller_persona = user
        .active_persona
        .as_ref()
        .map(|p| p.persona_did.as_str())
        .unwrap_or(caller_did);
    let sanitized_cursor = body.cursor.map(|mut c| {
        if let Some(obj) = c.as_object_mut() {
            obj.insert("didPeer".to_string(), serde_json::json!(caller_did));
            obj.insert("personaDid".to_string(), serde_json::json!(caller_persona));
        }
        c
    });

    let recipients = active_recipient_dids_for_scratchpad(pool, caller_did, pad_id).await;
    let payload = serde_json::json!({
        "scratchpadId": pad_id,
        "didPeer": caller_did,
        "personaDid": caller_persona,
        "cursor": sanitized_cursor,
        "leaveClientId": body.leave_client_id,
    });
    for target_did in recipients {
        emit_live_patch(
            None,
            &state.live_bus,
            format!("user:{target_did}"),
            "scratchpad",
            pad_id,
            "presence_cursor",
            vec!["presence".to_string()],
            payload.clone(),
        )
        .await;
    }

    Ok(Json(serde_json::json!({ "ok": true })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScratchpadInviteBody {
    pub scratchpad_id: String,
    pub target_did: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub as_reader: Option<bool>,
    #[serde(default)]
    pub as_collaborator: Option<bool>,
}

pub async fn api_invite_scratchpad_collaborator(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<ScratchpadInviteBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let Some(pool_handle) = state.data_service().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;
    let Some(caller_did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };

    let pad_id = body.scratchpad_id.trim();
    let target_did = body.target_did.trim();
    let note: String = body.note.trim().chars().take(280).collect();
    let grant_collab = body.as_collaborator.unwrap_or(true);
    let grant_reader = body.as_reader.unwrap_or(true) || grant_collab;

    if pad_id.is_empty() || target_did.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Scratchpad and collaborator are required." })),
        ));
    }
    if !grant_collab && !grant_reader {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Select Readers or Collaborators." })),
        ));
    }
    if target_did == caller_did {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "You are already on this Scratchpad." })),
        ));
    }

    let (_can_read, can_edit, _owner_did) = user_can_read_or_edit_scratchpad(pool, pad_id, caller_did)
        .await
        .map_err(|e| (StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": e }))))?;
    if !can_edit {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "You cannot invite participants to this Scratchpad." })),
        ));
    }

    let target_exists = crate::platform::query_scalar::<String>(
        "SELECT did_peer FROM user_identities WHERE did_peer = $1 LIMIT 1",
    )
    .bind(target_did)
    .fetch_optional(pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?
    .is_some();

    if !target_exists {
        return Err((
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "Selected writer account was not found." })),
        ));
    }

    let inviter_prefs = get_or_init_preferences(pool, caller_did)
        .await
        .unwrap_or_default();
    let inviter_wants_email = inviter_prefs.email_enabled
        && inviter_prefs.email_digest_mode != "off"
        && inviter_prefs.notify_group_invites;

    let caller_persona = user
        .active_persona
        .as_ref()
        .map(|p| p.persona_did.as_str())
        .unwrap_or(caller_did);

    // Ensure built-in Collaborators & Readers groups exist; Collaborators implies Readers
    let (collab_gid, readers_gid) = ensure_system_groups_for_user(pool, caller_did, caller_persona)
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e })),
            )
        })?;
    let target_persona: String = if let Ok(mut ttx) = begin_tenant_tx(pool, target_did, "").await {
        let tp = crate::platform::query_scalar::<String>(
            "SELECT COALESCE(NULLIF(active_persona_did, ''), $1) FROM user_profiles WHERE did_peer = $1 LIMIT 1",
        )
        .bind(target_did)
        .fetch_optional(&mut ttx)
        .await
        .ok()
        .flatten()
        .unwrap_or_else(|| target_did.to_string());
        let _ = ttx.commit().await;
        tp
    } else {
        target_did.to_string()
    };

    if grant_collab && !collab_gid.is_empty() {
        let _ = add_member_to_group(pool, &collab_gid, target_did, &target_persona, caller_did, "member").await;
    }
    if grant_reader && !readers_gid.is_empty() {
        let _ = add_member_to_group(pool, &readers_gid, target_did, &target_persona, caller_did, "member").await;
    }

    let inviter_name: String = user
        .active_persona
        .as_ref()
        .map(|p| p.display_name.clone())
        .filter(|s| !s.is_empty())
        .or_else(|| user.name.clone())
        .unwrap_or_else(|| "A co-writer".to_string());

    let mut tx_pad = begin_tenant_tx(pool, caller_did, caller_persona)
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
        })?;

    let pad_title: String = crate::platform::query_scalar(
        "SELECT COALESCE(NULLIF(title, ''), 'Shared Scratchpad') FROM scratchpads WHERE scratchpad_id = $1 LIMIT 1",
    )
    .bind(pad_id)
    .fetch_optional(&mut tx_pad)
    .await
    .ok()
    .flatten()
    .unwrap_or_else(|| "Shared Scratchpad".to_string());

    let ts_us = now_timestamp_us();
    if grant_collab {
        let willow_path = format!("/scratchpads/{pad_id}/collaborators/{target_did}");
        crate::platform::query(
            r#"
            INSERT INTO scratchpad_collaborators (
                scratchpad_id, collaborator_did, collaborator_persona_did,
                role, status, invite_note, invited_by_did,
                willow_namespace, willow_subspace, willow_path, willow_timestamp_us
            )
            VALUES ($1, $2, $3, 'collaborator', 'invited', $4, $5, 'exonovel', $5, $6, $7)
            ON CONFLICT (scratchpad_id, collaborator_did) DO UPDATE
            SET role = 'collaborator',
                status = CASE WHEN scratchpad_collaborators.status = 'active' THEN 'active' ELSE 'invited' END,
                invite_note = EXCLUDED.invite_note,
                invited_by_did = EXCLUDED.invited_by_did,
                willow_timestamp_us = EXCLUDED.willow_timestamp_us,
                invited_at = NOW()
            "#,
        )
        .bind(pad_id)
        .bind(target_did)
        .bind(&target_persona)
        .bind(&note)
        .bind(caller_did)
        .bind(&willow_path)
        .bind(ts_us)
        .execute(&mut tx_pad)
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
        })?;
        tx_pad.commit().await.map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
        })?;

        let notif_title = format!("{inviter_name} invited you to collaborate in Scratchpad");
        let notif_body = if note.is_empty() {
            format!("Open live Scratchpad \"{pad_title}\" to write together in real time.")
        } else {
            format!("\"{note}\" — {pad_title}")
        };

        if let Ok(ntf) = dispatch_notification_full(
            pool,
            &state.live_bus,
            target_did,
            "scratchpad_invite",
            &notif_title,
            &notif_body,
            &format!("/?accept_scratchpad={pad_id}"),
            serde_json::json!({
                "scratchpadId": pad_id,
                "inviterDid": caller_did,
                "inviterName": inviter_name,
                "scratchpadTitle": pad_title,
                "note": note,
                "inviteStatus": "pending",
                "asReader": grant_reader,
                "asCollaborator": true,
            }),
            Some(inviter_wants_email),
        )
        .await
        {
            if let Ok(mut tx_ntf) = begin_tenant_tx(pool, caller_did, caller_persona).await {
                let _ = crate::platform::query(
                    "UPDATE scratchpad_collaborators SET notification_id = $3 WHERE scratchpad_id = $1 AND collaborator_did = $2",
                )
                .bind(pad_id)
                .bind(target_did)
                .bind(&ntf.id)
                .execute(&mut tx_ntf)
                .await;
                let _ = tx_ntf.commit().await;
            }
        }
    } else {
        let willow_path = format!("/scratchpads/{pad_id}/readers/{target_did}");
        crate::platform::query(
            r#"
            INSERT INTO scratchpad_collaborators (
                scratchpad_id, collaborator_did, collaborator_persona_did,
                role, status, invite_note, invited_by_did,
                willow_namespace, willow_subspace, willow_path, willow_timestamp_us
            )
            VALUES ($1, $2, $3, 'reader', 'invited', $4, $5, 'exonovel', $5, $6, $7)
            ON CONFLICT (scratchpad_id, collaborator_did) DO UPDATE
            SET role = CASE WHEN scratchpad_collaborators.role = 'collaborator' THEN 'collaborator' ELSE 'reader' END,
                status = CASE WHEN scratchpad_collaborators.status = 'active' THEN 'active' ELSE 'invited' END,
                invite_note = EXCLUDED.invite_note,
                invited_by_did = EXCLUDED.invited_by_did,
                willow_timestamp_us = EXCLUDED.willow_timestamp_us,
                invited_at = NOW()
            "#,
        )
        .bind(pad_id)
        .bind(target_did)
        .bind(&target_persona)
        .bind(&note)
        .bind(caller_did)
        .bind(&willow_path)
        .bind(ts_us)
        .execute(&mut tx_pad)
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
        })?;
        tx_pad.commit().await.map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
        })?;

        let notif_title = format!("{inviter_name} invited you to follow Scratchpad as Reader");
        let notif_body = if note.is_empty() {
            format!("Accept to read live Scratchpad \"{pad_title}\".")
        } else {
            format!("\"{note}\" — {pad_title}")
        };

        if let Ok(ntf) = dispatch_notification_full(
            pool,
            &state.live_bus,
            target_did,
            "reader_invite",
            &notif_title,
            &notif_body,
            &format!("/?accept_scratchpad={pad_id}"),
            serde_json::json!({
                "scratchpadId": pad_id,
                "inviterDid": caller_did,
                "inviterName": inviter_name,
                "scratchpadTitle": pad_title,
                "note": note,
                "inviteStatus": "pending",
                "asReader": true,
                "asCollaborator": false,
            }),
            Some(inviter_wants_email),
        )
        .await
        {
            if let Ok(mut tx_ntf) = begin_tenant_tx(pool, caller_did, caller_persona).await {
                let _ = crate::platform::query(
                    "UPDATE scratchpad_collaborators SET notification_id = $3 WHERE scratchpad_id = $1 AND collaborator_did = $2",
                )
                .bind(pad_id)
                .bind(target_did)
                .bind(&ntf.id)
                .execute(&mut tx_ntf)
                .await;
                let _ = tx_ntf.commit().await;
            }
        }
    }

    emit_scratchpad_live_patch(
        pool,
        &state.live_bus,
        caller_did,
        pad_id,
        "collaborator_invited",
        serde_json::json!({
            "scratchpadId": pad_id,
            "targetDid": target_did,
        }),
    )
    .await;

    for scope_did in [caller_did, target_did] {
        emit_live_patch(
            Some(pool),
            &state.live_bus,
            format!("user:{scope_did}"),
            "group",
            &readers_gid,
            "update",
            vec!["members".to_string()],
            serde_json::json!({ "targetDid": target_did }),
        )
        .await;
        emit_live_patch(
            Some(pool),
            &state.live_bus,
            format!("user:{scope_did}"),
            "invite",
            pad_id,
            "insert",
            vec!["scratchpadId".to_string()],
            serde_json::json!({ "scratchpadId": pad_id, "targetDid": target_did }),
        )
        .await;
    }

    let workspace = build_workspace_response(pool, caller_did, caller_persona, Some(pad_id))
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e })),
            )
        })?;
    Ok(Json(workspace))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScratchpadAcceptBody {
    pub scratchpad_id: String,
    #[serde(default)]
    pub notification_id: Option<String>,
}

pub async fn api_accept_scratchpad_invite(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<ScratchpadAcceptBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let Some(pool_handle) = state.data_service().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;
    let Some(caller_did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };

    let pad_id = body.scratchpad_id.trim();
    if pad_id.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Scratchpad ID is required." })),
        ));
    }

    let caller_persona = user
        .active_persona
        .as_ref()
        .map(|p| p.persona_did.as_str())
        .unwrap_or(caller_did);

    let mut tx_accept = begin_tenant_tx(pool, caller_did, caller_persona)
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
        })?;

    let pad_row = crate::platform::query(
        "SELECT owner_did, owner_persona_did FROM scratchpads WHERE scratchpad_id = $1 LIMIT 1",
    )
    .bind(pad_id)
    .fetch_optional(&mut tx_accept)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;
    let Some(pr) = pad_row else {
        return Err((
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "Scratchpad not found." })),
        ));
    };
    let owner_did: String = pr.try_get("owner_did").unwrap_or_default();
    let owner_persona: String = pr.try_get("owner_persona_did").unwrap_or_default();

    let updated = crate::platform::query(
        r#"
        UPDATE scratchpad_collaborators
        SET status = 'active',
            collaborator_persona_did = $3,
            accepted_at = COALESCE(accepted_at, NOW()),
            willow_timestamp_us = $4
        WHERE scratchpad_id = $1 AND collaborator_did = $2
        RETURNING invited_by_did, COALESCE(role, 'collaborator') AS role
        "#,
    )
    .bind(pad_id)
    .bind(caller_did)
    .bind(caller_persona)
    .bind(now_timestamp_us())
    .fetch_optional(&mut tx_accept)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    if updated.is_none() && owner_did != caller_did {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "No invitation exists for this Scratchpad." })),
        ));
    }

    let accepted_role = updated
        .as_ref()
        .and_then(|r| r.try_get::<String, _>("role").ok())
        .unwrap_or_else(|| "collaborator".to_string());

    if let Some(ntf_id) = body.notification_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let _ = crate::platform::query(
            r#"
            UPDATE notifications
            SET is_read = TRUE,
                meta_json = jsonb_set(COALESCE(meta_json, '{}'::jsonb), '{inviteStatus}', '"accepted"'::jsonb)
            WHERE id = $1 AND recipient_did = $2
            "#,
        )
        .bind(ntf_id)
        .bind(caller_did)
        .execute(&mut tx_accept)
        .await;
    }

    let _ = crate::platform::query(
        r#"
        UPDATE notifications
        SET is_read = TRUE,
            meta_json = jsonb_set(COALESCE(meta_json, '{}'::jsonb), '{inviteStatus}', '"accepted"'::jsonb)
        WHERE recipient_did = $1
          AND kind IN ('scratchpad_invite', 'reader_invite')
          AND meta_json->>'scratchpadId' = $2
        "#,
    )
    .bind(caller_did)
    .bind(pad_id)
    .execute(&mut tx_accept)
    .await;

    tx_accept.commit().await.map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    // Ensure host Collaborators & Readers group membership is recorded upon acceptance as well
    if let Ok((collab_gid, readers_gid)) =
        ensure_system_groups_for_user(pool, &owner_did, &owner_persona).await
    {
        if accepted_role != "reader" && !collab_gid.is_empty() {
            let _ = add_member_to_group(pool, &collab_gid, caller_did, caller_persona, &owner_did, "member").await;
        }
        if !readers_gid.is_empty() {
            let _ = add_member_to_group(pool, &readers_gid, caller_did, caller_persona, &owner_did, "member").await;
        }
    }

    emit_live_patch(
        Some(pool),
        &state.live_bus,
        format!("user:{caller_did}"),
        "notification",
        pad_id,
        "update",
        vec!["isRead".to_string(), "inviteStatus".to_string()],
        serde_json::json!({ "scratchpadId": pad_id, "inviteStatus": "accepted" }),
    )
    .await;

    emit_scratchpad_live_patch(
        pool,
        &state.live_bus,
        caller_did,
        pad_id,
        "collaborator_accepted",
        serde_json::json!({
            "scratchpadId": pad_id,
            "collaboratorDid": caller_did,
        }),
    )
    .await;

    let workspace = build_workspace_response(pool, caller_did, caller_persona, Some(pad_id))
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e })),
            )
        })?;
    Ok(Json(workspace))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateWorkFromScratchpadBody {
    pub scratchpad_id: String,
    #[serde(default)]
    pub format: Option<String>,
}

pub async fn api_create_work_from_scratchpad(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<CreateWorkFromScratchpadBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let Some(pool_handle) = state.data_service().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;
    let Some(caller_did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };
    let caller_persona = user
        .active_persona
        .as_ref()
        .map(|p| p.persona_did.as_str())
        .unwrap_or(caller_did);

    let pad_id = body.scratchpad_id.trim();
    if pad_id.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Scratchpad ID is required." })),
        ));
    }

    let mut tx = begin_tenant_tx(pool, caller_did, caller_persona)
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
        })?;

    let pad_row = crate::platform::query(
        r#"
        SELECT owner_did, title, body, loro_snapshot, promoted_work_id, promoted_work_title
        FROM scratchpads
        WHERE scratchpad_id = $1
        FOR UPDATE
        "#,
    )
    .bind(pad_id)
    .fetch_optional(&mut tx)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    let Some(r) = pad_row else {
        return Err((
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "Scratchpad not found." })),
        ));
    };
    let owner_did: String = r.try_get("owner_did").unwrap_or_default();
    if owner_did != caller_did {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Only the inviting scratchpad owner can create the Work." })),
        ));
    }

    if let Ok(Some(existing_work_id)) = r.try_get::<Option<String>, _>("promoted_work_id") {
        let existing_title: String = r
            .try_get::<Option<String>, _>("promoted_work_title")
            .ok()
            .flatten()
            .unwrap_or_else(|| "Collaborative Work".to_string());
        tx.commit().await.map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
        })?;
        let workspace = build_workspace_response(pool, caller_did, caller_persona, Some(pad_id))
            .await
            .map_err(|e| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(serde_json::json!({ "error": e })),
                )
            })?;
        return Ok(Json(serde_json::json!({
            "workId": existing_work_id,
            "title": existing_title,
            "workspace": workspace,
        })));
    }

    let raw_fmt = body
        .format
        .as_deref()
        .map(str::trim)
        .unwrap_or("novel");
    let normalized_fmt = if raw_fmt == "short-story" { "short" } else { raw_fmt };
    let format = if ["novel", "article", "short", "screenplay", "poetry"].contains(&normalized_fmt) {
        normalized_fmt
    } else {
        "novel"
    };

    let raw_title: String = r.try_get("title").unwrap_or_default();
    let title = if raw_title.trim().is_empty() {
        "Untitled Collaborative Work".to_string()
    } else {
        raw_title.trim().to_string()
    };
    let pad_body: String = r.try_get("body").unwrap_or_default();
    let snapshot: Vec<u8> = r.try_get("loro_snapshot").unwrap_or_else(|_| empty_loro_snapshot());

    let work_id = random_token("wrk", 12);
    let ts_us = now_timestamp_us();
    let willow_path = format!("/works/{work_id}");

    crate::platform::query(
        r#"
        INSERT INTO works (
            work_id, owner_did, source_scratchpad_id, title, format, body, loro_snapshot,
            willow_namespace, willow_subspace, willow_path, willow_timestamp_us
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'exonovel', $2, $8, $9)
        "#,
    )
    .bind(&work_id)
    .bind(&owner_did)
    .bind(pad_id)
    .bind(&title)
    .bind(format)
    .bind(&pad_body)
    .bind(&snapshot)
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

    // Owner + all active Scratchpad collaborators automatically share the newly created Work
    let owner_member_path = format!("/works/{work_id}/collaborators/{owner_did}");
    let _ = crate::platform::query(
        r#"
        INSERT INTO work_collaborators (
            work_id, collaborator_did, role,
            willow_namespace, willow_subspace, willow_path, willow_timestamp_us
        )
        VALUES ($1, $2, 'owner', 'exonovel', $2, $3, $4)
        ON CONFLICT (work_id, collaborator_did) DO NOTHING
        "#,
    )
    .bind(&work_id)
    .bind(&owner_did)
    .bind(&owner_member_path)
    .bind(ts_us)
    .execute(&mut tx)
    .await;

    let active_collabs: Vec<String> = crate::platform::query_scalar(
        "SELECT collaborator_did FROM scratchpad_collaborators WHERE scratchpad_id = $1 AND status = 'active' AND COALESCE(role, 'collaborator') <> 'reader' AND collaborator_did <> $2",
    )
    .bind(pad_id)
    .bind(&owner_did)
    .fetch_all(&mut tx)
    .await
    .unwrap_or_default();

    for collab_did in &active_collabs {
        let member_path = format!("/works/{work_id}/collaborators/{collab_did}");
        let _ = crate::platform::query(
            r#"
            INSERT INTO work_collaborators (
                work_id, collaborator_did, role,
                willow_namespace, willow_subspace, willow_path, willow_timestamp_us
            )
            VALUES ($1, $2, 'co-writer', 'exonovel', $3, $4, $5)
            ON CONFLICT (work_id, collaborator_did) DO NOTHING
            "#,
        )
        .bind(&work_id)
        .bind(collab_did)
        .bind(&owner_did)
        .bind(&member_path)
        .bind(ts_us)
        .execute(&mut tx)
        .await;
    }

    let _ = crate::platform::query(
        "UPDATE scratchpads SET promoted_work_id = $2, promoted_work_title = $3, updated_at = NOW() WHERE scratchpad_id = $1",
    )
    .bind(pad_id)
    .bind(&work_id)
    .bind(&title)
    .execute(&mut tx)
    .await;

    tx.commit().await.map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    for collab_did in &active_collabs {
        let _ = dispatch_notification_with_meta(
            pool,
            &state.live_bus,
            collab_did,
            "work_created",
            &format!("New collaborative Work: {title}"),
            "Your shared Scratchpad draft has been started as an active collaborative Work.",
            "/",
            serde_json::json!({
                "workId": work_id,
                "scratchpadId": pad_id,
            }),
        )
        .await;
    }

    emit_scratchpad_live_patch(
        pool,
        &state.live_bus,
        caller_did,
        pad_id,
        "work_created",
        serde_json::json!({
            "scratchpadId": pad_id,
            "workId": work_id,
            "workTitle": title,
        }),
    )
    .await;

    for member_did in std::iter::once(owner_did.clone()).chain(active_collabs.into_iter()) {
        emit_live_patch(
            Some(pool),
            &state.live_bus,
            format!("user:{member_did}"),
            "work",
            &work_id,
            "insert",
            vec!["workId".to_string(), "title".to_string()],
            serde_json::json!({ "workId": work_id, "title": title }),
        )
        .await;
    }

    let workspace = build_workspace_response(pool, caller_did, caller_persona, Some(pad_id))
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e })),
            )
        })?;
    Ok(Json(serde_json::json!({
        "workId": work_id,
        "title": title,
        "workspace": workspace,
    })))
}

pub async fn api_list_works(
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
    let Some(caller_did) = user.did_peer.as_deref() else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "did:peer identity unavailable." })),
        ));
    };

    let mut tx = begin_tenant_tx(pool, caller_did, "")
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
        })?;

    let rows = crate::platform::query(
        r#"
        SELECT DISTINCT
            w.work_id, w.owner_did, w.source_scratchpad_id, w.title, w.format,
            LEFT(w.body, 220) AS excerpt, w.willow_path,
            to_char(w.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
            to_char(w.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at,
            w.updated_at AS sort_ts
        FROM works w
        LEFT JOIN work_collaborators wc
            ON wc.work_id = w.work_id AND wc.collaborator_did = $1
        WHERE w.owner_did = $1 OR wc.collaborator_did IS NOT NULL
        ORDER BY sort_ts DESC
        LIMIT 50
        "#,
    )
    .bind(caller_did)
    .fetch_all(&mut tx)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    let mut works = Vec::with_capacity(rows.len());
    for r in rows {
        let work_id: String = r.try_get("work_id").unwrap_or_default();
        let collab_rows = crate::platform::query(
            r#"
            SELECT
                wc.collaborator_did,
                COALESCE(NULLIF(wd.display_name, ''), wc.collaborator_did) AS display_name,
                COALESCE(wd.avatar_thumb_url, '') AS avatar_thumb_url,
                wc.role
            FROM work_collaborators wc
            LEFT JOIN LATERAL exo_writer_display(wc.collaborator_did, '') wd ON TRUE
            WHERE wc.work_id = $1
            ORDER BY CASE WHEN wc.role = 'owner' THEN 0 ELSE 1 END, wc.joined_at ASC
            "#,
        )
        .bind(&work_id)
        .fetch_all(&mut tx)
        .await
        .unwrap_or_default();

        let collaborators = collab_rows
            .into_iter()
            .map(|cr| WorkCollaboratorView {
                did_peer: cr.try_get("collaborator_did").unwrap_or_default(),
                display_name: cr.try_get("display_name").unwrap_or_default(),
                avatar_thumb_url: cr.try_get("avatar_thumb_url").unwrap_or_default(),
                role: cr.try_get("role").unwrap_or_else(|_| "co-writer".to_string()),
            })
            .collect();

        works.push(WorkSummaryView {
            work_id,
            owner_did: r.try_get("owner_did").unwrap_or_default(),
            source_scratchpad_id: r.try_get("source_scratchpad_id").unwrap_or(None),
            title: r.try_get("title").unwrap_or_default(),
            format: r.try_get("format").unwrap_or_else(|_| "novel".to_string()),
            excerpt: r.try_get("excerpt").unwrap_or_default(),
            willow_path: r.try_get("willow_path").unwrap_or_default(),
            created_at: r.try_get("created_at").unwrap_or_default(),
            updated_at: r.try_get("updated_at").unwrap_or_default(),
            collaborators,
        });
    }

    tx.commit().await.map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    Ok(Json(serde_json::json!({ "works": works })))
}

#[derive(Deserialize)]
pub struct PresenceTicketQuery {
    pub ticket: String,
}

pub async fn api_scratchpad_presence_ws(
    State(state): State<AppState>,
    Path(scratchpad_id): Path<String>,
    Query(query): Query<PresenceTicketQuery>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> impl IntoResponse {
    if !verify_same_origin(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Some(pool_handle) = state.data_service().await else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let pool = &pool_handle;
    let Some(principal) = state.live_bus.consume_ticket(query.ticket.trim()).await else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    let pad_id = scratchpad_id.trim().to_string();
    if pad_id.is_empty() {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let Ok((can_read, _can_edit, _owner)) =
        user_can_read_or_edit_scratchpad(pool, &pad_id, &principal.did_peer).await
    else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !can_read {
        return StatusCode::FORBIDDEN.into_response();
    }

    let hub = state.scratchpad_presence.clone();
    let did_peer = principal.did_peer;
    ws.on_upgrade(move |socket| handle_scratchpad_presence_socket(hub, socket, pad_id, did_peer))
}

async fn handle_scratchpad_presence_socket(
    hub: ScratchpadPresenceHub,
    socket: WebSocket,
    scratchpad_id: String,
    did_peer: String,
) {
    let conn_id = hub.next_conn_id();
    let room_tx = hub.get_or_create_room(&scratchpad_id).await;
    let mut room_rx = room_tx.subscribe();
    let (mut ws_sender, mut ws_receiver) = socket.split();

    let send_task = tokio::spawn(async move {
        let mut ping_interval = tokio::time::interval(Duration::from_secs(25));
        ping_interval.tick().await;
        loop {
            tokio::select! {
                _ = ping_interval.tick() => {
                    if ws_sender.send(Message::Ping(Bytes::new())).await.is_err() {
                        break;
                    }
                }
                recv_res = room_rx.recv() => match recv_res {
                    Ok(PresenceWireMsg::Binary { sender_conn, bytes }) => {
                        if sender_conn == conn_id {
                            continue;
                        }
                        if ws_sender.send(Message::Binary(bytes.into())).await.is_err() {
                            break;
                        }
                    }
                    Ok(PresenceWireMsg::Text { sender_conn, json }) => {
                        if sender_conn == conn_id {
                            continue;
                        }
                        if ws_sender.send(Message::Text(json.into())).await.is_err() {
                            break;
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
        }
    });

    let recv_tx = room_tx.clone();
    let recv_task = tokio::spawn(async move {
        while let Some(Ok(msg)) = ws_receiver.next().await {
            match msg {
                Message::Binary(bin) => {
                    if !bin.is_empty() && bin.len() <= 32 * 1024 {
                        let _ = recv_tx.send(PresenceWireMsg::Binary {
                            sender_conn: conn_id,
                            bytes: bin.to_vec(),
                        });
                    }
                }
                Message::Text(txt) => {
                    let s = txt.as_str();
                    if !s.is_empty() && s.len() <= 32 * 1024 {
                        let _ = recv_tx.send(PresenceWireMsg::Text {
                            sender_conn: conn_id,
                            json: s.to_string(),
                        });
                    }
                }
                Message::Close(_) => break,
                _ => {}
            }
        }
    });

    let mut send_task = send_task;
    let mut recv_task = recv_task;
    tokio::select! {
        _ = &mut send_task => recv_task.abort(),
        _ = &mut recv_task => send_task.abort(),
    }

    let leave_json = serde_json::json!({
        "kind": "presence_leave",
        "didPeer": did_peer,
        "connId": conn_id,
    })
    .to_string();
    let _ = room_tx.send(PresenceWireMsg::Text {
        sender_conn: conn_id,
        json: leave_json,
    });
    drop(room_tx);
    hub.maybe_prune_room(&scratchpad_id).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expected_did_fencing_checks_account_mismatch() {
        assert!(check_expected_did("did:peer:alice", None).is_ok());
        assert!(check_expected_did("did:peer:alice", Some("  ")).is_ok());
        assert!(check_expected_did("did:peer:alice", Some("did:peer:alice")).is_ok());
        assert!(check_expected_did("did:peer:bob", Some("did:peer:alice")).is_err());
    }

    #[tokio::test]
    async fn presence_hub_isolates_rooms_and_broadcasts_binary() {
        let hub = ScratchpadPresenceHub::new();
        let tx_a = hub.get_or_create_room("pad_a").await;
        let mut rx_a1 = tx_a.subscribe();
        let mut rx_a2 = tx_a.subscribe();
        let tx_b = hub.get_or_create_room("pad_b").await;
        let mut rx_b = tx_b.subscribe();

        let _ = tx_a.send(PresenceWireMsg::Binary {
            sender_conn: 1,
            bytes: vec![1, 2, 3],
        });

        let got_a1 = rx_a1.recv().await.expect("room A msg");
        let got_a2 = rx_a2.recv().await.expect("room A msg 2");
        assert!(matches!(got_a1, PresenceWireMsg::Binary { sender_conn: 1, .. }));
        assert!(matches!(got_a2, PresenceWireMsg::Binary { sender_conn: 1, .. }));
        assert!(rx_b.try_recv().is_err());
    }

    #[test]
    fn scratchpad_state_view_exposes_can_edit_and_my_role_for_reader_vs_collaborator() {
        let json = serde_json::json!({
            "scratchpadId": "pad_1",
            "ownerDid": "did:peer:owner",
            "isOwner": false,
            "canEdit": false,
            "myRole": "reader",
            "title": "Brainstorm",
            "body": "Notes",
            "inputLocale": "en",
            "snapshotB64": "",
            "promotedWorkId": null,
            "promotedWorkTitle": null,
            "collaborators": [],
            "readers": [],
            "candidates": [],
            "updatedAt": "2026-12-01T00:00:00Z"
        });
        let parsed: ScratchpadStateView = serde_json::from_value(json).expect("deserialize view");
        assert!(!parsed.can_edit);
        assert_eq!(parsed.my_role, "reader");
    }
}
