use std::collections::HashMap;
#[cfg(not(feature = "ssr"))]
use std::rc::Rc;
#[cfg(not(feature = "ssr"))]
use std::sync::atomic::{AtomicBool, Ordering};

use leptos::prelude::*;

use crate::models::{use_alive_guard, AliveGuard, AuthConfigResponse, LivePatchEvent};

/// Global App-Wide Live UI Subscription & Arrival Motion Registry (ADR 009).
/// Supports store-agnostic "cloud" (PostgreSQL/SSE) and "willow" (local store) origins.
#[derive(Clone, Copy)]
pub struct LiveSyncState {
    pub alive: AliveGuard,
    pub connected: RwSignal<bool>,
    pub content_arriving: RwSignal<bool>,
    pub arrival_seq: RwSignal<u64>,
    pub last_event: RwSignal<Option<LivePatchEvent>>,
    #[cfg_attr(feature = "ssr", allow(dead_code))]
    pub last_origin: RwSignal<String>,
    pub pulse_seq: RwSignal<u64>,
    pub resync_seq: RwSignal<u64>,
    pub active_animations: RwSignal<HashMap<String, (&'static str, u64)>>,
}

impl LiveSyncState {
    pub fn new() -> Self {
        Self {
            alive: use_alive_guard(),
            connected: RwSignal::new(false),
            content_arriving: RwSignal::new(false),
            arrival_seq: RwSignal::new(0),
            last_event: RwSignal::new(None),
            last_origin: RwSignal::new("cloud".to_string()),
            pulse_seq: RwSignal::new(0),
            resync_seq: RwSignal::new(0),
            active_animations: RwSignal::new(HashMap::new()),
        }
    }

    #[cfg_attr(feature = "ssr", allow(dead_code))]
    pub fn bump_resync(&self) {
        let next = self.resync_seq.try_get_untracked().unwrap_or(0) + 1;
        let _ = self.resync_seq.try_set(next);
    }

    #[cfg_attr(feature = "ssr", allow(dead_code))]
    fn should_pulse_entity(ev: &LivePatchEvent) -> bool {
        match ev.entity_kind.as_str() {
            "notification" | "work" | "adr" => true,
            "scratchpad" => ev.op != "loro_delta" && ev.op != "presence_cursor",
            _ => false,
        }
    }

    #[cfg_attr(feature = "ssr", allow(dead_code))]
    pub fn record_event(&self, ev: LivePatchEvent) {
        if !self.alive.is_alive() {
            return;
        }
        let should_pulse = Self::should_pulse_entity(&ev);
        let key = format!("{}:{}", ev.entity_kind, ev.entity_id);
        let cls = if ev.op == "insert" {
            "exo-live-insert"
        } else {
            "exo-live-update"
        };
        let next_seq = self.pulse_seq.try_get_untracked().unwrap_or(0) + 1;
        let _ = self.pulse_seq.try_set(next_seq);
        let _ = self.last_origin.try_set(ev.origin.clone());
        let _ = self.last_event.try_set(Some(ev));

        if !should_pulse {
            return;
        }

        let _ = self.active_animations.try_update(|map| {
            map.insert(key.clone(), (cls, next_seq));
        });

        let next_arrival = self.arrival_seq.try_get_untracked().unwrap_or(0) + 1;
        let _ = self.arrival_seq.try_set(next_arrival);
        let _ = self.content_arriving.try_set(true);

        let anim_map = self.active_animations;
        let arriving_sig = self.content_arriving;
        let arrival_seq_sig = self.arrival_seq;
        let alive = self.alive.clone();
        leptos::task::spawn_local(async move {
            crate::models::sleep_ms(1100).await;
            if !alive.is_alive() {
                return;
            }
            let _ = anim_map.try_update(|map| {
                if let Some((_, seq)) = map.get(&key) {
                    if *seq == next_seq {
                        map.remove(&key);
                    }
                }
            });
            crate::models::sleep_ms(700).await;
            if !alive.is_alive() {
                return;
            }
            if arrival_seq_sig.try_get_untracked() == Some(next_arrival) {
                let _ = arriving_sig.try_set(false);
            }
        });
    }

    pub fn anim_class(&self, entity_kind: &str, entity_id: &str) -> &'static str {
        let key = format!("{entity_kind}:{entity_id}");
        self.active_animations
            .get()
            .get(&key)
            .map(|(cls, _)| *cls)
            .unwrap_or("")
    }

    pub fn matches_kind(&self, kinds: &[&str]) -> bool {
        self.last_event
            .get()
            .is_some_and(|ev| kinds.contains(&ev.entity_kind.as_str()))
    }
}

pub fn use_live_sync() -> LiveSyncState {
    expect_context::<LiveSyncState>()
}

