use leptos::prelude::*;
use wasm_bindgen::JsCast;

use crate::{i18n::use_i18n, models::LocaleFlag};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SelectOption {
    pub value: String,
    pub label: String,
}

pub fn select_opt(value: impl Into<String>, label: impl Into<String>) -> SelectOption {
    SelectOption {
        value: value.into(),
        label: label.into(),
    }
}

/// Custom in-app select dropdown (WAI-ARIA select-only combobox without OS native popups).
#[component]
pub fn ExoSelect(
    #[prop(into)] value: Signal<String>,
    #[prop(into)] options: Signal<Vec<SelectOption>>,
    on_change: Callback<String>,
    #[prop(optional, into)] aria_label: Option<Signal<String>>,
    #[prop(optional, into)] class_extra: String,
    #[prop(optional, into)] style_extra: String,
    #[prop(optional, into)] menu_direction: String,
    #[prop(optional, into)] disabled: Option<Signal<bool>>,
    #[prop(optional)] render_flag_from_value: bool,
) -> impl IntoView {
    let (open, set_open) = signal(false);
    let drop_up = menu_direction == "up";
    let menu_cls = if drop_up {
        "exo-select-menu exo-select-menu-up"
    } else {
        "exo-select-menu"
    };
    let wrap_cls = if class_extra.trim().is_empty() {
        "exo-select-wrap".to_string()
    } else {
        format!("exo-select-wrap {class_extra}")
    };

    view! {
        <div class=wrap_cls style=style_extra>
            <Show when=move || open.try_get().unwrap_or(false)>
                <div
                    class="exo-nav-backdrop"
                    on:click=move |_| { let _ = set_open.try_set(false); }
                />
            </Show>
            <button
                type="button"
                class="exo-input exo-select-trigger"
                role="combobox"
                aria-haspopup="listbox"
                aria-expanded=move || if open.try_get().unwrap_or(false) { "true" } else { "false" }
                aria-label=move || aria_label.and_then(|a| a.try_get()).unwrap_or_default()
                disabled=move || disabled.and_then(|d| d.try_get()).unwrap_or(false)
                on:click=move |_| {
                    if !disabled.and_then(|d| d.try_get_untracked()).unwrap_or(false) {
                        let _ = set_open.try_update(|v| *v = !*v);
                    }
                }
            >
                <span class=if render_flag_from_value {
                    "exo-select-value exo-select-value-flagged"
                } else {
                    "exo-select-value"
                }>
                    {move || {
                        let cur = value.try_get().unwrap_or_default();
                        let opts = options.try_get().unwrap_or_default();
                        let raw_label = opts
                            .into_iter()
                            .find(|o| o.value == cur)
                            .map(|o| o.label)
                            .unwrap_or_else(|| cur.clone());
                        if render_flag_from_value {
                            let label_text = raw_label
                                .split_once(' ')
                                .map(|(_, rest)| rest.to_string())
                                .unwrap_or(raw_label);
                            view! {
                                <span class="exo-select-flag-part">
                                    <LocaleFlag code=cur />
                                </span>
                                <span class="exo-select-label-part">{label_text}</span>
                            }
                            .into_any()
                        } else {
                            view! { <span>{raw_label}</span> }.into_any()
                        }
                    }}
                </span>
                <span class="exo-select-caret" aria-hidden="true">"▾"</span>
            </button>

            <Show when=move || open.try_get().unwrap_or(false)>
                <div class=menu_cls role="listbox">
                    {move || {
                        let cur = value.try_get().unwrap_or_default();
                        options
                            .try_get()
                            .unwrap_or_default()
                            .into_iter()
                            .map(|opt| {
                                let opt_code = opt.value.clone();
                                let val_click = opt.value.clone();
                                let is_sel = opt.value == cur;
                                let display_label = if render_flag_from_value {
                                    opt.label
                                        .split_once(' ')
                                        .map(|(_, rest)| rest.to_string())
                                        .unwrap_or(opt.label)
                                } else {
                                    opt.label
                                };
                                view! {
                                    <button
                                        type="button"
                                        role="option"
                                        aria-selected=if is_sel { "true" } else { "false" }
                                        class=if is_sel {
                                            "exo-select-option exo-select-option-active"
                                        } else {
                                            "exo-select-option"
                                        }
                                        on:click=move |_| {
                                            let _ = set_open.try_set(false);
                                            on_change.run(val_click.clone());
                                        }
                                    >
                                        <span class="exo-select-option-main">
                                            {render_flag_from_value.then(|| view! {
                                                <LocaleFlag code=opt_code.clone() />
                                            })}
                                            <span>{display_label}</span>
                                        </span>
                                        {is_sel.then(|| view! {
                                            <span class="exo-select-check" aria-hidden="true">"✓"</span>
                                        })}
                                    </button>
                                }
                            })
                            .collect_view()
                    }}
                </div>
            </Show>
        </div>
    }
}

