use std::collections::{BTreeMap, BTreeSet};

use leptos::prelude::*;

use crate::{
    live::use_live_sync,
    models::{
        authed_get, authed_post, authed_put, copy_text_to_clipboard, extract_api_error_message,
        resolve_fresh_jwt, save_profile_patch, start_google_connect_flow,
        trigger_markdown_download, use_alive_guard, use_owner_scope, AdrExportResponse, AdrRecord,
        AuthConfigResponse, CmsAdrsResponse, CmsTasksResponse, CmsToolingResponse,
        ConnectedAppsResponse, DependabotBranchItem, DependabotPrItem, DriveBackupResponse,
        DriveSaveResponse, MaturityNoteItem, OwnerExternalTask, OwnerScope, ProviderModelInfo,
        ToolCatalogItem, UpgradeAuditItem, VerifiedUser,
    },
    session::SessionController,
    ui::{
        normalize_split_nav_width, select_opt, use_split_resize, ExoSelect,
        ExoSplitAsideShell, ExoSplitContentShell, ExoSplitPage,
    },
};

#[derive(Clone, Copy, PartialEq, Eq)]
enum CmsMode {
    ReadAdr,
    CreateOrEditAdr,
    ToolingAndProposals,
    InferenceRuntimes,
    OwnerTasks,
}

#[derive(Clone, Debug)]
enum TreeRow {
    Folder {
        folder_path: String,
        name: String,
        depth: usize,
        expanded: bool,
        file_count: usize,
    },
    File {
        adr: AdrRecord,
        depth: usize,
    },
}

#[derive(Default)]
struct FolderDir {
    files: Vec<AdrRecord>,
    subdirs: BTreeMap<String, FolderDir>,
}

impl FolderDir {
    fn insert(&mut self, parts: &[&str], adr: AdrRecord) {
        if parts.len() <= 1 {
            self.files.push(adr);
        } else {
            self.subdirs
                .entry(parts[0].to_string())
                .or_default()
                .insert(&parts[1..], adr);
        }
    }

    fn total_files(&self) -> usize {
        self.files.len()
            + self
                .subdirs
                .values()
                .map(FolderDir::total_files)
                .sum::<usize>()
    }

    fn flatten(
        &mut self,
        prefix: &str,
        depth: usize,
        expanded_folders: &BTreeSet<String>,
        auto_expand: bool,
        out: &mut Vec<TreeRow>,
    ) {
        for (name, sub) in &mut self.subdirs {
            let folder_path = if prefix.is_empty() {
                name.clone()
            } else {
                format!("{prefix}/{name}")
            };
            let expanded = auto_expand || expanded_folders.contains(&folder_path);
            let file_count = sub.total_files();
            out.push(TreeRow::Folder {
                folder_path: folder_path.clone(),
                name: name.clone(),
                depth,
                expanded,
                file_count,
            });
            if expanded {
                sub.flatten(&folder_path, depth + 1, expanded_folders, auto_expand, out);
            }
        }
        self.files.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));
        for adr in self.files.drain(..) {
            out.push(TreeRow::File { adr, depth });
        }
    }
}