/// Start authenticated EventSource subscription using one-time /api/events/ticket exchange.
#[cfg(not(feature = "ssr"))]
pub fn spawn_live_sse_connector(
    live: LiveSyncState,
    auth_config: ReadSignal<Option<AuthConfigResponse>>,
    initial_jwt: ReadSignal<Option<String>>,
    active: Signal<bool>,
) {
    use crate::models::{authed_post, resolve_fresh_jwt, sleep_ms};
    use serde::Deserialize;
    use wasm_bindgen::{closure::Closure, JsCast};
    use web_sys::{EventSource, MessageEvent};

    #[derive(Deserialize)]
    struct TicketResponse {
        ticket: String,
    }

    let alive = live.alive.clone();
    let wake_flag = Rc::new(AtomicBool::new(false));
    let active_done_top: Rc<std::cell::RefCell<Option<Box<dyn FnOnce()>>>> =
        Rc::new(std::cell::RefCell::new(None));

    {
        let active_done_eff = active_done_top.clone();
        Effect::new(move |_| {
            if !active.get() {
                if let Some(done) = active_done_eff.borrow_mut().take() {
                    done();
                }
            }
        });
    }

    leptos::task::spawn_local(async move {
        let active_done = active_done_top;
        let immediate_wake = wake_flag;

        let wake_conn = {
            let active_done = active_done.clone();
            let immediate_wake = immediate_wake.clone();
            let live_wake = live.clone();
            let alive_wake = alive.clone();
            move || {
                if !alive_wake.is_alive() || !active.try_get_untracked().unwrap_or(false) {
                    return;
                }
                immediate_wake.store(true, Ordering::Relaxed);
                live_wake.bump_resync();
                if let Some(done) = active_done.borrow_mut().take() {
                    done();
                }
            }
        };

        let on_visibility = {
            let wake_conn = wake_conn.clone();
            Closure::wrap(Box::new(move |_ev: web_sys::Event| {
                let is_visible = web_sys::window()
                    .and_then(|w| w.document())
                    .map(|d| !d.hidden())
                    .unwrap_or(true);
                if is_visible {
                    wake_conn();
                }
            }) as Box<dyn FnMut(web_sys::Event)>)
        };
        let on_online = {
            let wake_conn = wake_conn.clone();
            Closure::wrap(Box::new(move |_ev: web_sys::Event| {
                wake_conn();
            }) as Box<dyn FnMut(web_sys::Event)>)
        };
        let on_focus = {
            let wake_conn = wake_conn.clone();
            Closure::wrap(Box::new(move |_ev: web_sys::Event| {
                wake_conn();
            }) as Box<dyn FnMut(web_sys::Event)>)
        };

        if let Some(win) = web_sys::window() {
            if let Some(doc) = win.document() {
                let _ = doc.add_event_listener_with_callback(
                    "visibilitychange",
                    on_visibility.as_ref().unchecked_ref(),
                );
            }
            let _ = win.add_event_listener_with_callback("online", on_online.as_ref().unchecked_ref());
            let _ = win.add_event_listener_with_callback("focus", on_focus.as_ref().unchecked_ref());
        }

        let mut backoff_ms = 1500_i32;
        while alive.is_alive() && active.try_get_untracked().unwrap_or(false) {
            immediate_wake.store(false, Ordering::Relaxed);
            let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                let _ = live.connected.try_set(false);
                sleep_ms(backoff_ms).await;
                backoff_ms = (backoff_ms * 2).min(15_000);
                continue;
            };
            if !alive.is_alive() || !active.try_get_untracked().unwrap_or(false) {
                break;
            }

            let mut auth_conflict = false;
            let ticket_opt = match authed_post("/api/events/ticket", Some(&jwt))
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
            if !alive.is_alive() || !active.try_get_untracked().unwrap_or(false) {
                break;
            }
            if auth_conflict {
                let _ = live.connected.try_set(false);
                break;
            }

            let Some(ticket) = ticket_opt else {
                let _ = live.connected.try_set(false);
                sleep_ms(backoff_ms).await;
                backoff_ms = (backoff_ms * 2).min(15_000);
                continue;
            };

            let stream_url = format!("/api/events/stream?ticket={ticket}");
            let Ok(es) = EventSource::new(&stream_url) else {
                let _ = live.connected.try_set(false);
                sleep_ms(backoff_ms).await;
                continue;
            };

            let (done_tx, done_rx) = futures_channel_oneshot();
            *active_done.borrow_mut() = Some(done_tx);
            let opened_ok = Rc::new(AtomicBool::new(false));

            let live_open = live.clone();
            let alive_open = alive.clone();
            let opened_flag = opened_ok.clone();
            let on_open = Closure::wrap(Box::new(move |_ev: web_sys::Event| {
                if !alive_open.is_alive() {
                    return;
                }
                opened_flag.store(true, Ordering::Relaxed);
                let _ = live_open.connected.try_set(true);
                live_open.bump_resync();
            }) as Box<dyn FnMut(web_sys::Event)>);
            let _ = es.add_event_listener_with_callback("open", on_open.as_ref().unchecked_ref());

            let live_patch = live.clone();
            let alive_patch = alive.clone();
            let on_patch = Closure::wrap(Box::new(move |ev: MessageEvent| {
                if !alive_patch.is_alive() {
                    return;
                }
                if let Some(raw) = ev.data().as_string() {
                    if let Ok(parsed) = serde_json::from_str::<LivePatchEvent>(&raw) {
                        live_patch.record_event(parsed);
                    }
                }
            }) as Box<dyn FnMut(MessageEvent)>);
            let _ = es.add_event_listener_with_callback(
                "live_patch",
                on_patch.as_ref().unchecked_ref(),
            );

            let live_err = live.clone();
            let alive_err = alive.clone();
            let es_err_close = es.clone();
            let done_err = active_done.clone();
            let on_err = Closure::wrap(Box::new(move |_ev: web_sys::Event| {
                if alive_err.is_alive() {
                    let _ = live_err.connected.try_set(false);
                }
                es_err_close.close();
                if let Some(notify) = done_err.borrow_mut().take() {
                    notify();
                }
            }) as Box<dyn FnMut(web_sys::Event)>);
            let _ = es.add_event_listener_with_callback("error", on_err.as_ref().unchecked_ref());

            // Wait until connection drops, window wakes, or session signs out
            done_rx.await;
            *active_done.borrow_mut() = None;
            es.close();
            drop(on_open);
            drop(on_patch);
            drop(on_err);
            if alive.is_alive() {
                let _ = live.connected.try_set(false);
            }

            if !alive.is_alive() || !active.try_get_untracked().unwrap_or(false) {
                break;
            }
            if opened_ok.load(Ordering::Relaxed) {
                backoff_ms = 1500;
            }
            if immediate_wake.load(Ordering::Relaxed) {
                immediate_wake.store(false, Ordering::Relaxed);
                backoff_ms = 1500;
                sleep_ms(120).await;
            } else {
                sleep_ms(backoff_ms).await;
                backoff_ms = (backoff_ms * 2).min(15_000);
            }
        }

        if let Some(win) = web_sys::window() {
            if let Some(doc) = win.document() {
                let _ = doc.remove_event_listener_with_callback(
                    "visibilitychange",
                    on_visibility.as_ref().unchecked_ref(),
                );
            }
            let _ = win.remove_event_listener_with_callback("online", on_online.as_ref().unchecked_ref());
            let _ = win.remove_event_listener_with_callback("focus", on_focus.as_ref().unchecked_ref());
        }
        drop(on_visibility);
        drop(on_online);
        drop(on_focus);
    });
}

