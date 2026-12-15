#[cfg(not(feature = "ssr"))]
use std::{
    cell::RefCell,
    collections::{BTreeMap, HashSet},
    rc::Rc,
};
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc,
};

use leptos::prelude::*;
use loro::{awareness::EphemeralStore, LoroDoc, LoroValue};
#[cfg(not(feature = "ssr"))]
use loro::{cursor::Side, LoroText};

use crate::{
    i18n::use_i18n,
    models::{
        char_to_utf16_offset, collaborator_color_for_did, decode_loro_cursor_char_pos,
        is_safe_avatar_url, use_alive_guard, AliveGuard, AuthConfigResponse,
        OwnerScope, ScratchpadCursorPayload,
    },
};
#[cfg(not(feature = "ssr"))]
use crate::models::{DebounceTimer, encode_loro_cursor_b64, resolve_fresh_jwt, utf16_to_char_offset};

const CURSOR_TTL_MS: i64 = 35_000;
const CURSOR_TYPING_TTL_MS: i64 = 2_400;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RemoteCursorVisual {
    pub identity_key: String,
    pub did_peer: String,
    pub persona_did: String,
    pub display_name: String,
    pub avatar_thumb_url: String,
    pub color: String,
    pub field: String,
    pub anchor_utf16: usize,
    pub head_utf16: usize,
    pub is_typing: bool,
    pub updated_at_ms: i64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct MeasuredSelectionRect {
    pub left: f64,
    pub top: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct MeasuredCursorBox {
    pub key: String,
    pub label: String,
    pub color: String,
    pub caret_left: f64,
    pub caret_top: f64,
    pub caret_height: f64,
    pub rects: Vec<MeasuredSelectionRect>,
    pub is_typing: bool,
}

/// Extracts non-expired remote collaborator cursors from `EphemeralStore` and resolves their
/// current UTF-16 positions on `doc` via `LoroDoc::get_cursor_pos` (ADR 012 & 002-005).
pub fn extract_remote_cursors_from_store(
    store: &EphemeralStore,
    doc: &LoroDoc,
    self_client_id: &str,
    self_identity_key: &str,
    now_ms: i64,
) -> Vec<RemoteCursorVisual> {
    let body_text = doc.get_text("body").to_string();
    let title_text = doc.get_text("title").to_string();
    let mut out = Vec::new();

    for (key, value) in store.get_all_states() {
        let LoroValue::String(raw_json) = value else {
            continue;
        };
        let Ok(payload) = serde_json::from_str::<ScratchpadCursorPayload>(raw_json.as_str())
        else {
            continue;
        };
        if !self_client_id.is_empty() && payload.client_id == self_client_id {
            continue;
        }
        if key == self_identity_key && payload.client_id == self_client_id {
            continue;
        }
        if now_ms > 0
            && payload.updated_at_ms > 0
            && now_ms.saturating_sub(payload.updated_at_ms) > CURSOR_TTL_MS
        {
            continue;
        }
        let target_str = if payload.field == "title" {
            title_text.as_str()
        } else {
            body_text.as_str()
        };
        let total_chars = target_str.chars().count();
        let head_char = decode_loro_cursor_char_pos(doc, &payload.head_cursor_b64)
            .unwrap_or(payload.fallback_head_char)
            .min(total_chars);
        let anchor_char = decode_loro_cursor_char_pos(doc, &payload.anchor_cursor_b64)
            .unwrap_or(payload.fallback_anchor_char)
            .min(total_chars);
        let head_utf16 = char_to_utf16_offset(target_str, head_char);
        let anchor_utf16 = char_to_utf16_offset(target_str, anchor_char);
        let identity_key = if payload.persona_did.is_empty() {
            payload.did_peer.clone()
        } else {
            format!("{}:{}", payload.did_peer, payload.persona_did)
        };
        let color = if payload.color.starts_with('#') && payload.color.len() == 7 {
            payload.color
        } else {
            collaborator_color_for_did(&identity_key).to_string()
        };
        let effective_typing = payload.is_typing
            && (now_ms <= 0
                || payload.updated_at_ms <= 0
                || now_ms.saturating_sub(payload.updated_at_ms) <= CURSOR_TYPING_TTL_MS);

        out.push(RemoteCursorVisual {
            identity_key,
            did_peer: payload.did_peer,
            persona_did: payload.persona_did,
            display_name: payload.display_name,
            avatar_thumb_url: payload.avatar_thumb_url,
            color,
            field: payload.field,
            anchor_utf16,
            head_utf16,
            is_typing: effective_typing,
            updated_at_ms: payload.updated_at_ms,
        });
    }

    out.sort_by(|a, b| {
        a.display_name
            .cmp(&b.display_name)
            .then_with(|| a.identity_key.cmp(&b.identity_key))
    });
    out
}

#[cfg(not(feature = "ssr"))]
pub struct PresenceWasmRuntime {
    pub store: Rc<RefCell<EphemeralStore>>,
    pub ws: Rc<RefCell<Option<web_sys::WebSocket>>>,
    pub ws_done: Rc<RefCell<Option<Arc<AtomicBool>>>>,
    pub ws_waker: Rc<RefCell<Option<Rc<RefCell<Option<std::task::Waker>>>>>>,
    pub pending_http_payload: Rc<RefCell<Option<ScratchpadCursorPayload>>>,
    pub http_debounce: DebounceTimer,
    pub room_scope: OwnerScope,
    pub last_local_store_key: Rc<RefCell<String>>,
}

#[derive(Clone)]
pub struct PresenceClientHandle {
    pub remote_cursors: RwSignal<Vec<RemoteCursorVisual>>,
    pub join_leave_notice: RwSignal<String>,
    pub local_client_id: String,
    pub active_flag: Arc<AtomicBool>,
    pub room_gen: Arc<AtomicU64>,
    pub parent_scope: OwnerScope,
    #[cfg(not(feature = "ssr"))]
    pub runtime: StoredValue<PresenceWasmRuntime, LocalStorage>,
}

impl PresenceClientHandle {
    pub fn new(client_id: String, parent_scope: OwnerScope) -> Self {
        #[cfg(not(feature = "ssr"))]
        let room_scope = OwnerScope::child_of(parent_scope);
        #[cfg(not(feature = "ssr"))]
        let http_debounce = DebounceTimer::new(room_scope);
        Self {
            remote_cursors: RwSignal::new(Vec::new()),
            join_leave_notice: RwSignal::new(String::new()),
            local_client_id: client_id,
            active_flag: Arc::new(AtomicBool::new(false)),
            room_gen: Arc::new(AtomicU64::new(0)),
            parent_scope,
            #[cfg(not(feature = "ssr"))]
            runtime: StoredValue::new_local(PresenceWasmRuntime {
                store: Rc::new(RefCell::new(EphemeralStore::new(CURSOR_TTL_MS))),
                ws: Rc::new(RefCell::new(None)),
                ws_done: Rc::new(RefCell::new(None)),
                ws_waker: Rc::new(RefCell::new(None)),
                pending_http_payload: Rc::new(RefCell::new(None)),
                http_debounce,
                room_scope,
                last_local_store_key: Rc::new(RefCell::new(String::new())),
            }),
        }
    }

    pub fn is_room_gen_current(&self, gen: u64) -> bool {
        self.active_flag.load(Ordering::SeqCst) && self.room_gen.load(Ordering::SeqCst) == gen
    }

    #[cfg(not(feature = "ssr"))]
    pub fn enter_room(&self) -> (u64, OwnerScope) {
        self.close_and_clear("");
        let next_gen = self.room_gen.fetch_add(1, Ordering::SeqCst) + 1;
        let next_room_scope = OwnerScope::child_of(self.parent_scope);
        let _ = self.runtime.try_update_value(|rt| {
            let old_keys: Vec<String> = {
                let store = rt.store.borrow();
                store.get_all_states().into_keys().collect()
            };
            {
                let store = rt.store.borrow();
                for k in &old_keys {
                    store.delete(k);
                }
            }
            *rt.last_local_store_key.borrow_mut() = String::new();
            rt.room_scope = next_room_scope;
            rt.http_debounce = DebounceTimer::new(next_room_scope);
        });
        let _ = self.remote_cursors.try_set(Vec::new());
        let _ = self.join_leave_notice.try_set(String::new());
        self.active_flag.store(true, Ordering::SeqCst);
        (next_gen, next_room_scope)
    }

    #[cfg(feature = "ssr")]
    pub fn enter_room(&self) -> (u64, OwnerScope) {
        let next_gen = self.room_gen.fetch_add(1, Ordering::SeqCst) + 1;
        let next_room_scope = OwnerScope::child_of(self.parent_scope);
        self.active_flag.store(true, Ordering::SeqCst);
        (next_gen, next_room_scope)
    }

    #[cfg(not(feature = "ssr"))]
    pub fn reproject_cursors(&self, doc: &LoroDoc, self_identity_key: &str, now_ms: i64) {
        let _ = self.runtime.try_with_value(|rt| {
            let store_ref = rt.store.borrow();
            let next = extract_remote_cursors_from_store(
                &store_ref,
                doc,
                &self.local_client_id,
                self_identity_key,
                now_ms,
            );
            let _ = self.remote_cursors.try_set(next);
        });
    }

    #[cfg(feature = "ssr")]
    pub fn reproject_cursors(&self, _doc: &LoroDoc, _self_identity_key: &str, _now_ms: i64) {}

    #[cfg(not(feature = "ssr"))]
    pub fn apply_remote_cursor_payload(
        &self,
        payload: &ScratchpadCursorPayload,
        doc: &LoroDoc,
        self_identity_key: &str,
        now_ms: i64,
    ) {
        if !self.local_client_id.is_empty() && payload.client_id == self.local_client_id {
            return;
        }
        let Ok(json_str) = serde_json::to_string(payload) else {
            return;
        };
        let identity_key = if payload.persona_did.is_empty() {
            payload.did_peer.clone()
        } else {
            format!("{}:{}", payload.did_peer, payload.persona_did)
        };
        let store_key = format!("{identity_key}:{}", payload.client_id);
        let _ = self.runtime.try_with_value(|rt| {
            let store = rt.store.borrow();
            store.set(&store_key, LoroValue::from(json_str));
        });
        self.reproject_cursors(doc, self_identity_key, now_ms);
    }

    #[cfg(feature = "ssr")]
    pub fn apply_remote_cursor_payload(
        &self,
        _payload: &ScratchpadCursorPayload,
        _doc: &LoroDoc,
        _self_identity_key: &str,
        _now_ms: i64,
    ) {
    }

    #[cfg(not(feature = "ssr"))]
    pub fn remove_remote_cursor_by_client(
        &self,
        did_peer: &str,
        client_id: &str,
        doc: &LoroDoc,
        self_identity_key: &str,
        now_ms: i64,
    ) {
        let _ = self.runtime.try_with_value(|rt| {
            let matching_keys: Vec<String> = {
                let store = rt.store.borrow();
                store
                    .get_all_states()
                    .into_iter()
                    .filter_map(|(k, v)| {
                        let LoroValue::String(s) = v else {
                            return None;
                        };
                        let p = serde_json::from_str::<ScratchpadCursorPayload>(s.as_str()).ok()?;
                        if (!client_id.is_empty() && p.client_id == client_id)
                            || (client_id.is_empty() && !did_peer.is_empty() && p.did_peer == did_peer)
                        {
                            Some(k)
                        } else {
                            None
                        }
                    })
                    .collect()
            };
            let store = rt.store.borrow();
            for k in &matching_keys {
                store.delete(k);
            }
        });
        self.reproject_cursors(doc, self_identity_key, now_ms);
    }

    #[cfg(feature = "ssr")]
    pub fn remove_remote_cursor_by_client(
        &self,
        _did_peer: &str,
        _client_id: &str,
        _doc: &LoroDoc,
        _self_identity_key: &str,
        _now_ms: i64,
    ) {
    }

    #[cfg(not(feature = "ssr"))]
    #[allow(clippy::too_many_arguments)]
    pub fn build_local_cursor_payload(
        &self,
        doc: &LoroDoc,
        did_peer: &str,
        persona_did: &str,
        display_name: &str,
        avatar_thumb_url: &str,
        color: &str,
        field: &str,
        anchor_u16: usize,
        head_u16: usize,
        is_typing: bool,
    ) -> Option<ScratchpadCursorPayload> {
        let text: LoroText = doc.get_text(field);
        let text_str = text.to_string();
        let anchor_char = utf16_to_char_offset(&text_str, anchor_u16);
        let head_char = utf16_to_char_offset(&text_str, head_u16);
        let head_b64 = encode_loro_cursor_b64(&text, head_char, Side::Right);
        let anchor_b64 = encode_loro_cursor_b64(&text, anchor_char, Side::Right);
        let now_ms = js_sys::Date::now() as i64;
        Some(ScratchpadCursorPayload {
            client_id: self.local_client_id.clone(),
            did_peer: did_peer.to_string(),
            persona_did: persona_did.to_string(),
            display_name: display_name.to_string(),
            avatar_thumb_url: avatar_thumb_url.to_string(),
            color: color.to_string(),
            field: field.to_string(),
            head_cursor_b64: head_b64,
            anchor_cursor_b64: anchor_b64,
            fallback_head_char: head_char,
            fallback_anchor_char: anchor_char,
            is_typing,
            updated_at_ms: now_ms,
        })
    }

    #[cfg(feature = "ssr")]
    #[allow(clippy::too_many_arguments)]
    pub fn build_local_cursor_payload(
        &self,
        _doc: &LoroDoc,
        _did_peer: &str,
        _persona_did: &str,
        _display_name: &str,
        _avatar_thumb_url: &str,
        _color: &str,
        _field: &str,
        _anchor_u16: usize,
        _head_u16: usize,
        _is_typing: bool,
    ) -> Option<ScratchpadCursorPayload> {
        None
    }

    #[cfg(not(feature = "ssr"))]
    #[allow(clippy::too_many_arguments)]
    pub fn publish_local_cursor(
        &self,
        alive: AliveGuard,
        scratchpad_id: &str,
        auth_config: ReadSignal<Option<AuthConfigResponse>>,
        initial_jwt: ReadSignal<Option<String>>,
        doc: &LoroDoc,
        did_peer: &str,
        persona_did: &str,
        display_name: &str,
        avatar_thumb_url: &str,
        color: &str,
        field: &str,
        anchor_u16: usize,
        head_u16: usize,
        is_typing: bool,
    ) {
        let Some(payload) = self.build_local_cursor_payload(
            doc,
            did_peer,
            persona_did,
            display_name,
            avatar_thumb_url,
            color,
            field,
            anchor_u16,
            head_u16,
            is_typing,
        ) else {
            return;
        };
        let identity_key = if persona_did.is_empty() {
            did_peer.to_string()
        } else {
            format!("{did_peer}:{persona_did}")
        };
        let store_key = format!("{identity_key}:{}", self.local_client_id);
        let Ok(json_str) = serde_json::to_string(&payload) else {
            return;
        };

        let mut sent_over_ws = false;
        let _ = self.runtime.try_with_value(|rt| {
            *rt.last_local_store_key.borrow_mut() = store_key.clone();
            let bytes = {
                let store = rt.store.borrow();
                store.set(&store_key, LoroValue::from(json_str));
                store.encode(&store_key)
            };
            if !bytes.is_empty() {
                if let Some(ws) = rt.ws.borrow().as_ref() {
                    if ws.ready_state() == web_sys::WebSocket::OPEN
                        && ws.send_with_u8_array(&bytes).is_ok()
                    {
                        sent_over_ws = true;
                    }
                }
            }
            if !sent_over_ws && !scratchpad_id.is_empty() {
                *rt.pending_http_payload.borrow_mut() = Some(payload.clone());
                let pending_ref = rt.pending_http_payload.clone();
                let ws_ref = rt.ws.clone();
                let pad_id = scratchpad_id.to_string();
                let expected_did = did_peer.to_string();
                let active_flag = self.active_flag.clone();
                let room_gen_ref = Arc::clone(&self.room_gen);
                let captured_gen = room_gen_ref.load(Ordering::SeqCst);
                let debounce = rt.http_debounce;
                let room_scope = rt.room_scope;
                leptos::task::spawn_local(async move {
                    if !debounce.wait_ms(85).await {
                        return;
                    }
                    if !alive.is_alive()
                        || !room_scope.is_alive()
                        || !active_flag.load(Ordering::SeqCst)
                        || room_gen_ref.load(Ordering::SeqCst) != captured_gen
                    {
                        return;
                    }
                    let ws_is_open = ws_ref
                        .borrow()
                        .as_ref()
                        .is_some_and(|w| w.ready_state() == web_sys::WebSocket::OPEN);
                    let latest_cursor = pending_ref.borrow_mut().take();
                    if ws_is_open {
                        return;
                    }
                    let Some(cursor_val) = latest_cursor else {
                        return;
                    };
                    let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                        return;
                    };
                    if !alive.is_alive()
                        || !room_scope.is_alive()
                        || !active_flag.load(Ordering::SeqCst)
                        || room_gen_ref.load(Ordering::SeqCst) != captured_gen
                    {
                        return;
                    }
                    if let Ok(req) = crate::models::authed_post("/api/scratchpad/presence", Some(&jwt))
                        .abort_signal(room_scope.abort_signal().as_ref())
                        .json(&serde_json::json!({
                            "scratchpadId": pad_id,
                            "expectedDid": expected_did,
                            "cursor": cursor_val,
                        }))
                    {
                        let _ = req.send().await;
                    }
                });
            }
        });
    }

    #[cfg(feature = "ssr")]
    #[allow(clippy::too_many_arguments)]
    pub fn publish_local_cursor(
        &self,
        _alive: AliveGuard,
        _scratchpad_id: &str,
        _auth_config: ReadSignal<Option<AuthConfigResponse>>,
        _initial_jwt: ReadSignal<Option<String>>,
        _doc: &LoroDoc,
        _did_peer: &str,
        _persona_did: &str,
        _display_name: &str,
        _avatar_thumb_url: &str,
        _color: &str,
        _field: &str,
        _anchor_u16: usize,
        _head_u16: usize,
        _is_typing: bool,
    ) {
    }

    #[cfg(not(feature = "ssr"))]
    pub fn close_and_clear(&self, self_identity_key: &str) {
        self.active_flag.store(false, Ordering::SeqCst);
        self.room_gen.fetch_add(1, Ordering::SeqCst);
        let explicit_key = self_identity_key.trim().to_string();
        let _ = self.runtime.try_with_value(|rt| {
            rt.http_debounce.cancel();
            rt.room_scope.dispose();
            *rt.pending_http_payload.borrow_mut() = None;
            let effective_key = if !explicit_key.is_empty() {
                explicit_key
            } else {
                rt.last_local_store_key.borrow().clone()
            };
            let delete_bytes = if effective_key.is_empty() {
                Vec::new()
            } else {
                let store_key = if effective_key.ends_with(&format!(":{}", self.local_client_id)) {
                    effective_key
                } else {
                    format!("{effective_key}:{}", self.local_client_id)
                };
                let store = rt.store.borrow();
                store.delete(&store_key);
                store.encode(&store_key)
            };
            if let Some(ws) = rt.ws.borrow_mut().take() {
                if ws.ready_state() == web_sys::WebSocket::OPEN && !delete_bytes.is_empty() {
                    let _ = ws.send_with_u8_array(&delete_bytes);
                }
                ws.set_onopen(None);
                ws.set_onmessage(None);
                ws.set_onclose(None);
                ws.set_onerror(None);
                let _ = ws.close();
            }
            if let Some(done_arc) = rt.ws_done.borrow_mut().take() {
                done_arc.store(true, Ordering::SeqCst);
            }
            if let Some(waker_ref) = rt.ws_waker.borrow_mut().take() {
                if let Some(w) = waker_ref.borrow_mut().take() {
                    w.wake();
                }
            }
        });
    }

    #[cfg(feature = "ssr")]
    pub fn close_and_clear(&self, _self_identity_key: &str) {
        self.active_flag.store(false, Ordering::SeqCst);
        self.room_gen.fetch_add(1, Ordering::SeqCst);
    }
}

#[cfg(not(feature = "ssr"))]
#[allow(clippy::too_many_arguments)]
pub fn spawn_scratchpad_presence_ws(
    alive: AliveGuard,
    room_gen: u64,
    room_scope: OwnerScope,
    scratchpad_id: String,
    self_identity_key: String,
    joined_label_tpl: String,
    left_label_tpl: String,
    auth_config: ReadSignal<Option<AuthConfigResponse>>,
    initial_jwt: ReadSignal<Option<String>>,
    snapshot_bytes: ReadSignal<Vec<u8>>,
    handle: PresenceClientHandle,
) {
    use serde::Deserialize;
    use wasm_bindgen::{closure::Closure, JsCast};

    #[derive(Deserialize)]
    struct TicketResponse {
        ticket: String,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct PresenceLeaveMsg {
        kind: String,
        #[serde(default)]
        did_peer: String,
    }

    leptos::task::spawn_local(async move {
        let mut backoff_ms = 2000_i32;
        let known_peers: Rc<RefCell<BTreeMap<String, String>>> =
            Rc::new(RefCell::new(BTreeMap::new()));

        while alive.is_alive() && room_scope.is_alive() && handle.is_room_gen_current(room_gen) {
            if !crate::models::wait_until_document_visible(room_scope).await
                || !alive.is_alive()
                || !handle.is_room_gen_current(room_gen)
            {
                break;
            }
            let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                if !alive.is_alive() || !room_scope.is_alive() || !handle.is_room_gen_current(room_gen) {
                    break;
                }
                if !room_scope.sleep_ms(backoff_ms).await {
                    break;
                }
                backoff_ms = (backoff_ms * 2).min(300_000);
                continue;
            };
            if !alive.is_alive() || !room_scope.is_alive() || !handle.is_room_gen_current(room_gen) {
                break;
            }

            let mut auth_conflict = false;
            let ticket_opt = match crate::models::authed_post("/api/events/ticket", Some(&jwt))
                .abort_signal(room_scope.abort_signal().as_ref())
                .send()
                .await
            {
                Ok(resp) if resp.ok() => resp.json::<TicketResponse>().await.ok().map(|t| t.ticket),
                Ok(resp) if matches!(resp.status(), 401 | 403 | 409) => {
                    auth_conflict = true;
                    None
                }
                _ => None,
            };

            if auth_conflict {
                break;
            }
            if !alive.is_alive() || !room_scope.is_alive() || !handle.is_room_gen_current(room_gen) {
                break;
            }
            let Some(ticket) = ticket_opt else {
                if !room_scope.sleep_ms(backoff_ms).await {
                    break;
                }
                backoff_ms = (backoff_ms * 2).min(300_000);
                continue;
            };

            let Some(ws_url) = web_sys::window().and_then(|w| {
                let loc = w.location();
                let proto = loc.protocol().ok()?;
                let host = loc.host().ok()?;
                let ws_scheme = if proto == "https:" { "wss" } else { "ws" };
                let enc_pad = js_sys::encode_uri_component(&scratchpad_id)
                    .as_string()
                    .unwrap_or_else(|| scratchpad_id.clone());
                let enc_ticket = js_sys::encode_uri_component(&ticket)
                    .as_string()
                    .unwrap_or(ticket);
                Some(format!(
                    "{ws_scheme}://{host}/api/scratchpad/{enc_pad}/presence?ticket={enc_ticket}"
                ))
            }) else {
                break;
            };

            let Ok(ws) = web_sys::WebSocket::new(&ws_url) else {
                if !room_scope.sleep_ms(backoff_ms).await {
                    break;
                }
                backoff_ms = (backoff_ms * 2).min(300_000);
                continue;
            };
            ws.set_binary_type(web_sys::BinaryType::Arraybuffer);
            let done_flag = Arc::new(AtomicBool::new(false));
            let opened_flag = Rc::new(AtomicBool::new(false));
            let waker: Rc<RefCell<Option<std::task::Waker>>> = Rc::new(RefCell::new(None));
            if !handle.is_room_gen_current(room_gen) {
                let _ = ws.close();
                break;
            }
            let _ = handle.runtime.try_with_value(|rt| {
                *rt.ws.borrow_mut() = Some(ws.clone());
                *rt.ws_done.borrow_mut() = Some(done_flag.clone());
                *rt.ws_waker.borrow_mut() = Some(waker.clone());
            });

            struct WsWait {
                done: Arc<AtomicBool>,
                waker: Rc<RefCell<Option<std::task::Waker>>>,
            }
            impl std::future::Future for WsWait {
                type Output = ();
                fn poll(
                    self: std::pin::Pin<&mut Self>,
                    cx: &mut std::task::Context<'_>,
                ) -> std::task::Poll<()> {
                    if self.done.load(Ordering::SeqCst) {
                        std::task::Poll::Ready(())
                    } else {
                        *self.waker.borrow_mut() = Some(cx.waker().clone());
                        std::task::Poll::Pending
                    }
                }
            }

            let ws_open = ws.clone();
            let handle_open = handle.clone();
            let opened_on_open = opened_flag.clone();
            let on_open = Closure::wrap(Box::new(move |_ev: web_sys::Event| {
                if !handle_open.is_room_gen_current(room_gen) {
                    return;
                }
                opened_on_open.store(true, Ordering::SeqCst);
                let _ = handle_open.runtime.try_with_value(|rt| {
                    let encoded = {
                        let store = rt.store.borrow();
                        store.encode_all()
                    };
                    if !encoded.is_empty() && ws_open.ready_state() == web_sys::WebSocket::OPEN {
                        let _ = ws_open.send_with_u8_array(&encoded);
                    }
                });
            }) as Box<dyn FnMut(web_sys::Event)>);
            ws.set_onopen(Some(on_open.as_ref().unchecked_ref()));

            let alive_msg = alive;
            let handle_msg = handle.clone();
            let self_key_msg = self_identity_key.clone();
            let peers_msg = known_peers.clone();
            let join_tpl = joined_label_tpl.clone();
            let leave_tpl = left_label_tpl.clone();
            let on_msg = Closure::wrap(Box::new(move |ev: web_sys::MessageEvent| {
                if !alive_msg.is_alive() || !handle_msg.is_room_gen_current(room_gen) {
                    return;
                }
                let data = ev.data();
                if let Ok(abuf) = data.clone().dyn_into::<js_sys::ArrayBuffer>() {
                    let arr = js_sys::Uint8Array::new(&abuf);
                    let bytes = arr.to_vec();
                    let _ = handle_msg.runtime.try_with_value(|rt| {
                        let store = rt.store.borrow();
                        let _ = store.apply(&bytes);
                    });
                    let snap = snapshot_bytes.try_get_untracked().unwrap_or_default();
                    let doc = if snap.is_empty() {
                        LoroDoc::new()
                    } else {
                        LoroDoc::from_snapshot(&snap).unwrap_or_else(|_| LoroDoc::new())
                    };
                    let now_ms = js_sys::Date::now() as i64;
                    handle_msg.reproject_cursors(&doc, &self_key_msg, now_ms);
                    if let Some(cursors) = handle_msg.remote_cursors.try_get_untracked() {
                        let mut prev = peers_msg.borrow_mut();
                        let next_keys: HashSet<String> =
                            cursors.iter().map(|c| c.identity_key.clone()).collect();
                        for c in &cursors {
                            if !prev.contains_key(&c.identity_key) {
                                let _ = handle_msg.join_leave_notice.try_set(format!(
                                    "{} {}",
                                    c.display_name, join_tpl
                                ));
                                prev.insert(c.identity_key.clone(), c.display_name.clone());
                            }
                        }
                        let departed: Vec<(String, String)> = prev
                            .iter()
                            .filter(|(k, _)| !next_keys.contains(*k))
                            .map(|(k, v)| (k.clone(), v.clone()))
                            .collect();
                        for (k, name) in departed {
                            prev.remove(&k);
                            let _ = handle_msg
                                .join_leave_notice
                                .try_set(format!("{name} {leave_tpl}"));
                        }
                    }
                } else if let Some(txt) = data.as_string() {
                    if let Ok(leave) = serde_json::from_str::<PresenceLeaveMsg>(&txt) {
                        if leave.kind == "presence_leave" && !leave.did_peer.is_empty() {
                            let snap = snapshot_bytes.try_get_untracked().unwrap_or_default();
                            let doc = if snap.is_empty() {
                                LoroDoc::new()
                            } else {
                                LoroDoc::from_snapshot(&snap).unwrap_or_else(|_| LoroDoc::new())
                            };
                            let now_ms = js_sys::Date::now() as i64;
                            handle_msg.remove_remote_cursor_by_client(
                                &leave.did_peer,
                                "",
                                &doc,
                                &self_key_msg,
                                now_ms,
                            );
                        }
                    }
                }
            }) as Box<dyn FnMut(web_sys::MessageEvent)>);
            ws.set_onmessage(Some(on_msg.as_ref().unchecked_ref()));

            let done_close = done_flag.clone();
            let waker_close = waker.clone();
            let on_close = Closure::wrap(Box::new(move |_ev: web_sys::CloseEvent| {
                done_close.store(true, Ordering::SeqCst);
                if let Some(w) = waker_close.borrow_mut().take() {
                    w.wake();
                }
            }) as Box<dyn FnMut(web_sys::CloseEvent)>);
            ws.set_onclose(Some(on_close.as_ref().unchecked_ref()));

            let done_err = done_flag.clone();
            let waker_err = waker.clone();
            let on_error = Closure::wrap(Box::new(move |_ev: web_sys::ErrorEvent| {
                done_err.store(true, Ordering::SeqCst);
                if let Some(w) = waker_err.borrow_mut().take() {
                    w.wake();
                }
            }) as Box<dyn FnMut(web_sys::ErrorEvent)>);
            ws.set_onerror(Some(on_error.as_ref().unchecked_ref()));

            WsWait {
                done: done_flag,
                waker,
            }
            .await;

            ws.set_onopen(None);
            ws.set_onmessage(None);
            ws.set_onclose(None);
            ws.set_onerror(None);
            let _ = ws.close();
            if handle.is_room_gen_current(room_gen) {
                let _ = handle.runtime.try_with_value(|rt| {
                    *rt.ws.borrow_mut() = None;
                    *rt.ws_done.borrow_mut() = None;
                    *rt.ws_waker.borrow_mut() = None;
                });
            }
            drop(on_open);
            drop(on_msg);
            drop(on_close);
            drop(on_error);

            if !alive.is_alive() || !room_scope.is_alive() || !handle.is_room_gen_current(room_gen) {
                break;
            }
            if opened_flag.load(Ordering::SeqCst) {
                backoff_ms = 2000;
            } else {
                backoff_ms = (backoff_ms * 2).min(300_000);
            }
            if !room_scope.sleep_ms(backoff_ms).await {
                break;
            }
        }
    });
}

#[cfg(feature = "ssr")]
#[allow(clippy::too_many_arguments)]
pub fn spawn_scratchpad_presence_ws(
    _alive: AliveGuard,
    _room_gen: u64,
    _room_scope: OwnerScope,
    _scratchpad_id: String,
    _self_identity_key: String,
    _joined_label_tpl: String,
    _left_label_tpl: String,
    _auth_config: ReadSignal<Option<AuthConfigResponse>>,
    _initial_jwt: ReadSignal<Option<String>>,
    _snapshot_bytes: ReadSignal<Vec<u8>>,
    _handle: PresenceClientHandle,
) {
}

#[cfg(not(feature = "ssr"))]
fn measure_field_cursor_boxes(
    field_name: &str,
    field_el: &web_sys::Element,
    mirror_el: &web_sys::Element,
    field_text: &str,
    cursors: &[RemoteCursorVisual],
    default_caret_height: f64,
    clip_to_viewport: bool,
) -> Vec<MeasuredCursorBox> {
    let Some(doc) = web_sys::window().and_then(|w| w.document()) else {
        return Vec::new();
    };

    let client_w = field_el.client_width();
    if client_w > 0 {
        let _ = mirror_el.set_attribute("style", &format!("width: {client_w}px;"));
    }
    let clip_h = field_el.client_height() as f64;
    let mirror_rect = mirror_el.get_bounding_client_rect();
    let scroll_top = field_el.scroll_top() as f64;
    let scroll_left = field_el.scroll_left() as f64;

    let chars: Vec<char> = field_text.chars().collect();
    let total_chars = chars.len();
    let mut boxes = Vec::new();

    for c in cursors {
        if c.field != field_name {
            continue;
        }
        let head_char = utf16_to_char_offset(field_text, c.head_utf16).min(total_chars);
        let anchor_char = utf16_to_char_offset(field_text, c.anchor_utf16).min(total_chars);
        let sel_start = head_char.min(anchor_char);
        let sel_end = head_char.max(anchor_char);

        while let Some(child) = mirror_el.first_child() {
            let _ = mirror_el.remove_child(&child);
        }

        let append_span = |text_slice: &str, class_name: Option<&str>| -> Option<web_sys::Element> {
            let span = doc.create_element("span").ok()?;
            if let Some(cls) = class_name {
                let _ = span.set_attribute("class", cls);
            }
            span.set_text_content(Some(text_slice));
            let _ = mirror_el.append_child(&span);
            Some(span)
        };

        let prefix_str: String = chars[..sel_start].iter().collect();
        let selected_str: String = chars[sel_start..sel_end].iter().collect();
        let suffix_raw: String = chars[sel_end..].iter().collect();
        let suffix_str = if suffix_raw.is_empty() || suffix_raw.ends_with('\n') {
            format!("{suffix_raw}\u{200b}")
        } else {
            suffix_raw
        };

        if !prefix_str.is_empty() {
            let _ = append_span(&prefix_str, None);
        }

        let mut start_mark = None;
        let mut end_mark = None;
        let mut selection_rects = Vec::new();

        if sel_start == sel_end {
            start_mark = append_span("\u{200b}", Some("exo-mirror-mark"));
        } else {
            if head_char == sel_start {
                start_mark = append_span("\u{200b}", Some("exo-mirror-mark"));
            }
            for seg in selected_str.split_inclusive('\n') {
                if let Some(seg_el) = append_span(seg, Some("exo-mirror-sel-seg")) {
                    let r = seg_el.get_bounding_client_rect();
                    if r.width() > 0.0 || r.height() > 0.0 {
                        let s_top = r.top() - mirror_rect.top() - scroll_top;
                        let s_height = r.height().max(16.0);
                        if !clip_to_viewport
                            || clip_h <= 0.0
                            || (s_top + s_height >= 0.0 && s_top <= clip_h)
                        {
                            selection_rects.push(MeasuredSelectionRect {
                                left: (r.left() - mirror_rect.left() - scroll_left).max(0.0),
                                top: s_top.max(0.0),
                                width: r.width().max(4.0),
                                height: s_height,
                            });
                        }
                    }
                }
            }
            if head_char != sel_start {
                end_mark = append_span("\u{200b}", Some("exo-mirror-mark"));
            }
        }

        let _ = append_span(&suffix_str, None);

        if let Some(mark) = end_mark.or(start_mark) {
            let rect = mark.get_bounding_client_rect();
            let raw_top = rect.top() - mirror_rect.top() - scroll_top;
            let caret_height = if rect.height() > 6.0 {
                rect.height()
            } else {
                default_caret_height
            };
            if clip_to_viewport && clip_h > 0.0 && (raw_top + caret_height < 0.0 || raw_top > clip_h) {
                continue;
            }
            let caret_left = (rect.left() - mirror_rect.left() - scroll_left).max(0.0);
            let caret_top = raw_top.max(0.0);
            boxes.push(MeasuredCursorBox {
                key: c.identity_key.clone(),
                label: c.display_name.clone(),
                color: c.color.clone(),
                caret_left,
                caret_top,
                caret_height,
                rects: selection_rects,
                is_typing: c.is_typing,
            });
        }
    }

    while let Some(child) = mirror_el.first_child() {
        let _ = mirror_el.remove_child(&child);
    }

    boxes
}

/// Measures wrapped multi-line caret and selection coordinates inside the Scratchpad body textarea.
#[cfg(not(feature = "ssr"))]
pub fn measure_body_cursor_boxes(
    body_ref: NodeRef<leptos::html::Textarea>,
    mirror_ref: NodeRef<leptos::html::Div>,
    body_text: &str,
    cursors: &[RemoteCursorVisual],
) -> Vec<MeasuredCursorBox> {
    let Some(textarea) = body_ref.try_get_untracked().flatten() else {
        return Vec::new();
    };
    let Some(mirror) = mirror_ref.try_get_untracked().flatten() else {
        return Vec::new();
    };
    measure_field_cursor_boxes(
        "body",
        textarea.as_ref(),
        mirror.as_ref(),
        body_text,
        cursors,
        22.0,
        true,
    )
}

#[cfg(feature = "ssr")]
pub fn measure_body_cursor_boxes(
    _body_ref: NodeRef<leptos::html::Textarea>,
    _mirror_ref: NodeRef<leptos::html::Div>,
    _body_text: &str,
    _cursors: &[RemoteCursorVisual],
) -> Vec<MeasuredCursorBox> {
    Vec::new()
}

/// Measures caret and selection coordinates inside the Scratchpad title input.
#[cfg(not(feature = "ssr"))]
pub fn measure_title_cursor_boxes(
    title_ref: NodeRef<leptos::html::Input>,
    mirror_ref: NodeRef<leptos::html::Div>,
    title_text: &str,
    cursors: &[RemoteCursorVisual],
) -> Vec<MeasuredCursorBox> {
    let Some(input) = title_ref.try_get_untracked().flatten() else {
        return Vec::new();
    };
    let Some(mirror) = mirror_ref.try_get_untracked().flatten() else {
        return Vec::new();
    };
    measure_field_cursor_boxes(
        "title",
        input.as_ref(),
        mirror.as_ref(),
        title_text,
        cursors,
        28.0,
        false,
    )
}

#[cfg(feature = "ssr")]
pub fn measure_title_cursor_boxes(
    _title_ref: NodeRef<leptos::html::Input>,
    _mirror_ref: NodeRef<leptos::html::Div>,
    _title_text: &str,
    _cursors: &[RemoteCursorVisual],
) -> Vec<MeasuredCursorBox> {
    Vec::new()
}

/// Active document participant occupancy strip + polite screen-reader join/leave announcements.
#[component]
pub fn DocumentOccupancyBar(
    cursors: ReadSignal<Vec<RemoteCursorVisual>>,
    join_leave_notice: ReadSignal<String>,
) -> impl IntoView {
    let i18n = use_i18n();
    let _alive = use_alive_guard();

    view! {
        <div class="exo-doc-occupancy-wrap">
            <Show when=move || !cursors.try_get().unwrap_or_default().is_empty()>
                <div
                    class="exo-doc-occupancy"
                    aria-label=move || i18n.tr("scratchpad_occupancy_aria", "Active collaborators in this document")
                >
                    {move || {
                        cursors
                            .try_get()
                            .unwrap_or_default()
                            .into_iter()
                            .map(|c| {
                                let init = c
                                    .display_name
                                    .chars()
                                    .next()
                                    .unwrap_or('C')
                                    .to_uppercase()
                                    .to_string();
                                let ring_style = format!("border-color: {};", c.color);
                                let dot_style = format!("background-color: {};", c.color);
                                let field_txt = if c.field == "title" {
                                    i18n.tr("scratchpad_editing_title", "editing title")
                                } else {
                                    i18n.tr("scratchpad_editing_body", "editing body")
                                };
                                let tooltip = format!("{} ({field_txt})", c.display_name);
                                let c_name_alt = c.display_name.clone();
                                view! {
                                    <span class="exo-occupancy-chip" title=tooltip>
                                        <span class="exo-occupancy-avatar-ring" style=ring_style>
                                            {if is_safe_avatar_url(&c.avatar_thumb_url) {
                                                view! {
                                                    <img
                                                        src=c.avatar_thumb_url
                                                        alt=c_name_alt
                                                        class="exo-avatar-inline"
                                                    />
                                                }
                                                .into_any()
                                            } else {
                                                view! {
                                                    <span class="exo-avatar-inline">{init}</span>
                                                }
                                                .into_any()
                                            }}
                                        </span>
                                        <span class="exo-occupancy-name">{c.display_name}</span>
                                        <span
                                            class=if c.is_typing {
                                                "exo-occupancy-dot exo-occupancy-dot-typing"
                                            } else {
                                                "exo-occupancy-dot"
                                            }
                                            style=dot_style
                                            aria-hidden="true"
                                        />
                                    </span>
                                }
                            })
                            .collect_view()
                    }}
                </div>
            </Show>

            <span class="exo-sr-only" aria-live="polite" aria-atomic="true">
                {move || join_leave_notice.try_get().unwrap_or_default()}
            </span>
        </div>
    }
}

/// Purely visual floating collaborator cursors & translucent selections.
/// Floating Display Name pill renders strictly while `b.is_typing` is true.
#[component]
pub fn LoroCursorOverlay(boxes: ReadSignal<Vec<MeasuredCursorBox>>) -> impl IntoView {
    view! {
        <div class="exo-cursor-overlay" aria-hidden="true">
            {move || {
                boxes
                    .try_get()
                    .unwrap_or_default()
                    .into_iter()
                    .map(|b| {
                        let caret_style = format!(
                            "left: {:.1}px; top: {:.1}px; height: {:.1}px; background-color: {};",
                            b.caret_left, b.caret_top, b.caret_height, b.color
                        );
                        let flag_style = format!("background-color: {};", b.color);
                        let caret_cls = if b.is_typing {
                            "exo-remote-caret exo-remote-caret-typing"
                        } else {
                            "exo-remote-caret"
                        };
                        let sel_color = b.color.clone();
                        view! {
                            <>
                                {b.rects
                                    .into_iter()
                                    .map(|r| {
                                        let r_style = format!(
                                            "left: {:.1}px; top: {:.1}px; width: {:.1}px; height: {:.1}px; background-color: {};",
                                            r.left, r.top, r.width, r.height, sel_color
                                        );
                                        view! { <div class="exo-remote-sel" style=r_style /> }
                                    })
                                    .collect_view()}

                                <div class=caret_cls style=caret_style>
                                    {b.is_typing.then(|| view! {
                                        <span class="exo-remote-caret-flag" style=flag_style>
                                            {b.label}
                                        </span>
                                    })}
                                </div>
                            </>
                        }
                    })
                    .collect_view()
            }}
        </div>
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{collaborator_color_for_did, encode_loro_cursor_b64};
    use loro::cursor::Side;

    #[test]
    fn presence_extract_cursors_tracks_prefix_insertion_and_filters_self() {
        let doc = LoroDoc::new();
        let text = doc.get_text("body");
        text.insert(0, "Chapter One").expect("insert body");
        doc.commit();

        let cursor_b64 = encode_loro_cursor_b64(&text, 8, Side::Right);
        // Simulate concurrent prefix insertion
        text.insert(0, "Draft: ").expect("prefix insert");
        doc.commit();

        let store = EphemeralStore::new(30_000);
        let remote_payload = ScratchpadCursorPayload {
            client_id: "tab-remote".to_string(),
            did_peer: "did:peer:bob".to_string(),
            persona_did: "did:peer:bob-p1".to_string(),
            display_name: "Bob".to_string(),
            avatar_thumb_url: String::new(),
            color: collaborator_color_for_did("did:peer:bob:did:peer:bob-p1").to_string(),
            field: "body".to_string(),
            head_cursor_b64: cursor_b64.clone(),
            anchor_cursor_b64: cursor_b64.clone(),
            fallback_head_char: 8,
            fallback_anchor_char: 8,
            is_typing: true,
            updated_at_ms: 1_700_000_000_000,
        };
        let self_payload = ScratchpadCursorPayload {
            client_id: "tab-self".to_string(),
            did_peer: "did:peer:alice".to_string(),
            persona_did: "did:peer:alice-p1".to_string(),
            display_name: "Alice".to_string(),
            avatar_thumb_url: String::new(),
            color: "#1a73e8".to_string(),
            field: "body".to_string(),
            head_cursor_b64: cursor_b64.clone(),
            anchor_cursor_b64: cursor_b64,
            fallback_head_char: 8,
            fallback_anchor_char: 8,
            is_typing: false,
            updated_at_ms: 1_700_000_000_000,
        };

        store.set(
            "did:peer:bob:did:peer:bob-p1:tab-remote",
            LoroValue::from(serde_json::to_string(&remote_payload).unwrap()),
        );
        store.set(
            "did:peer:alice:did:peer:alice-p1:tab-self",
            LoroValue::from(serde_json::to_string(&self_payload).unwrap()),
        );

        let extracted = extract_remote_cursors_from_store(
            &store,
            &doc,
            "tab-self",
            "did:peer:alice:did:peer:alice-p1",
            1_700_000_001_000,
        );
        assert_eq!(extracted.len(), 1);
        assert_eq!(extracted[0].display_name, "Bob");
        assert!(extracted[0].is_typing);
        // "Draft: " is 7 UTF-16 chars + original offset 8 = 15
        assert_eq!(extracted[0].head_utf16, 15);

        // When typing goes quiet past 2.4s, cursor remains visible with is_typing=false
        let decayed = extract_remote_cursors_from_store(
            &store,
            &doc,
            "tab-self",
            "did:peer:alice:did:peer:alice-p1",
            1_700_000_005_000,
        );
        assert_eq!(decayed.len(), 1);
        assert!(!decayed[0].is_typing);
    }
}