#[component]
pub fn DocsCmsView(
    auth_config: ReadSignal<Option<AuthConfigResponse>>,
    initial_jwt: ReadSignal<Option<String>>,
    current_user: ReadSignal<Option<VerifiedUser>>,
    set_current_user: WriteSignal<Option<VerifiedUser>>,
    active_doc_path: ReadSignal<String>,
    set_active_doc_path: WriteSignal<String>,
    on_toast: impl Fn(String) + Copy + Send + Sync + 'static,
) -> impl IntoView {
    let live = use_live_sync();
    let alive = use_alive_guard();
    let scope = use_owner_scope();
    let google_fetch_scope = OwnerScope::child_of(scope);
    let cms_fetch_scope = OwnerScope::child_of(scope);
    let session_ctrl = use_context::<SessionController>();
    let current_epoch = move || -> u64 {
        session_ctrl
            .and_then(|sc| sc.model.try_get_untracked())
            .map(|m| m.identity_epoch)
            .unwrap_or(0)
    };
    let is_epoch_current = move |captured_epoch: u64| -> bool {
        session_ctrl.is_none_or(|sc| sc.is_epoch_current(captured_epoch))
    };
    let last_tenant_did = StoredValue::new(Option::<Option<String>>::None);

    let initial_docs_w = current_user
        .get_untracked()
        .and_then(|u| u.profile.as_ref().map(|p| p.docs_nav_width))
        .map(normalize_split_nav_width)
        .unwrap_or(300);
    let initial_docs_collapsed = current_user
        .get_untracked()
        .and_then(|u| u.profile.as_ref().map(|p| p.docs_nav_collapsed))
        .unwrap_or(false);

    let alive_w = alive.clone();
    let alive_c = alive.clone();
    let resize = use_split_resize(
        initial_docs_w,
        initial_docs_collapsed,
        Callback::new(move |next_w: i32| {
            let auth_url = auth_config
                .try_get_untracked()
                .flatten()
                .and_then(|c| c.auth_url);
            let jwt = initial_jwt.try_get_untracked().flatten();
            let alive = alive_w.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() {
                    return;
                }
                if let Ok(updated) = save_profile_patch(
                    auth_url.as_deref(),
                    jwt.as_deref(),
                    serde_json::json!({ "docsNavWidth": next_w }),
                )
                .await
                {
                    if !alive.is_alive() {
                        return;
                    }
                    let _ = set_current_user.try_update(|u_opt| {
                        if let Some(u) = u_opt {
                            u.profile = Some(updated.profile);
                            u.personas = updated.personas;
                            u.active_persona = updated.active_persona;
                        }
                    });
                }
            });
        }),
        Callback::new(move |next_collapsed: bool| {
            let auth_url = auth_config
                .try_get_untracked()
                .flatten()
                .and_then(|c| c.auth_url);
            let jwt = initial_jwt.try_get_untracked().flatten();
            let alive = alive_c.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() {
                    return;
                }
                if let Ok(updated) = save_profile_patch(
                    auth_url.as_deref(),
                    jwt.as_deref(),
                    serde_json::json!({ "docsNavCollapsed": next_collapsed }),
                )
                .await
                {
                    if !alive.is_alive() {
                        return;
                    }
                    let _ = set_current_user.try_update(|u_opt| {
                        if let Some(u) = u_opt {
                            u.profile = Some(updated.profile);
                            u.personas = updated.personas;
                            u.active_persona = updated.active_persona;
                        }
                    });
                }
            });
        }),
    );

    Effect::new(move |_| {
        if let Some(prof) = current_user.try_get().flatten().and_then(|u| u.profile) {
            if !resize.dragging.try_get_untracked().unwrap_or(false) {
                let _ = resize
                    .width
                    .try_set(normalize_split_nav_width(prof.docs_nav_width));
                let _ = resize.collapsed.try_set(prof.docs_nav_collapsed);
            }
        }
    });

    let (adrs, set_adrs) = signal::<Vec<AdrRecord>>(Vec::new());
    let (tools, set_tools) = signal::<Vec<ToolCatalogItem>>(Vec::new());
    let (notes, set_notes) = signal::<Vec<MaturityNoteItem>>(Vec::new());
    let (models, set_models) = signal::<Vec<ProviderModelInfo>>(Vec::new());
    let (tasks, set_tasks) = signal::<Vec<OwnerExternalTask>>(Vec::new());
    let (dependabot_prs, set_dependabot_prs) = signal::<Vec<DependabotPrItem>>(Vec::new());
    let (dependabot_branches, set_dependabot_branches) =
        signal::<Vec<DependabotBranchItem>>(Vec::new());
    let (upgrade_audits, set_upgrade_audits) = signal::<Vec<UpgradeAuditItem>>(Vec::new());
    let (gh_actions_configured, set_gh_actions_configured) = signal(false);
    let (gh_repo, set_gh_repo) = signal(String::new());
    let (dependabot_note, set_dependabot_note) = signal::<Option<String>>(None);

    let (status_filter, set_status_filter) = signal("all".to_string());
    let (proposal_filter, set_proposal_filter) = signal("all".to_string());
    let (eco_filter, set_eco_filter) = signal("all".to_string());
    let (search_query, set_search_query) = signal(String::new());
    let (expanded_folders, set_expanded_folders) = signal(BTreeSet::from([
        "docs".to_string(),
        "docs/adr".to_string(),
    ]));
    let (cms_mode, set_cms_mode) = signal(CmsMode::ReadAdr);
    let (busy_msg, set_busy_msg) = signal::<Option<String>>(None);
    let (confirm_upgrade_tool, set_confirm_upgrade_tool) = signal::<Option<String>>(None);
    let (confirm_merge_pr, set_confirm_merge_pr) = signal::<Option<u64>>(None);
    let (confirm_del_branch, set_confirm_del_branch) = signal::<Option<String>>(None);
    let (dispatch_busy, set_dispatch_busy) = signal(false);

    // MADR 4.0.0 ADR Form State (Admin Create/Edit)
    let (form_id, set_form_id) = signal::<Option<i32>>(None);
    let (form_source_note_id, set_form_source_note_id) = signal::<Option<i32>>(None);
    let (form_adr_num, set_form_adr_num) = signal(String::new());
    let (form_doc_kind, set_form_doc_kind) = signal("adr".to_string());
    let (form_title, set_form_title) = signal(String::new());
    let (form_rel_path, set_form_rel_path) = signal("docs/adr/".to_string());
    let (form_status, set_form_status) = signal("proposed".to_string());
    let (form_context, set_form_context) = signal(String::new());
    let (form_drivers, set_form_drivers) = signal(String::new());
    let (form_options, set_form_options) = signal(String::new());
    let (form_outcome, set_form_outcome) = signal(String::new());
    let (form_consequences, set_form_consequences) = signal(String::new());
    let (form_confirmation, set_form_confirmation) = signal(String::new());
    let (form_makers, set_form_makers) = signal(String::new());
    let (form_consulted, set_form_consulted) = signal(String::new());
    let (form_informed, set_form_informed) = signal(String::new());
    let (form_raw_md, set_form_raw_md) = signal(String::new());
    let (editing_raw_snapshot, set_editing_raw_snapshot) = signal(String::new());

    // Link Dependency State
    let (dep_tool_key, set_dep_tool_key) = signal("willow25".to_string());
    let (dep_constraint, set_dep_constraint) = signal(">=0.4.0".to_string());
    let (dep_capability, set_dep_capability) = signal(String::new());
    let (dep_satisfied, set_dep_satisfied) = signal(false);

    // Add Tool Form
    let (new_tool_key, set_new_tool_key) = signal(String::new());
    let (new_tool_name, set_new_tool_name) = signal(String::new());
    let (new_tool_eco, set_new_tool_eco) = signal("crates.io".to_string());
    let (new_tool_pkg, set_new_tool_pkg) = signal(String::new());
    let (new_tool_ver, set_new_tool_ver) = signal("0.1.0".to_string());
    let (new_tool_purpose, set_new_tool_purpose) = signal(String::new());

    let (selected_scan_tool, set_selected_scan_tool) = signal("loro".to_string());

    // Google Docs & Drive Integration State
    let (google_connected, set_google_connected) = signal(false);
    let (google_email, set_google_email) = signal(String::new());
    let (drive_link, set_drive_link) = signal::<Option<(String, String)>>(None);
    let (backup_panel_open, set_backup_panel_open) = signal(false);
    let (backup_format, set_backup_format) = signal("google-doc".to_string());
    let (drive_busy, set_drive_busy) = signal(false);

    let reload_google_status = {
        let alive = alive.clone();
        move || {
            let captured_epoch = current_epoch();
            google_fetch_scope.abort_and_reset();
            let google_sig = google_fetch_scope.abort_signal();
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
                if let Ok(resp) = authed_get("/api/connected-apps", Some(&jwt))
                    .abort_signal(google_sig.as_ref())
                    .send()
                    .await
                {
                    if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                        return;
                    }
                    if resp.ok() {
                        if let Ok(parsed) = resp.json::<ConnectedAppsResponse>().await {
                            if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                                return;
                            }
                            if let Some(app) = parsed
                                .connected_apps
                                .into_iter()
                                .find(|a| a.provider == "google_drive" && a.status == "connected")
                            {
                                let _ = set_google_connected.try_set(true);
                                let _ = set_google_email.try_set(app.provider_email);
                            } else {
                                let _ = set_google_connected.try_set(false);
                                let _ = set_google_email.try_set(String::new());
                            }
                        }
                    }
                }
            });
        }
    };

    let reload_cms = {
        let alive = alive.clone();
        move || {
            reload_google_status();
            let captured_epoch = current_epoch();
            cms_fetch_scope.abort_and_reset();
            let cms_sig = cms_fetch_scope.abort_signal();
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
                if let Ok(resp) = authed_get("/api/cms/adrs?locale=en", Some(&jwt))
                    .abort_signal(cms_sig.as_ref())
                    .send()
                    .await
                {
                    if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                        return;
                    }
                    if resp.ok() {
                        if let Ok(data) = resp.json::<CmsAdrsResponse>().await {
                            if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                                return;
                            }
                            let cur = active_doc_path.try_get_untracked().unwrap_or_default();
                            if cur.is_empty() || !data.adrs.iter().any(|a| a.rel_path == cur) {
                                if let Some(first) = data
                                    .adrs
                                    .iter()
                                    .find(|a| a.rel_path != "AGENTS.md")
                                    .or_else(|| data.adrs.first())
                                {
                                    let _ = set_active_doc_path.try_set(first.rel_path.clone());
                                }
                            }
                            let _ = set_adrs.try_set(data.adrs);
                        }
                    }
                }
                if let Ok(resp) = authed_get("/api/cms/tooling", Some(&jwt))
                    .abort_signal(cms_sig.as_ref())
                    .send()
                    .await
                {
                    if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                        return;
                    }
                    if resp.ok() {
                        if let Ok(data) = resp.json::<CmsToolingResponse>().await {
                            let _ = set_tools.try_set(data.tools);
                            let _ = set_notes.try_set(data.notes);
                            let _ = set_models.try_set(data.provider_models);
                            let _ = set_dependabot_prs.try_set(data.dependabot_prs);
                            let _ = set_dependabot_branches.try_set(data.dependabot_branches);
                            let _ = set_upgrade_audits.try_set(data.upgrade_audits);
                            let _ =
                                set_gh_actions_configured.try_set(data.github_actions_configured);
                            let _ = set_gh_repo.try_set(data.github_repo);
                            let _ = set_dependabot_note.try_set(data.dependabot_status_note);
                        }
                    }
                }
                if let Ok(resp) = authed_get("/api/cms/tasks", Some(&jwt))
                    .abort_signal(cms_sig.as_ref())
                    .send()
                    .await
                {
                    if !alive.is_alive() || !is_epoch_current(captured_epoch) {
                        return;
                    }
                    if resp.ok() {
                        if let Ok(data) = resp.json::<CmsTasksResponse>().await {
                            let _ = set_tasks.try_set(data.tasks);
                        }
                    }
                }
            });
        }
    };

    Effect::new(move |_| {
        let Some(prev_opt) = last_tenant_did.try_get_value() else {
            return;
        };
        let target_opt = current_user
            .try_get()
            .flatten()
            .map(|u| u.did_peer.clone());
        if prev_opt != target_opt {
            let _ = last_tenant_did.try_set_value(target_opt.clone());
            let _ = set_adrs.try_set(Vec::new());
            let _ = set_tools.try_set(Vec::new());
            let _ = set_notes.try_set(Vec::new());
            let _ = set_models.try_set(Vec::new());
            let _ = set_tasks.try_set(Vec::new());
            let _ = set_dependabot_prs.try_set(Vec::new());
            let _ = set_dependabot_branches.try_set(Vec::new());
            let _ = set_upgrade_audits.try_set(Vec::new());
            let _ = set_gh_actions_configured.try_set(false);
            let _ = set_gh_repo.try_set(String::new());
            let _ = set_dependabot_note.try_set(None);
            let _ = set_confirm_upgrade_tool.try_set(None);
            let _ = set_confirm_merge_pr.try_set(None);
            let _ = set_confirm_del_branch.try_set(None);
            let _ = set_google_connected.try_set(false);
            let _ = set_google_email.try_set(String::new());
            let _ = set_drive_link.try_set(None);
            let _ = set_busy_msg.try_set(None);
            if target_opt.is_some() {
                reload_cms();
            } else {
                google_fetch_scope.abort_and_reset();
                cms_fetch_scope.abort_and_reset();
            }
        }
    });

    // Global Live UI reaction for ADR / Tooling / Maturity Notes / Owner Task / Connected Apps mutations
    Effect::new(move |_| {
        let _seq = live.pulse_seq.get();
        if live.matches_kind(&["adr", "tooling", "maturity_note", "task", "connected_app", "system"])
        {
            reload_cms();
        }
    });

    let connect_google_from_docs = {
        let alive = alive.clone();
        move |_| {
            let cur_doc = active_doc_path.try_get_untracked().unwrap_or_default();
            let _ = set_busy_msg.try_set(Some("Redirecting to Google consent screen...".to_string()));
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() {
                    return;
                }
                let doc_opt = if cur_doc.trim().is_empty() {
                    None
                } else {
                    Some(cur_doc.as_str())
                };
                if let Err(err) =
                    start_google_connect_flow(auth_config, initial_jwt, "docs", doc_opt).await
                {
                    if alive.is_alive() {
                        let _ = set_busy_msg.try_set(Some(err));
                    }
                }
            });
        }
    };

    let save_active_doc_to_drive = {
        let alive = alive.clone();
        move |rel_path: String, format: &'static str| {
            let _ = set_drive_busy.try_set(true);
            let _ = set_busy_msg.try_set(Some(if format == "google-doc" {
                "Saving active ADR to Google Docs...".to_string()
            } else {
                "Backing up active ADR as .md to Google Drive...".to_string()
            }));
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    let _ = set_drive_busy.try_set(false);
                    return;
                };
                if !alive.is_alive() {
                    return;
                }
                if let Ok(req) = authed_post("/api/drive/save-doc", Some(&jwt)).json(
                    &serde_json::json!({
                        "relPath": rel_path,
                        "folderName": "ExoNovel Docs",
                        "format": format,
                    }),
                ) {
                    match req.send().await {
                        Ok(resp) if resp.ok() => {
                            if let Ok(saved) = resp.json::<DriveSaveResponse>().await {
                                if !alive.is_alive() {
                                    return;
                                }
                                let link = saved.file.web_view_link.clone().unwrap_or_default();
                                if link.starts_with("https://") {
                                    let _ = set_drive_link
                                        .try_set(Some((saved.file.name.clone(), link)));
                                }
                                let _ = set_busy_msg.try_set(Some(format!(
                                    "Saved to Google Docs / Drive: {} ({})",
                                    saved.file.name, saved.action
                                )));
                                on_toast("Saved to Google Docs / Drive".to_string());
                            }
                        }
                        Ok(resp) => {
                            let txt = resp.text().await.unwrap_or_default();
                            if alive.is_alive() {
                                let _ = set_busy_msg
                                    .try_set(Some(extract_api_error_message(&txt, "Save failed.")));
                            }
                        }
                        Err(e) => {
                            if alive.is_alive() {
                                let _ = set_busy_msg.try_set(Some(e.to_string()));
                            }
                        }
                    }
                }
                let _ = set_drive_busy.try_set(false);
            });
        }
    };

    let run_archive_backup = {
        let alive = alive.clone();
        move |_| {
            let fmt = backup_format.try_get_untracked().unwrap_or_default();
            let _ = set_backup_panel_open.try_set(false);
            let _ = set_drive_busy.try_set(true);
            let _ = set_busy_msg.try_set(Some(
                "Backing up full ExoNovel Docs & ADR archive to Google Drive (this may take a moment)..."
                    .to_string(),
            ));
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    let _ = set_drive_busy.try_set(false);
                    return;
                };
                if !alive.is_alive() {
                    return;
                }
                if let Ok(req) = authed_post("/api/drive/backup-archive", Some(&jwt)).json(
                    &serde_json::json!({
                        "rootFolderName": "ExoNovel Docs",
                        "format": fmt,
                    }),
                ) {
                    match req.send().await {
                        Ok(resp) if resp.ok() => {
                            if let Ok(res) = resp.json::<DriveBackupResponse>().await {
                                if !alive.is_alive() {
                                    return;
                                }
                                let link =
                                    res.archive_folder.web_view_link.clone().unwrap_or_default();
                                if link.starts_with("https://") {
                                    let _ = set_drive_link
                                        .try_set(Some((res.archive_folder.name.clone(), link)));
                                }
                                let _ = set_busy_msg.try_set(Some(format!(
                                    "Archive backed up to Google Drive: {} ({}/{} · +{}/~{})",
                                    res.archive_folder.name,
                                    res.total,
                                    res.total,
                                    res.created_count,
                                    res.updated_count
                                )));
                                on_toast("Archive backed up to Google Drive".to_string());
                            }
                        }
                        Ok(resp) => {
                            let txt = resp.text().await.unwrap_or_default();
                            if alive.is_alive() {
                                let _ = set_busy_msg.try_set(Some(extract_api_error_message(
                                    &txt,
                                    "Archive backup failed.",
                                )));
                            }
                        }
                        Err(e) => {
                            if alive.is_alive() {
                                let _ = set_busy_msg.try_set(Some(e.to_string()));
                            }
                        }
                    }
                }
                let _ = set_drive_busy.try_set(false);
            });
        }
    };

    let toggle_owner_task = {
        let alive = alive.clone();
        move |task_key: String, next_done: bool| {
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    return;
                };
                if !alive.is_alive() {
                    return;
                }
                let url = format!("/api/cms/tasks/{task_key}/toggle");
                if let Ok(req) = authed_post(&url, Some(&jwt))
                    .json(&serde_json::json!({ "isDone": next_done }))
                {
                    if let Ok(resp) = req.send().await {
                        if !alive.is_alive() {
                            return;
                        }
                        if resp.ok() {
                            reload_cms();
                            on_toast(if next_done {
                                "Task marked complete".to_string()
                            } else {
                                "Task reopened".to_string()
                            });
                        } else {
                            on_toast("Failed to update task".to_string());
                        }
                    }
                }
            });
        }
    };

    let load_adr_into_form = move |adr: &AdrRecord| {
        set_form_id.set(Some(adr.id));
        set_form_source_note_id.set(None);
        set_form_adr_num.set(adr.adr_number.clone().unwrap_or_default());
        set_form_doc_kind.set(adr.doc_kind.clone());
        set_form_title.set(adr.title.clone());
        set_form_rel_path.set(adr.rel_path.clone());
        set_form_status.set(adr.status.clone());
        set_form_context.set(adr.context_problem.clone());
        set_form_drivers.set(adr.decision_drivers.clone());
        let opts_lines = adr
            .considered_options
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|v| v.as_str())
                    .collect::<Vec<_>>()
                    .join("\n")
            })
            .unwrap_or_default();
        set_form_options.set(opts_lines);
        set_form_outcome.set(adr.decision_outcome.clone());
        set_form_consequences.set(adr.consequences_pros_cons.clone());
        set_form_confirmation.set(adr.confirmation_criteria.clone());
        set_form_makers.set(adr.decision_makers.clone());
        set_form_consulted.set(adr.consulted.clone());
        set_form_informed.set(adr.informed.clone());
        set_editing_raw_snapshot.set(adr.raw_markdown.clone());
        set_form_raw_md.set(String::new());
        set_cms_mode.set(CmsMode::CreateOrEditAdr);
    };

    let start_blank_adr = move || {
        set_form_id.set(None);
        set_form_source_note_id.set(None);
        set_form_adr_num.set(String::new());
        set_form_doc_kind.set("adr".to_string());
        set_form_title.set(String::new());
        set_form_rel_path.set("docs/adr/010-new-decision.md".to_string());
        set_form_status.set("proposed".to_string());
        set_form_context.set(String::new());
        set_form_drivers.set(String::new());
        set_form_options.set(String::new());
        set_form_outcome.set(String::new());
        set_form_consequences.set(String::new());
        set_form_confirmation.set(String::new());
        set_form_makers.set("ExoNovel Product Owner".to_string());
        set_form_consulted.set(String::new());
        set_form_informed.set(String::new());
        set_editing_raw_snapshot.set(String::new());
        set_form_raw_md.set(String::new());
        set_cms_mode.set(CmsMode::CreateOrEditAdr);
    };

    let draft_adr_from_note = move |note: &MaturityNoteItem| {
        let slug: String = note
            .tool_key
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() {
                    c.to_ascii_lowercase()
                } else {
                    '-'
                }
            })
            .collect();
        let clean_slug = slug.trim_matches('-');
        let path_slug = if clean_slug.is_empty() {
            "tooling"
        } else {
            clean_slug
        };
        set_form_id.set(None);
        set_form_source_note_id.set(Some(note.id));
        set_form_adr_num.set(String::new());
        set_form_doc_kind.set("adr".to_string());
        set_form_title.set(note.title.clone());
        set_form_rel_path.set(format!("docs/adr/010-{path_slug}-upgrade.md"));
        set_form_status.set("proposed".to_string());
        set_form_context.set(format!(
            "Tracked dependency `{}` reported target release `{}` (proposal source: `{} / {}`).\n\n{}",
            note.tool_key, note.target_version, note.provider_used, note.model_used, note.rationale
        ));
        set_form_drivers.set(format!(
            "- Evaluate and adopt {} {}",
            note.tool_key, note.target_version
        ));
        set_form_options.set(format!(
            "Option 1: Upgrade {} to {} via Admin Services workflow\nOption 2: Defer upgrade and keep current pinned version",
            note.tool_key, note.target_version
        ));
        set_form_outcome.set(note.proposed_feature_changes.clone());
        set_form_consequences.set(String::new());
        set_form_confirmation.set("CI checks and parity verification pass on main.".to_string());
        set_form_makers.set("ExoNovel Product Owner".to_string());
        set_form_consulted.set(String::new());
        set_form_informed.set(String::new());
        set_editing_raw_snapshot.set(String::new());
        set_form_raw_md.set(String::new());
        set_cms_mode.set(CmsMode::CreateOrEditAdr);
    };

    let export_adr_markdown = {
        let alive = alive.clone();
        move |adr_id: i32| {
            let alive = alive.clone();
            let _ = set_busy_msg.try_set(Some("Preparing canonical MADR 4.0.0 Markdown export...".to_string()));
            leptos::task::spawn_local(async move {
                if !alive.is_alive() {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    let _ = set_busy_msg.try_set(None);
                    return;
                };
                if !alive.is_alive() {
                    return;
                }
                let url = format!("/api/cms/adrs/{adr_id}/export");
                match authed_get(&url, Some(&jwt)).send().await {
                    Ok(resp) if resp.ok() => {
                        if let Ok(parsed) = resp.json::<AdrExportResponse>().await {
                            if !alive.is_alive() {
                                return;
                            }
                            trigger_markdown_download(&parsed.filename, &parsed.markdown);
                            let _ = set_busy_msg.try_set(Some(format!(
                                "Exported {} · {}",
                                parsed.filename, parsed.willow.entry_uri
                            )));
                            on_toast("Exported canonical MADR 4.0.0 .md".to_string());
                        } else if alive.is_alive() {
                            let _ = set_busy_msg.try_set(Some("Failed to parse export payload.".to_string()));
                        }
                    }
                    Ok(resp) => {
                        let txt = resp.text().await.unwrap_or_default();
                        if alive.is_alive() {
                            let _ = set_busy_msg.try_set(Some(extract_api_error_message(&txt, "Export failed.")));
                        }
                    }
                    Err(e) => {
                        if alive.is_alive() {
                            let _ = set_busy_msg.try_set(Some(e.to_string()));
                        }
                    }
                }
            });
        }
    };

    let submit_adr_form = {
        let alive = alive.clone();
        move |ev: web_sys::SubmitEvent| {
            ev.prevent_default();
            let _ = set_busy_msg.try_set(Some("Saving MADR 4.0.0 record...".to_string()));
            let raw_adr_num = form_adr_num.try_get_untracked().unwrap_or_default();
            let raw_md = form_raw_md.try_get_untracked().unwrap_or_default();
            let opts_vec: Vec<String> = form_options
                .try_get_untracked()
                .unwrap_or_default()
                .lines()
                .map(|l| l.trim().trim_start_matches("- ").trim().to_string())
                .filter(|s| !s.is_empty())
                .collect();
            let payload = serde_json::json!({
                "id": form_id.try_get_untracked().flatten(),
                "sourceNoteId": form_source_note_id.try_get_untracked().flatten(),
                "adrNumber": if raw_adr_num.trim().is_empty() { None } else { Some(raw_adr_num) },
                "docKind": form_doc_kind.try_get_untracked().unwrap_or_default(),
                "title": form_title.try_get_untracked().unwrap_or_default(),
                "relPath": form_rel_path.try_get_untracked().unwrap_or_default(),
                "status": form_status.try_get_untracked().unwrap_or_default(),
                "contextProblem": form_context.try_get_untracked().unwrap_or_default(),
                "decisionDrivers": form_drivers.try_get_untracked().unwrap_or_default(),
                "consideredOptions": opts_vec,
                "decisionOutcome": form_outcome.try_get_untracked().unwrap_or_default(),
                "consequencesProsCons": form_consequences.try_get_untracked().unwrap_or_default(),
                "confirmationCriteria": form_confirmation.try_get_untracked().unwrap_or_default(),
                "decisionMakers": form_makers.try_get_untracked().unwrap_or_default(),
                "consulted": form_consulted.try_get_untracked().unwrap_or_default(),
                "informed": form_informed.try_get_untracked().unwrap_or_default(),
                "rawMarkdown": if raw_md.trim().is_empty() { None } else { Some(raw_md) },
                "locale": "en",
            });
            let saved_path = form_rel_path.try_get_untracked().unwrap_or_default();
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    let _ = set_busy_msg.try_set(Some("Missing session token.".to_string()));
                    return;
                };
                if !alive.is_alive() {
                    return;
                }
                if let Ok(req) = authed_post("/api/cms/adrs", Some(&jwt)).json(&payload) {
                    if let Ok(resp) = req.send().await {
                        if !alive.is_alive() {
                            return;
                        }
                        if resp.ok() {
                            let _ = set_active_doc_path.try_set(saved_path);
                            let _ = set_form_source_note_id.try_set(None);
                            let _ = set_cms_mode.try_set(CmsMode::ReadAdr);
                            let _ = set_busy_msg.try_set(None);
                            reload_cms();
                            on_toast("ADR saved to CMS".to_string());
                        } else {
                            let msg = resp
                                .text()
                                .await
                                .unwrap_or_else(|_| "Save failed.".to_string());
                            if alive.is_alive() {
                                let _ = set_busy_msg.try_set(Some(msg));
                            }
                        }
                    }
                }
            });
        }
    };

    let link_dep_to_adr = {
        let alive = alive.clone();
        move |adr_id: i32| {
            let tool_key = dep_tool_key.try_get_untracked().unwrap_or_default();
            let constraint = dep_constraint.try_get_untracked().unwrap_or_default();
            let capability = dep_capability.try_get_untracked().unwrap_or_default();
            let satisfied = dep_satisfied.try_get_untracked().unwrap_or(false);
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    return;
                };
                if !alive.is_alive() {
                    return;
                }
                if let Ok(req) = authed_post("/api/cms/dependencies", Some(&jwt)).json(
                    &serde_json::json!({
                        "adrId": adr_id,
                        "toolKey": tool_key,
                        "requiredConstraint": constraint,
                        "blockingCapability": capability,
                        "isSatisfied": satisfied,
                    }),
                ) {
                    if let Ok(resp) = req.send().await {
                        if !alive.is_alive() {
                            return;
                        }
                        if resp.ok() {
                            let _ = set_dep_capability.try_set(String::new());
                            reload_cms();
                            on_toast("Tooling dependency linked to ADR".to_string());
                        }
                    }
                }
            });
        }
    };

    let run_crates_scan = {
        let alive = alive.clone();
        move |_| {
            let _ = set_busy_msg
                .try_set(Some("Running deterministic 6-ecosystem release scan...".to_string()));
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    let _ = set_busy_msg.try_set(None);
                    return;
                };
                if !alive.is_alive() {
                    return;
                }
                if let Ok(resp) = authed_post("/api/cms/scan", Some(&jwt)).send().await {
                    if !alive.is_alive() {
                        return;
                    }
                    let _ = set_busy_msg.try_set(None);
                    if resp.ok() {
                        reload_cms();
                        on_toast("Multi-ecosystem release catalog updated".to_string());
                    } else {
                        let _ = set_busy_msg.try_set(Some("Scan failed.".to_string()));
                    }
                }
            });
        }
    };

    let approve_upgrade = {
        let alive = alive.clone();
        move |tool_key: String, target_version: String| {
            let _ = set_confirm_upgrade_tool.try_set(None);
            let _ = set_dispatch_busy.try_set(true);
            let _ = set_busy_msg.try_set(Some(format!(
                "Dispatching GitHub Actions upgrade workflow for {tool_key} -> {target_version}..."
            )));
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    let _ = set_dispatch_busy.try_set(false);
                    let _ = set_busy_msg.try_set(None);
                    return;
                };
                if !alive.is_alive() {
                    return;
                }
                if let Ok(req) = authed_post("/api/cms/tooling/approve-upgrade", Some(&jwt)).json(
                    &serde_json::json!({
                        "toolKey": tool_key,
                        "targetVersion": target_version,
                    }),
                ) {
                    match req.send().await {
                        Ok(resp) if resp.ok() => {
                            let _ = set_busy_msg.try_set(Some(
                                "Production upgrade workflow dispatched and recorded in audit log."
                                    .to_string(),
                            ));
                            reload_cms();
                            on_toast("Upgrade workflow dispatched".to_string());
                        }
                        Ok(resp) => {
                            let txt = resp.text().await.unwrap_or_default();
                            if alive.is_alive() {
                                let _ = set_busy_msg.try_set(Some(extract_api_error_message(
                                    &txt,
                                    "Upgrade workflow dispatch failed.",
                                )));
                            }
                            reload_cms();
                        }
                        Err(e) => {
                            if alive.is_alive() {
                                let _ = set_busy_msg.try_set(Some(e.to_string()));
                            }
                        }
                    }
                }
                if alive.is_alive() {
                    let _ = set_dispatch_busy.try_set(false);
                }
            });
        }
    };

    let run_dependabot_action = {
        let alive = alive.clone();
        move |payload: serde_json::Value, toast_ok: &'static str| {
            let _ = set_confirm_merge_pr.try_set(None);
            let _ = set_confirm_del_branch.try_set(None);
            let _ = set_dispatch_busy.try_set(true);
            let _ = set_busy_msg.try_set(Some("Executing GitHub Dependabot action...".to_string()));
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    let _ = set_dispatch_busy.try_set(false);
                    let _ = set_busy_msg.try_set(None);
                    return;
                };
                if !alive.is_alive() {
                    return;
                }
                if let Ok(req) =
                    authed_post("/api/cms/dependabot/action", Some(&jwt)).json(&payload)
                {
                    match req.send().await {
                        Ok(resp) if resp.ok() => {
                            let _ = set_busy_msg.try_set(Some(toast_ok.to_string()));
                            reload_cms();
                            on_toast(toast_ok.to_string());
                        }
                        Ok(resp) => {
                            let txt = resp.text().await.unwrap_or_default();
                            if alive.is_alive() {
                                let _ = set_busy_msg.try_set(Some(extract_api_error_message(
                                    &txt,
                                    "Dependabot action failed.",
                                )));
                            }
                            reload_cms();
                        }
                        Err(e) => {
                            if alive.is_alive() {
                                let _ = set_busy_msg.try_set(Some(e.to_string()));
                            }
                        }
                    }
                }
                if alive.is_alive() {
                    let _ = set_dispatch_busy.try_set(false);
                }
            });
        }
    };

    let refresh_models = {
        let alive = alive.clone();
        move |_| {
            let _ = set_busy_msg.try_set(Some(
                "Refreshing live /v1/models across configured inference runtimes...".to_string(),
            ));
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    return;
                };
                if !alive.is_alive() {
                    return;
                }
                if let Ok(resp) = authed_post("/api/cms/models/refresh", Some(&jwt))
                    .send()
                    .await
                {
                    if !alive.is_alive() {
                        return;
                    }
                    let _ = set_busy_msg.try_set(None);
                    if resp.ok() {
                        reload_cms();
                        on_toast("Live provider models refreshed".to_string());
                    }
                }
            });
        }
    };

    let generate_proposal = {
        let alive = alive.clone();
        move |_| {
            let tool_key = selected_scan_tool.try_get_untracked().unwrap_or_default();
            let _ = set_busy_msg.try_set(Some(format!(
                "Running active inference proposal analysis... ({tool_key})"
            )));
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    return;
                };
                if !alive.is_alive() {
                    return;
                }
                if let Ok(req) = authed_post("/api/cms/proposals", Some(&jwt)).json(
                    &serde_json::json!({ "toolKey": tool_key, "adrId": serde_json::Value::Null }),
                ) {
                    if let Ok(resp) = req.send().await {
                        if !alive.is_alive() {
                            return;
                        }
                        let _ = set_busy_msg.try_set(None);
                        if resp.ok() {
                            reload_cms();
                            on_toast("Maturity proposal note generated".to_string());
                        } else {
                            let msg = resp.text().await.unwrap_or_default();
                            if alive.is_alive() {
                                let _ = set_busy_msg.try_set(Some(msg));
                            }
                        }
                    }
                }
            });
        }
    };

    let update_note_status = {
        let alive = alive.clone();
        move |note_id: i32, status: &'static str| {
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    return;
                };
                if !alive.is_alive() {
                    return;
                }
                let url = format!("/api/cms/proposals/{note_id}");
                if let Ok(req) = authed_put(&url, Some(&jwt))
                    .json(&serde_json::json!({ "status": status }))
                {
                    if let Ok(resp) = req.send().await {
                        if !alive.is_alive() {
                            return;
                        }
                        if resp.ok() {
                            reload_cms();
                            on_toast("Proposal status updated".to_string());
                        }
                    }
                }
            });
        }
    };

    let add_tool_catalog = {
        let alive = alive.clone();
        move |ev: web_sys::SubmitEvent| {
            ev.prevent_default();
            let key = new_tool_key.try_get_untracked().unwrap_or_default();
            let name = new_tool_name.try_get_untracked().unwrap_or_default();
            let eco = new_tool_eco.try_get_untracked().unwrap_or_else(|| "crates.io".to_string());
            let pkg = new_tool_pkg.try_get_untracked().unwrap_or_default();
            let ver = new_tool_ver.try_get_untracked().unwrap_or_default();
            let purpose = new_tool_purpose.try_get_untracked().unwrap_or_default();
            let alive = alive.clone();
            leptos::task::spawn_local(async move {
                if !alive.is_alive() {
                    return;
                }
                let Some(jwt) = resolve_fresh_jwt(auth_config, initial_jwt).await else {
                    return;
                };
                if !alive.is_alive() {
                    return;
                }
                if let Ok(req) = authed_post("/api/cms/tooling", Some(&jwt)).json(
                    &serde_json::json!({
                        "toolKey": key,
                        "name": name,
                        "ecosystem": eco,
                        "packageName": pkg,
                        "installedVersion": ver,
                        "purpose": purpose,
                    }),
                ) {
                    if let Ok(resp) = req.send().await {
                        if !alive.is_alive() {
                            return;
                        }
                        if resp.ok() {
                            let _ = set_new_tool_key.try_set(String::new());
                            let _ = set_new_tool_name.try_set(String::new());
                            let _ = set_new_tool_pkg.try_set(String::new());
                            let _ = set_new_tool_purpose.try_set(String::new());
                            reload_cms();
                            on_toast("Tool added to Maturity Catalog".to_string());
                        }
                    }
                }
            });
        }
    };

    let filtered_adrs = move || {
        let sf = status_filter.get();
        let q = search_query.get().trim().to_lowercase();
        adrs.get()
            .into_iter()
            .filter(|a| {
                let status_ok = sf == "all" || a.status == sf;
                let query_ok = q.is_empty()
                    || a.title.to_lowercase().contains(&q)
                    || a.rel_path.to_lowercase().contains(&q);
                status_ok && query_ok
            })
            .collect::<Vec<_>>()
    };

    let visible_tree_rows = move || {
        let list = filtered_adrs();
        let expanded = expanded_folders.get();
        let auto_expand = !search_query.get().trim().is_empty() || status_filter.get() != "all";
        let mut root = FolderDir::default();
        for adr in list {
            let rel_path_owned = adr.rel_path.clone();
            let parts: Vec<&str> = rel_path_owned
                .split('/')
                .filter(|s| !s.is_empty())
                .collect();
            root.insert(&parts, adr);
        }
        let mut out = Vec::new();
        root.flatten("", 0, &expanded, auto_expand, &mut out);
        out
    };

    let active_adr = move || {
        let cur = active_doc_path.get();
        adrs.get()
            .into_iter()
            .find(|a| a.rel_path == cur)
            .or_else(|| adrs.get().into_iter().next())
    };

    let is_admin = move || current_user.get().is_some_and(|u| u.is_admin);

    view! {
        <ExoSplitPage resize=resize ltr_only=true>
            <header class="exo-gh-header">
                <div style="min-width: 0;">
                    <h1 class="exo-h1">"Admin Services"</h1>
                    <p class="exo-sub" style="margin: 4px 0 0;">
                        {move || format!(
                            "MADR 4.0.0 architecture decision records, multi-ecosystem tooling control plane, and ops tasks · {} records",
                            adrs.get().len()
                        )}
                    </p>
                </div>
            </header>

            <div class="exo-gh-layout" node_ref=resize.layout_ref>
                <ExoSplitAsideShell
                    resize=resize
                    nav_aria_label=Signal::derive(|| "Documentation explorer".to_string())
                    ltr_only=true
                >
                    <div class="exo-gh-nav-group-title" style="padding-top: 0;">
                        "MADR 4.0.0 CMS"
                    </div>

                    <div class="exo-filter-bar" style="margin-bottom: 10px;">
                        {["all", "on-hold", "ready-to-build", "accepted", "proposed"]
                            .into_iter()
                            .map(|st| {
                                let label = match st {
                                    "all" => "All",
                                    "on-hold" => "On Hold",
                                    "ready-to-build" => "Ready",
                                    "accepted" => "Accepted",
                                    _ => "Proposed",
                                };
                                view! {
                                    <button
                                        type="button"
                                        class=move || if status_filter.get() == st {
                                            "exo-filter-chip exo-filter-chip-active"
                                        } else {
                                            "exo-filter-chip"
                                        }
                                        on:click=move |_| set_status_filter.set(st.to_string())
                                    >
                                        {label}
                                    </button>
                                }
                            })
                            .collect_view()}
                    </div>

                    <input
                        type="search"
                        class="exo-input"
                        style="margin-bottom: 10px; min-height: 36px; font-size: 14px;"
                        placeholder="Search ADRs..."
                        prop:value=move || search_query.get()
                        on:input=move |ev| set_search_query.set(event_target_value(&ev))
                    />

                    <div>
                        <For
                            each=visible_tree_rows
                            key=|row| match row {
                                TreeRow::Folder {
                                    folder_path,
                                    expanded,
                                    file_count,
                                    ..
                                } => format!("dir:{folder_path}:{expanded}:{file_count}"),
                                TreeRow::File { adr, .. } => format!(
                                    "file:{}-{}-{}-{}",
                                    adr.id, adr.status, adr.translation_status, adr.updated_at
                                ),
                            }
                            children=move |row| match row {
                                TreeRow::Folder {
                                    folder_path,
                                    name,
                                    depth,
                                    expanded,
                                    file_count,
                                } => {
                                    let fp_click = folder_path.clone();
                                    let indent_style = format!("padding-inline-start: {}px;", 10 + depth * 14);
                                    let caret = if expanded { "▾" } else { "▸" };
                                    view! {
                                        <button
                                            type="button"
                                            class="exo-tree-folder-btn"
                                            style=indent_style
                                            on:click=move |_| {
                                                let target = fp_click.clone();
                                                set_expanded_folders.update(|set| {
                                                    if set.contains(&target) {
                                                        set.remove(&target);
                                                    } else {
                                                        set.insert(target);
                                                    }
                                                });
                                            }
                                        >
                                            <span class="exo-tree-caret">{caret}</span>
                                            <span class="exo-tree-folder-name">{name}</span>
                                            <span class="exo-tree-count tabular-nums">{file_count}</span>
                                        </button>
                                    }
                                    .into_any()
                                }
                                TreeRow::File { adr, depth } => {
                                    let path_cmp = adr.rel_path.clone();
                                    let path_click = adr.rel_path.clone();
                                    let id_str = adr.id.to_string();
                                    let status_str = adr.status.clone();
                                    let status_cls = if status_str == "on-hold" {
                                        "exo-tag exo-tag-warn"
                                    } else if status_str == "accepted" || status_str == "ready-to-build" {
                                        "exo-tag exo-tag-ok"
                                    } else {
                                        "exo-tag"
                                    };
                                    let status_lbl = match status_str.as_str() {
                                        "on-hold" => "On Hold".to_string(),
                                        "ready-to-build" => "Ready".to_string(),
                                        "accepted" => "Accepted".to_string(),
                                        "proposed" => "Proposed".to_string(),
                                        other => other.to_string(),
                                    };
                                    let indent_style = format!("padding-inline-start: {}px;", 12 + depth * 14);
                                    view! {
                                        <button
                                            type="button"
                                            style=indent_style
                                            class=move || {
                                                let base = if active_doc_path.get() == path_cmp {
                                                    "exo-tree-file-btn exo-tree-file-active"
                                                } else {
                                                    "exo-tree-file-btn"
                                                };
                                                format!("{base} {}", live.anim_class("adr", &id_str))
                                            }
                                            on:click=move |_| {
                                                set_active_doc_path.set(path_click.clone());
                                                set_cms_mode.set(CmsMode::ReadAdr);
                                            }
                                        >
                                            <span style="overflow: hidden; text-overflow: ellipsis;">
                                                {adr.title.clone()}
                                            </span>
                                            <span class=status_cls>
                                                {status_lbl}
                                            </span>
                                        </button>
                                    }
                                    .into_any()
                                }
                            }
                        />
                    </div>
                </ExoSplitAsideShell>

                <ExoSplitContentShell resize=resize ltr_only=true>
                    <div class="exo-docs-workbench">
                        <div class="exo-docs-workbench-body">
                            <div class="exo-docs-toolbar">
                                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                                    <button
                                        type="button"
                                        class=move || if cms_mode.get() == CmsMode::ReadAdr {
                                            "exo-btn exo-btn-primary"
                                        } else {
                                            "exo-btn"
                                        }
                                        style="min-height: 36px; font-size: 15px;"
                                        on:click=move |_| set_cms_mode.set(CmsMode::ReadAdr)
                                    >
                                        "Read ADR"
                                    </button>
                                    <Show when=is_admin>
                                        <button
                                            type="button"
                                            class=move || if cms_mode.get() == CmsMode::CreateOrEditAdr {
                                                "exo-btn exo-btn-primary"
                                            } else {
                                                "exo-btn"
                                            }
                                            style="min-height: 36px; font-size: 15px;"
                                            on:click=move |_| start_blank_adr()
                                        >
                                            "+ New MADR 4.0"
                                        </button>
                                    </Show>
                                    <button
                                        type="button"
                                        class=move || if cms_mode.get() == CmsMode::ToolingAndProposals {
                                            "exo-btn exo-btn-primary"
                                        } else {
                                            "exo-btn"
                                        }
                                        style="min-height: 36px; font-size: 15px;"
                                        on:click=move |_| set_cms_mode.set(CmsMode::ToolingAndProposals)
                                    >
                                        "Tooling & Releases"
                                    </button>
                                    <button
                                        type="button"
                                        class=move || if cms_mode.get() == CmsMode::InferenceRuntimes {
                                            "exo-btn exo-btn-primary"
                                        } else {
                                            "exo-btn"
                                        }
                                        style="min-height: 36px; font-size: 15px;"
                                        on:click=move |_| set_cms_mode.set(CmsMode::InferenceRuntimes)
                                    >
                                        "Inference Runtimes"
                                    </button>
                                    <button
                                        type="button"
                                        class=move || if cms_mode.get() == CmsMode::OwnerTasks {
                                            "exo-btn exo-btn-primary"
                                        } else {
                                            "exo-btn"
                                        }
                                        style="min-height: 36px; font-size: 15px;"
                                        on:click=move |_| set_cms_mode.set(CmsMode::OwnerTasks)
                                    >
                                        "Owner & Ops Tasks ("
                                        {move || tasks.get().iter().filter(|t| !t.is_done).count()}
                                        ")"
                                    </button>
                                </div>

                                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                                    {move || if google_connected.get() {
                                        view! {
                                            <button
                                                type="button"
                                                class="exo-btn"
                                                style="min-height: 36px; font-size: 14px;"
                                                disabled=move || drive_busy.get()
                                                on:click=move |_| set_backup_panel_open.update(|v| *v = !*v)
                                            >
                                                "Backup Archive to Drive"
                                            </button>
                                        }.into_any()
                                    } else {
                                        view! {
                                            <button
                                                type="button"
                                                class="exo-btn"
                                                style="min-height: 36px; font-size: 14px;"
                                                on:click=connect_google_from_docs
                                            >
                                                "Connect Google Docs"
                                            </button>
                                        }.into_any()
                                    }}
                                    <button
                                        type="button"
                                        class="exo-btn"
                                        style="min-height: 36px; font-size: 15px;"
                                        on:click=move |_| reload_cms()
                                    >
                                        "Refresh"
                                    </button>
                                </div>
                            </div>

                            <Show when=move || backup_panel_open.get()>
                                <div class="exo-invite-banner" style="justify-content: space-between; flex-wrap: wrap;">
                                    <div>
                                        <strong>"Back up all ExoNovel Docs to Google Drive"</strong>
                                        <div class="exo-sub" style="margin: 2px 0 0;">
                                            {move || {
                                                let acct = google_email.get();
                                                if acct.is_empty() {
                                                    "Destination: ExoNovel Docs/".to_string()
                                                } else {
                                                    format!("Destination: ExoNovel Docs/ on {acct}")
                                                }
                                            }}
                                        </div>
                                    </div>
                                    <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                                        <ExoSelect
                                            value=Signal::derive(move || backup_format.get())
                                            options=Signal::derive(|| vec![
                                                select_opt("google-doc", "Google Docs (Editable)"),
                                                select_opt("markdown", "Markdown (.md)"),
                                            ])
                                            style_extra="min-width: 190px;".to_string()
                                            aria_label=Signal::derive(|| "Target Format".to_string())
                                            on_change=Callback::new(move |val| set_backup_format.set(val))
                                        />
                                        <button
                                            type="button"
                                            class="exo-btn exo-btn-primary"
                                            disabled=move || drive_busy.get()
                                            on:click=run_archive_backup
                                        >
                                            "Start Backup"
                                        </button>
                                        <button
                                            type="button"
                                            class="exo-btn"
                                            on:click=move |_| set_backup_panel_open.set(false)
                                        >
                                            "Cancel"
                                        </button>
                                    </div>
                                </div>
                            </Show>

                            {move || busy_msg.get().map(|m| view! {
                                <div class="exo-invite-banner">
                                    <span>{m}</span>
                                </div>
                            })}

                            {move || drive_link.get().map(|(label, url)| view! {
                                <div class="exo-invite-banner" style="justify-content: space-between; flex-wrap: wrap;">
                                    <span>
                                        <strong>{label}</strong>
                                        " is synced in Google Drive."
                                    </span>
                                    <div style="display: flex; gap: 8px; align-items: center;">
                                        <a href=url target="_blank" rel="noopener noreferrer" class="exo-btn exo-btn-primary">
                                            "Open in Google Docs / Drive ↗"
                                        </a>
                                        <button
                                            type="button"
                                            class="exo-btn"
                                            on:click=move |_| set_drive_link.set(None)
                                        >
                                            "Dismiss"
                                        </button>
                                    </div>
                                </div>
                            })}

                            {move || match cms_mode.get() {
                                CmsMode::ReadAdr => {
                                    let Some(doc) = active_adr() else {
                                        return view! {
                                            <p class="exo-sub">
                                                "Select a record from the left explorer."
                                            </p>
                                        }.into_any();
                                    };
                                    let doc_for_edit = StoredValue::new(doc.clone());
                                    let doc_path_gdoc = StoredValue::new(doc.rel_path.clone());
                                    let doc_path_md = StoredValue::new(doc.rel_path.clone());
                                    let doc_id_for_dep = doc.id;
                                    let doc_id_for_export = doc.id;
                                    let doc_id_str = doc.id.to_string();
                                    let dep_list = doc.dependencies.clone();
                                    let w_ns = if doc.willow_namespace.trim().is_empty() {
                                        "exonovel".to_string()
                                    } else {
                                        doc.willow_namespace.clone()
                                    };
                                    let w_sub = if doc.willow_subspace.trim().is_empty() {
                                        "shared".to_string()
                                    } else {
                                        doc.willow_subspace.clone()
                                    };
                                    let w_path = if doc.willow_path.trim().is_empty() {
                                        format!("/cms/{}", doc.rel_path)
                                    } else {
                                        doc.willow_path.clone()
                                    };
                                    let willow_uri = format!(
                                        "willow://{w_ns}/{w_sub}{w_path}@{}",
                                        doc.willow_timestamp_us
                                    );
                                    let willow_uri_copy = willow_uri.clone();

                                    view! {
                                        <div class=move || live.anim_class("adr", &doc_id_str)>
                                            <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 10px;">
                                                <div class="exo-eyebrow tabular-nums" style="margin: 0; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                                                    <span>
                                                        {doc.rel_path.clone()}
                                                        " · "
                                                        {doc.status.clone()}
                                                        " · "
                                                        {doc.word_count} " words · "
                                                        {doc.reading_minutes} " min read"
                                                    </span>
                                                    <span class="exo-trans-badge exo-trans-canonical">
                                                        "English (Canonical)"
                                                    </span>
                                                </div>
                                                <div style="display: flex; gap: 8px; flex-wrap: wrap;">
                                                    <button
                                                        type="button"
                                                        class="exo-btn"
                                                        style="min-height: 34px; font-size: 14px;"
                                                        on:click=move |_| export_adr_markdown(doc_id_for_export)
                                                    >
                                                        "Export .md"
                                                    </button>
                                                    <button
                                                        type="button"
                                                        class="exo-btn"
                                                        style="min-height: 34px; font-size: 14px;"
                                                        on:click=move |_| {
                                                            copy_text_to_clipboard(&willow_uri_copy);
                                                            on_toast("Willow25 coordinates copied".to_string());
                                                        }
                                                    >
                                                        "Copy Willow25 Coordinates"
                                                    </button>
                                                    {move || if google_connected.get() {
                                                        view! {
                                                            <>
                                                                <button
                                                                    type="button"
                                                                    class="exo-btn exo-btn-primary"
                                                                    style="min-height: 34px; font-size: 14px;"
                                                                    disabled=move || drive_busy.try_get().unwrap_or(false)
                                                                    on:click=move |_| {
                                                                        if let Some(p) = doc_path_gdoc.try_get_value() {
                                                                            save_active_doc_to_drive(p, "google-doc");
                                                                        }
                                                                    }
                                                                >
                                                                    "Save to Google Docs"
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    class="exo-btn"
                                                                    style="min-height: 34px; font-size: 14px;"
                                                                    disabled=move || drive_busy.try_get().unwrap_or(false)
                                                                    on:click=move |_| {
                                                                        if let Some(p) = doc_path_md.try_get_value() {
                                                                            save_active_doc_to_drive(p, "markdown");
                                                                        }
                                                                    }
                                                                >
                                                                    "Save .md to Drive"
                                                                </button>
                                                            </>
                                                        }.into_any()
                                                    } else {
                                                        view! { <span /> }.into_any()
                                                    }}
                                                    <Show when=is_admin>
                                                        <button
                                                            type="button"
                                                            class="exo-btn"
                                                            style="min-height: 34px; font-size: 14px;"
                                                            on:click=move |_| {
                                                                let _ = doc_for_edit.try_with_value(|d| load_adr_into_form(d));
                                                            }
                                                        >
                                                            "Edit in MADR CMS"
                                                        </button>
                                                    </Show>
                                                </div>
                                            </div>

                                            <div class="exo-sub exo-mono" style="margin: 0 0 14px; font-size: 12.5px; padding: 6px 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface-muted); word-break: break-all;">
                                                <strong>"Willow25: "</strong>
                                                {willow_uri}
                                            </div>

                                            <div class="exo-card" style="margin-bottom: 22px; padding: 18px 20px;">
                                                <div class="exo-label" style="margin-bottom: 4px;">
                                                    "Underlying Tooling Dependencies & Blockers"
                                                </div>
                                                {if dep_list.is_empty() {
                                                    view! {
                                                        <p class="exo-sub" style="margin: 4px 0 0;">
                                                            "No blocking tooling dependencies attached to this ADR."
                                                        </p>
                                                    }.into_any()
                                                } else {
                                                    dep_list
                                                        .into_iter()
                                                        .map(|d| {
                                                            let cls = if d.is_satisfied {
                                                                "exo-dep-card exo-dep-satisfied"
                                                            } else {
                                                                "exo-dep-card exo-dep-blocked"
                                                            };
                                                            view! {
                                                                <div class=cls>
                                                                    <div style="display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap;">
                                                                        <strong>{d.tool_name} " (" {d.tool_key} ")"</strong>
                                                                        <span class="exo-mono tabular-nums">
                                                                            "installed " {d.installed_version}
                                                                            " · latest " {d.latest_version}
                                                                            " · req " {d.required_constraint}
                                                                        </span>
                                                                    </div>
                                                                    <div class="exo-sub" style="margin-top: 4px;">
                                                                        {d.blocking_capability}
                                                                    </div>
                                                                </div>
                                                            }
                                                        })
                                                        .collect_view()
                                                        .into_any()
                                                }}

                                                <Show when=is_admin>
                                                    <div style="display: flex; gap: 8px; flex-wrap: wrap; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--border);">
                                                        <ExoSelect
                                                            value=Signal::derive(move || dep_tool_key.get())
                                                            options=Signal::derive(move || {
                                                                tools.get().into_iter().map(|t| select_opt(t.tool_key, t.name)).collect()
                                                            })
                                                            style_extra="flex: 1; min-width: 150px;".to_string()
                                                            aria_label=Signal::derive(|| "Tool".to_string())
                                                            on_change=Callback::new(move |val| set_dep_tool_key.set(val))
                                                        />
                                                        <input
                                                            type="text"
                                                            class="exo-input"
                                                            style="flex: 1; min-width: 120px;"
                                                            placeholder=">=0.4.0"
                                                            prop:value=move || dep_constraint.get()
                                                            on:input=move |ev| set_dep_constraint.set(event_target_value(&ev))
                                                        />
                                                        <input
                                                            type="text"
                                                            class="exo-input"
                                                            style="flex: 2; min-width: 200px;"
                                                            placeholder="Blocking capability..."
                                                            prop:value=move || dep_capability.get()
                                                            on:input=move |ev| set_dep_capability.set(event_target_value(&ev))
                                                        />
                                                        <label style="display: inline-flex; align-items: center; gap: 6px; font-size: 15px;">
                                                            <input
                                                                type="checkbox"
                                                                prop:checked=move || dep_satisfied.get()
                                                                on:change=move |ev| set_dep_satisfied.set(event_target_checked(&ev))
                                                            />
                                                            "Satisfied"
                                                        </label>
                                                        <button
                                                            type="button"
                                                            class="exo-btn"
                                                            style="min-height: 40px;"
                                                            on:click=move |_| link_dep_to_adr(doc_id_for_dep)
                                                        >
                                                            "Link Dependency"
                                                        </button>
                                                    </div>
                                                </Show>
                                            </div>

                                            <article class="exo-markdown" inner_html=doc.html.clone() />
                                        </div>
                                    }.into_any()
                                }
                                CmsMode::CreateOrEditAdr => {
                                    view! {
                                        <div class="exo-card">
                                            <h2 class="exo-h2">
                                                {move || if form_id.get().is_some() {
                                                    "Edit MADR 4.0.0 Record"
                                                } else {
                                                    "Create New MADR 4.0.0 ADR"
                                                }}
                                            </h2>
                                            {move || form_source_note_id.get().map(|nid| view! {
                                                <div class="exo-invite-banner" style="justify-content: space-between; margin-bottom: 14px;">
                                                    <span>
                                                        "Drafting ADR from Maturity Proposal #"
                                                        {nid}
                                                        " — saving marks that proposal accepted and links it to this ADR."
                                                    </span>
                                                    <button
                                                        type="button"
                                                        class="exo-btn"
                                                        style="min-height: 30px; font-size: 13px;"
                                                        on:click=move |_| set_form_source_note_id.set(None)
                                                    >
                                                        "Detach Proposal"
                                                    </button>
                                                </div>
                                            })}
                                            <form on:submit=submit_adr_form>
                                                <div class="exo-grid-2">
                                                    <div class="exo-field">
                                                        <label class="exo-label">"Title"</label>
                                                        <input
                                                            type="text"
                                                            class="exo-input"
                                                            required=true
                                                            prop:value=move || form_title.get()
                                                            on:input=move |ev| set_form_title.set(event_target_value(&ev))
                                                        />
                                                    </div>
                                                    <div class="exo-field">
                                                        <label class="exo-label">"Relative Path (e.g. docs/adr/010-short.md)"</label>
                                                        <input
                                                            type="text"
                                                            class="exo-input exo-mono"
                                                            required=true
                                                            prop:value=move || form_rel_path.get()
                                                            on:input=move |ev| set_form_rel_path.set(event_target_value(&ev))
                                                        />
                                                    </div>
                                                    <div class="exo-field">
                                                        <label class="exo-label">"Status"</label>
                                                        <ExoSelect
                                                            value=Signal::derive(move || form_status.get())
                                                            options=Signal::derive(|| vec![
                                                                select_opt("proposed", "proposed"),
                                                                select_opt("on-hold", "on-hold (awaiting tooling)"),
                                                                select_opt("ready-to-build", "ready-to-build"),
                                                                select_opt("accepted", "accepted"),
                                                                select_opt("deprecated", "deprecated"),
                                                                select_opt("superseded", "superseded"),
                                                                select_opt("rejected", "rejected"),
                                                            ])
                                                            aria_label=Signal::derive(|| "Status".to_string())
                                                            on_change=Callback::new(move |val| set_form_status.set(val))
                                                        />
                                                    </div>
                                                    <div class="exo-field">
                                                        <label class="exo-label">"Decision Makers"</label>
                                                        <input
                                                            type="text"
                                                            class="exo-input"
                                                            prop:value=move || form_makers.get()
                                                            on:input=move |ev| set_form_makers.set(event_target_value(&ev))
                                                        />
                                                    </div>
                                                    <div class="exo-field">
                                                        <label class="exo-label">"Consulted (optional MADR 4.0.0 role)"</label>
                                                        <input
                                                            type="text"
                                                            class="exo-input"
                                                            placeholder="Reviewers / domain specialists consulted"
                                                            prop:value=move || form_consulted.get()
                                                            on:input=move |ev| set_form_consulted.set(event_target_value(&ev))
                                                        />
                                                    </div>
                                                    <div class="exo-field">
                                                        <label class="exo-label">"Informed (optional MADR 4.0.0 role)"</label>
                                                        <input
                                                            type="text"
                                                            class="exo-input"
                                                            placeholder="Teams notified once decision changes"
                                                            prop:value=move || form_informed.get()
                                                            on:input=move |ev| set_form_informed.set(event_target_value(&ev))
                                                        />
                                                    </div>
                                                </div>

                                                <div class="exo-field">
                                                    <label class="exo-label">"Context and Problem Statement"</label>
                                                    <textarea
                                                        class="exo-input exo-textarea"
                                                        prop:value=move || form_context.get()
                                                        on:input=move |ev| set_form_context.set(event_target_value(&ev))
                                                    />
                                                </div>
                                                <div class="exo-field">
                                                    <label class="exo-label">"Decision Drivers"</label>
                                                    <textarea
                                                        class="exo-input exo-textarea"
                                                        prop:value=move || form_drivers.get()
                                                        on:input=move |ev| set_form_drivers.set(event_target_value(&ev))
                                                    />
                                                </div>
                                                <div class="exo-field">
                                                    <label class="exo-label">"Considered Options (one per line)"</label>
                                                    <textarea
                                                        class="exo-input exo-textarea"
                                                        placeholder="Option 1: ...\nOption 2: ..."
                                                        prop:value=move || form_options.get()
                                                        on:input=move |ev| set_form_options.set(event_target_value(&ev))
                                                    />
                                                </div>
                                                <div class="exo-field">
                                                    <label class="exo-label">"Decision Outcome"</label>
                                                    <textarea
                                                        class="exo-input exo-textarea"
                                                        prop:value=move || form_outcome.get()
                                                        on:input=move |ev| set_form_outcome.set(event_target_value(&ev))
                                                    />
                                                </div>
                                                <div class="exo-grid-2">
                                                    <div class="exo-field">
                                                        <label class="exo-label">"Consequences (Good / Bad / Neutral)"</label>
                                                        <textarea
                                                            class="exo-input exo-textarea"
                                                            prop:value=move || form_consequences.get()
                                                            on:input=move |ev| set_form_consequences.set(event_target_value(&ev))
                                                        />
                                                    </div>
                                                    <div class="exo-field">
                                                        <label class="exo-label">"Confirmation & Compliance Criteria"</label>
                                                        <textarea
                                                            class="exo-input exo-textarea"
                                                            prop:value=move || form_confirmation.get()
                                                            on:input=move |ev| set_form_confirmation.set(event_target_value(&ev))
                                                        />
                                                    </div>
                                                </div>
                                                <div class="exo-field">
                                                    <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 6px;">
                                                        <label class="exo-label" style="margin: 0;">"Full Markdown (optional override — leave blank to synthesize canonical MADR 4.0.0)"</label>
                                                        <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                                                            <Show when=move || !editing_raw_snapshot.get().is_empty() && form_raw_md.get().is_empty()>
                                                                <button
                                                                    type="button"
                                                                    class="exo-btn"
                                                                    style="min-height: 30px; font-size: 13px;"
                                                                    on:click=move |_| set_form_raw_md.set(editing_raw_snapshot.get_untracked())
                                                                >
                                                                    "Load Raw Markdown Override"
                                                                </button>
                                                            </Show>
                                                            <Show when=move || !form_raw_md.get().is_empty()>
                                                                <button
                                                                    type="button"
                                                                    class="exo-btn"
                                                                    style="min-height: 30px; font-size: 13px;"
                                                                    on:click=move |_| set_form_raw_md.set(String::new())
                                                                >
                                                                    "Clear Raw Override"
                                                                </button>
                                                            </Show>
                                                        </div>
                                                    </div>
                                                    <textarea
                                                        class="exo-input exo-textarea exo-mono"
                                                        style="min-height: 140px;"
                                                        placeholder="Leave blank to serialize structured MADR 4.0.0 fields automatically..."
                                                        prop:value=move || form_raw_md.get()
                                                        on:input=move |ev| set_form_raw_md.set(event_target_value(&ev))
                                                    />
                                                </div>
                                                <div style="display: flex; gap: 10px; flex-wrap: wrap;">
                                                    <button type="submit" class="exo-btn exo-btn-primary">
                                                        "Save ADR"
                                                    </button>
                                                    <button
                                                        type="button"
                                                        class="exo-btn"
                                                        on:click=move |_| set_cms_mode.set(CmsMode::ReadAdr)
                                                    >
                                                        "Cancel"
                                                    </button>
                                                </div>
                                            </form>
                                        </div>
                                    }.into_any()
                                }
                                CmsMode::ToolingAndProposals => {
                                    let filtered_tools = move || {
                                        let ef = eco_filter.get();
                                        tools
                                            .get()
                                            .into_iter()
                                            .filter(|t| ef == "all" || t.ecosystem == ef)
                                            .collect::<Vec<_>>()
                                    };
                                    let filtered_notes = move || {
                                        let pf = proposal_filter.get();
                                        notes
                                            .get()
                                            .into_iter()
                                            .filter(|n| pf == "all" || n.status == pf)
                                            .collect::<Vec<_>>()
                                    };
                                    view! {
                                        <div>
                                            <div class="exo-card">
                                                <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap;">
                                                    <div>
                                                        <h2 class="exo-h2" style="margin: 0;">
                                                            "6-Ecosystem Tooling & Releases Matrix"
                                                        </h2>
                                                        <p class="exo-sub" style="margin: 4px 0 0;">
                                                            "Unified installed vs. verified upstream parity across Rust crates, Python runtime, CLI binaries, Node/DBOS, GitHub Actions, and Dependabot. No silent upgrades; approved upgrades dispatch GitHub Actions."
                                                        </p>
                                                    </div>
                                                    <Show when=is_admin>
                                                        <button
                                                            type="button"
                                                            class="exo-btn exo-btn-primary"
                                                            disabled=move || dispatch_busy.get()
                                                            on:click=run_crates_scan
                                                        >
                                                            "Run Release Scan"
                                                        </button>
                                                    </Show>
                                                </div>

                                                <div class="exo-filter-bar" style="margin-top: 14px;">
                                                    {[
                                                        ("all", "All"),
                                                        ("crates.io", "Rust Crates"),
                                                        ("pypi", "Python Runtime"),
                                                        ("github", "CLI Binaries"),
                                                        ("npm", "Node & DBOS"),
                                                        ("github-actions", "GitHub Actions"),
                                                        ("dependabot", "Dependabot & PRs"),
                                                    ]
                                                    .into_iter()
                                                    .map(|(ef_key, ef_label)| {
                                                        view! {
                                                            <button
                                                                type="button"
                                                                class=move || if eco_filter.get() == ef_key {
                                                                    "exo-filter-chip exo-filter-chip-active"
                                                                } else {
                                                                    "exo-filter-chip"
                                                                }
                                                                on:click=move |_| set_eco_filter.set(ef_key.to_string())
                                                            >
                                                                <span>{ef_label}</span>
                                                                <span class="tabular-nums" style="opacity: 0.8;">
                                                                    {move || if ef_key == "all" {
                                                                        tools.get().len()
                                                                    } else if ef_key == "dependabot" {
                                                                        dependabot_prs.get().len()
                                                                    } else {
                                                                        tools.get().iter().filter(|t| t.ecosystem == ef_key).count()
                                                                    }}
                                                                </span>
                                                            </button>
                                                        }
                                                    })
                                                    .collect_view()}
                                                </div>

                                                <Show when=move || eco_filter.get() != "dependabot">
                                                    <div style="overflow-x: auto; margin-top: 14px;">
                                                        <table class="exo-table">
                                                            <thead>
                                                                <tr>
                                                                    <th>"Ecosystem"</th>
                                                                    <th>"Tool / Package"</th>
                                                                    <th>"Installed"</th>
                                                                    <th>"Latest Upstream"</th>
                                                                    <th>"Parity"</th>
                                                                    <Show when=is_admin>
                                                                        <th>"Action"</th>
                                                                    </Show>
                                                                </tr>
                                                            </thead>
                                                            <tbody>
                                                                <For
                                                                    each=filtered_tools
                                                                    key=|t| format!("{}-{}-{}-{}", t.tool_key, t.installed_version, t.latest_version, t.last_checked_at)
                                                                    children=move |t| {
                                                                        let eco_label = match t.ecosystem.as_str() {
                                                                            "crates.io" => "crates.io".to_string(),
                                                                            "pypi" => "PyPI".to_string(),
                                                                            "github" => "GitHub CLI".to_string(),
                                                                            "npm" => "npm".to_string(),
                                                                            "github-actions" => "GH Actions".to_string(),
                                                                            other => other.to_string(),
                                                                        };
                                                                        let is_on_hold = t.installed_version.contains("on-hold");
                                                                        let has_latest = !t.latest_version.trim().is_empty();
                                                                        let has_drift = has_latest
                                                                            && !t.installed_version.trim().is_empty()
                                                                            && t.installed_version.trim() != t.latest_version.trim();
                                                                        let parity_cls = if is_on_hold {
                                                                            "exo-tag"
                                                                        } else if has_drift {
                                                                            "exo-tag exo-tag-warn"
                                                                        } else {
                                                                            "exo-tag exo-tag-ok"
                                                                        };
                                                                        let parity_lbl = if is_on_hold {
                                                                            "On Hold"
                                                                        } else if has_drift {
                                                                            "Upgrade Available"
                                                                        } else if has_latest {
                                                                            "Parity"
                                                                        } else {
                                                                            "Unscanned"
                                                                        };
                                                                        let notes_ok = t.release_notes_url.starts_with("https://");
                                                                        let notes_href = t.release_notes_url.clone();
                                                                        let tk_confirm = StoredValue::new(t.tool_key.clone());
                                                                        let ver_confirm = StoredValue::new(t.latest_version.clone());

                                                                        view! {
                                                                            <tr>
                                                                                <td><span class="exo-tag">{eco_label}</span></td>
                                                                                <td>
                                                                                    {if notes_ok {
                                                                                        view! {
                                                                                            <a href=notes_href target="_blank" rel="noopener noreferrer" style="font-weight: 600;">
                                                                                                {t.name.clone()}
                                                                                            </a>
                                                                                        }.into_any()
                                                                                    } else {
                                                                                        view! { <strong>{t.name.clone()}</strong> }.into_any()
                                                                                    }}
                                                                                    <div class="exo-sub exo-mono" style="margin: 2px 0 0; font-size: 12px;">
                                                                                        {t.package_name.clone()}
                                                                                    </div>
                                                                                    <div class="exo-sub" style="margin: 2px 0 0; font-size: 12.5px;">
                                                                                        {t.purpose.clone()}
                                                                                    </div>
                                                                                </td>
                                                                                <td class="exo-mono tabular-nums">{t.installed_version.clone()}</td>
                                                                                <td class="exo-mono tabular-nums">{if has_latest { t.latest_version.clone() } else { "—".to_string() }}</td>
                                                                                <td><span class=parity_cls>{parity_lbl}</span></td>
                                                                                <Show when=is_admin>
                                                                                    <td>
                                                                                        {if has_drift {
                                                                                            view! {
                                                                                                {move || if matches!(
                                                                                                    (confirm_upgrade_tool.get(), tk_confirm.try_get_value()),
                                                                                                    (Some(sel), Some(cur)) if sel == cur
                                                                                                ) {
                                                                                                    view! {
                                                                                                        <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                                                                                                            <button
                                                                                                                type="button"
                                                                                                                class="exo-btn exo-btn-primary"
                                                                                                                style="min-height: 30px; font-size: 12.5px; padding: 0 10px;"
                                                                                                                disabled=move || dispatch_busy.get()
                                                                                                                on:click=move |_| {
                                                                                                                    if let (Some(k), Some(v)) = (tk_confirm.try_get_value(), ver_confirm.try_get_value()) {
                                                                                                                        approve_upgrade(k, v);
                                                                                                                    }
                                                                                                                }
                                                                                                            >
                                                                                                                "Confirm Deploy"
                                                                                                            </button>
                                                                                                            <button
                                                                                                                type="button"
                                                                                                                class="exo-btn"
                                                                                                                style="min-height: 30px; font-size: 12.5px; padding: 0 10px;"
                                                                                                                on:click=move |_| set_confirm_upgrade_tool.set(None)
                                                                                                            >
                                                                                                                "Cancel"
                                                                                                            </button>
                                                                                                        </div>
                                                                                                    }.into_any()
                                                                                                } else {
                                                                                                    view! {
                                                                                                        <button
                                                                                                            type="button"
                                                                                                            class="exo-btn"
                                                                                                            style="min-height: 30px; font-size: 12.5px; padding: 0 10px;"
                                                                                                            disabled=move || !gh_actions_configured.get() || dispatch_busy.get()
                                                                                                            on:click=move |_| {
                                                                                                                if let Some(k) = tk_confirm.try_get_value() {
                                                                                                                    set_confirm_upgrade_tool.set(Some(k));
                                                                                                                }
                                                                                                            }
                                                                                                        >
                                                                                                            "Approve & Upgrade"
                                                                                                        </button>
                                                                                                    }.into_any()
                                                                                                }}
                                                                                            }.into_any()
                                                                                        } else {
                                                                                            view! { <span class="exo-sub" style="margin: 0; font-size: 12.5px;">"—"</span> }.into_any()
                                                                                        }}
                                                                                    </td>
                                                                                </Show>
                                                                            </tr>
                                                                        }
                                                                    }
                                                                />
                                                            </tbody>
                                                        </table>
                                                    </div>
                                                </Show>

                                                <Show when=is_admin>
                                                    <form on:submit=add_tool_catalog style="margin-top: 18px; padding-top: 16px; border-top: 1px solid var(--border);">
                                                        <div class="exo-label">
                                                            "Track Another Crate, Package, GitHub Action, or CLI Binary"
                                                        </div>
                                                        <div class="exo-grid-3">
                                                            <input
                                                                type="text"
                                                                class="exo-input"
                                                                required=true
                                                                placeholder="Key (e.g. reqwest)"
                                                                prop:value=move || new_tool_key.get()
                                                                on:input=move |ev| set_new_tool_key.set(event_target_value(&ev))
                                                            />
                                                            <input
                                                                type="text"
                                                                class="exo-input"
                                                                required=true
                                                                placeholder="Display Name"
                                                                prop:value=move || new_tool_name.get()
                                                                on:input=move |ev| set_new_tool_name.set(event_target_value(&ev))
                                                            />
                                                            <ExoSelect
                                                                value=Signal::derive(move || new_tool_eco.get())
                                                                options=Signal::derive(|| vec![
                                                                    select_opt("crates.io", "crates.io (Rust)"),
                                                                    select_opt("pypi", "pypi (Python)"),
                                                                    select_opt("github", "github (CLI / owner/repo)"),
                                                                    select_opt("npm", "npm (Node/TS)"),
                                                                    select_opt("github-actions", "github-actions (owner/repo)"),
                                                                ])
                                                                aria_label=Signal::derive(|| "Ecosystem".to_string())
                                                                on_change=Callback::new(move |val: String| set_new_tool_eco.set(val))
                                                            />
                                                            <input
                                                                type="text"
                                                                class="exo-input"
                                                                required=true
                                                                placeholder="Package name or owner/repo"
                                                                prop:value=move || new_tool_pkg.get()
                                                                on:input=move |ev| set_new_tool_pkg.set(event_target_value(&ev))
                                                            />
                                                            <input
                                                                type="text"
                                                                class="exo-input"
                                                                placeholder="Installed version"
                                                                prop:value=move || new_tool_ver.get()
                                                                on:input=move |ev| set_new_tool_ver.set(event_target_value(&ev))
                                                            />
                                                            <input
                                                                type="text"
                                                                class="exo-input"
                                                                placeholder="Why ExoNovel depends on it"
                                                                prop:value=move || new_tool_purpose.get()
                                                                on:input=move |ev| set_new_tool_purpose.set(event_target_value(&ev))
                                                            />
                                                            <button type="submit" class="exo-btn">
                                                                "Add to Catalog"
                                                            </button>
                                                        </div>
                                                    </form>
                                                </Show>
                                            </div>

                                            <Show when=move || eco_filter.get() == "all" || eco_filter.get() == "dependabot">
                                                <div class="exo-card">
                                                    <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap;">
                                                        <div>
                                                            <h2 class="exo-h2" style="margin: 0;">
                                                                "Dependabot Pull Requests & Branches"
                                                            </h2>
                                                            <p class="exo-sub exo-mono" style="margin: 4px 0 0;">
                                                                {move || {
                                                                    let r = gh_repo.get();
                                                                    if r.is_empty() {
                                                                        "Repository: exonomyapp/exonovel".to_string()
                                                                    } else {
                                                                        format!("Repository: {r}")
                                                                    }
                                                                }}
                                                            </p>
                                                        </div>
                                                        <Show when=is_admin>
                                                            <button
                                                                type="button"
                                                                class="exo-btn"
                                                                disabled=move || !gh_actions_configured.get() || dispatch_busy.get()
                                                                on:click=move |_| {
                                                                    run_dependabot_action(
                                                                        serde_json::json!({ "action": "cleanup_all" }),
                                                                        "Dispatched cleanup-dependabot.yml",
                                                                    );
                                                                }
                                                            >
                                                                "Run Branch Cleanup Workflow"
                                                            </button>
                                                        </Show>
                                                    </div>

                                                    {move || dependabot_note.get().map(|note_txt| view! {
                                                        <div class="exo-invite-banner" style="margin-top: 12px;">
                                                            <span>{note_txt}</span>
                                                        </div>
                                                    })}

                                                    <div style="margin-top: 14px;">
                                                        <div class="exo-label">"Open Dependabot Pull Requests"</div>
                                                        {move || if dependabot_prs.get().is_empty() {
                                                            view! {
                                                                <p class="exo-sub" style="margin: 6px 0 0;">
                                                                    "No open Dependabot pull requests."
                                                                </p>
                                                            }.into_any()
                                                        } else {
                                                            view! {
                                                                <div style="overflow-x: auto; margin-top: 8px;">
                                                                    <table class="exo-table">
                                                                        <thead>
                                                                            <tr>
                                                                                <th>"PR"</th>
                                                                                <th>"Title & Branch"</th>
                                                                                <th>"State"</th>
                                                                                <Show when=is_admin>
                                                                                    <th>"Action"</th>
                                                                                </Show>
                                                                            </tr>
                                                                        </thead>
                                                                        <tbody>
                                                                            <For
                                                                                each=move || dependabot_prs.get()
                                                                                key=|p| format!("{}-{}", p.number, p.head_sha)
                                                                                children=move |pr| {
                                                                                    let pr_num = pr.number;
                                                                                    let sha_sv = StoredValue::new(pr.head_sha.clone());
                                                                                    let link_ok = pr.html_url.starts_with("https://");
                                                                                    let pr_href = pr.html_url.clone();
                                                                                    view! {
                                                                                        <tr>
                                                                                            <td class="exo-mono tabular-nums">"#" {pr_num}</td>
                                                                                            <td>
                                                                                                {if link_ok {
                                                                                                    view! {
                                                                                                        <a href=pr_href target="_blank" rel="noopener noreferrer" style="font-weight: 600;">
                                                                                                            {pr.title.clone()}
                                                                                                        </a>
                                                                                                    }.into_any()
                                                                                                } else {
                                                                                                    view! { <strong>{pr.title.clone()}</strong> }.into_any()
                                                                                                }}
                                                                                                <div class="exo-sub exo-mono" style="margin: 2px 0 0; font-size: 12px;">
                                                                                                    {pr.head_ref.clone()}
                                                                                                </div>
                                                                                            </td>
                                                                                            <td><span class="exo-tag">{pr.mergeable_state.clone()}</span></td>
                                                                                            <Show when=is_admin>
                                                                                                <td>
                                                                                                    {move || if confirm_merge_pr.get() == Some(pr_num) {
                                                                                                        view! {
                                                                                                            <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                                                                                                                <button
                                                                                                                    type="button"
                                                                                                                    class="exo-btn exo-btn-primary"
                                                                                                                    style="min-height: 30px; font-size: 12.5px; padding: 0 10px;"
                                                                                                                    disabled=move || dispatch_busy.get()
                                                                                                                    on:click=move |_| {
                                                                                                                        if let Some(sha) = sha_sv.try_get_value() {
                                                                                                                            run_dependabot_action(
                                                                                                                                serde_json::json!({
                                                                                                                                    "action": "merge_pr",
                                                                                                                                    "prNumber": pr_num,
                                                                                                                                    "headSha": sha,
                                                                                                                                }),
                                                                                                                                "Dependabot PR squash-merged",
                                                                                                                            );
                                                                                                                        }
                                                                                                                    }
                                                                                                                >
                                                                                                                    "Confirm Squash & Merge"
                                                                                                                </button>
                                                                                                                <button
                                                                                                                    type="button"
                                                                                                                    class="exo-btn"
                                                                                                                    style="min-height: 30px; font-size: 12.5px; padding: 0 10px;"
                                                                                                                    on:click=move |_| set_confirm_merge_pr.set(None)
                                                                                                                >
                                                                                                                    "Cancel"
                                                                                                                </button>
                                                                                                            </div>
                                                                                                        }.into_any()
                                                                                                    } else {
                                                                                                        view! {
                                                                                                            <button
                                                                                                                type="button"
                                                                                                                class="exo-btn"
                                                                                                                style="min-height: 30px; font-size: 12.5px; padding: 0 10px;"
                                                                                                                disabled=move || !gh_actions_configured.get() || dispatch_busy.get()
                                                                                                                on:click=move |_| set_confirm_merge_pr.set(Some(pr_num))
                                                                                                            >
                                                                                                                "Squash & Merge"
                                                                                                            </button>
                                                                                                        }.into_any()
                                                                                                    }}
                                                                                                </td>
                                                                                            </Show>
                                                                                        </tr>
                                                                                    }
                                                                                }
                                                                            />
                                                                        </tbody>
                                                                    </table>
                                                                </div>
                                                            }.into_any()
                                                        }}
                                                    </div>

                                                    <div style="margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--border);">
                                                        <div class="exo-label">"Dependabot Branches"</div>
                                                        {move || if dependabot_branches.get().is_empty() {
                                                            view! {
                                                                <p class="exo-sub" style="margin: 6px 0 0;">
                                                                    "No remote dependabot/* branches detected."
                                                                </p>
                                                            }.into_any()
                                                        } else {
                                                            view! {
                                                                <div style="display: flex; flex-direction: column; gap: 8px; margin-top: 8px;">
                                                                    <For
                                                                        each=move || dependabot_branches.get()
                                                                        key=|b| format!("{}-{}", b.branch, b.sha)
                                                                        children=move |b| {
                                                                            let br_sv = StoredValue::new(b.branch.clone());
                                                                            let is_open_pr = b.has_open_pr;
                                                                            view! {
                                                                                <div class="exo-dep-card" style="display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 0;">
                                                                                    <div>
                                                                                        <span class="exo-mono" style="font-size: 13px;">{b.branch.clone()}</span>
                                                                                        <span class=if is_open_pr { "exo-tag" } else { "exo-tag exo-tag-warn" } style="margin-left: 8px;">
                                                                                            {if is_open_pr { "Open PR" } else { "Orphaned" }}
                                                                                        </span>
                                                                                    </div>
                                                                                    <Show when=is_admin>
                                                                                        {move || {
                                                                                            if matches!(
                                                                                                (confirm_del_branch.get(), br_sv.try_get_value()),
                                                                                                (Some(sel), Some(cur)) if sel == cur
                                                                                            ) {
                                                                                                view! {
                                                                                                    <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                                                                                                        <button
                                                                                                            type="button"
                                                                                                            class="exo-btn exo-btn-primary"
                                                                                                            style="min-height: 30px; font-size: 12.5px; padding: 0 10px;"
                                                                                                            disabled=move || dispatch_busy.get()
                                                                                                            on:click=move |_| {
                                                                                                                if let Some(br_name) = br_sv.try_get_value() {
                                                                                                                    run_dependabot_action(
                                                                                                                        serde_json::json!({
                                                                                                                            "action": "delete_branch",
                                                                                                                            "branch": br_name,
                                                                                                                        }),
                                                                                                                        "Dependabot branch deleted",
                                                                                                                    );
                                                                                                                }
                                                                                                            }
                                                                                                        >
                                                                                                            "Confirm Delete"
                                                                                                        </button>
                                                                                                        <button
                                                                                                            type="button"
                                                                                                            class="exo-btn"
                                                                                                            style="min-height: 30px; font-size: 12.5px; padding: 0 10px;"
                                                                                                            on:click=move |_| set_confirm_del_branch.set(None)
                                                                                                        >
                                                                                                            "Cancel"
                                                                                                        </button>
                                                                                                    </div>
                                                                                                }.into_any()
                                                                                            } else {
                                                                                                view! {
                                                                                                    <button
                                                                                                        type="button"
                                                                                                        class="exo-btn"
                                                                                                        style="min-height: 30px; font-size: 12.5px; padding: 0 10px;"
                                                                                                        disabled=move || !gh_actions_configured.get() || dispatch_busy.get()
                                                                                                        on:click=move |_| {
                                                                                                            if let Some(br_name) = br_sv.try_get_value() {
                                                                                                                set_confirm_del_branch.set(Some(br_name));
                                                                                                            }
                                                                                                        }
                                                                                                    >
                                                                                                        "Delete Branch"
                                                                                                    </button>
                                                                                                }.into_any()
                                                                                            }
                                                                                        }}
                                                                                    </Show>
                                                                                </div>
                                                                            }
                                                                        }
                                                                    />
                                                                </div>
                                                            }.into_any()
                                                        }}
                                                    </div>
                                                </div>
                                            </Show>

                                            <div class="exo-card">
                                                <h2 class="exo-h2" style="margin: 0;">
                                                    "Production Upgrade & Dispatch Audits"
                                                </h2>
                                                <p class="exo-sub" style="margin: 4px 0 0;">
                                                    "Immutable log of operator-approved production upgrade workflows and Dependabot actions."
                                                </p>
                                                {move || if upgrade_audits.get().is_empty() {
                                                    view! {
                                                        <p class="exo-sub" style="margin-top: 12px;">
                                                            "No production upgrade dispatches recorded yet."
                                                        </p>
                                                    }.into_any()
                                                } else {
                                                    view! {
                                                        <div style="overflow-x: auto; margin-top: 12px;">
                                                            <table class="exo-table">
                                                                <thead>
                                                                    <tr>
                                                                        <th>"Time"</th>
                                                                        <th>"Action"</th>
                                                                        <th>"Target"</th>
                                                                        <th>"Transition"</th>
                                                                        <th>"Operator"</th>
                                                                        <th>"Status"</th>
                                                                    </tr>
                                                                </thead>
                                                                <tbody>
                                                                    <For
                                                                        each=move || upgrade_audits.get()
                                                                        key=|a| format!("{}-{}", a.id, a.status)
                                                                        children=move |a| {
                                                                            let status_cls = if a.status == "failed" {
                                                                                "exo-tag exo-tag-warn"
                                                                            } else {
                                                                                "exo-tag exo-tag-ok"
                                                                            };
                                                                            let url_ok = a.github_html_url.starts_with("https://github.com/");
                                                                            let href = a.github_html_url.clone();
                                                                            let actor = if a.approved_by_email.is_empty() {
                                                                                a.approved_by_did.clone()
                                                                            } else {
                                                                                a.approved_by_email.clone()
                                                                            };
                                                                            let transition = if a.from_version.is_empty() && a.to_version.is_empty() {
                                                                                "—".to_string()
                                                                            } else {
                                                                                format!("{} -> {}", a.from_version, a.to_version)
                                                                            };
                                                                            view! {
                                                                                <tr>
                                                                                    <td class="exo-mono tabular-nums" style="font-size: 12.5px;">{a.created_at}</td>
                                                                                    <td class="exo-mono" style="font-size: 12.5px;">{a.action_kind}</td>
                                                                                    <td>
                                                                                        <span class="exo-tag" style="margin-right: 6px;">{a.ecosystem}</span>
                                                                                        <span class="exo-mono" style="font-size: 13px;">{a.tool_key}</span>
                                                                                    </td>
                                                                                    <td class="exo-mono tabular-nums" style="font-size: 12.5px;">{transition}</td>
                                                                                    <td style="font-size: 12.5px;">{actor}</td>
                                                                                    <td>
                                                                                        <span class=status_cls>{a.status}</span>
                                                                                        {url_ok.then(|| view! {
                                                                                            <a href=href target="_blank" rel="noopener noreferrer" style="margin-left: 8px; font-size: 12.5px;">
                                                                                                "Run ↗"
                                                                                            </a>
                                                                                        })}
                                                                                    </td>
                                                                                </tr>
                                                                            }
                                                                        }
                                                                    />
                                                                </tbody>
                                                            </table>
                                                        </div>
                                                    }.into_any()
                                                }}
                                            </div>

                                            <div class="exo-card">
                                                <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap;">
                                                    <div>
                                                        <h2 class="exo-h2" style="margin: 0;">
                                                            "Maturity Proposals"
                                                        </h2>
                                                        <p class="exo-sub" style="margin: 4px 0 0;">
                                                            "Generate upgrade recommendations for tracked dependencies, accept/dismiss proposals, or draft an ADR directly."
                                                        </p>
                                                    </div>
                                                    <Show when=is_admin>
                                                        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
                                                            <ExoSelect
                                                                value=Signal::derive(move || selected_scan_tool.get())
                                                                options=Signal::derive(move || {
                                                                    tools.get().into_iter().map(|t| select_opt(t.tool_key, t.name)).collect()
                                                                })
                                                                style_extra="width: auto; min-width: 170px;".to_string()
                                                                aria_label=Signal::derive(|| "Tool".to_string())
                                                                on_change=Callback::new(move |val| set_selected_scan_tool.set(val))
                                                            />
                                                            <button type="button" class="exo-btn exo-btn-primary" on:click=generate_proposal>
                                                                "Generate Proposal Note"
                                                            </button>
                                                        </div>
                                                    </Show>
                                                </div>

                                                <div class="exo-filter-bar" style="margin-top: 14px;">
                                                    {["all", "open", "accepted", "dismissed"]
                                                        .into_iter()
                                                        .map(|pf| {
                                                            let label = match pf {
                                                                "all" => "All",
                                                                "open" => "Open",
                                                                "accepted" => "Accepted",
                                                                _ => "Dismissed",
                                                            };
                                                            view! {
                                                                <button
                                                                    type="button"
                                                                    class=move || if proposal_filter.get() == pf {
                                                                        "exo-filter-chip exo-filter-chip-active"
                                                                    } else {
                                                                        "exo-filter-chip"
                                                                    }
                                                                    on:click=move |_| set_proposal_filter.set(pf.to_string())
                                                                >
                                                                    {label}
                                                                </button>
                                                            }
                                                        })
                                                        .collect_view()}
                                                </div>

                                                <div style="margin-top: 16px;">
                                                    {move || if filtered_notes().is_empty() {
                                                        view! {
                                                            <p class="exo-sub">
                                                                "No proposal notes in this filter yet. Select a tool above and click Generate Proposal Note."
                                                            </p>
                                                        }.into_any()
                                                    } else {
                                                        view! {
                                                            <For
                                                                each=filtered_notes
                                                                key=|n| format!("{}-{}", n.id, n.status)
                                                                children=move |n| {
                                                                    let n_id = n.id;
                                                                    let cur_status_lbl = match n.status.as_str() {
                                                                        "accepted" => "Accepted",
                                                                        "dismissed" => "Dismissed",
                                                                        _ => "Open",
                                                                    };
                                                                    let can_accept = n.status != "accepted";
                                                                    let can_dismiss = n.status != "dismissed";
                                                                    let can_reopen = n.status != "open";
                                                                    let has_rationale = !n.rationale.trim().is_empty();
                                                                    let rationale_text = n.rationale.clone();
                                                                    let note_sv = StoredValue::new(n.clone());
                                                                    view! {
                                                                        <div class="exo-proposal-card">
                                                                            <div style="display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; align-items: baseline;">
                                                                                <strong>{n.title.clone()}</strong>
                                                                                <span class="exo-eyebrow" style="margin: 0;">
                                                                                    "Status: " {cur_status_lbl}
                                                                                </span>
                                                                            </div>
                                                                            <div class="exo-eyebrow" style="margin: 4px 0;">
                                                                                {n.tool_key.clone()} " " {n.target_version.clone()} " · " {n.provider_used.clone()} " / " {n.model_used.clone()}
                                                                            </div>
                                                                            <p class="exo-sub" style="color: var(--text); white-space: pre-wrap;">
                                                                                {n.proposed_feature_changes.clone()}
                                                                            </p>
                                                                            {has_rationale.then(|| view! {
                                                                                <div class="exo-sub" style="margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--border); white-space: pre-wrap;">
                                                                                    <strong>"Diagnostics / Rationale: "</strong>
                                                                                    {rationale_text}
                                                                                </div>
                                                                            })}
                                                                            <Show when=is_admin>
                                                                                <div style="display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px;">
                                                                                    <button
                                                                                        type="button"
                                                                                        class="exo-btn exo-btn-primary"
                                                                                        style="min-height: 36px; font-size: 14px;"
                                                                                        on:click=move |_| {
                                                                                            let _ = note_sv.try_with_value(|item| draft_adr_from_note(item));
                                                                                        }
                                                                                    >
                                                                                        "Draft ADR from Proposal"
                                                                                    </button>
                                                                                    {can_accept.then(|| view! {
                                                                                        <button
                                                                                            type="button"
                                                                                            class="exo-btn"
                                                                                            style="min-height: 36px; font-size: 15px;"
                                                                                            on:click=move |_| update_note_status(n_id, "accepted")
                                                                                        >
                                                                                            "Accept Proposal"
                                                                                        </button>
                                                                                    })}
                                                                                    {can_dismiss.then(|| view! {
                                                                                        <button
                                                                                            type="button"
                                                                                            class="exo-btn"
                                                                                            style="min-height: 36px; font-size: 15px;"
                                                                                            on:click=move |_| update_note_status(n_id, "dismissed")
                                                                                        >
                                                                                            "Dismiss"
                                                                                        </button>
                                                                                    })}
                                                                                    {can_reopen.then(|| view! {
                                                                                        <button
                                                                                            type="button"
                                                                                            class="exo-btn"
                                                                                            style="min-height: 36px; font-size: 15px;"
                                                                                            on:click=move |_| update_note_status(n_id, "open")
                                                                                        >
                                                                                            "Reopen"
                                                                                        </button>
                                                                                    })}
                                                                                </div>
                                                                            </Show>
                                                                        </div>
                                                                    }
                                                                }
                                                            />
                                                        }.into_any()
                                                    }}
                                                </div>
                                            </div>
                                        </div>
                                    }.into_any()
                                }

                                CmsMode::InferenceRuntimes => {
                                    view! {
                                        <div class="exo-card">
                                            <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap;">
                                                <div>
                                                    <h2 class="exo-h2" style="margin: 0;">
                                                        "AI Inference Providers & Active Models"
                                                    </h2>
                                                    <p class="exo-sub" style="margin: 4px 0 0;">
                                                        "Configured local CLI runtime and verified active provider models available in this environment."
                                                    </p>
                                                </div>
                                                <Show when=is_admin>
                                                    <button type="button" class="exo-btn" on:click=refresh_models>
                                                        "Refresh Live Models"
                                                    </button>
                                                </Show>
                                            </div>

                                            {move || {
                                                let configured: Vec<_> = models
                                                    .get()
                                                    .into_iter()
                                                    .filter(|m| m.key_configured)
                                                    .collect();
                                                if configured.is_empty() {
                                                    view! {
                                                        <p class="exo-sub" style="margin-top: 14px;">
                                                            "No active inference providers configured in this environment."
                                                        </p>
                                                    }.into_any()
                                                } else {
                                                    view! {
                                                        <div class="exo-grid-2" style="margin-top: 16px;">
                                                            {configured.into_iter().map(|m| {
                                                                let state_lbl = if m.deprecated_at.is_some() {
                                                                    "Deprecated"
                                                                } else if m.cooldown_until.is_some() {
                                                                    "Cooldown"
                                                                } else {
                                                                    "Active"
                                                                };
                                                                view! {
                                                                    <div class="exo-dep-card">
                                                                        <div style="display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; align-items: baseline;">
                                                                            <strong>{m.display_name}</strong>
                                                                            <span class="exo-eyebrow" style="margin: 0;">
                                                                                {state_lbl}
                                                                            </span>
                                                                        </div>
                                                                        <div class="exo-eyebrow exo-mono" style="margin: 4px 0 0;">
                                                                            {m.provider} " · " {m.model_id}
                                                                        </div>
                                                                    </div>
                                                                }
                                                            }).collect_view()}
                                                        </div>
                                                    }.into_any()
                                                }
                                            }}
                                        </div>
                                    }.into_any()
                                }

                                CmsMode::OwnerTasks => {
                                    view! {
                                        <div class="exo-card">
                                            <h2 class="exo-h2" style="margin: 0;">
                                                "External Owner & Ops Checklist"
                                            </h2>
                                            <p class="exo-sub" style="margin: 6px 0 18px;">
                                                "Tasks requiring external consoles or production server configuration. Check a box when done to persist completion state in the database."
                                            </p>

                                            <For
                                                each=move || tasks.get()
                                                key=|t| format!("{}-{}", t.task_key, t.is_done)
                                                children=move |t| {
                                                    let tk_toggle = t.task_key.clone();
                                                    let has_snippet = !t.copy_snippet.trim().is_empty();
                                                    let snippet_sv = StoredValue::new(t.copy_snippet.clone());
                                                    let done_now = t.is_done;
                                                    let actor_badge = if t.owner_actor == "Production Server" || t.owner_actor.contains("Agent") {
                                                        "exo-tag exo-tag-warn"
                                                    } else {
                                                        "exo-tag"
                                                    };

                                                    view! {
                                                        <div
                                                            class="exo-proposal-card"
                                                            style=if done_now { "opacity: 0.72;" } else { "" }
                                                        >
                                                            <div style="display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap;">
                                                                <label class="exo-check-row" style="margin: 0; flex: 1; min-width: 240px;">
                                                                    <input
                                                                        type="checkbox"
                                                                        prop:checked=done_now
                                                                        prop:disabled=move || !is_admin()
                                                                        on:change=move |ev| {
                                                                            let checked = event_target_checked(&ev);
                                                                            toggle_owner_task(tk_toggle.clone(), checked);
                                                                        }
                                                                    />
                                                                    <span style=if done_now { "text-decoration: line-through; font-weight: 600;" } else { "font-weight: 600;" }>
                                                                        {t.title.clone()}
                                                                    </span>
                                                                </label>
                                                                <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                                                                    <span class=actor_badge>{t.owner_actor.clone()}</span>
                                                                    <span class="exo-tag">{t.category.clone()}</span>
                                                                    {if done_now {
                                                                        view! { <span class="exo-tag exo-tag-ok">"Done"</span> }.into_any()
                                                                    } else {
                                                                        view! { <span class="exo-tag exo-tag-warn">"Pending"</span> }.into_any()
                                                                    }}
                                                                </div>
                                                            </div>

                                                            <p class="exo-sub" style="margin: 8px 0 0; color: var(--text); line-height: 1.55;">
                                                                {t.step_by_step.clone()}
                                                            </p>

                                                            {if has_snippet {
                                                                view! {
                                                                    <div style="margin-top: 10px;">
                                                                        <pre style="white-space: pre-wrap; margin: 0 0 8px; padding: 10px 12px; border-radius: 8px; background: var(--surface-2, rgba(127,127,127,0.08)); font-size: 13px;">
                                                                            {t.copy_snippet.clone()}
                                                                        </pre>
                                                                        <button
                                                                            type="button"
                                                                            class="exo-btn"
                                                                            style="min-height: 32px; font-size: 13px; padding: 0 12px;"
                                                                            on:click=move |_| {
                                                                                let _ = snippet_sv.try_with_value(|s| copy_text_to_clipboard(s));
                                                                                on_toast("Copied text to clipboard".to_string());
                                                                            }
                                                                        >
                                                                            "Copy Text"
                                                                        </button>
                                                                    </div>
                                                                }.into_any()
                                                            } else {
                                                                view! { <span /> }.into_any()
                                                            }}
                                                        </div>
                                                    }
                                                }
                                            />
                                        </div>
                                    }.into_any()
                                }
                            }}
                        </div>

                        {move || active_adr().filter(|_| cms_mode.get() == CmsMode::ReadAdr).map(|doc| {
                            if doc.headings.is_empty() {
                                view! { <div /> }.into_any()
                            } else {
                                view! {
                                    <aside class="exo-toc">
                                        <div class="exo-toc-title">"On this page"</div>
                                        {doc.headings.into_iter().map(|h| {
                                            let cls = if h.level >= 3 {
                                                "exo-toc-link exo-toc-link-h3"
                                            } else {
                                                "exo-toc-link"
                                            };
                                            view! { <a href=format!("#{}", h.id) class=cls>{h.text}</a> }
                                        }).collect_view()}
                                    </aside>
                                }.into_any()
                            }
                        })}
                    </div>
                </ExoSplitContentShell>
            </div>
        </ExoSplitPage>
    }
}