/// Custom in-app themed image/file picker button wrapping a hidden file input.
#[component]
pub fn ExoFileButton(
    #[prop(into)] label: Signal<String>,
    #[prop(optional, into)] accept: String,
    #[prop(default = 2_097_152.0)] max_bytes: f64,
    #[prop(optional, into)] size_error_msg: Option<Signal<String>>,
    on_data_url: Callback<String>,
    #[prop(optional)] on_error: Option<Callback<String>>,
    #[prop(optional, into)] class_extra: String,
) -> impl IntoView {
    let i18n = use_i18n();
    let input_ref = NodeRef::<leptos::html::Input>::new();
    let accept_val = if accept.trim().is_empty() {
        "image/png,image/jpeg,image/webp,image/gif".to_string()
    } else {
        accept
    };
    let btn_cls = if class_extra.trim().is_empty() {
        "exo-btn".to_string()
    } else {
        format!("exo-btn {class_extra}")
    };

    let handle_change = move |_| {
        if let Some(input) = input_ref.get() {
            if let Some(files) = input.files() {
                if let Some(file) = files.get(0) {
                    if file.size() > max_bytes {
                        input.set_value("");
                        if let Some(err_cb) = on_error {
                            let msg = size_error_msg
                                .map(|s| s.get_untracked())
                                .unwrap_or_else(|| {
                                    i18n.tr_untracked(
                                        "preferences_msg_avatar_size",
                                        "Avatar file must be 2 MB or smaller.",
                                    )
                                });
                            err_cb.run(msg);
                        }
                        return;
                    }
                    if let Ok(reader) = web_sys::FileReader::new() {
                        let reader_clone = reader.clone();
                        let cb = wasm_bindgen::closure::Closure::once_into_js(move || {
                            if let Ok(res) = reader_clone.result() {
                                if let Some(data_url) = res.as_string() {
                                    on_data_url.run(data_url);
                                }
                            }
                        });
                        reader.set_onload(Some(cb.unchecked_ref()));
                        let _ = reader.read_as_data_url(&file);
                    }
                }
            }
            input.set_value("");
        }
    };

    view! {
        <div class="exo-file-btn-wrap">
            <input
                type="file"
                class="exo-sr-only"
                tabindex="-1"
                accept=accept_val
                node_ref=input_ref
                on:change=handle_change
            />
            <button
                type="button"
                class=btn_cls
                on:click=move |_| {
                    if let Some(el) = input_ref.get() {
                        el.click();
                    }
                }
            >
                <span>{move || label.get()}</span>
            </button>
        </div>
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SplitNavIcon {
    User,
    Apps,
    Globe,
    Sync,
    Bell,
    Shield,
    Overview,
    Book,
    Users,
    Personas,
    Wallet,
    Lock,
    Layers,
}

#[component]
fn SplitNavSvg(icon: SplitNavIcon) -> impl IntoView {
    match icon {
        SplitNavIcon::User => view! {
            <svg class="exo-gh-nav-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="8" cy="5.25" r="2.75"/>
                <path d="M2.75 13.75c0-2.6 2.35-4.25 5.25-4.25s5.25 1.65 5.25 4.25"/>
            </svg>
        }.into_any(),
        SplitNavIcon::Apps => view! {
            <svg class="exo-gh-nav-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="2" y="2" width="4.75" height="4.75" rx="1"/>
                <rect x="9.25" y="2" width="4.75" height="4.75" rx="1"/>
                <rect x="2" y="9.25" width="4.75" height="4.75" rx="1"/>
                <path d="M11.6 9.25V14M9.25 11.6H14"/>
            </svg>
        }.into_any(),
        SplitNavIcon::Globe => view! {
            <svg class="exo-gh-nav-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="8" cy="8" r="6"/>
                <path d="M2.4 8h11.2M8 2a9.2 9.2 0 0 1 2.5 6A9.2 9.2 0 0 1 8 14a9.2 9.2 0 0 1-2.5-6A9.2 9.2 0 0 1 8 2z"/>
            </svg>
        }.into_any(),
        SplitNavIcon::Sync => view! {
            <svg class="exo-gh-nav-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M13.25 4.75A5.75 5.75 0 0 0 3.5 4.5M2.75 2.25v2.75h2.75"/>
                <path d="M2.75 11.25A5.75 5.75 0 0 0 12.5 11.5M13.25 13.75V11h-2.75"/>
            </svg>
        }.into_any(),
        SplitNavIcon::Bell => view! {
            <svg class="exo-gh-nav-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M4.25 6.5a3.75 3.75 0 0 1 7.5 0c0 4 1.75 5 1.75 5H2.5s1.75-1 1.75-5"/>
                <path d="M6.75 13.5a1.35 1.35 0 0 0 2.5 0"/>
            </svg>
        }.into_any(),
        SplitNavIcon::Shield => view! {
            <svg class="exo-gh-nav-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M8 1.75 13.25 4v3.8c0 3.25-2.2 5.45-5.25 6.45-3.05-1-5.25-3.2-5.25-6.45V4L8 1.75z"/>
                <path d="m6 8.2 1.35 1.35 2.75-2.8"/>
            </svg>
        }.into_any(),
        SplitNavIcon::Overview => view! {
            <svg class="exo-gh-nav-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="8" cy="8" r="2.25"/>
                <path d="M8 1.75v1.5M8 12.75v1.5M1.75 8h1.5M12.75 8h1.5M3.6 3.6l1.05 1.05M11.35 11.35l1.05 1.05M12.4 3.6l-1.05 1.05M4.65 11.35 3.6 12.4"/>
            </svg>
        }.into_any(),
        SplitNavIcon::Book => view! {
            <svg class="exo-gh-nav-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M3 2.5h8.25a1.5 1.5 0 0 1 1.5 1.5v9.5a1.5 1.5 0 0 1-1.5 1.5H3a1.25 1.25 0 0 1-1.25-1.25V3.75A1.25 1.25 0 0 1 3 2.5z"/>
                <path d="M5.25 2.5v12.5M7.75 6h3M7.75 8.75h2.25"/>
            </svg>
        }.into_any(),
        SplitNavIcon::Users => view! {
            <svg class="exo-gh-nav-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="6" cy="5.5" r="2.25"/>
                <path d="M1.75 13.5c0-2.1 1.9-3.5 4.25-3.5s4.25 1.4 4.25 3.5"/>
                <circle cx="11.5" cy="6.25" r="1.75"/>
                <path d="M11.25 10.25c1.75.2 3 1.3 3 3.25"/>
            </svg>
        }.into_any(),
        SplitNavIcon::Personas => view! {
            <svg class="exo-gh-nav-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="2" y="3" width="12" height="10" rx="1.75"/>
                <circle cx="6" cy="7.25" r="1.5"/>
                <path d="M3.75 11.25c.4-1.15 1.3-1.75 2.25-1.75s1.85.6 2.25 1.75"/>
                <path d="M9.75 6.5h2.5M9.75 9.25h2"/>
            </svg>
        }.into_any(),
        SplitNavIcon::Wallet => view! {
            <svg class="exo-gh-nav-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M2.25 4.25A1.5 1.5 0 0 1 3.75 2.75h8.5a1 1 0 0 1 1 1V5.5"/>
                <rect x="2.25" y="5" width="11.5" height="8.25" rx="1.5"/>
                <circle cx="10.75" cy="9.1" r="0.9" fill="currentColor" stroke="none"/>
            </svg>
        }.into_any(),
        SplitNavIcon::Lock => view! {
            <svg class="exo-gh-nav-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="3" y="7" width="10" height="7" rx="1.5"/>
                <path d="M5.25 7V5a2.75 2.75 0 1 1 5.5 0v2"/>
            </svg>
        }.into_any(),
        SplitNavIcon::Layers => view! {
            <svg class="exo-gh-nav-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="m8 2 6 3.25L8 8.5 2 5.25 8 2z"/>
                <path d="m2 8.25 6 3.25 6-3.25"/>
                <path d="m2 11.25 6 3.25 6-3.25"/>
            </svg>
        }.into_any(),
    }
}

#[component]
fn SidebarCollapseIcon() -> impl IntoView {
    view! {
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
            <path d="M6.25 2.5v11" />
            <path d="M11.25 6.25 9.25 8l2 1.75" />
        </svg>
    }
}

#[component]
fn SidebarExpandIcon() -> impl IntoView {
    view! {
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
            <path d="M6.25 2.5v11" />
            <path d="M9.5 6.25 11.5 8l-2 1.75" />
        </svg>
    }
}

#[derive(Clone)]
pub struct SplitNavItem {
    pub icon: SplitNavIcon,
    pub label_key: &'static str,
    pub label_fallback: &'static str,
    pub label_count: Option<Signal<usize>>,
    pub is_active: Signal<bool>,
    pub on_click: Callback<()>,
}

#[derive(Clone)]
pub struct SplitNavGroup {
    pub divider_before: bool,
    pub heading: Option<(&'static str, &'static str)>,
    pub visible: bool,
    pub items: Vec<SplitNavItem>,
}

#[derive(Clone, Copy)]
pub struct SplitResizeCtl {
    pub width: RwSignal<i32>,
    pub collapsed: RwSignal<bool>,
    pub max_width: RwSignal<i32>,
    pub dragging: RwSignal<bool>,
    pub start_x: RwSignal<i32>,
    pub start_width: RwSignal<i32>,
    pub layout_ref: NodeRef<leptos::html::Div>,
    pub on_commit: Callback<i32>,
    pub on_toggle_collapsed: Callback<bool>,
}

pub fn normalize_split_nav_width(raw: i32) -> i32 {
    if raw <= 0 {
        260
    } else {
        raw.clamp(200, 1200)
    }
}

#[cfg(not(feature = "ssr"))]
pub fn sync_split_max_width(resize: SplitResizeCtl) {
    if let Some(el) = resize.layout_ref.get_untracked() {
        let layout_w = el.client_width();
        if layout_w > 0 {
            let half = (layout_w / 2).clamp(200, 1200);
            resize.max_width.set(half);
        }
    }
}

#[cfg(feature = "ssr")]
pub fn sync_split_max_width(_resize: SplitResizeCtl) {}

pub fn use_split_resize(
    initial_width: i32,
    initial_collapsed: bool,
    on_commit: Callback<i32>,
    on_toggle_collapsed: Callback<bool>,
) -> SplitResizeCtl {
    let clamped = normalize_split_nav_width(initial_width);
    SplitResizeCtl {
        width: RwSignal::new(clamped),
        collapsed: RwSignal::new(initial_collapsed),
        max_width: RwSignal::new(640),
        dragging: RwSignal::new(false),
        start_x: RwSignal::new(0),
        start_width: RwSignal::new(clamped),
        layout_ref: NodeRef::new(),
        on_commit,
        on_toggle_collapsed,
    }
}

#[component]
pub fn ExoSplitPage(
    resize: SplitResizeCtl,
    #[prop(optional)] ltr_only: bool,
    children: Children,
) -> impl IntoView {
    let i18n = use_i18n();
    let finish_drag = move || {
        if resize.dragging.get_untracked() {
            resize.dragging.set(false);
            let max_w = resize.max_width.get_untracked().max(200);
            let committed = resize.width.get_untracked().clamp(200, max_w);
            resize.width.set(committed);
            resize.on_commit.run(committed);
        }
    };

    view! {
        <main
            lang=ltr_only.then_some("en")
            dir=ltr_only.then_some("ltr")
            class=move || {
                if resize.dragging.get() {
                    "exo-gh-page exo-gh-page-resizing"
                } else {
                    "exo-gh-page"
                }
            }
            on:pointermove=move |ev: web_sys::PointerEvent| {
                if resize.dragging.get_untracked() {
                    sync_split_max_width(resize);
                    let delta_raw = ev.client_x() - resize.start_x.get_untracked();
                    let delta = if !ltr_only && i18n.ui_dir() == "rtl" {
                        -delta_raw
                    } else {
                        delta_raw
                    };
                    let max_w = resize.max_width.get_untracked().max(200);
                    let next = (resize.start_width.get_untracked() + delta).clamp(200, max_w);
                    resize.width.set(next);
                }
            }
            on:pointerup=move |_| finish_drag()
            on:pointercancel=move |_| finish_drag()
            on:pointerleave=move |_| finish_drag()
        >
            <div class="exo-gh-container">
                {children()}
            </div>
        </main>
    }
}

#[component]
pub fn ExoSplitAsideShell(
    resize: SplitResizeCtl,
    #[prop(into)] nav_aria_label: Signal<String>,
    #[prop(optional)] ltr_only: bool,
    children: Children,
) -> impl IntoView {
    let i18n = use_i18n();
    let collapse_title = move || {
        if ltr_only {
            "Collapse navigation sidebar".to_string()
        } else {
            i18n.tr("nav_collapse_sidebar", "Collapse navigation sidebar")
        }
    };
    let resize_aria = move || {
        if ltr_only {
            "Resize navigation sidebar".to_string()
        } else {
            i18n.tr("split_resize_aria", "Resize navigation sidebar")
        }
    };

    view! {
        <>
            <aside
                class=move || if resize.collapsed.try_get().unwrap_or(false) {
                    "exo-gh-nav-col exo-gh-nav-col-collapsed"
                } else {
                    "exo-gh-nav-col"
                }
                aria-hidden=move || if resize.collapsed.try_get().unwrap_or(false) { Some("true") } else { None }
                style=move || format!("--exo-gh-nav-w: {}px;", resize.width.try_get().unwrap_or(260))
            >
                <div class="exo-gh-sidebar-head">
                    <button
                        type="button"
                        class="exo-gh-collapse-btn"
                        title=collapse_title
                        aria-label=collapse_title
                        on:click=move |_| {
                            let _ = resize.collapsed.try_set(true);
                            resize.on_toggle_collapsed.run(true);
                        }
                    >
                        <SidebarCollapseIcon />
                    </button>
                </div>
                <nav class="exo-gh-nav" aria-label=move || nav_aria_label.try_get().unwrap_or_default()>
                    {children()}
                </nav>
            </aside>

            <div
                class=move || {
                    if resize.collapsed.try_get().unwrap_or(false) {
                        "exo-gh-resizer exo-gh-resizer-collapsed"
                    } else if resize.dragging.try_get().unwrap_or(false) {
                        "exo-gh-resizer exo-gh-resizer-dragging"
                    } else {
                        "exo-gh-resizer"
                    }
                }
                aria-hidden=move || if resize.collapsed.try_get().unwrap_or(false) { Some("true") } else { None }
                role="separator"
                tabindex=move || if resize.collapsed.try_get().unwrap_or(false) { "-1" } else { "0" }
                aria-orientation="vertical"
                aria-valuemin="200"
                aria-valuemax=move || resize.max_width.try_get().unwrap_or(520).to_string()
                aria-valuenow=move || resize.width.try_get().unwrap_or(260).to_string()
                aria-label=resize_aria
                on:pointerdown=move |ev: web_sys::PointerEvent| {
                    if ev.button() != 0 {
                        return;
                    }
                    ev.prevent_default();
                    sync_split_max_width(resize);
                    let max_w = resize.max_width.try_get_untracked().unwrap_or(520).max(200);
                    let cur = resize.width.try_get_untracked().unwrap_or(260).clamp(200, max_w);
                    let _ = resize.width.try_set(cur);
                    let _ = resize.start_x.try_set(ev.client_x());
                    let _ = resize.start_width.try_set(cur);
                    let _ = resize.dragging.try_set(true);
                }
                on:keydown=move |ev: web_sys::KeyboardEvent| {
                    sync_split_max_width(resize);
                    let max_w = resize.max_width.try_get_untracked().unwrap_or(520).max(200);
                    let cur = resize.width.try_get_untracked().unwrap_or(260).clamp(200, max_w);
                    let is_rtl = !ltr_only && i18n.ui_dir() == "rtl";
                    let next_opt = match ev.key().as_str() {
                        "ArrowLeft" => Some(if is_rtl { cur + 16 } else { cur - 16 }),
                        "ArrowRight" => Some(if is_rtl { cur - 16 } else { cur + 16 }),
                        "Home" => Some(200),
                        "End" => Some(max_w),
                        _ => None,
                    };
                    if let Some(raw_next) = next_opt {
                        ev.prevent_default();
                        let clamped = raw_next.clamp(200, max_w);
                        if clamped != cur {
                            let _ = resize.width.try_set(clamped);
                            resize.on_commit.run(clamped);
                        }
                    }
                }
            />
        </>
    }
}

#[component]
pub fn ExoSplitContentShell(
    resize: SplitResizeCtl,
    #[prop(optional)] ltr_only: bool,
    children: Children,
) -> impl IntoView {
    let i18n = use_i18n();
    let expand_title = move || {
        if ltr_only {
            "Show navigation sidebar".to_string()
        } else {
            i18n.tr("nav_expand_sidebar", "Show navigation sidebar")
        }
    };

    view! {
        <div class="exo-gh-content">
            <Show when=move || resize.collapsed.try_get().unwrap_or(false)>
                <div class="exo-gh-expand-bar">
                    <button
                        type="button"
                        class="exo-gh-expand-btn"
                        title=expand_title
                        aria-label=expand_title
                        on:click=move |_| {
                            let _ = resize.collapsed.try_set(false);
                            resize.on_toggle_collapsed.run(false);
                        }
                    >
                        <SidebarExpandIcon />
                    </button>
                </div>
            </Show>
            {children()}
        </div>
    }
}

#[component]
pub fn ExoSplitNav(
    resize: SplitResizeCtl,
    #[prop(into)] nav_aria_label: Signal<String>,
    groups: Vec<SplitNavGroup>,
    children: Children,
) -> impl IntoView {
    let i18n = use_i18n();

    view! {
        <div class="exo-gh-layout" node_ref=resize.layout_ref>
            <ExoSplitAsideShell resize=resize nav_aria_label=nav_aria_label>
                {groups
                    .into_iter()
                    .filter(|g| g.visible)
                    .map(|group| {
                        let heading = group.heading;
                        let divider_before = group.divider_before;
                        view! {
                            <div class="exo-gh-nav-group">
                                {divider_before.then(|| view! {
                                    <div class="exo-gh-nav-divider" role="separator" />
                                })}
                                {heading.map(|(h_key, h_fallback)| view! {
                                    <div class="exo-gh-nav-group-title">
                                        {move || i18n.tr(h_key, h_fallback)}
                                    </div>
                                })}
                                {group
                                    .items
                                    .into_iter()
                                    .map(|item| {
                                        let active_sig = item.is_active;
                                        let on_clk = item.on_click;
                                        let key = item.label_key;
                                        let fallback = item.label_fallback;
                                        let label_count = item.label_count;
                                        view! {
                                            <button
                                                type="button"
                                                class=move || if active_sig.try_get().unwrap_or(false) {
                                                    "exo-gh-nav-item exo-gh-nav-item-active"
                                                } else {
                                                    "exo-gh-nav-item"
                                                }
                                                aria-current=move || if active_sig.try_get().unwrap_or(false) { Some("page") } else { None }
                                                on:click=move |_| on_clk.run(())
                                            >
                                                <SplitNavSvg icon=item.icon />
                                                <span class="exo-gh-nav-label">
                                                    {move || {
                                                        if let Some(cnt_sig) = label_count {
                                                            i18n.tr_count(key, fallback, cnt_sig.try_get().unwrap_or(0))
                                                        } else {
                                                            i18n.tr(key, fallback)
                                                        }
                                                    }}
                                                </span>
                                            </button>
                                        }
                                    })
                                    .collect_view()}
                            </div>
                        }
                    })
                    .collect_view()}
            </ExoSplitAsideShell>

            <ExoSplitContentShell resize=resize>
                {children()}
            </ExoSplitContentShell>
        </div>
    }
}

#[derive(Clone)]
pub struct DynamicNavItem {
    pub icon: SplitNavIcon,
    pub label: String,
    pub meta: String,
    pub is_active: bool,
    pub on_click: Callback<()>,
}

#[derive(Clone)]
pub struct DynamicNavGroup {
    pub divider_before: bool,
    pub heading: Option<String>,
    pub items: Vec<DynamicNavItem>,
}

#[component]
pub fn ExoReactiveSplitNav(
    resize: SplitResizeCtl,
    #[prop(into)] nav_aria_label: Signal<String>,
    #[prop(into)] groups: Signal<Vec<DynamicNavGroup>>,
    children: Children,
) -> impl IntoView {
    view! {
        <div class="exo-gh-layout" node_ref=resize.layout_ref>
            <ExoSplitAsideShell resize=resize nav_aria_label=nav_aria_label>
                {move || {
                    groups
                        .try_get()
                        .unwrap_or_default()
                        .into_iter()
                        .map(|group| {
                            let heading = group.heading;
                            let divider_before = group.divider_before;
                            view! {
                                <div class="exo-gh-nav-group">
                                    {divider_before.then(|| view! {
                                        <div class="exo-gh-nav-divider" role="separator" />
                                    })}
                                    {heading.map(|h| view! {
                                        <div class="exo-gh-nav-group-title">{h}</div>
                                    })}
                                    {group
                                        .items
                                        .into_iter()
                                        .map(|item| {
                                            let is_active = item.is_active;
                                            let on_clk = item.on_click;
                                            let meta = item.meta;
                                            view! {
                                                <button
                                                    type="button"
                                                    class=if is_active {
                                                        "exo-gh-nav-item exo-gh-nav-item-active"
                                                    } else {
                                                        "exo-gh-nav-item"
                                                    }
                                                    aria-current=if is_active { Some("page") } else { None }
                                                    on:click=move |_| on_clk.run(())
                                                >
                                                    <SplitNavSvg icon=item.icon />
                                                    <span class="exo-gh-nav-label">{item.label}</span>
                                                    {(!meta.is_empty()).then(|| view! {
                                                        <span style="font-size: 12px; color: var(--text-muted); flex-shrink: 0;">{meta}</span>
                                                    })}
                                                </button>
                                            }
                                        })
                                        .collect_view()}
                                </div>
                            }
                        })
                        .collect_view()
                }}
            </ExoSplitAsideShell>

            <ExoSplitContentShell resize=resize>
                {children()}
            </ExoSplitContentShell>
        </div>
    }
}

#[component]
pub fn EnvelopeClosedIcon() -> impl IntoView {
    view! {
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="1.5" y="3.25" width="13" height="9.5" rx="1.5" />
            <path d="m2 4.25 6 4.25 6-4.25" />
        </svg>
    }
}

#[component]
pub fn CertificateOwnerIcon() -> impl IntoView {
    view! {
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="8" cy="6.25" r="4.25" />
            <path d="M5.75 9.85 4.75 14.5 8 12.75l3.25 1.75-1-4.65" />
            <path d="m6.4 6.25 1.15 1.15 2.15-2.2" />
        </svg>
    }
}

#[component]
pub fn ChevronToggleIcon(#[prop(into)] expanded: Signal<bool>) -> impl IntoView {
    view! {
        <svg
            viewBox="0 0 16 16"
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            class=move || if expanded.try_get().unwrap_or(false) { "exo-chevron-icon exo-chevron-icon-open" } else { "exo-chevron-icon" }
        >
            <path d="m4 6 4 4 4-4" />
        </svg>
    }
}

#[component]
pub fn UsersIcon() -> impl IntoView {
    view! {
        <svg
            class="exo-users-icon"
            viewBox="0 0 16 16"
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
        >
            <circle cx="6" cy="5.5" r="2.25" />
            <path d="M1.75 13.5c0-2.1 1.9-3.5 4.25-3.5s4.25 1.4 4.25 3.5" />
            <circle cx="11.5" cy="6.25" r="1.75" />
            <path d="M11.25 10.25c1.75.2 3 1.3 3 3.25" />
        </svg>
    }
}