#[cfg(feature = "ssr")]
pub fn spawn_live_sse_connector(
    _live: LiveSyncState,
    _auth_config: ReadSignal<Option<AuthConfigResponse>>,
    _initial_jwt: ReadSignal<Option<String>>,
    _active: Signal<bool>,
) {
}

#[cfg(not(feature = "ssr"))]
fn futures_channel_oneshot() -> (Box<dyn FnOnce()>, std::pin::Pin<Box<dyn std::future::Future<Output = ()>>>) {
    let resolved = Rc::new(AtomicBool::new(false));
    let waker: Rc<std::cell::RefCell<Option<std::task::Waker>>> =
        Rc::new(std::cell::RefCell::new(None));

    struct SimpleOneshot {
        resolved: Rc<AtomicBool>,
        waker: Rc<std::cell::RefCell<Option<std::task::Waker>>>,
    }
    impl std::future::Future for SimpleOneshot {
        type Output = ();
        fn poll(
            self: std::pin::Pin<&mut Self>,
            cx: &mut std::task::Context<'_>,
        ) -> std::task::Poll<()> {
            if self.resolved.load(Ordering::SeqCst) {
                std::task::Poll::Ready(())
            } else {
                *self.waker.borrow_mut() = Some(cx.waker().clone());
                std::task::Poll::Pending
            }
        }
    }

    let r_trig = resolved.clone();
    let w_trig = waker.clone();
    let trigger = Box::new(move || {
        r_trig.store(true, Ordering::SeqCst);
        if let Some(w) = w_trig.borrow_mut().take() {
            w.wake();
        }
    });

    (
        trigger,
        Box::pin(SimpleOneshot { resolved, waker }),
    )
}
