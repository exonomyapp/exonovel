use std::{fs, path::Path};

use aes_gcm::aead::OsRng;
use axum::{
    extract::{Path as AxumPath, Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{Html, IntoResponse},
    Form, Json,
};
use rand_core::RngCore;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};

use sha2::{Digest, Sha256};

use crate::{
    auth::{verify_same_origin, AuthUser, OptionalAuthUser},
    db::{
        get_admin_email, list_provider_pool_secrets, mark_pool_entry_outcome, now_timestamp_us,
        upsert_and_list_siblings,
    },
    docs::{extract_title_and_headings, render_safe_gfm_html, DocHeading},
    live::{emit_live_patch, LiveBus},
    notify::{dispatch_notification_full, get_or_init_preferences},
    AppState,
};

#[derive(Clone, Debug, Serialize, Deserialize)]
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

#[derive(Clone, Debug, Serialize, Deserialize)]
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
    pub updated_at: String,
    pub locale: String,
    pub translation_status: String,
    pub willow_namespace: String,
    pub willow_subspace: String,
    pub willow_path: String,
    pub willow_timestamp_us: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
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

#[derive(Clone, Debug, Serialize, Deserialize)]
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

#[derive(Clone, Debug, Serialize, Deserialize)]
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

#[derive(Clone, Debug, Serialize, Deserialize)]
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

#[derive(Clone, Debug, Serialize, Deserialize)]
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

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DependabotBranchItem {
    pub branch: String,
    pub sha: String,
    pub has_open_pr: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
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

pub async fn ensure_cms_schema(pool: &PgPool) -> Result<(), sqlx::Error> {
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS adr_records (
            id SERIAL PRIMARY KEY,
            adr_number TEXT,
            parent_adr_id INTEGER REFERENCES adr_records(id) ON DELETE SET NULL,
            doc_kind TEXT NOT NULL DEFAULT 'adr',
            title TEXT NOT NULL,
            slug TEXT NOT NULL,
            rel_path TEXT NOT NULL UNIQUE,
            status TEXT NOT NULL DEFAULT 'proposed',
            superseded_by_id INTEGER REFERENCES adr_records(id) ON DELETE SET NULL,
            context_problem TEXT NOT NULL DEFAULT '',
            decision_drivers TEXT NOT NULL DEFAULT '',
            considered_options_json JSONB NOT NULL DEFAULT '[]'::jsonb,
            decision_outcome TEXT NOT NULL DEFAULT '',
            consequences_pros_cons TEXT NOT NULL DEFAULT '',
            confirmation_criteria TEXT NOT NULL DEFAULT '',
            decision_makers TEXT NOT NULL DEFAULT '',
            consulted TEXT NOT NULL DEFAULT '',
            informed TEXT NOT NULL DEFAULT '',
            raw_markdown TEXT NOT NULL DEFAULT '',
            cms_edited BOOLEAN NOT NULL DEFAULT FALSE,
            author_did TEXT NOT NULL DEFAULT '',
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

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS adr_translations (
            id SERIAL PRIMARY KEY,
            adr_id INTEGER NOT NULL REFERENCES adr_records(id) ON DELETE CASCADE,
            locale TEXT NOT NULL,
            title TEXT NOT NULL,
            context_problem TEXT NOT NULL DEFAULT '',
            decision_drivers TEXT NOT NULL DEFAULT '',
            decision_outcome TEXT NOT NULL DEFAULT '',
            consequences_pros_cons TEXT NOT NULL DEFAULT '',
            confirmation_criteria TEXT NOT NULL DEFAULT '',
            raw_markdown TEXT NOT NULL DEFAULT '',
            cms_edited BOOLEAN NOT NULL DEFAULT FALSE,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE (adr_id, locale)
        );
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS tooling_catalog (
            tool_key TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            ecosystem TEXT NOT NULL,
            package_name TEXT NOT NULL,
            repo_url TEXT NOT NULL DEFAULT '',
            installed_version TEXT NOT NULL DEFAULT '',
            latest_version TEXT NOT NULL DEFAULT '',
            release_notes_url TEXT NOT NULL DEFAULT '',
            purpose TEXT NOT NULL DEFAULT '',
            last_checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS tooling_versions (
            id SERIAL PRIMARY KEY,
            tool_key TEXT NOT NULL REFERENCES tooling_catalog(tool_key) ON DELETE CASCADE,
            version TEXT NOT NULL,
            release_url TEXT NOT NULL DEFAULT '',
            summary TEXT NOT NULL DEFAULT '',
            is_prerelease BOOLEAN NOT NULL DEFAULT FALSE,
            unlocked_capabilities_json JSONB NOT NULL DEFAULT '[]'::jsonb,
            discovered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE (tool_key, version)
        );
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS adr_tooling_dependencies (
            adr_id INTEGER NOT NULL REFERENCES adr_records(id) ON DELETE CASCADE,
            tool_key TEXT NOT NULL REFERENCES tooling_catalog(tool_key) ON DELETE CASCADE,
            required_constraint TEXT NOT NULL DEFAULT '',
            blocking_capability TEXT NOT NULL DEFAULT '',
            is_satisfied BOOLEAN NOT NULL DEFAULT FALSE,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (adr_id, tool_key)
        );
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS maturity_proposal_notes (
            id SERIAL PRIMARY KEY,
            adr_id INTEGER REFERENCES adr_records(id) ON DELETE SET NULL,
            tool_key TEXT NOT NULL REFERENCES tooling_catalog(tool_key) ON DELETE CASCADE,
            target_version TEXT NOT NULL DEFAULT '',
            note_kind TEXT NOT NULL DEFAULT 'new-opportunity',
            title TEXT NOT NULL,
            rationale TEXT NOT NULL DEFAULT '',
            proposed_feature_changes TEXT NOT NULL DEFAULT '',
            provider_used TEXT NOT NULL DEFAULT 'deterministic',
            model_used TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'open',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS provider_models (
            provider TEXT NOT NULL,
            model_id TEXT NOT NULL,
            display_name TEXT NOT NULL,
            is_free BOOLEAN NOT NULL DEFAULT TRUE,
            supports_tools BOOLEAN NOT NULL DEFAULT TRUE,
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            cooldown_until TIMESTAMPTZ,
            deprecated_at TIMESTAMPTZ,
            last_verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (provider, model_id)
        );
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS owner_external_tasks (
            task_key TEXT PRIMARY KEY,
            category TEXT NOT NULL,
            owner_actor TEXT NOT NULL DEFAULT 'Owner',
            title TEXT NOT NULL,
            step_by_step TEXT NOT NULL DEFAULT '',
            copy_snippet TEXT NOT NULL DEFAULT '',
            is_done BOOLEAN NOT NULL DEFAULT FALSE,
            completed_by TEXT NOT NULL DEFAULT '',
            completed_at TIMESTAMPTZ,
            sort_order INTEGER NOT NULL DEFAULT 100,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        "#,
    )
    .execute(pool)
    .await?;

    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS admin_upgrade_audits (
            id SERIAL PRIMARY KEY,
            approved_by_did TEXT NOT NULL,
            approved_by_email TEXT NOT NULL DEFAULT '',
            action_kind TEXT NOT NULL,
            ecosystem TEXT NOT NULL,
            tool_key TEXT NOT NULL DEFAULT '',
            from_version TEXT NOT NULL DEFAULT '',
            to_version TEXT NOT NULL DEFAULT '',
            target_ref TEXT NOT NULL DEFAULT '',
            github_run_id BIGINT,
            github_html_url TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'dispatched',
            error_detail TEXT NOT NULL DEFAULT '',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        "#,
    )
    .execute(pool)
    .await?;

    Ok(())
}

fn extract_madr_section(md: &str, heading_needle: &str) -> String {
    let mut capture = false;
    let mut buf = Vec::new();
    let needle = heading_needle.to_lowercase();
    for line in md.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("## ") {
            let h = trimmed.trim_start_matches("## ").trim().to_lowercase();
            if capture {
                break;
            }
            if h.contains(&needle) {
                capture = true;
                continue;
            }
        } else if capture {
            buf.push(line);
        }
    }
    buf.join("\n").trim().to_string()
}

fn extract_madr_header_field(md: &str, key: &str) -> String {
    let key_low = format!("{}:", key.to_lowercase());
    for line in md.lines().take(36) {
        let trimmed = line.trim();
        if trimmed.to_lowercase().starts_with(&key_low) {
            return trimmed[key_low.len()..]
                .trim()
                .trim_matches('"')
                .trim_matches('\'')
                .to_string();
        }
    }
    String::new()
}

fn extract_considered_options_json(md: &str) -> serde_json::Value {
    let section = extract_madr_section(md, "considered options");
    if section.is_empty() {
        return serde_json::json!([]);
    }
    let opts: Vec<String> = section
        .lines()
        .map(str::trim)
        .filter(|l| l.starts_with("- ") || l.starts_with("* "))
        .map(|l| l[2..].trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    serde_json::Value::Array(opts.into_iter().map(serde_json::Value::String).collect())
}

fn parse_semver(raw: &str) -> Option<(u64, u64, u64, bool)> {
    let mut s = raw.trim();
    s = s.trim_start_matches(['v', 'V']);
    if s.is_empty() {
        return None;
    }
    let (core, is_pre) = match s.split_once('-') {
        Some((left, pre)) => (left, !pre.trim().is_empty()),
        None => (s, false),
    };
    let core = core.split('+').next().unwrap_or(core).trim();
    let mut parts = core.split('.');
    let major: u64 = parts.next()?.trim().parse().ok()?;
    let minor: u64 = match parts.next() {
        Some(p) if !p.trim().is_empty() => p.trim().parse().ok()?,
        _ => 0,
    };
    let patch: u64 = match parts.next() {
        Some(p) if !p.trim().is_empty() => p.trim().parse().ok()?,
        _ => 0,
    };
    Some((major, minor, patch, is_pre))
}

fn semver_cmp(a: (u64, u64, u64), b: (u64, u64, u64)) -> std::cmp::Ordering {
    a.cmp(&b)
}

fn eval_single_clause(ver: (u64, u64, u64, bool), clause: &str) -> bool {
    let c = clause.trim();
    if c.is_empty() || c == "*" {
        return true;
    }
    let allow_pre = c.contains('-');
    if ver.3 && !allow_pre {
        return false;
    }
    let ver_core = (ver.0, ver.1, ver.2);
    if let Some(rest) = c.strip_prefix(">=") {
        return parse_semver(rest).is_some_and(|req| semver_cmp(ver_core, (req.0, req.1, req.2)) != std::cmp::Ordering::Less);
    }
    if let Some(rest) = c.strip_prefix("<=") {
        return parse_semver(rest).is_some_and(|req| semver_cmp(ver_core, (req.0, req.1, req.2)) != std::cmp::Ordering::Greater);
    }
    if let Some(rest) = c.strip_prefix('>') {
        return parse_semver(rest).is_some_and(|req| semver_cmp(ver_core, (req.0, req.1, req.2)) == std::cmp::Ordering::Greater);
    }
    if let Some(rest) = c.strip_prefix('<') {
        return parse_semver(rest).is_some_and(|req| semver_cmp(ver_core, (req.0, req.1, req.2)) == std::cmp::Ordering::Less);
    }
    if let Some(rest) = c.strip_prefix('=') {
        return parse_semver(rest).is_some_and(|req| ver_core == (req.0, req.1, req.2));
    }
    if let Some(rest) = c.strip_prefix('^') {
        let Some(req) = parse_semver(rest) else {
            return false;
        };
        let min_ok = semver_cmp(ver_core, (req.0, req.1, req.2)) != std::cmp::Ordering::Less;
        let max_bound = if req.0 > 0 {
            (req.0 + 1, 0, 0)
        } else if req.1 > 0 {
            (0, req.1 + 1, 0)
        } else {
            (0, 0, req.2 + 1)
        };
        return min_ok && semver_cmp(ver_core, max_bound) == std::cmp::Ordering::Less;
    }
    if let Some(rest) = c.strip_prefix('~') {
        let Some(req) = parse_semver(rest) else {
            return false;
        };
        let min_ok = semver_cmp(ver_core, (req.0, req.1, req.2)) != std::cmp::Ordering::Less;
        return min_ok && semver_cmp(ver_core, (req.0, req.1 + 1, 0)) == std::cmp::Ordering::Less;
    }
    let clean = c.trim_start_matches(['v', 'V']);
    if clean.ends_with(".x") || clean.ends_with(".*") {
        let prefix = clean.trim_end_matches(".x").trim_end_matches(".*");
        let segs: Vec<&str> = prefix.split('.').collect();
        return match segs.as_slice() {
            [maj] => maj.parse::<u64>().ok().is_some_and(|m| ver.0 == m),
            [maj, min] => {
                maj.parse::<u64>().ok().is_some_and(|m| ver.0 == m)
                    && min.parse::<u64>().ok().is_some_and(|n| ver.1 == n)
            }
            _ => false,
        };
    }
    parse_semver(c).is_some_and(|req| ver_core == (req.0, req.1, req.2))
}

pub fn semver_satisfies(version: &str, constraint: &str) -> bool {
    let Some(ver) = parse_semver(version) else {
        return false;
    };
    let trimmed = constraint.trim();
    if trimmed.is_empty() {
        return false;
    }
    trimmed.split("||").any(|or_branch| {
        let clauses: Vec<&str> = or_branch
            .split([',', ' '])
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        !clauses.is_empty() && clauses.into_iter().all(|cl| eval_single_clause(ver, cl))
    })
}

fn format_considered_options_md(val: &serde_json::Value) -> String {
    let Some(arr) = val.as_array() else {
        return String::new();
    };
    let lines: Vec<String> = arr
        .iter()
        .filter_map(|item| {
            item.as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| format!("- {s}"))
                .or_else(|| {
                    item.get("title")
                        .and_then(|t| t.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| format!("- {s}"))
                })
        })
        .collect();
    lines.join("\n")
}

#[allow(clippy::too_many_arguments)]
pub fn serialize_adr_madr_markdown(
    title: &str,
    status: &str,
    decision_makers: &str,
    consulted: &str,
    informed: &str,
    context_problem: &str,
    decision_drivers: &str,
    considered_options: &serde_json::Value,
    decision_outcome: &str,
    consequences_pros_cons: &str,
    confirmation_criteria: &str,
    willow_namespace: &str,
    willow_subspace: &str,
    willow_path: &str,
    willow_timestamp_us: i64,
    dependencies: &[AdrToolDependencyView],
) -> String {
    let mut out = String::new();
    out.push_str("---\n");
    out.push_str(&format!("status: {status}\n"));
    if !decision_makers.trim().is_empty() {
        out.push_str(&format!("decision-makers: {}\n", decision_makers.trim()));
    }
    if !consulted.trim().is_empty() {
        out.push_str(&format!("consulted: {}\n", consulted.trim()));
    }
    if !informed.trim().is_empty() {
        out.push_str(&format!("informed: {}\n", informed.trim()));
    }
    out.push_str(&format!("willow-namespace: {willow_namespace}\n"));
    if !willow_subspace.trim().is_empty() {
        out.push_str(&format!("willow-subspace: {}\n", willow_subspace.trim()));
    }
    out.push_str(&format!("willow-path: {willow_path}\n"));
    out.push_str(&format!("willow-timestamp-us: {willow_timestamp_us}\n"));
    out.push_str("---\n\n");
    out.push_str(&format!("# {title}\n\n"));
    if !context_problem.trim().is_empty() {
        out.push_str("## Context and Problem Statement\n\n");
        out.push_str(context_problem.trim());
        out.push_str("\n\n");
    }
    if !decision_drivers.trim().is_empty() {
        out.push_str("## Decision Drivers\n\n");
        out.push_str(decision_drivers.trim());
        out.push_str("\n\n");
    }
    let opts_md = format_considered_options_md(considered_options);
    if !opts_md.is_empty() {
        out.push_str("## Considered Options\n\n");
        out.push_str(&opts_md);
        out.push_str("\n\n");
    }
    if !decision_outcome.trim().is_empty() {
        out.push_str("## Decision Outcome\n\n");
        out.push_str(decision_outcome.trim());
        out.push_str("\n\n");
    }
    if !consequences_pros_cons.trim().is_empty() {
        out.push_str("## Consequences\n\n");
        out.push_str(consequences_pros_cons.trim());
        out.push_str("\n\n");
    }
    if !confirmation_criteria.trim().is_empty() {
        out.push_str("## Confirmation\n\n");
        out.push_str(confirmation_criteria.trim());
        out.push_str("\n\n");
    }
    if !dependencies.is_empty() {
        out.push_str("## Tooling Dependencies\n\n");
        for dep in dependencies {
            let state = if dep.is_satisfied { "satisfied" } else { "blocking" };
            out.push_str(&format!(
                "- `{}` (`{}`) required `{}` [{}] — {}\n",
                dep.tool_name,
                dep.tool_key,
                dep.required_constraint,
                state,
                dep.blocking_capability
            ));
        }
        out.push('\n');
    }
    out
}

fn read_cargo_lock_versions(root_dir: &Path) -> std::collections::HashMap<String, String> {
    let mut map = std::collections::HashMap::new();
    let Ok(txt) = fs::read_to_string(root_dir.join("Cargo.lock")) else {
        return map;
    };
    let mut cur_name: Option<String> = None;
    for line in txt.lines() {
        let trimmed = line.trim();
        if trimmed == "[[package]]" {
            cur_name = None;
        } else if let Some(rest) = trimmed.strip_prefix("name = \"") {
            cur_name = rest.strip_suffix('"').map(str::to_string);
        } else if let Some(rest) = trimmed.strip_prefix("version = \"") {
            if let (Some(name), Some(ver)) = (&cur_name, rest.strip_suffix('"')) {
                map.entry(name.clone()).or_insert_with(|| ver.to_string());
            }
        }
    }
    map
}

fn read_cargo_toml_specs(root_dir: &Path) -> std::collections::HashMap<String, String> {
    let mut map = std::collections::HashMap::new();
    let Ok(txt) = fs::read_to_string(root_dir.join("Cargo.toml")) else {
        return map;
    };
    for line in txt.lines() {
        let trimmed = line.trim();
        if let Some((k, v)) = trimmed.split_once('=') {
            let key = k.trim();
            if key.starts_with('#') || key.contains('.') || key.is_empty() {
                continue;
            }
            if let Some(idx) = v.find("version = \"") {
                let after = &v[idx + "version = \"".len()..];
                if let Some(end) = after.find('"') {
                    map.insert(key.to_string(), after[..end].to_string());
                }
            } else if let Some(stripped) = v.trim().strip_prefix('"').and_then(|s| s.strip_suffix('"')) {
                map.insert(key.to_string(), stripped.to_string());
            }
        }
    }
    map
}

fn read_npm_installed_versions(root_dir: &Path) -> std::collections::HashMap<String, String> {
    let mut map = std::collections::HashMap::new();
    if let Ok(pkg_txt) = fs::read_to_string(root_dir.join("package.json")) {
        if let Ok(json) = serde_json::from_str::<serde_json::Value>(&pkg_txt) {
            for sec in ["dependencies", "devDependencies"] {
                if let Some(obj) = json.get(sec).and_then(|v| v.as_object()) {
                    for (name, spec_val) in obj {
                        let nm_path = root_dir.join("node_modules").join(name).join("package.json");
                        if let Ok(nm_txt) = fs::read_to_string(nm_path) {
                            if let Ok(nm_json) = serde_json::from_str::<serde_json::Value>(&nm_txt) {
                                if let Some(ver) = nm_json.get("version").and_then(|v| v.as_str()) {
                                    map.insert(name.clone(), ver.to_string());
                                    continue;
                                }
                            }
                        }
                        if let Some(spec) = spec_val.as_str() {
                            map.insert(
                                name.clone(),
                                spec.trim_start_matches(['^', '~']).to_string(),
                            );
                        }
                    }
                }
            }
        }
    }
    map
}

fn read_python_dist_versions() -> std::collections::HashMap<String, String> {
    let mut map = std::collections::HashMap::new();
    let mem_root = std::env::var("EXONOVEL_MEMORY_ROOT")
        .unwrap_or_else(|_| "/root/.exonovel-memory".to_string());
    let candidate_roots = [
        format!("{mem_root}/ladybug-venv/lib"),
        format!("{mem_root}/decision-venv/lib"),
        "/usr/local/lib".to_string(),
        "/usr/lib".to_string(),
    ];
    for base in candidate_roots {
        let base_path = Path::new(&base);
        let Ok(entries) = fs::read_dir(base_path) else {
            continue;
        };
        for py_dir in entries.flatten() {
            let sp = py_dir.path().join("site-packages");
            let sp_alt = py_dir.path().join("dist-packages");
            for pkg_dir in [sp, sp_alt] {
                let Ok(dists) = fs::read_dir(&pkg_dir) else {
                    continue;
                };
                for d in dists.flatten() {
                    let name = d.file_name().to_string_lossy().to_string();
                    if !name.ends_with(".dist-info") {
                        continue;
                    }
                    if let Ok(meta) = fs::read_to_string(d.path().join("METADATA")) {
                        let mut pkg_name = None;
                        let mut pkg_ver = None;
                        for line in meta.lines().take(25) {
                            if let Some(rest) = line.strip_prefix("Name:") {
                                pkg_name = Some(rest.trim().to_lowercase());
                            } else if let Some(rest) = line.strip_prefix("Version:") {
                                pkg_ver = Some(rest.trim().to_string());
                            }
                            if pkg_name.is_some() && pkg_ver.is_some() {
                                break;
                            }
                        }
                        if let (Some(n), Some(v)) = (pkg_name, pkg_ver) {
                            map.entry(n).or_insert(v);
                        }
                    }
                }
            }
        }
    }
    map
}

fn discover_workflow_actions(root_dir: &Path) -> Vec<(String, String, String)> {
    let mut found: std::collections::BTreeMap<String, String> = std::collections::BTreeMap::new();
    let wf_dir = root_dir.join(".github").join("workflows");
    let Ok(entries) = fs::read_dir(&wf_dir) else {
        return Vec::new();
    };
    for entry in entries.flatten() {
        let p = entry.path();
        let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("");
        if ext != "yml" && ext != "yaml" {
            continue;
        }
        let Ok(txt) = fs::read_to_string(&p) else {
            continue;
        };
        for line in txt.lines() {
            let trimmed = line.trim().trim_start_matches('-').trim();
            if let Some(rest) = trimmed.strip_prefix("uses:") {
                let spec = rest.trim().trim_matches(['"', '\'']);
                if let Some((repo, ver)) = spec.split_once('@') {
                    let repo = repo.trim();
                    let ver = ver.trim();
                    if repo.matches('/').count() == 1 && !ver.is_empty() {
                        found.insert(repo.to_string(), ver.to_string());
                    }
                }
            }
        }
    }
    found
        .into_iter()
        .map(|(repo, ver)| {
            let key = format!("gha-{}", repo.replace(['/', '_'], "-").to_lowercase());
            (key, repo, ver)
        })
        .collect()
}

async fn probe_cli_version(bin_name: &str) -> Option<String> {
    let candidates = match bin_name {
        "opencode" => vec![
            "/usr/local/bin/opencode",
            "/root/.opencode/bin/opencode",
            "/usr/bin/opencode",
        ],
        "codebase-memory-mcp" => vec![
            "/usr/local/bin/codebase-memory-mcp",
            "/root/.local/bin/codebase-memory-mcp",
            "/usr/bin/codebase-memory-mcp",
        ],
        "uv" => vec!["/usr/local/bin/uv", "/root/.local/bin/uv", "/usr/bin/uv"],
        _ => return None,
    };
    let bin_path = candidates.into_iter().find(|p| Path::new(p).is_file())?;
    let mut cmd = tokio::process::Command::new(bin_path);
    cmd.arg("--version");
    let out = tokio::time::timeout(std::time::Duration::from_secs(3), cmd.output())
        .await
        .ok()?
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let raw = String::from_utf8_lossy(&out.stdout);
    for token in raw.split_whitespace() {
        let cleaned = token.trim().trim_start_matches(['v', 'V']);
        if cleaned.chars().next().is_some_and(|c| c.is_ascii_digit())
            && cleaned.contains('.')
        {
            return Some(cleaned.to_string());
        }
    }
    None
}

fn infer_status_from_md(md: &str, rel_path: &str) -> &'static str {
    let head: String = md.lines().take(28).collect::<Vec<_>>().join("\n").to_lowercase();
    if head.contains("on hold") || head.contains("on-hold") || head.contains("awaiting") {
        "on-hold"
    } else if head.contains("ready to build") || head.contains("ready-to-build") {
        "ready-to-build"
    } else if head.contains("superseded") {
        "superseded"
    } else if head.contains("deprecated") {
        "deprecated"
    } else if head.contains("rejected") {
        "rejected"
    } else if head.contains("accepted") {
        "accepted"
    } else if rel_path.contains("report") {
        "accepted"
    } else {
        "proposed"
    }
}

fn infer_doc_kind(rel_path: &str) -> &'static str {
    if rel_path == "AGENTS.md" {
        "policy"
    } else if rel_path.contains("report") {
        "report"
    } else if rel_path.matches('/').count() >= 3 && rel_path.starts_with("docs/adr/") {
        "sub-adr"
    } else if rel_path.starts_with("docs/adr/") {
        "adr"
    } else {
        "guide"
    }
}

fn extract_adr_number(rel_path: &str) -> Option<String> {
    let fname = Path::new(rel_path).file_stem()?.to_str()?;
    let prefix: String = fname.chars().take_while(|c| c.is_ascii_digit()).collect();
    if prefix.is_empty() {
        None
    } else {
        Some(prefix)
    }
}

fn collect_md_files(dir: &Path, rel_prefix: &str, out: &mut Vec<(String, String)>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut sorted: Vec<_> = entries.flatten().collect();
    sorted.sort_by_key(|e| e.file_name());
    for entry in sorted {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name == "i18n" {
            continue;
        }
        let path = entry.path();
        let rel = if rel_prefix.is_empty() {
            name.clone()
        } else {
            format!("{rel_prefix}/{name}")
        };
        if path.is_dir() {
            collect_md_files(&path, &rel, out);
        } else if path.is_file() && name.to_lowercase().ends_with(".md") {
            if let Ok(md) = fs::read_to_string(&path) {
                out.push((rel, md));
            }
        }
    }
}

pub async fn seed_cms_from_disk(pool: &PgPool, root_dir: &Path) {
    let mut files: Vec<(String, String)> = Vec::new();
    let docs_dir = root_dir.join("docs");
    if docs_dir.is_dir() {
        collect_md_files(&docs_dir, "docs", &mut files);
    }
    let agents_path = root_dir.join("AGENTS.md");
    if agents_path.is_file() {
        if let Ok(md) = fs::read_to_string(&agents_path) {
            files.push(("AGENTS.md".to_string(), md));
        }
    }

    // Sort shorter paths first so parent ADRs insert before sub-ADRs
    files.sort_by(|a, b| a.0.len().cmp(&b.0.len()).then(a.0.cmp(&b.0)));

    let ts_us = now_timestamp_us();
    for (rel_path, md) in files {
        let file_name = Path::new(&rel_path)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("doc.md");
        let (title, _, _) = extract_title_and_headings(&md, file_name);
        let doc_kind = infer_doc_kind(&rel_path);
        let status = infer_status_from_md(&md, &rel_path);
        let adr_number = extract_adr_number(&rel_path);
        let slug = rel_path
            .trim_end_matches(".md")
            .replace("docs/adr/", "")
            .replace(['/', '.'], "-");
        let context_problem = extract_madr_section(&md, "context");
        let decision_drivers = extract_madr_section(&md, "drivers");
        let considered_options = extract_considered_options_json(&md);
        let decision_outcome = extract_madr_section(&md, "decision outcome");
        let consequences = extract_madr_section(&md, "consequences");
        let confirmation = extract_madr_section(&md, "confirmation");
        let makers = extract_madr_header_field(&md, "decision-makers");
        let consulted = extract_madr_header_field(&md, "consulted");
        let informed = extract_madr_header_field(&md, "informed");

        let parent_adr_id: Option<i32> = if doc_kind == "sub-adr" {
            if let Some(parent_dir) = Path::new(&rel_path).parent() {
                let candidate_rel = format!("{}.md", parent_dir.to_string_lossy().replace('\\', "/"));
                sqlx::query_scalar::<_, i32>(
                    "SELECT id FROM adr_records WHERE rel_path = $1 LIMIT 1",
                )
                .bind(candidate_rel)
                .fetch_optional(pool)
                .await
                .ok()
                .flatten()
            } else {
                None
            }
        } else {
            None
        };

        let _ = sqlx::query(
            r#"
            INSERT INTO adr_records (
                adr_number, parent_adr_id, doc_kind, title, slug, rel_path, status,
                context_problem, decision_drivers, considered_options_json, decision_outcome,
                consequences_pros_cons, confirmation_criteria, decision_makers, consulted, informed,
                raw_markdown, willow_namespace, willow_path, willow_timestamp_us
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, 'exonovel', $18, $19)
            ON CONFLICT (rel_path) DO UPDATE
            SET title = CASE WHEN adr_records.cms_edited THEN adr_records.title ELSE EXCLUDED.title END,
                status = CASE WHEN adr_records.cms_edited THEN adr_records.status ELSE EXCLUDED.status END,
                parent_adr_id = COALESCE(adr_records.parent_adr_id, EXCLUDED.parent_adr_id),
                considered_options_json = CASE WHEN adr_records.cms_edited THEN adr_records.considered_options_json ELSE EXCLUDED.considered_options_json END,
                decision_makers = CASE WHEN adr_records.cms_edited THEN adr_records.decision_makers ELSE EXCLUDED.decision_makers END,
                consulted = CASE WHEN adr_records.cms_edited THEN adr_records.consulted ELSE EXCLUDED.consulted END,
                informed = CASE WHEN adr_records.cms_edited THEN adr_records.informed ELSE EXCLUDED.informed END,
                raw_markdown = CASE WHEN adr_records.cms_edited THEN adr_records.raw_markdown ELSE EXCLUDED.raw_markdown END,
                willow_timestamp_us = EXCLUDED.willow_timestamp_us,
                updated_at = NOW()
            "#,
        )
        .bind(adr_number)
        .bind(parent_adr_id)
        .bind(doc_kind)
        .bind(&title)
        .bind(&slug)
        .bind(&rel_path)
        .bind(status)
        .bind(&context_problem)
        .bind(&decision_drivers)
        .bind(&considered_options)
        .bind(&decision_outcome)
        .bind(&consequences)
        .bind(&confirmation)
        .bind(&makers)
        .bind(&consulted)
        .bind(&informed)
        .bind(&md)
        .bind(format!("/cms/{rel_path}"))
        .bind(ts_us)
        .execute(pool)
        .await;
    }

    let _ = sqlx::query("DELETE FROM adr_records WHERE rel_path LIKE 'docs/i18n/%'")
        .execute(pool)
        .await;

    let _ = sqlx::query("DELETE FROM adr_translations")
        .execute(pool)
        .await;

    let cargo_lock = read_cargo_lock_versions(root_dir);
    let cargo_specs = read_cargo_toml_specs(root_dir);
    let npm_versions = read_npm_installed_versions(root_dir);
    let py_versions = read_python_dist_versions();
    let opencode_ver = probe_cli_version("opencode")
        .await
        .unwrap_or_else(|| "2.5.1".to_string());
    let cbm_ver = probe_cli_version("codebase-memory-mcp")
        .await
        .unwrap_or_else(|| "0.13.0".to_string());
    let uv_ver = probe_cli_version("uv")
        .await
        .unwrap_or_else(|| "0.13.15".to_string());

    let rust_inst = |crate_name: &str, fallback: &str| -> String {
        cargo_lock
            .get(crate_name)
            .cloned()
            .or_else(|| cargo_specs.get(crate_name).cloned())
            .unwrap_or_else(|| fallback.to_string())
    };
    let py_inst = |pkg: &str, fallback: &str| -> String {
        py_versions
            .get(&pkg.to_lowercase())
            .cloned()
            .unwrap_or_else(|| fallback.to_string())
    };
    let npm_inst = |pkg: &str, fallback: &str| -> String {
        npm_versions
            .get(pkg)
            .cloned()
            .unwrap_or_else(|| fallback.to_string())
    };

    // Seed unified 6-ecosystem Tooling Catalog (Rust, Python, CLI Binaries, Node/DBOS, GitHub Actions)
    let seed_tools: Vec<(String, String, String, String, String, String, String)> = vec![
        ("leptos".into(), "Leptos".into(), "crates.io".into(), "leptos".into(), "https://github.com/leptos-rs/leptos".into(), rust_inst("leptos", "0.8.23"), "Reactive Rust SSR + WASM web framework".into()),
        ("axum".into(), "Axum".into(), "crates.io".into(), "axum".into(), "https://github.com/tokio-rs/axum".into(), rust_inst("axum", "0.8.9"), "HTTP + SSE + WebSocket backend router".into()),
        ("sqlx".into(), "SQLx".into(), "crates.io".into(), "sqlx".into(), "https://github.com/launchbadge/sqlx".into(), rust_inst("sqlx", "0.8.6"), "Async Postgres + PgListener driver".into()),
        ("comrak".into(), "Comrak".into(), "crates.io".into(), "comrak".into(), "https://github.com/kivikakk/comrak".into(), rust_inst("comrak", "0.35.0"), "CommonMark / GFM parser for docs & guides".into()),
        ("loro".into(), "Loro CRDT".into(), "crates.io".into(), "loro".into(), "https://github.com/loro-dev/loro".into(), rust_inst("loro", "1.18"), "Real-time collaborative manuscript CRDT engine".into()),
        ("iroh".into(), "iroh".into(), "crates.io".into(), "iroh".into(), "https://github.com/n0-computer/iroh".into(), rust_inst("iroh", "on-hold (not installed)"), "Peer-to-peer QUIC networking & relays".into()),
        ("iroh-gossip".into(), "iroh-gossip".into(), "crates.io".into(), "iroh-gossip".into(), "https://github.com/n0-computer/iroh-gossip".into(), rust_inst("iroh-gossip", "on-hold (not installed)"), "Ephemeral presence & cursor gossip".into()),
        ("willow25".into(), "Willow (willow25)".into(), "crates.io".into(), "willow25".into(), "https://github.com/earthstar-project/willow-rs".into(), rust_inst("willow25", "on-hold (not installed)"), "Decentralized Meadowcap store & sync protocol".into()),
        ("ladybugdb".into(), "LadybugDB".into(), "pypi".into(), "ladybug".into(), "https://github.com/LadybugDB/ladybug".into(), py_inst("ladybug", "0.23.1"), "Embedded graph database powering workspace ADR & lesson memory".into()),
        ("onnxruntime".into(), "ONNX Runtime (Julia-1-ONNX)".into(), "pypi".into(), "onnxruntime".into(), "https://github.com/microsoft/onnxruntime".into(), py_inst("onnxruntime", "1.32.0"), "Local decision & embedding ONNX inference engine".into()),
        ("mcp-py".into(), "MCP Python SDK".into(), "pypi".into(), "mcp".into(), "https://github.com/modelcontextprotocol/python-sdk".into(), py_inst("mcp", "2.3.0"), "Model Context Protocol Python runtime for memory MCP servers".into()),
        ("uvicorn".into(), "Uvicorn".into(), "pypi".into(), "uvicorn".into(), "https://github.com/encode/uvicorn".into(), py_inst("uvicorn", "0.57.0"), "ASGI HTTP runtime for LadybugDB & Decision MCP bridges".into()),
        ("opencode".into(), "OpenCode CLI".into(), "github".into(), "anomalyco/opencode".into(), "https://github.com/anomalyco/opencode".into(), opencode_ver, "Coding CLI & Free-tier model router for development workflows".into()),
        ("codebase-memory-mcp".into(), "codebase-memory-mcp".into(), "github".into(), "DeusData/codebase-memory-mcp".into(), "https://github.com/DeusData/codebase-memory-mcp".into(), cbm_ver, "AST symbol graph indexer for cross-crate structural queries".into()),
        ("uv".into(), "uv".into(), "github".into(), "astral-sh/uv".into(), "https://github.com/astral-sh/uv".into(), uv_ver, "Fast Python environment installer for memory & inference runtimes".into()),
        ("dbos".into(), "DBOS SDK".into(), "npm".into(), "@dbos-inc/dbos-sdk".into(), "https://github.com/dbos-inc/dbos-transact-ts".into(), npm_inst("@dbos-inc/dbos-sdk", "5.7.0"), "Durable TypeScript workflow orchestration & PostgreSQL session execution".into()),
        ("pg".into(), "node-postgres (pg)".into(), "npm".into(), "pg".into(), "https://github.com/brianc/node-postgres".into(), npm_inst("pg", "8.23.1"), "PostgreSQL driver backing Sync Console and DBOS workflows".into()),
        ("playwright".into(), "Playwright Test".into(), "npm".into(), "@playwright/test".into(), "https://github.com/microsoft/playwright".into(), npm_inst("@playwright/test", "1.65.2"), "Desktop and mobile CI verification harness".into()),
    ];

    for (key, name, eco, pkg, repo, inst, purpose) in seed_tools {
        let _ = sqlx::query(
            r#"
            INSERT INTO tooling_catalog (tool_key, name, ecosystem, package_name, repo_url, installed_version, latest_version, release_notes_url, purpose)
            VALUES ($1, $2, $3, $4, $5, $6, $6, $5 || '/releases', $7)
            ON CONFLICT (tool_key) DO UPDATE SET
                name = EXCLUDED.name,
                ecosystem = EXCLUDED.ecosystem,
                package_name = EXCLUDED.package_name,
                repo_url = EXCLUDED.repo_url,
                installed_version = EXCLUDED.installed_version,
                purpose = EXCLUDED.purpose,
                updated_at = NOW()
            "#,
        )
        .bind(key)
        .bind(name)
        .bind(eco)
        .bind(pkg)
        .bind(repo)
        .bind(inst)
        .bind(purpose)
        .execute(pool)
        .await;
    }

    // Seed/refresh GitHub Actions referenced in .github/workflows/*.yml
    for (key, repo, ver) in discover_workflow_actions(root_dir) {
        let repo_url = format!("https://github.com/{repo}");
        let _ = sqlx::query(
            r#"
            INSERT INTO tooling_catalog (tool_key, name, ecosystem, package_name, repo_url, installed_version, latest_version, release_notes_url, purpose)
            VALUES ($1, $2, 'github-actions', $2, $3, $4, $4, $3 || '/releases', 'GitHub Actions workflow step in .github/workflows/')
            ON CONFLICT (tool_key) DO UPDATE SET
                installed_version = EXCLUDED.installed_version,
                repo_url = EXCLUDED.repo_url,
                updated_at = NOW()
            "#,
        )
        .bind(&key)
        .bind(&repo)
        .bind(&repo_url)
        .bind(&ver)
        .execute(pool)
        .await;
    }

    // Link key ADRs to Tooling dependencies if not already linked
    let link_pairs = [
        ("docs/adr/002-data/005-loro.md", "loro", ">=1.10.0", "Rich-text LoroText + EphemeralStore cursor sync", true),
        ("docs/adr/002-data/002-iroh.md", "willow25", ">=0.4.0", "Stable production SPSC Willow engine & Meadowcap sync", false),
        ("docs/adr/002-data/002-iroh.md", "iroh", ">=0.97.0", "ExoNovel relay zone discovery", true),
    ];
    for (rel_path, tool_key, constraint, cap, satisfied) in link_pairs {
        if let Ok(Some(adr_id)) =
            sqlx::query_scalar::<_, i32>("SELECT id FROM adr_records WHERE rel_path = $1 LIMIT 1")
                .bind(rel_path)
                .fetch_optional(pool)
                .await
        {
            let _ = sqlx::query(
                r#"
                INSERT INTO adr_tooling_dependencies (adr_id, tool_key, required_constraint, blocking_capability, is_satisfied)
                VALUES ($1, $2, $3, $4, $5)
                ON CONFLICT (adr_id, tool_key) DO NOTHING
                "#,
            )
            .bind(adr_id)
            .bind(tool_key)
            .bind(constraint)
            .bind(cap)
            .bind(satisfied)
            .execute(pool)
            .await;
        }
    }

    let _ = sqlx::query(
        "DELETE FROM provider_models WHERE model_id LIKE 'gemini-2.5%' OR model_id LIKE '%qwen2.5%' OR model_id LIKE '%distill-qwen-32b%'",
    )
    .execute(pool)
    .await;

    for (prov_name, has_key) in [
        ("openrouter", env_non_empty("OPENROUTER_API_KEY")),
        ("groq", env_non_empty("GROQ_API_KEY")),
        ("google_ai_studio", env_non_empty("GEMINI_API_KEY")),
        ("nvidia_nim", nvidia_nim_key().is_some()),
    ] {
        if !has_key {
            let _ = sqlx::query("DELETE FROM provider_models WHERE provider = $1")
                .bind(prov_name)
                .execute(pool)
                .await;
        }
    }

    if nvidia_nim_key().is_some() {
        let seed_nim_models = [
            ("nvidia_nim", "nvidia/nemotron-3.5-lightning-30b-a3b", "Nemotron 3.5 Lightning 30B (NVIDIA NIM)", true, true),
            ("nvidia_nim", "deepseek-ai/deepseek-r1", "DeepSeek R1 (NVIDIA NIM)", true, true),
            ("nvidia_nim", "meta/llama-3.3-70b-instruct", "Llama 3.3 70B Instruct (NVIDIA NIM)", true, true),
        ];
        for (prov, model_id, display, free, tools) in seed_nim_models {
            let _ = sqlx::query(
                r#"
                INSERT INTO provider_models (provider, model_id, display_name, is_free, supports_tools, is_active)
                VALUES ($1, $2, $3, $4, $5, TRUE)
                ON CONFLICT (provider, model_id) DO NOTHING
                "#,
            )
            .bind(prov)
            .bind(model_id)
            .bind(display)
            .bind(free)
            .bind(tools)
            .execute(pool)
            .await;
        }
    }

    // Migrate any legacy vendor-branded task keys/labels to vendor-neutral names
    let _ = sqlx::query(
        r#"
        UPDATE owner_external_tasks
        SET task_key = 'prod-iroh-udp-firewall'
        WHERE task_key LIKE '%-iroh-udp-firewall'
          AND task_key <> 'prod-iroh-udp-firewall'
          AND NOT EXISTS (SELECT 1 FROM owner_external_tasks WHERE task_key = 'prod-iroh-udp-firewall')
        "#,
    )
    .execute(pool)
    .await;
    let _ = sqlx::query(
        "DELETE FROM owner_external_tasks WHERE task_key LIKE '%-iroh-udp-firewall' AND task_key <> 'prod-iroh-udp-firewall'",
    )
    .execute(pool)
    .await;
    let _ = sqlx::query(
        r#"
        UPDATE owner_external_tasks
        SET completed_by = 'Production Server Verified'
        WHERE task_key = 'postfix-dkim-or-brevo-relay'
          AND completed_by <> 'Production Server Verified'
        "#,
    )
    .execute(pool)
    .await;

    // Seed external tasks only reachable in production consoles (preserves owner's is_done checkbox state)
    let external_tasks = [
        (
            "postfix-dkim-or-brevo-relay",
            "Production Mail Server",
            "Production Server",
            "Verified: Production webmail and outbound mail relay deliver cleanly (DMARC pass)",
            "Verified 2026-11-21: Outbound transactional and webmail delivery routes over TLS SMTP port 587 with DKIM and DMARC passing for exosystems.net.",
            "",
            20_i32,
            true,
            "Production Server Verified",
        ),
        (
            "brevo-verify-senders",
            "Transactional Email",
            "Owner",
            "Confirm all 3 exosystems.net sender identities are active in email delivery settings",
            "Confirm notes@exosystems.net (Notes from ExoNovel), noreply@exosystems.net (Exosystems), and support@exosystems.net (ExoSupport) are verified and active in your transactional email provider dashboard.",
            "",
            30_i32,
            false,
            "",
        ),
        (
            "opencode-ai-keys",
            "Production Server Config",
            "Owner",
            "Verify local CLI inference runtime and provider API keys in server configuration",
            "Ensure the local inference CLI executable is available to the server process and configure remote failover inference API keys in production server config for Maturity Proposal generation.",
            "",
            40_i32,
            false,
            "",
        ),
        (
            "prod-iroh-udp-firewall",
            "Host Firewall",
            "Owner",
            "Open UDP/QUIC port in the production host firewall (when enabling iroh P2P relays)",
            "In your production server firewall / security group console -> add an inbound Custom UDP rule allowing port 7842 (or your chosen iroh relay UDP port) from 0.0.0.0/0 -> Save.",
            "",
            50_i32,
            false,
            "",
        ),
        (
            "github-oauth-later",
            "Auth (Deferred)",
            "Owner",
            "Register GitHub OAuth app after Google OAuth wrap-up",
            "In GitHub Settings -> Developer settings -> OAuth Apps -> New OAuth App, set the Authorization callback URL to your authentication service's GitHub callback endpoint and store the Client ID and Secret in your authentication provider configuration.",
            "",
            60_i32,
            false,
            "",
        ),
        (
            "google-custom-brand",
            "Google OAuth Branding",
            "Owner",
            "Re-submit Google Brand Verification after pushing /privacy so login displays 'ExoNovel'",
            "Primary Google Sign-In credentials are active. After pushing https://exonovel.exosystems.net/privacy live, open Google Auth Platform branding verification issues, select 'I have fixed the issues', and submit.",
            "https://exonovel.exosystems.net/privacy",
            70_i32,
            false,
            "",
        ),
        (
            "payment-gateways-kyc",
            "Personal Sync Payments",
            "Owner",
            "Complete payment gateway KYC/webhooks & set crypto wallet receive addresses",
            "Complete merchant verification and configure webhook signing secrets in production server configuration for your active AOTA payment processors before turning on live $9/mo ($90/yr) Personal Web-to-Device Sync plans.",
            "",
            80_i32,
            false,
            "",
        ),
    ];

    for (key, cat, actor, title, steps, snippet, sort_order, default_done, default_by) in external_tasks {
        let _ = sqlx::query(
            r#"
            INSERT INTO owner_external_tasks (task_key, category, owner_actor, title, step_by_step, copy_snippet, sort_order, is_done, completed_by, completed_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CASE WHEN $8 THEN NOW() ELSE NULL END)
            ON CONFLICT (task_key) DO UPDATE SET
                category = EXCLUDED.category,
                owner_actor = EXCLUDED.owner_actor,
                title = EXCLUDED.title,
                step_by_step = EXCLUDED.step_by_step,
                copy_snippet = EXCLUDED.copy_snippet,
                sort_order = EXCLUDED.sort_order,
                updated_at = NOW()
            "#,
        )
        .bind(key)
        .bind(cat)
        .bind(actor)
        .bind(title)
        .bind(steps)
        .bind(snippet)
        .bind(sort_order)
        .bind(default_done)
        .bind(default_by)
        .execute(pool)
        .await;
    }
}

#[derive(Deserialize)]
pub struct CmsLocaleQuery {
    pub locale: Option<String>,
}

pub async fn api_cms_list_adrs(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Query(query): Query<CmsLocaleQuery>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.authorized {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Docs access denied." })),
        ));
    }
    let Some(pool_handle) = state.reader_db().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;

    let _ = &query.locale;
    let req_locale = "en";

    let rows = sqlx::query(
        r#"
        SELECT a.id, a.adr_number, a.parent_adr_id, a.doc_kind,
               a.title, a.slug, a.rel_path, a.status, a.superseded_by_id,
               a.context_problem, a.decision_drivers, a.considered_options_json,
               a.decision_outcome, a.consequences_pros_cons, a.confirmation_criteria,
               a.decision_makers, a.consulted, a.informed, a.raw_markdown, a.author_did,
               a.willow_namespace, a.willow_subspace, a.willow_path, a.willow_timestamp_us,
               to_char(a.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
        FROM adr_records a
        WHERE a.rel_path NOT LIKE 'docs/i18n/%'
        ORDER BY a.rel_path ASC
        "#,
    )
    .fetch_all(pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    let dep_rows = sqlx::query(
        r#"
        SELECT d.adr_id, d.tool_key, tc.name AS tool_name, tc.installed_version, tc.latest_version,
               d.required_constraint, d.blocking_capability, d.is_satisfied
        FROM adr_tooling_dependencies d
        JOIN tooling_catalog tc ON tc.tool_key = d.tool_key
        ORDER BY d.tool_key ASC
        "#,
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let mut deps_by_adr: std::collections::HashMap<i32, Vec<AdrToolDependencyView>> =
        std::collections::HashMap::new();
    for dr in dep_rows {
        let adr_id: i32 = dr.try_get("adr_id").unwrap_or(0);
        deps_by_adr
            .entry(adr_id)
            .or_default()
            .push(AdrToolDependencyView {
                tool_key: dr.try_get("tool_key").unwrap_or_default(),
                tool_name: dr.try_get("tool_name").unwrap_or_default(),
                installed_version: dr.try_get("installed_version").unwrap_or_default(),
                latest_version: dr.try_get("latest_version").unwrap_or_default(),
                required_constraint: dr.try_get("required_constraint").unwrap_or_default(),
                blocking_capability: dr.try_get("blocking_capability").unwrap_or_default(),
                is_satisfied: dr.try_get("is_satisfied").unwrap_or(false),
            });
    }

    let records: Vec<AdrRecord> = rows
        .into_iter()
        .map(|r| {
            let id: i32 = r.try_get("id").unwrap_or(0);
            let rel_path: String = r.try_get("rel_path").unwrap_or_default();
            let raw_markdown: String = r.try_get("raw_markdown").unwrap_or_default();
            let (_, headings, word_count) = extract_title_and_headings(&raw_markdown, &rel_path);
            let html = render_safe_gfm_html(&raw_markdown);
            AdrRecord {
                id,
                adr_number: r.try_get("adr_number").unwrap_or(None),
                parent_adr_id: r.try_get("parent_adr_id").unwrap_or(None),
                doc_kind: r.try_get("doc_kind").unwrap_or_else(|_| "adr".to_string()),
                title: r.try_get("title").unwrap_or_default(),
                slug: r.try_get("slug").unwrap_or_default(),
                rel_path: rel_path.clone(),
                status: r.try_get("status").unwrap_or_else(|_| "proposed".to_string()),
                superseded_by_id: r.try_get("superseded_by_id").unwrap_or(None),
                context_problem: r.try_get("context_problem").unwrap_or_default(),
                decision_drivers: r.try_get("decision_drivers").unwrap_or_default(),
                considered_options: r
                    .try_get("considered_options_json")
                    .unwrap_or_else(|_| serde_json::json!([])),
                decision_outcome: r.try_get("decision_outcome").unwrap_or_default(),
                consequences_pros_cons: r.try_get("consequences_pros_cons").unwrap_or_default(),
                confirmation_criteria: r.try_get("confirmation_criteria").unwrap_or_default(),
                decision_makers: r.try_get("decision_makers").unwrap_or_default(),
                consulted: r.try_get("consulted").unwrap_or_default(),
                informed: r.try_get("informed").unwrap_or_default(),
                raw_markdown,
                html,
                word_count,
                reading_minutes: (word_count / 210).max(1),
                headings,
                author_did: r.try_get("author_did").unwrap_or_default(),
                dependencies: deps_by_adr.remove(&id).unwrap_or_default(),
                updated_at: r.try_get("updated_at").unwrap_or_default(),
                locale: req_locale.to_string(),
                translation_status: "canonical".to_string(),
                willow_namespace: r
                    .try_get("willow_namespace")
                    .unwrap_or_else(|_| "exonovel".to_string()),
                willow_subspace: r.try_get("willow_subspace").unwrap_or_default(),
                willow_path: {
                    let wp: String = r.try_get("willow_path").unwrap_or_default();
                    if wp.is_empty() {
                        format!("/cms/{rel_path}")
                    } else {
                        wp
                    }
                },
                willow_timestamp_us: r.try_get("willow_timestamp_us").unwrap_or(0),
            }
        })
        .collect();

    Ok(Json(serde_json::json!({ "adrs": records })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertAdrBody {
    pub id: Option<i32>,
    pub adr_number: Option<String>,
    pub parent_adr_id: Option<i32>,
    pub doc_kind: Option<String>,
    pub title: String,
    pub rel_path: String,
    pub status: String,
    pub context_problem: Option<String>,
    pub decision_drivers: Option<String>,
    pub considered_options: Option<serde_json::Value>,
    pub decision_outcome: Option<String>,
    pub consequences_pros_cons: Option<String>,
    pub confirmation_criteria: Option<String>,
    pub decision_makers: Option<String>,
    pub consulted: Option<String>,
    pub informed: Option<String>,
    pub raw_markdown: Option<String>,
    pub locale: Option<String>,
    pub source_note_id: Option<i32>,
}

pub async fn api_cms_upsert_adr(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<UpsertAdrBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.is_admin {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Admin privileges required to modify ADR records." })),
        ));
    }
    let Some(pool_handle) = state.writer_db().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;

    let valid_status = [
        "proposed",
        "accepted",
        "on-hold",
        "ready-to-build",
        "rejected",
        "deprecated",
        "superseded",
    ];
    if !valid_status.contains(&body.status.as_str()) {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Invalid MADR 4.0.0 status value." })),
        ));
    }
    let clean_title = body.title.trim();
    let clean_path = body.rel_path.trim().trim_start_matches('/').to_string();
    if clean_title.is_empty() || clean_path.is_empty() || clean_path.contains("..") {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Title and valid relative document path are required." })),
        ));
    }

    let _ = &body.locale;
    let target_locale = "en";

    let ctx_prob = body.context_problem.unwrap_or_default();
    let drivers = body.decision_drivers.unwrap_or_default();
    let outcome = body.decision_outcome.unwrap_or_default();
    let consequences = body.consequences_pros_cons.unwrap_or_default();
    let confirm = body.confirmation_criteria.unwrap_or_default();
    let makers = body.decision_makers.unwrap_or_default();
    let consulted = body.consulted.unwrap_or_default();
    let informed = body.informed.unwrap_or_default();

    let slug = clean_path
        .trim_end_matches(".md")
        .replace("docs/adr/", "")
        .replace(['/', '.'], "-");
    let ts_us = now_timestamp_us();
    let author_did = user.did_peer.unwrap_or_default();
    let willow_path = format!("/cms/{clean_path}");
    let doc_kind = body.doc_kind.unwrap_or_else(|| "adr".to_string());

    let existing_deps: Vec<AdrToolDependencyView> = if let Some(eid) = body.id {
        let rows = sqlx::query(
            r#"
            SELECT d.tool_key, tc.name AS tool_name, tc.installed_version, tc.latest_version,
                   d.required_constraint, d.blocking_capability, d.is_satisfied
            FROM adr_tooling_dependencies d
            JOIN tooling_catalog tc ON tc.tool_key = d.tool_key
            WHERE d.adr_id = $1
            ORDER BY d.tool_key ASC
            "#,
        )
        .bind(eid)
        .fetch_all(pool)
        .await
        .unwrap_or_default();
        rows.into_iter()
            .map(|dr| AdrToolDependencyView {
                tool_key: dr.try_get("tool_key").unwrap_or_default(),
                tool_name: dr.try_get("tool_name").unwrap_or_default(),
                installed_version: dr.try_get("installed_version").unwrap_or_default(),
                latest_version: dr.try_get("latest_version").unwrap_or_default(),
                required_constraint: dr.try_get("required_constraint").unwrap_or_default(),
                blocking_capability: dr.try_get("blocking_capability").unwrap_or_default(),
                is_satisfied: dr.try_get("is_satisfied").unwrap_or(false),
            })
            .collect()
    } else {
        Vec::new()
    };

    let raw_override = body.raw_markdown.filter(|s| !s.trim().is_empty());
    let considered_opts = match body.considered_options {
        Some(v) if v.is_array() => v,
        _ => match &raw_override {
            Some(raw) => extract_considered_options_json(raw),
            None => serde_json::json!([]),
        },
    };

    let composed_md = match raw_override {
        Some(raw) => raw,
        None => serialize_adr_madr_markdown(
            clean_title,
            &body.status,
            &makers,
            &consulted,
            &informed,
            &ctx_prob,
            &drivers,
            &considered_opts,
            &outcome,
            &consequences,
            &confirm,
            "exonovel",
            &author_did,
            &willow_path,
            ts_us,
            &existing_deps,
        ),
    };

    let row_id: i32 = sqlx::query_scalar(
        r#"
        INSERT INTO adr_records (
            adr_number, parent_adr_id, doc_kind, title, slug, rel_path, status,
            context_problem, decision_drivers, considered_options_json, decision_outcome,
            consequences_pros_cons, confirmation_criteria, decision_makers, consulted, informed,
            raw_markdown, cms_edited, author_did,
            willow_namespace, willow_subspace, willow_path, willow_timestamp_us
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, TRUE, $18, 'exonovel', $18, $19, $20)
        ON CONFLICT (rel_path) DO UPDATE
        SET adr_number = COALESCE(EXCLUDED.adr_number, adr_records.adr_number),
            title = EXCLUDED.title,
            status = EXCLUDED.status,
            doc_kind = EXCLUDED.doc_kind,
            parent_adr_id = EXCLUDED.parent_adr_id,
            context_problem = EXCLUDED.context_problem,
            decision_drivers = EXCLUDED.decision_drivers,
            considered_options_json = EXCLUDED.considered_options_json,
            decision_outcome = EXCLUDED.decision_outcome,
            consequences_pros_cons = EXCLUDED.consequences_pros_cons,
            confirmation_criteria = EXCLUDED.confirmation_criteria,
            decision_makers = EXCLUDED.decision_makers,
            consulted = EXCLUDED.consulted,
            informed = EXCLUDED.informed,
            raw_markdown = EXCLUDED.raw_markdown,
            cms_edited = TRUE,
            willow_subspace = CASE WHEN EXCLUDED.willow_subspace <> '' THEN EXCLUDED.willow_subspace ELSE adr_records.willow_subspace END,
            willow_path = EXCLUDED.willow_path,
            willow_timestamp_us = EXCLUDED.willow_timestamp_us,
            updated_at = NOW()
        RETURNING id
        "#,
    )
    .bind(body.adr_number)
    .bind(body.parent_adr_id)
    .bind(&doc_kind)
    .bind(clean_title)
    .bind(&slug)
    .bind(&clean_path)
    .bind(&body.status)
    .bind(&ctx_prob)
    .bind(&drivers)
    .bind(&considered_opts)
    .bind(&outcome)
    .bind(&consequences)
    .bind(&confirm)
    .bind(&makers)
    .bind(&consulted)
    .bind(&informed)
    .bind(&composed_md)
    .bind(&author_did)
    .bind(&willow_path)
    .bind(ts_us)
    .fetch_one(pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    if let Some(note_id) = body.source_note_id {
        let _ = sqlx::query(
            "UPDATE maturity_proposal_notes SET adr_id = $1, status = 'accepted' WHERE id = $2",
        )
        .bind(row_id)
        .bind(note_id)
        .execute(pool)
        .await;
    }

    emit_live_patch(
        Some(pool),
        &state.live_bus,
        "authorized",
        "adr",
        row_id.to_string(),
        if body.id.is_some() { "update" } else { "insert" },
        vec!["title".to_string(), "status".to_string(), "rawMarkdown".to_string()],
        serde_json::json!({ "id": row_id, "relPath": clean_path, "title": clean_title, "status": body.status, "locale": target_locale }),
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true, "id": row_id, "relPath": clean_path, "locale": target_locale })))
}

#[derive(Deserialize)]
pub struct ExportAdrQuery {
    pub raw: Option<u8>,
}

pub async fn api_cms_export_adr(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    AxumPath(id): AxumPath<i32>,
    Query(query): Query<ExportAdrQuery>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.authorized {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Docs access denied." })),
        ));
    }
    let Some(pool_handle) = state.reader_db().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;

    let row = sqlx::query(
        r#"
        SELECT id, title, slug, rel_path, status, context_problem, decision_drivers,
               considered_options_json, decision_outcome, consequences_pros_cons,
               confirmation_criteria, decision_makers, consulted, informed, raw_markdown,
               willow_namespace, willow_subspace, willow_path, willow_timestamp_us
        FROM adr_records
        WHERE id = $1
        LIMIT 1
        "#,
    )
    .bind(id)
    .fetch_optional(pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    let Some(r) = row else {
        return Err((
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "ADR record not found." })),
        ));
    };

    let dep_rows = sqlx::query(
        r#"
        SELECT d.tool_key, tc.name AS tool_name, tc.installed_version, tc.latest_version,
               d.required_constraint, d.blocking_capability, d.is_satisfied
        FROM adr_tooling_dependencies d
        JOIN tooling_catalog tc ON tc.tool_key = d.tool_key
        WHERE d.adr_id = $1
        ORDER BY d.tool_key ASC
        "#,
    )
    .bind(id)
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let deps: Vec<AdrToolDependencyView> = dep_rows
        .into_iter()
        .map(|dr| AdrToolDependencyView {
            tool_key: dr.try_get("tool_key").unwrap_or_default(),
            tool_name: dr.try_get("tool_name").unwrap_or_default(),
            installed_version: dr.try_get("installed_version").unwrap_or_default(),
            latest_version: dr.try_get("latest_version").unwrap_or_default(),
            required_constraint: dr.try_get("required_constraint").unwrap_or_default(),
            blocking_capability: dr.try_get("blocking_capability").unwrap_or_default(),
            is_satisfied: dr.try_get("is_satisfied").unwrap_or(false),
        })
        .collect();

    let title: String = r.try_get("title").unwrap_or_default();
    let slug: String = r.try_get("slug").unwrap_or_default();
    let rel_path: String = r.try_get("rel_path").unwrap_or_default();
    let status: String = r.try_get("status").unwrap_or_else(|_| "proposed".to_string());
    let raw_md: String = r.try_get("raw_markdown").unwrap_or_default();
    let ns: String = r
        .try_get("willow_namespace")
        .unwrap_or_else(|_| "exonovel".to_string());
    let sub_raw: String = r.try_get("willow_subspace").unwrap_or_default();
    let sub = if sub_raw.trim().is_empty() {
        "shared".to_string()
    } else {
        sub_raw
    };
    let wpath_raw: String = r.try_get("willow_path").unwrap_or_default();
    let wpath = if wpath_raw.trim().is_empty() {
        format!("/cms/{rel_path}")
    } else if wpath_raw.starts_with('/') {
        wpath_raw
    } else {
        format!("/{wpath_raw}")
    };
    let ts_us: i64 = r.try_get("willow_timestamp_us").unwrap_or(0);
    let entry_uri = format!("willow://{ns}/{sub}{wpath}@{ts_us}");

    let canonical_md = if raw_md.trim().is_empty() {
        let ctx_prob: String = r.try_get("context_problem").unwrap_or_default();
        let drivers: String = r.try_get("decision_drivers").unwrap_or_default();
        let opts: serde_json::Value = r
            .try_get("considered_options_json")
            .unwrap_or_else(|_| serde_json::json!([]));
        let outcome: String = r.try_get("decision_outcome").unwrap_or_default();
        let consequences: String = r.try_get("consequences_pros_cons").unwrap_or_default();
        let confirm: String = r.try_get("confirmation_criteria").unwrap_or_default();
        let makers: String = r.try_get("decision_makers").unwrap_or_default();
        let consulted: String = r.try_get("consulted").unwrap_or_default();
        let informed: String = r.try_get("informed").unwrap_or_default();
        serialize_adr_madr_markdown(
            &title,
            &status,
            &makers,
            &consulted,
            &informed,
            &ctx_prob,
            &drivers,
            &opts,
            &outcome,
            &consequences,
            &confirm,
            &ns,
            &sub,
            &wpath,
            ts_us,
            &deps,
        )
    } else if raw_md.starts_with("---\n") {
        raw_md
    } else {
        format!(
            "---\nstatus: {status}\nwillow-namespace: {ns}\nwillow-subspace: {sub}\nwillow-path: {wpath}\nwillow-timestamp-us: {ts_us}\n---\n\n{raw_md}"
        )
    };

    let filename = Path::new(&rel_path)
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| s.ends_with(".md"))
        .map(str::to_string)
        .unwrap_or_else(|| format!("{slug}.md"));

    if query.raw == Some(1) {
        let safe_disp: String = filename
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_' || *c == '.')
            .collect();
        let mut resp_headers = HeaderMap::new();
        if let Ok(v) = header::HeaderValue::from_str("text/markdown; charset=utf-8") {
            resp_headers.insert(header::CONTENT_TYPE, v);
        }
        if let Ok(v) =
            header::HeaderValue::from_str(&format!("attachment; filename=\"{safe_disp}\""))
        {
            resp_headers.insert(header::CONTENT_DISPOSITION, v);
        }
        return Ok((resp_headers, canonical_md).into_response());
    }

    Ok(Json(serde_json::json!({
        "id": id,
        "filename": filename,
        "markdown": canonical_md,
        "willow": {
            "namespace": ns,
            "subspace": sub,
            "path": wpath,
            "timestampUs": ts_us,
            "entryUri": entry_uri,
        }
    }))
    .into_response())
}

async fn list_admin_dids(pool: &PgPool) -> Vec<String> {
    let rows = sqlx::query(
        r#"
        SELECT DISTINCT ui.did_peer
        FROM user_identities ui
        LEFT JOIN system_admin_allowlist sa
          ON sa.did_peer = ui.did_peer OR (ui.email IS NOT NULL AND lower(sa.email) = lower(ui.email))
        WHERE ui.account_status = 'active'
          AND (
              sa.enabled = TRUE
              OR (sa.email IS NULL AND ui.account_role = 'admin')
          )
        "#,
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    rows.into_iter()
        .filter_map(|r| r.try_get::<String, _>("did_peer").ok())
        .filter(|d| !d.trim().is_empty())
        .collect()
}

async fn notify_admins_release_discovered(
    pool: &PgPool,
    bus: &LiveBus,
    tool_key: &str,
    package_name: &str,
    ecosystem: &str,
    prev_version: &str,
    new_version: &str,
) {
    let title = format!("New {ecosystem} release: {package_name} {new_version}");
    let body = format!(
        "{package_name} ({tool_key}) published {new_version} (previously {prev_version}). Review in Admin Services -> Tooling & Releases."
    );
    let action_url = "/?tab=docs";
    let meta = serde_json::json!({
        "toolKey": tool_key,
        "ecosystem": ecosystem,
        "fromVersion": prev_version,
        "toVersion": new_version,
    });
    for admin_did in list_admin_dids(pool).await {
        if let Ok(prefs) = get_or_init_preferences(pool, &admin_did).await {
            if !prefs.notify_maturity_releases {
                continue;
            }
            let send_email =
                prefs.email_enabled && prefs.notify_maturity_releases && prefs.email_digest_mode == "instant";
            let _ = dispatch_notification_full(
                pool,
                bus,
                &admin_did,
                "maturity_release",
                &title,
                &body,
                action_url,
                meta.clone(),
                Some(send_email),
            )
            .await;
        }
    }
}

pub async fn evaluate_maturity_unblocks(pool: &PgPool, bus: &LiveBus) -> (usize, usize) {
    let rows = sqlx::query(
        r#"
        SELECT d.adr_id, d.tool_key, d.required_constraint, d.is_satisfied,
               tc.installed_version, tc.latest_version
        FROM adr_tooling_dependencies d
        JOIN tooling_catalog tc ON tc.tool_key = d.tool_key
        "#,
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let mut satisfied_updates = 0_usize;
    for r in rows {
        let adr_id: i32 = r.try_get("adr_id").unwrap_or(0);
        let tool_key: String = r.try_get("tool_key").unwrap_or_default();
        let req_c: String = r.try_get("required_constraint").unwrap_or_default();
        let prev_sat: bool = r.try_get("is_satisfied").unwrap_or(false);
        let inst_v: String = r.try_get("installed_version").unwrap_or_default();
        let lat_v: String = r.try_get("latest_version").unwrap_or_default();

        if req_c.trim().is_empty() || (parse_semver(&inst_v).is_none() && parse_semver(&lat_v).is_none()) {
            continue;
        }

        let sat_now = semver_satisfies(&inst_v, &req_c) || semver_satisfies(&lat_v, &req_c);
        if sat_now != prev_sat {
            if sqlx::query(
                "UPDATE adr_tooling_dependencies SET is_satisfied = $3, updated_at = NOW() WHERE adr_id = $1 AND tool_key = $2",
            )
            .bind(adr_id)
            .bind(&tool_key)
            .bind(sat_now)
            .execute(pool)
            .await
            .is_ok()
            {
                satisfied_updates += 1;
            }
        }
    }

    let ready_adrs = sqlx::query(
        r#"
        SELECT a.id, a.title, a.rel_path
        FROM adr_records a
        WHERE a.status = 'on-hold'
          AND EXISTS (SELECT 1 FROM adr_tooling_dependencies d1 WHERE d1.adr_id = a.id)
          AND NOT EXISTS (SELECT 1 FROM adr_tooling_dependencies d2 WHERE d2.adr_id = a.id AND d2.is_satisfied = FALSE)
        "#,
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let mut unblocked_count = 0_usize;
    let admin_dids = if ready_adrs.is_empty() {
        Vec::new()
    } else {
        list_admin_dids(pool).await
    };

    for ar in ready_adrs {
        let adr_id: i32 = ar.try_get("id").unwrap_or(0);
        let title: String = ar.try_get("title").unwrap_or_default();
        let rel_path: String = ar.try_get("rel_path").unwrap_or_default();
        if sqlx::query(
            "UPDATE adr_records SET status = 'ready-to-build', updated_at = NOW() WHERE id = $1 AND status = 'on-hold'",
        )
        .bind(adr_id)
        .execute(pool)
        .await
        .is_ok_and(|res| res.rows_affected() > 0)
        {
            unblocked_count += 1;
            emit_live_patch(
                Some(pool),
                bus,
                "authorized",
                "adr",
                adr_id.to_string(),
                "update",
                vec!["status".to_string(), "dependencies".to_string()],
                serde_json::json!({ "id": adr_id, "relPath": rel_path, "title": title, "status": "ready-to-build" }),
            )
            .await;

            for admin_did in &admin_dids {
                if let Ok(prefs) = get_or_init_preferences(pool, admin_did).await {
                    if !prefs.notify_maturity_unblocked {
                        continue;
                    }
                    let send_email = prefs.email_enabled
                        && prefs.notify_maturity_unblocked
                        && prefs.email_digest_mode == "instant";
                    let _ = dispatch_notification_full(
                        pool,
                        bus,
                        admin_did,
                        "maturity_unblocked",
                        &format!("ADR Ready to Build: {title}"),
                        &format!(
                            "All linked tooling constraints for {rel_path} are now satisfied."
                        ),
                        &format!("/?tab=docs&doc={rel_path}"),
                        serde_json::json!({ "adrId": adr_id, "relPath": rel_path }),
                        Some(send_email),
                    )
                    .await;
                }
            }
        }
    }

    (satisfied_updates, unblocked_count)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkDependencyBody {
    pub adr_id: i32,
    pub tool_key: String,
    pub required_constraint: String,
    pub blocking_capability: String,
    pub is_satisfied: bool,
}

pub async fn api_cms_link_dependency(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<LinkDependencyBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.is_admin {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Admin access required." })),
        ));
    }
    let Some(pool_handle) = state.writer_db().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;

    sqlx::query(
        r#"
        INSERT INTO adr_tooling_dependencies (adr_id, tool_key, required_constraint, blocking_capability, is_satisfied)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (adr_id, tool_key) DO UPDATE
        SET required_constraint = EXCLUDED.required_constraint,
            blocking_capability = EXCLUDED.blocking_capability,
            is_satisfied = EXCLUDED.is_satisfied,
            updated_at = NOW()
        "#,
    )
    .bind(body.adr_id)
    .bind(body.tool_key.trim())
    .bind(body.required_constraint.trim())
    .bind(body.blocking_capability.trim())
    .bind(body.is_satisfied)
    .execute(pool)
    .await
    .map_err(|e| {
        (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    let (_, unblocked) = evaluate_maturity_unblocks(pool, &state.live_bus).await;

    emit_live_patch(
        Some(pool),
        &state.live_bus,
        "authorized",
        "adr",
        body.adr_id.to_string(),
        "update",
        vec!["dependencies".to_string()],
        serde_json::json!({ "adrId": body.adr_id, "toolKey": body.tool_key, "unblockedAdrs": unblocked }),
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true, "unblockedAdrs": unblocked })))
}

pub async fn api_cms_tooling_and_notes(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.authorized {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Docs access denied." })),
        ));
    }
    let Some(pool_handle) = state.reader_db().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;

    let t_rows = sqlx::query(
        r#"
        SELECT tool_key, name, ecosystem, package_name, repo_url, installed_version, latest_version,
               release_notes_url, purpose,
               to_char(last_checked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_checked_at
        FROM tooling_catalog
        ORDER BY name ASC
        "#,
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let tools: Vec<ToolCatalogItem> = t_rows
        .into_iter()
        .map(|r| ToolCatalogItem {
            tool_key: r.try_get("tool_key").unwrap_or_default(),
            name: r.try_get("name").unwrap_or_default(),
            ecosystem: r.try_get("ecosystem").unwrap_or_default(),
            package_name: r.try_get("package_name").unwrap_or_default(),
            repo_url: r.try_get("repo_url").unwrap_or_default(),
            installed_version: r.try_get("installed_version").unwrap_or_default(),
            latest_version: r.try_get("latest_version").unwrap_or_default(),
            release_notes_url: r.try_get("release_notes_url").unwrap_or_default(),
            purpose: r.try_get("purpose").unwrap_or_default(),
            last_checked_at: r.try_get("last_checked_at").unwrap_or_default(),
        })
        .collect();

    let n_rows = sqlx::query(
        r#"
        SELECT n.id, n.adr_id, a.title AS adr_title, n.tool_key, n.target_version, n.note_kind,
               n.title, n.rationale, n.proposed_feature_changes, n.provider_used, n.model_used, n.status,
               to_char(n.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
        FROM maturity_proposal_notes n
        LEFT JOIN adr_records a ON a.id = n.adr_id
        ORDER BY n.created_at DESC
        LIMIT 80
        "#,
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let notes: Vec<MaturityNoteItem> = n_rows
        .into_iter()
        .map(|r| MaturityNoteItem {
            id: r.try_get("id").unwrap_or(0),
            adr_id: r.try_get("adr_id").unwrap_or(None),
            adr_title: r.try_get("adr_title").unwrap_or(None),
            tool_key: r.try_get("tool_key").unwrap_or_default(),
            target_version: r.try_get("target_version").unwrap_or_default(),
            note_kind: r.try_get("note_kind").unwrap_or_default(),
            title: r.try_get("title").unwrap_or_default(),
            rationale: r.try_get("rationale").unwrap_or_default(),
            proposed_feature_changes: r.try_get("proposed_feature_changes").unwrap_or_default(),
            provider_used: r.try_get("provider_used").unwrap_or_default(),
            model_used: r.try_get("model_used").unwrap_or_default(),
            status: r.try_get("status").unwrap_or_default(),
            created_at: r.try_get("created_at").unwrap_or_default(),
        })
        .collect();

    let m_rows = sqlx::query(
        r#"
        SELECT provider, model_id, display_name, is_free, supports_tools, is_active,
               to_char(cooldown_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS cooldown_until,
               to_char(deprecated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS deprecated_at,
               to_char(last_verified_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_verified_at
        FROM provider_models
        ORDER BY provider ASC, model_id ASC
        "#,
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let mut models: Vec<ProviderModelInfo> = Vec::new();
    if resolve_opencode_bin().is_some() {
        models.push(ProviderModelInfo {
            provider: "local_cli".to_string(),
            model_id: "headless-cli".to_string(),
            display_name: "Local CLI Inference Runtime".to_string(),
            is_free: true,
            supports_tools: true,
            is_active: true,
            key_configured: true,
            cooldown_until: None,
            deprecated_at: None,
            last_verified_at: "Runtime Ready".to_string(),
        });
    }

    for r in m_rows {
        let provider: String = r.try_get("provider").unwrap_or_default();
        let model_id: String = r.try_get("model_id").unwrap_or_default();
        if model_id.starts_with("gemini-2.5")
            || model_id.contains("qwen2.5")
            || model_id.contains("distill-qwen-32b")
        {
            continue;
        }
        let key_configured = match provider.as_str() {
            "google_ai_studio" => env_non_empty("GEMINI_API_KEY"),
            "nvidia_nim" => nvidia_nim_key().is_some(),
            "openrouter" => env_non_empty("OPENROUTER_API_KEY"),
            "groq" => env_non_empty("GROQ_API_KEY"),
            "cerebras" => env_non_empty("CEREBRAS_API_KEY"),
            "mistral" => env_non_empty("MISTRAL_API_KEY"),
            _ => false,
        };
        if !key_configured {
            continue;
        }
        models.push(ProviderModelInfo {
            provider,
            model_id,
            display_name: r.try_get("display_name").unwrap_or_default(),
            is_free: r.try_get("is_free").unwrap_or(true),
            supports_tools: r.try_get("supports_tools").unwrap_or(true),
            is_active: r.try_get("is_active").unwrap_or(true),
            key_configured,
            cooldown_until: r.try_get("cooldown_until").unwrap_or(None),
            deprecated_at: r.try_get("deprecated_at").unwrap_or(None),
            last_verified_at: r.try_get("last_verified_at").unwrap_or_default(),
        });
    }

    let audit_rows = sqlx::query(
        r#"
        SELECT id, approved_by_did, approved_by_email, action_kind, ecosystem,
               tool_key, from_version, to_version, target_ref,
               github_run_id, github_html_url, status, error_detail,
               to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
        FROM admin_upgrade_audits
        ORDER BY created_at DESC, id DESC
        LIMIT 40
        "#,
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let upgrade_audits: Vec<UpgradeAuditItem> = audit_rows
        .into_iter()
        .map(|r| UpgradeAuditItem {
            id: r.try_get("id").unwrap_or(0),
            approved_by_did: r.try_get("approved_by_did").unwrap_or_default(),
            approved_by_email: r.try_get("approved_by_email").unwrap_or_default(),
            action_kind: r.try_get("action_kind").unwrap_or_default(),
            ecosystem: r.try_get("ecosystem").unwrap_or_default(),
            tool_key: r.try_get("tool_key").unwrap_or_default(),
            from_version: r.try_get("from_version").unwrap_or_default(),
            to_version: r.try_get("to_version").unwrap_or_default(),
            target_ref: r.try_get("target_ref").unwrap_or_default(),
            github_run_id: r.try_get("github_run_id").unwrap_or(None),
            github_html_url: r.try_get("github_html_url").unwrap_or_default(),
            status: r.try_get("status").unwrap_or_default(),
            error_detail: r.try_get("error_detail").unwrap_or_default(),
            created_at: r.try_get("created_at").unwrap_or_default(),
        })
        .collect();

    let github_token = github_api_token();
    let github_actions_configured = github_token.is_some();
    let github_repo = resolve_github_repo();
    let (dependabot_prs, dependabot_branches, dependabot_status_note) = if user.is_admin {
        fetch_dependabot_state(&github_repo, github_token.as_deref()).await
    } else {
        (Vec::new(), Vec::new(), None)
    };

    Ok(Json(serde_json::json!({
        "tools": tools,
        "notes": notes,
        "providerModels": models,
        "dependabotPrs": dependabot_prs,
        "dependabotBranches": dependabot_branches,
        "upgradeAudits": upgrade_audits,
        "githubActionsConfigured": github_actions_configured,
        "githubRepo": github_repo,
        "dependabotStatusNote": dependabot_status_note,
    })))
}

fn first_env(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

fn env_non_empty(name: &str) -> bool {
    first_env(name).is_some()
}

fn nvidia_nim_key() -> Option<String> {
    first_env("NVIDIA_NIM_API_KEY").or_else(|| first_env("NVIDIA_API_KEY"))
}

fn resolve_opencode_bin() -> Option<std::path::PathBuf> {
    if let Some(explicit) = first_env("OPENCODE_BIN") {
        let p = std::path::PathBuf::from(explicit);
        if p.is_file() {
            return Some(p);
        }
    }
    let mut candidates = vec![
        std::path::PathBuf::from("/root/.opencode/bin/opencode"),
        std::path::PathBuf::from("/root/.local/bin/opencode"),
        std::path::PathBuf::from("/usr/local/bin/opencode"),
        std::path::PathBuf::from("/usr/bin/opencode"),
    ];
    if let Some(home) = first_env("HOME") {
        candidates.push(std::path::PathBuf::from(format!("{home}/.opencode/bin/opencode")));
        candidates.push(std::path::PathBuf::from(format!("{home}/.local/bin/opencode")));
    }
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            candidates.push(dir.join("opencode"));
        }
    }
    candidates.into_iter().find(|p| p.is_file())
}

fn parse_opencode_jsonl_output(raw: &str) -> Option<String> {
    let mut parts = Vec::new();
    let mut non_json_lines = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
            let txt = val
                .get("part")
                .and_then(|p| p.get("text"))
                .and_then(|t| t.as_str())
                .or_else(|| val.get("text").and_then(|t| t.as_str()))
                .or_else(|| val.get("content").and_then(|t| t.as_str()))
                .or_else(|| {
                    val.get("message")
                        .and_then(|m| m.get("content"))
                        .and_then(|t| t.as_str())
                });
            if let Some(t) = txt.map(str::trim).filter(|t| !t.is_empty()) {
                parts.push(t.to_string());
            }
        } else {
            non_json_lines.push(trimmed.to_string());
        }
    }
    if !parts.is_empty() {
        return Some(parts.join("\n"));
    }
    if !non_json_lines.is_empty() {
        return Some(non_json_lines.join("\n"));
    }
    None
}

fn is_nim_chat_model(id: &str) -> bool {
    let low = id.to_lowercase();
    if low.contains("embed")
        || low.contains("rerank")
        || low.contains("guard")
        || low.contains("parse")
        || low.contains("translate")
        || low.contains("vila")
        || low.contains("neva")
        || low.contains("kosmos")
        || low.contains("clip")
        || low.contains("reward")
        || low.contains("tts")
        || low.contains("asr")
        || low.contains("qwen2.5")
        || low.contains("distill-qwen-32b")
    {
        return false;
    }
    low.contains("deepseek")
        || low.contains("llama")
        || low.contains("qwen")
        || low.contains("mistral")
        || low.contains("nemotron")
        || low.contains("gemma")
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddToolBody {
    pub tool_key: String,
    pub name: String,
    pub ecosystem: String,
    pub package_name: String,
    pub repo_url: Option<String>,
    pub installed_version: Option<String>,
    pub purpose: Option<String>,
}

pub async fn api_cms_upsert_tool(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<AddToolBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.is_admin {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Admin access required." })),
        ));
    }
    let Some(pool_handle) = state.writer_db().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;

    let clean_key = body.tool_key.trim().to_lowercase();
    if clean_key.is_empty() || body.package_name.trim().is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Tool key and package name are required." })),
        ));
    }

    sqlx::query(
        r#"
        INSERT INTO tooling_catalog (tool_key, name, ecosystem, package_name, repo_url, installed_version, latest_version, purpose)
        VALUES ($1, $2, $3, $4, $5, $6, $6, $7)
        ON CONFLICT (tool_key) DO UPDATE
        SET name = EXCLUDED.name,
            ecosystem = EXCLUDED.ecosystem,
            package_name = EXCLUDED.package_name,
            repo_url = EXCLUDED.repo_url,
            installed_version = EXCLUDED.installed_version,
            purpose = EXCLUDED.purpose,
            updated_at = NOW()
        "#,
    )
    .bind(&clean_key)
    .bind(body.name.trim())
    .bind(body.ecosystem.trim())
    .bind(body.package_name.trim())
    .bind(body.repo_url.as_deref().unwrap_or("").trim())
    .bind(body.installed_version.as_deref().unwrap_or("0.1.0").trim())
    .bind(body.purpose.as_deref().unwrap_or("").trim())
    .execute(pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    emit_live_patch(
        Some(pool),
        &state.live_bus,
        "authorized",
        "tooling",
        &clean_key,
        "update",
        vec!["toolKey".to_string()],
        serde_json::json!({ "toolKey": clean_key }),
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

fn github_api_token() -> Option<String> {
    first_env("GITHUB_TOKEN").or_else(|| first_env("GH_TOKEN"))
}

fn resolve_github_repo() -> String {
    if let Some(raw) = first_env("EXONOVEL_GITHUB_REPO") {
        let parts: Vec<&str> = raw.split('/').collect();
        let ok_part = |s: &str| {
            !s.is_empty()
                && !s.contains("..")
                && s.chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
        };
        if parts.len() == 2 && ok_part(parts[0]) && ok_part(parts[1]) {
            return raw;
        }
    }
    "exonomyapp/exonovel".to_string()
}

async fn fetch_dependabot_state(
    repo: &str,
    token_opt: Option<&str>,
) -> (Vec<DependabotPrItem>, Vec<DependabotBranchItem>, Option<String>) {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(4))
        .user_agent("ExoNovelAdminServices/1.0 (+https://exonovel.exosystems.net)")
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    let mut prs = Vec::new();
    let mut open_refs = std::collections::HashSet::new();
    let mut note_parts = Vec::new();

    let pulls_url = format!("https://api.github.com/repos/{repo}/pulls?state=open&per_page=30");
    let mut pulls_req = client
        .get(&pulls_url)
        .header("Accept", "application/vnd.github+json");
    if let Some(tok) = token_opt {
        pulls_req = pulls_req.bearer_auth(tok);
    }
    match pulls_req.send().await {
        Ok(resp) if resp.status().is_success() => {
            if let Ok(arr) = resp.json::<Vec<serde_json::Value>>().await {
                for pr in arr {
                    let login = pr
                        .pointer("/user/login")
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    let head_ref = pr
                        .pointer("/head/ref")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    if login == "dependabot[bot]" || head_ref.starts_with("dependabot/") {
                        if !head_ref.is_empty() {
                            open_refs.insert(head_ref.clone());
                        }
                        prs.push(DependabotPrItem {
                            number: pr.get("number").and_then(|v| v.as_u64()).unwrap_or(0),
                            title: pr
                                .get("title")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string(),
                            html_url: pr
                                .get("html_url")
                                .and_then(|v| v.as_str())
                                .filter(|u| u.starts_with("https://github.com/"))
                                .unwrap_or("")
                                .to_string(),
                            head_ref,
                            head_sha: pr
                                .pointer("/head/sha")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string(),
                            author_login: login.to_string(),
                            mergeable_state: pr
                                .get("draft")
                                .and_then(|v| v.as_bool())
                                .map(|d| if d { "draft" } else { "open" })
                                .unwrap_or("open")
                                .to_string(),
                            updated_at: pr
                                .get("updated_at")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string(),
                        });
                    }
                }
            }
        }
        Ok(resp) => {
            note_parts.push(format!("GitHub PRs API HTTP {}", resp.status().as_u16()));
        }
        Err(e) => {
            note_parts.push(format!("GitHub PRs API unreachable: {e}"));
        }
    }

    let mut branches = Vec::new();
    let refs_url = format!("https://api.github.com/repos/{repo}/git/matching-refs/heads/dependabot/");
    let mut refs_req = client
        .get(&refs_url)
        .header("Accept", "application/vnd.github+json");
    if let Some(tok) = token_opt {
        refs_req = refs_req.bearer_auth(tok);
    }
    match refs_req.send().await {
        Ok(resp) if resp.status().is_success() => {
            if let Ok(arr) = resp.json::<Vec<serde_json::Value>>().await {
                for item in arr {
                    let full_ref = item.get("ref").and_then(|v| v.as_str()).unwrap_or("");
                    let branch = full_ref.trim_start_matches("refs/heads/").to_string();
                    if branch.starts_with("dependabot/") {
                        let sha = item
                            .pointer("/object/sha")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let has_open_pr = open_refs.contains(&branch);
                        branches.push(DependabotBranchItem {
                            branch,
                            sha,
                            has_open_pr,
                        });
                    }
                }
            }
        }
        Ok(resp) => {
            note_parts.push(format!("GitHub refs API HTTP {}", resp.status().as_u16()));
        }
        Err(e) => {
            note_parts.push(format!("GitHub refs API unreachable: {e}"));
        }
    }

    let status_note = if note_parts.is_empty() {
        None
    } else {
        Some(note_parts.join(" · "))
    };
    (prs, branches, status_note)
}

/// Deterministic scan across crates.io, npm, PyPI, GitHub CLI releases, and GitHub Actions for tooling_catalog
pub async fn api_cms_run_deterministic_scan(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.is_admin {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Admin access required." })),
        ));
    }
    let Some(pool_handle) = state.writer_db().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;

    let gh_token = github_api_token();
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .user_agent("ExoNovelMaturityScanner/1.0 (+https://exonovel.exosystems.net)")
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    let tools = sqlx::query(
        "SELECT tool_key, ecosystem, package_name, latest_version FROM tooling_catalog WHERE ecosystem IN ('crates.io', 'npm', 'pypi', 'github', 'github-actions')",
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let mut updated_count = 0_usize;
    let mut new_notes = 0_usize;

    let valid_simple = |s: &str| {
        !s.is_empty()
            && !s.contains("..")
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
    };
    let valid_pair = |s: &str| {
        let parts: Vec<&str> = s.split('/').collect();
        parts.len() == 2 && valid_simple(parts[0]) && valid_simple(parts[1])
    };
    let valid_npm = |s: &str| {
        if let Some(rest) = s.strip_prefix('@') {
            valid_pair(rest)
        } else {
            valid_simple(s)
        }
    };

    for row in tools {
        let tool_key: String = row.try_get("tool_key").unwrap_or_default();
        let ecosystem: String = row.try_get("ecosystem").unwrap_or_default();
        let pkg: String = row.try_get("package_name").unwrap_or_default();
        let prev_latest: String = row.try_get("latest_version").unwrap_or_default();

        let (latest_ver, release_url, summary_note): (Option<String>, String, String) =
            match ecosystem.as_str() {
                "crates.io" => {
                    if !valid_simple(&pkg) {
                        continue;
                    }
                    let url = format!("https://crates.io/api/v1/crates/{pkg}");
                    let mut found: Option<String> = None;
                    if let Ok(resp) = client.get(&url).send().await {
                        if resp.status().is_success() {
                            if let Ok(json) = resp.json::<serde_json::Value>().await {
                                found = json
                                    .get("crate")
                                    .and_then(|c| {
                                        c.get("max_stable_version").or_else(|| c.get("max_version"))
                                    })
                                    .and_then(|v| v.as_str())
                                    .map(|v| v.trim().to_string());
                            }
                        }
                    }
                    let r_url = match &found {
                        Some(v) => format!("https://crates.io/crates/{pkg}/{v}"),
                        None => format!("https://crates.io/crates/{pkg}"),
                    };
                    (
                        found,
                        r_url,
                        "Verified via deterministic crates.io registry scan.".to_string(),
                    )
                }
                "npm" => {
                    if !valid_npm(&pkg) {
                        continue;
                    }
                    let url = format!("https://registry.npmjs.org/{pkg}/latest");
                    let mut found: Option<String> = None;
                    if let Ok(resp) = client.get(&url).send().await {
                        if resp.status().is_success() {
                            if let Ok(json) = resp.json::<serde_json::Value>().await {
                                found = json
                                    .get("version")
                                    .and_then(|v| v.as_str())
                                    .map(|v| v.trim().to_string());
                            }
                        }
                    }
                    (
                        found,
                        format!("https://www.npmjs.com/package/{pkg}"),
                        "Verified via deterministic npm registry scan.".to_string(),
                    )
                }
                "pypi" => {
                    if !valid_simple(&pkg) {
                        continue;
                    }
                    let url = format!("https://pypi.org/pypi/{pkg}/json");
                    let mut found: Option<String> = None;
                    if let Ok(resp) = client.get(&url).send().await {
                        if resp.status().is_success() {
                            if let Ok(json) = resp.json::<serde_json::Value>().await {
                                found = json
                                    .get("info")
                                    .and_then(|i| i.get("version"))
                                    .and_then(|v| v.as_str())
                                    .map(|v| v.trim().to_string());
                            }
                        }
                    }
                    (
                        found,
                        format!("https://pypi.org/project/{pkg}/"),
                        "Verified via deterministic PyPI release scan.".to_string(),
                    )
                }
                "github" | "github-actions" => {
                    if !valid_pair(&pkg) {
                        continue;
                    }
                    let url = format!("https://api.github.com/repos/{pkg}/releases/latest");
                    let mut found: Option<String> = None;
                    let mut html_url = format!("https://github.com/{pkg}/releases");
                    let mut checksum_note = String::new();
                    let mut req = client
                        .get(&url)
                        .header("Accept", "application/vnd.github+json");
                    if let Some(tok) = gh_token.as_deref() {
                        req = req.bearer_auth(tok);
                    }
                    if let Ok(resp) = req.send().await {
                        if resp.status().is_success() {
                            if let Ok(json) = resp.json::<serde_json::Value>().await {
                                found = json
                                    .get("tag_name")
                                    .and_then(|v| v.as_str())
                                    .map(|v| v.trim().trim_start_matches('v').to_string())
                                    .filter(|v| !v.is_empty());
                                if let Some(u) = json.get("html_url").and_then(|v| v.as_str()) {
                                    if u.starts_with("https://github.com/") {
                                        html_url = u.to_string();
                                    }
                                }
                                if let Some(assets) = json.get("assets").and_then(|a| a.as_array()) {
                                    for a in assets {
                                        let aname = a.get("name").and_then(|v| v.as_str()).unwrap_or("");
                                        let alow = aname.to_ascii_lowercase();
                                        if alow.contains("sha256") || alow.contains("checksums") {
                                            if let Some(dl) = a.get("browser_download_url").and_then(|v| v.as_str()) {
                                                checksum_note = format!(" Checksum manifest: {dl}");
                                                break;
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    (
                        found,
                        html_url,
                        format!("Verified via deterministic GitHub releases scan.{checksum_note}"),
                    )
                }
                _ => continue,
            };

        if let Some(max_ver) = latest_ver {
            let _ = sqlx::query(
                "UPDATE tooling_catalog SET latest_version = $2, release_notes_url = $3, last_checked_at = NOW(), updated_at = NOW() WHERE tool_key = $1",
            )
            .bind(&tool_key)
            .bind(&max_ver)
            .bind(&release_url)
            .execute(pool)
            .await;

            let _ = sqlx::query(
                r#"
                INSERT INTO tooling_versions (tool_key, version, release_url, summary)
                VALUES ($1, $2, $3, $4)
                ON CONFLICT (tool_key, version) DO NOTHING
                "#,
            )
            .bind(&tool_key)
            .bind(&max_ver)
            .bind(&release_url)
            .bind(&summary_note)
            .execute(pool)
            .await;

            updated_count += 1;

            if !prev_latest.is_empty() && prev_latest != max_ver {
                let _ = sqlx::query(
                    r#"
                    INSERT INTO maturity_proposal_notes (
                        tool_key, target_version, note_kind, title, rationale,
                        proposed_feature_changes, provider_used, status
                    )
                    VALUES ($1, $2, 'new-opportunity', $3, $4, $5, 'deterministic', 'open')
                    "#,
                )
                .bind(&tool_key)
                .bind(&max_ver)
                .bind(format!("{pkg} {max_ver} released (was {prev_latest})"))
                .bind(format!(
                    "Detected deterministically via {ecosystem} release API without AI inference cost."
                ))
                .bind(format!(
                    "Review release notes for {pkg} {max_ver} ({release_url}) and verify linked ADR constraints."
                ))
                .execute(pool)
                .await;
                new_notes += 1;

                notify_admins_release_discovered(
                    pool,
                    &state.live_bus,
                    &tool_key,
                    &pkg,
                    &ecosystem,
                    &prev_latest,
                    &max_ver,
                )
                .await;
            }
        }
    }

    let (_, unblocked_adrs) = evaluate_maturity_unblocks(pool, &state.live_bus).await;

    emit_live_patch(
        Some(pool),
        &state.live_bus,
        "authorized",
        "maturity_note",
        "scan",
        "insert",
        vec!["latestVersion".to_string()],
        serde_json::json!({
            "updatedTools": updated_count,
            "newNotes": new_notes,
            "unblockedAdrs": unblocked_adrs,
        }),
    )
    .await;

    Ok(Json(serde_json::json!({
        "ok": true,
        "updatedTools": updated_count,
        "newNotes": new_notes,
        "unblockedAdrs": unblocked_adrs,
    })))
}

/// Live /v1/models discovery across Google AI Studio, NVIDIA NIM, OpenRouter (:free), and Groq
/// Automatically marks missing models as deprecated_at = NOW() so OpenCode never gets stuck on removed models.
pub async fn api_cms_refresh_models(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.is_admin {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Admin access required." })),
        ));
    }
    let Some(pool_handle) = state.writer_db().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;

    let _ = sqlx::query(
        "DELETE FROM provider_models WHERE model_id LIKE 'gemini-2.5%' OR model_id LIKE '%qwen2.5%' OR model_id LIKE '%distill-qwen-32b%'",
    )
    .execute(pool)
    .await;

    for (prov_name, has_key) in [
        ("openrouter", env_non_empty("OPENROUTER_API_KEY")),
        ("groq", env_non_empty("GROQ_API_KEY")),
        ("google_ai_studio", env_non_empty("GEMINI_API_KEY")),
        ("nvidia_nim", nvidia_nim_key().is_some()),
    ] {
        if !has_key {
            let _ = sqlx::query("DELETE FROM provider_models WHERE provider = $1")
                .bind(prov_name)
                .execute(pool)
                .await;
        }
    }

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());
    let mut verified_total = 0_usize;

    // 1. NVIDIA NIM live models
    if let Some(key) = nvidia_nim_key() {
        if let Ok(resp) = client
            .get("https://integrate.api.nvidia.com/v1/models")
            .bearer_auth(&key)
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(json) = resp.json::<serde_json::Value>().await {
                    if let Some(arr) = json.get("data").and_then(|d| d.as_array()) {
                        let mut live_ids = Vec::new();
                        for item in arr.iter().filter(|it| {
                            it.get("id")
                                .and_then(|s| s.as_str())
                                .is_some_and(is_nim_chat_model)
                        }).take(24) {
                            if let Some(id) = item.get("id").and_then(|s| s.as_str()) {
                                live_ids.push(id.to_string());
                                let _ = sqlx::query(
                                    r#"
                                    INSERT INTO provider_models (provider, model_id, display_name, is_free, supports_tools, is_active, deprecated_at, last_verified_at)
                                    VALUES ('nvidia_nim', $1, $1, TRUE, TRUE, TRUE, NULL, NOW())
                                    ON CONFLICT (provider, model_id) DO UPDATE
                                    SET deprecated_at = NULL, is_active = TRUE, last_verified_at = NOW()
                                    "#,
                                )
                                .bind(id)
                                .execute(pool)
                                .await;
                                verified_total += 1;
                            }
                        }
                        if !live_ids.is_empty() {
                            let _ = sqlx::query(
                                "UPDATE provider_models SET is_active = FALSE, deprecated_at = NOW() WHERE provider = 'nvidia_nim' AND NOT (model_id = ANY($1))",
                            )
                            .bind(&live_ids)
                            .execute(pool)
                            .await;
                        }
                    }
                }
            }
        }
    }

    // 2. OpenRouter live :free models
    if let Some(key) = first_env("OPENROUTER_API_KEY") {
        if let Ok(resp) = client
            .get("https://openrouter.ai/api/v1/models")
            .bearer_auth(&key)
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(json) = resp.json::<serde_json::Value>().await {
                    if let Some(arr) = json.get("data").and_then(|d| d.as_array()) {
                        let mut live_ids = Vec::new();
                        for item in arr {
                            if let Some(id) = item.get("id").and_then(|s| s.as_str()) {
                                if id.ends_with(":free") {
                                    live_ids.push(id.to_string());
                                    let name = item
                                        .get("name")
                                        .and_then(|n| n.as_str())
                                        .unwrap_or(id);
                                    let _ = sqlx::query(
                                        r#"
                                        INSERT INTO provider_models (provider, model_id, display_name, is_free, supports_tools, is_active, deprecated_at, last_verified_at)
                                        VALUES ('openrouter', $1, $2, TRUE, TRUE, TRUE, NULL, NOW())
                                        ON CONFLICT (provider, model_id) DO UPDATE
                                        SET display_name = EXCLUDED.display_name, deprecated_at = NULL, is_active = TRUE, last_verified_at = NOW()
                                        "#,
                                    )
                                    .bind(id)
                                    .bind(name)
                                    .execute(pool)
                                    .await;
                                    verified_total += 1;
                                }
                            }
                        }
                        if !live_ids.is_empty() {
                            let _ = sqlx::query(
                                "UPDATE provider_models SET is_active = FALSE, deprecated_at = NOW() WHERE provider = 'openrouter' AND NOT (model_id = ANY($1))",
                            )
                            .bind(&live_ids)
                            .execute(pool)
                            .await;
                        }
                    }
                }
            }
        }
    }

    // 3. Google AI Studio live Gemini models (excluding retired 2.5 series)
    if let Some(key) = first_env("GEMINI_API_KEY") {
        let url = format!("https://generativelanguage.googleapis.com/v1beta/models?key={key}");
        if let Ok(resp) = client.get(&url).send().await {
            if resp.status().is_success() {
                if let Ok(json) = resp.json::<serde_json::Value>().await {
                    if let Some(arr) = json.get("models").and_then(|d| d.as_array()) {
                        for item in arr.iter().take(25) {
                            if let Some(raw_name) = item.get("name").and_then(|s| s.as_str()) {
                                let id = raw_name.trim_start_matches("models/");
                                if id.contains("gemini") && !id.starts_with("gemini-2.5") {
                                    let display = item
                                        .get("displayName")
                                        .and_then(|n| n.as_str())
                                        .unwrap_or(id);
                                    let _ = sqlx::query(
                                        r#"
                                        INSERT INTO provider_models (provider, model_id, display_name, is_free, supports_tools, is_active, deprecated_at, last_verified_at)
                                        VALUES ('google_ai_studio', $1, $2, TRUE, TRUE, TRUE, NULL, NOW())
                                        ON CONFLICT (provider, model_id) DO UPDATE
                                        SET display_name = EXCLUDED.display_name, deprecated_at = NULL, is_active = TRUE, last_verified_at = NOW()
                                        "#,
                                    )
                                    .bind(id)
                                    .bind(display)
                                    .execute(pool)
                                    .await;
                                    verified_total += 1;
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    emit_live_patch(
        Some(pool),
        &state.live_bus,
        "authorized",
        "tooling",
        "provider_models",
        "update",
        vec!["providerModels".to_string()],
        serde_json::json!({ "verified": verified_total }),
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true, "verified": verified_total })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateProposalBody {
    pub tool_key: String,
    pub adr_id: Option<i32>,
}

/// Cross-provider OpenAI-compatible + Gemini failover generator for new Maturity Proposal Notes.
/// Tries Google AI Studio -> NVIDIA NIM -> OpenRouter :free -> Groq in health order,
/// marking 404/410 deprecated models & 429 cooldown models automatically.
pub async fn api_cms_generate_proposal(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(body): Json<GenerateProposalBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.is_admin {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Admin access required." })),
        ));
    }
    let Some(pool_handle) = state.writer_db().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;

    let tool_row = sqlx::query(
        "SELECT name, installed_version, latest_version, purpose FROM tooling_catalog WHERE tool_key = $1 LIMIT 1",
    )
    .bind(body.tool_key.trim())
    .fetch_optional(pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;
    let Some(tr) = tool_row else {
        return Err((
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "Tool not found in catalog." })),
        ));
    };

    let tool_name: String = tr.try_get("name").unwrap_or_default();
    let inst_v: String = tr.try_get("installed_version").unwrap_or_default();
    let lat_v: String = tr.try_get("latest_version").unwrap_or_default();
    let purpose: String = tr.try_get("purpose").unwrap_or_default();

    let prompt = format!(
        "Tool: {tool_name} ({purpose}). Installed: {inst_v}. Latest: {lat_v}.\n\
         In 3 concise bullet points (plain text, no markdown tables), explain what ExoNovel features or architectural capabilities this upgrade unlocks and suggest one opportunistic product improvement aligned with sovereign local-first creative writing."
    );

    let candidates = sqlx::query(
        r#"
        SELECT provider, model_id
        FROM provider_models
        WHERE is_active = TRUE
          AND deprecated_at IS NULL
          AND (cooldown_until IS NULL OR cooldown_until < NOW())
        ORDER BY CASE provider
            WHEN 'google_ai_studio' THEN 0
            WHEN 'nvidia_nim' THEN 1
            WHEN 'openrouter' THEN 2
            ELSE 3 END, last_verified_at DESC
        "#,
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());
    let mut chosen_provider = String::new();
    let mut chosen_model = String::new();
    let mut generated_text: Option<String> = None;
    let mut diag_notes: Vec<String> = Vec::new();

    // 1. Try installed local CLI inference runtime if present on host
    if let Some(opencode_bin) = resolve_opencode_bin() {
        let mut cmd = tokio::process::Command::new(&opencode_bin);
        cmd.args(["run", "--standalone", "--auto", "--format", "json", &prompt]);
        match tokio::time::timeout(std::time::Duration::from_secs(40), cmd.output()).await {
            Ok(Ok(output)) if output.status.success() => {
                let raw_out = String::from_utf8_lossy(&output.stdout).trim().to_string();
                if let Some(parsed_txt) = parse_opencode_jsonl_output(&raw_out) {
                    chosen_provider = "local_cli".to_string();
                    chosen_model = "headless-cli".to_string();
                    generated_text = Some(parsed_txt);
                } else {
                    diag_notes.push("Local CLI runtime exited 0 but returned empty output.".to_string());
                }
            }
            Ok(Ok(output)) => {
                let code = output.status.code().unwrap_or(-1);
                let err_snippet: String = String::from_utf8_lossy(&output.stderr)
                    .trim()
                    .chars()
                    .take(180)
                    .collect();
                diag_notes.push(format!("Local CLI exit {code}: {err_snippet}"));
            }
            Ok(Err(e)) => {
                diag_notes.push(format!("Local CLI spawn error: {e}"));
            }
            Err(_) => {
                diag_notes.push("Local CLI timed out after 40s.".to_string());
            }
        }
    } else {
        diag_notes.push("Local CLI binary not found on host.".to_string());
    }

    // 2. Direct OpenAI-compatible & Gemini HTTP inference failover across provider_pool + env keys
    if generated_text.is_none() {
        let pool_inference_entries = list_provider_pool_secrets(pool, "inference", None).await;
        'cand_loop: for cand in candidates {
            let prov: String = cand.try_get("provider").unwrap_or_default();
            let mid: String = cand.try_get("model_id").unwrap_or_default();
            if mid.starts_with("gemini-2.5") || mid.contains("qwen2.5") || mid.contains("distill-qwen-32b") {
                continue;
            }

            let is_gemini = prov == "google_ai_studio";
            let default_endpoint = match prov.as_str() {
                "google_ai_studio" => Some(format!(
                    "https://generativelanguage.googleapis.com/v1beta/models/{mid}:generateContent"
                )),
                "nvidia_nim" => Some("https://integrate.api.nvidia.com/v1/chat/completions".to_string()),
                "openrouter" => Some("https://openrouter.ai/api/v1/chat/completions".to_string()),
                "groq" => Some("https://api.groq.com/openai/v1/chat/completions".to_string()),
                "cerebras" => Some("https://api.cerebras.ai/v1/chat/completions".to_string()),
                "mistral" => Some("https://api.mistral.ai/v1/chat/completions".to_string()),
                _ => None,
            };
            let Some(base_url) = default_endpoint else {
                continue;
            };

            let mut key_attempts: Vec<(Option<String>, String, String)> = pool_inference_entries
                .iter()
                .filter(|p| p.provider == prov)
                .map(|p| {
                    let url = p
                        .endpoint_url
                        .clone()
                        .filter(|u| !is_gemini && !u.trim().is_empty())
                        .unwrap_or_else(|| base_url.clone());
                    (Some(p.entry_id.clone()), p.secret.clone(), url)
                })
                .collect();

            if key_attempts.is_empty() {
                let env_key = match prov.as_str() {
                    "google_ai_studio" => first_env("GEMINI_API_KEY"),
                    "nvidia_nim" => nvidia_nim_key(),
                    "openrouter" => first_env("OPENROUTER_API_KEY"),
                    "groq" => first_env("GROQ_API_KEY"),
                    "cerebras" => first_env("CEREBRAS_API_KEY"),
                    "mistral" => first_env("MISTRAL_API_KEY"),
                    _ => None,
                };
                if let Some(k) = env_key {
                    key_attempts.push((None, k, base_url.clone()));
                }
            }

            if key_attempts.is_empty() {
                continue;
            }

            for (entry_id_opt, key, url) in key_attempts {
                let res = if is_gemini {
                    client
                        .post(&url)
                        .header("x-goog-api-key", key.trim())
                        .json(&serde_json::json!({
                            "contents": [{ "parts": [{ "text": &prompt }] }]
                        }))
                        .send()
                        .await
                } else {
                    client
                        .post(&url)
                        .bearer_auth(key.trim())
                        .json(&serde_json::json!({
                            "model": mid,
                            "messages": [{ "role": "user", "content": &prompt }],
                            "max_tokens": 350
                        }))
                        .send()
                        .await
                };

                match res {
                    Ok(resp) if resp.status().is_success() => {
                        if let Ok(json) = resp.json::<serde_json::Value>().await {
                            let txt = if is_gemini {
                                json.get("candidates")
                                    .and_then(|c| c.get(0))
                                    .and_then(|c| c.get("content"))
                                    .and_then(|c| c.get("parts"))
                                    .and_then(|p| p.get(0))
                                    .and_then(|p| p.get("text"))
                                    .and_then(|t| t.as_str())
                                    .map(str::to_string)
                            } else {
                                json.get("choices")
                                    .and_then(|c| c.get(0))
                                    .and_then(|c| c.get("message"))
                                    .and_then(|m| m.get("content"))
                                    .and_then(|t| t.as_str())
                                    .map(str::to_string)
                            };
                            if let Some(clean_txt) = txt.filter(|t| !t.trim().is_empty()) {
                                if let Some(eid) = entry_id_opt.as_deref() {
                                    mark_pool_entry_outcome(pool, eid, "ok", "Proposal generated").await;
                                }
                                chosen_provider = prov;
                                chosen_model = mid;
                                generated_text = Some(clean_txt);
                                break 'cand_loop;
                            }
                        }
                    }
                    Ok(resp) => {
                        let code = resp.status().as_u16();
                        diag_notes.push(format!("{prov} ({mid}) HTTP {code}"));
                        if let Some(eid) = entry_id_opt.as_deref() {
                            let outcome = if code == 429 {
                                "rate_limited"
                            } else if code == 402 {
                                "exhausted"
                            } else if code == 401 || code == 403 {
                                "offline"
                            } else {
                                "rate_limited"
                            };
                            mark_pool_entry_outcome(pool, eid, outcome, &format!("HTTP {code}")).await;
                        }
                        if code == 404 || code == 410 {
                            let _ = sqlx::query(
                                "UPDATE provider_models SET is_active = FALSE, deprecated_at = NOW() WHERE provider = $1 AND model_id = $2",
                            )
                            .bind(&prov)
                            .bind(&mid)
                            .execute(pool)
                            .await;
                            continue 'cand_loop;
                        } else if code == 429 {
                            let _ = sqlx::query(
                                "UPDATE provider_models SET cooldown_until = NOW() + INTERVAL '5 minutes' WHERE provider = $1 AND model_id = $2",
                            )
                            .bind(&prov)
                            .bind(&mid)
                            .execute(pool)
                            .await;
                        }
                    }
                    Err(e) => {
                        diag_notes.push(format!("{prov} ({mid}) request error: {e}"));
                        if let Some(eid) = entry_id_opt.as_deref() {
                            mark_pool_entry_outcome(pool, eid, "offline", &e.to_string()).await;
                        }
                    }
                }
            }
        }
    }

    // 3. Direct NVIDIA NIM fallback when NVIDIA_NIM_API_KEY or NVIDIA_API_KEY is present
    if generated_text.is_none() {
        if let Some(nim_key) = nvidia_nim_key() {
            for nim_model in [
                "nvidia/nemotron-3.5-lightning-30b-a3b",
                "deepseek-ai/deepseek-r1",
                "meta/llama-3.3-70b-instruct",
            ] {
                match client
                    .post("https://integrate.api.nvidia.com/v1/chat/completions")
                    .bearer_auth(&nim_key)
                    .json(&serde_json::json!({
                        "model": nim_model,
                        "messages": [{ "role": "user", "content": &prompt }],
                        "max_tokens": 350
                    }))
                    .send()
                    .await
                {
                    Ok(resp) if resp.status().is_success() => {
                        if let Ok(json) = resp.json::<serde_json::Value>().await {
                            if let Some(txt) = json
                                .get("choices")
                                .and_then(|c| c.get(0))
                                .and_then(|c| c.get("message"))
                                .and_then(|m| m.get("content"))
                                .and_then(|t| t.as_str())
                                .map(str::to_string)
                                .filter(|t| !t.trim().is_empty())
                            {
                                chosen_provider = "nvidia_nim".to_string();
                                chosen_model = nim_model.to_string();
                                generated_text = Some(txt);
                                break;
                            }
                        }
                    }
                    Ok(resp) => {
                        diag_notes.push(format!("remote fallback ({nim_model}) HTTP {}", resp.status().as_u16()));
                    }
                    Err(e) => {
                        diag_notes.push(format!("remote fallback ({nim_model}) error: {e}"));
                    }
                }
            }
        } else {
            diag_notes.push("Remote inference fallback key is not configured.".to_string());
        }
    }

    let diag_summary = diag_notes.join(" | ");
    let proposal_body = generated_text.unwrap_or_else(|| {
        chosen_provider = "deterministic".to_string();
        chosen_model = "none-configured".to_string();
        format!(
            "No active inference runtime answered ({diag_summary}). Deterministic summary: audit {tool_name} changelog between {inst_v} and {lat_v}, verify tests on an upgrade branch, and review linked ADRs."
        )
    });
    let rationale_text = if diag_summary.is_empty() || chosen_provider == "local_cli" {
        format!("Generated via {chosen_provider} ({chosen_model}).")
    } else {
        format!("Generated via {chosen_provider} ({chosen_model}). Diagnostics: {diag_summary}")
    };

    let note_id: i32 = sqlx::query_scalar(
        r#"
        INSERT INTO maturity_proposal_notes (
            adr_id, tool_key, target_version, note_kind, title, rationale,
            proposed_feature_changes, provider_used, model_used, status
        )
        VALUES ($1, $2, $3, 'new-opportunity', $4, $5, $6, $7, $8, 'open')
        RETURNING id
        "#,
    )
    .bind(body.adr_id)
    .bind(body.tool_key.trim())
    .bind(&lat_v)
    .bind(format!("{tool_name} {lat_v}: Feature Opportunity Proposal"))
    .bind(&rationale_text)
    .bind(&proposal_body)
    .bind(&chosen_provider)
    .bind(&chosen_model)
    .fetch_one(pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    emit_live_patch(
        Some(pool),
        &state.live_bus,
        "authorized",
        "maturity_note",
        note_id.to_string(),
        "insert",
        vec!["title".to_string(), "providerUsed".to_string()],
        serde_json::json!({ "id": note_id, "provider": chosen_provider, "model": chosen_model }),
    )
    .await;

    Ok(Json(serde_json::json!({
        "ok": true,
        "noteId": note_id,
        "provider": chosen_provider,
        "model": chosen_model,
        "diagnostics": diag_notes,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateNoteStatusBody {
    pub status: String,
}

pub async fn api_cms_update_note_status(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    AxumPath(id): AxumPath<i32>,
    Json(body): Json<UpdateNoteStatusBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.is_admin {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Admin access required." })),
        ));
    }
    if !["open", "accepted", "dismissed"].contains(&body.status.as_str()) {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Status must be open, accepted, or dismissed." })),
        ));
    }
    let Some(pool_handle) = state.writer_db().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;

    let _ = sqlx::query("UPDATE maturity_proposal_notes SET status = $2 WHERE id = $1")
        .bind(id)
        .bind(&body.status)
        .execute(pool)
        .await;

    emit_live_patch(
        Some(pool),
        &state.live_bus,
        "authorized",
        "maturity_note",
        id.to_string(),
        "update",
        vec!["status".to_string()],
        serde_json::json!({ "id": id, "status": body.status }),
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn api_cms_list_tasks(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.authorized {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Docs access denied." })),
        ));
    }
    let Some(pool_handle) = state.reader_db().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;

    let rows = sqlx::query(
        r#"
        SELECT task_key, category, owner_actor, title, step_by_step, copy_snippet,
               is_done, completed_by,
               to_char(completed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS completed_at,
               sort_order
        FROM owner_external_tasks
        ORDER BY is_done ASC, sort_order ASC, task_key ASC
        "#,
    )
    .fetch_all(pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    let tasks: Vec<OwnerExternalTask> = rows
        .into_iter()
        .map(|r| OwnerExternalTask {
            task_key: r.try_get("task_key").unwrap_or_default(),
            category: r.try_get("category").unwrap_or_default(),
            owner_actor: r.try_get("owner_actor").unwrap_or_default(),
            title: r.try_get("title").unwrap_or_default(),
            step_by_step: r.try_get("step_by_step").unwrap_or_default(),
            copy_snippet: r.try_get("copy_snippet").unwrap_or_default(),
            is_done: r.try_get("is_done").unwrap_or(false),
            completed_by: r.try_get("completed_by").unwrap_or_default(),
            completed_at: r.try_get("completed_at").ok(),
            sort_order: r.try_get("sort_order").unwrap_or(100),
        })
        .collect();

    Ok(Json(serde_json::json!({ "tasks": tasks })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToggleTaskBody {
    pub is_done: bool,
}

pub async fn api_cms_toggle_task(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    AxumPath(task_key): AxumPath<String>,
    Json(body): Json<ToggleTaskBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !user.is_admin {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Admin access required to update tasks." })),
        ));
    }
    let Some(pool_handle) = state.writer_db().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;

    let who = user
        .email
        .clone()
        .or(user.did_peer.clone())
        .unwrap_or_else(|| "admin".to_string());

    let res = sqlx::query(
        r#"
        UPDATE owner_external_tasks
        SET is_done = $2,
            completed_by = CASE WHEN $2 THEN $3 ELSE '' END,
            completed_at = CASE WHEN $2 THEN NOW() ELSE NULL END,
            updated_at = NOW()
        WHERE task_key = $1
        "#,
    )
    .bind(task_key.trim())
    .bind(body.is_done)
    .bind(&who)
    .execute(pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    if res.rows_affected() == 0 {
        return Err((
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "Task not found." })),
        ));
    }

    emit_live_patch(
        Some(pool),
        &state.live_bus,
        "authorized",
        "task",
        task_key.trim().to_string(),
        "update",
        vec!["isDone".to_string()],
        serde_json::json!({ "taskKey": task_key.trim(), "isDone": body.is_done }),
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true, "isDone": body.is_done })))
}

fn is_safe_version_token(s: &str) -> bool {
    let t = s.trim();
    !t.is_empty()
        && t.len() <= 64
        && t.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' || c == '+')
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApproveUpgradeBody {
    pub tool_key: String,
    pub target_version: Option<String>,
    pub proposal_id: Option<i32>,
}

pub async fn api_cms_approve_upgrade(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    headers: HeaderMap,
    Json(body): Json<ApproveUpgradeBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !verify_same_origin(&headers) {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Cross-origin request rejected." })),
        ));
    }
    if !user.is_admin {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Admin privileges required." })),
        ));
    }
    let Some(admin_did) = user
        .did_peer
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
    else {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Active did:peer session required." })),
        ));
    };
    let Some(pool_handle) = state.writer_db().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;
    let Some(gh_token) = github_api_token() else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({
                "error": "GITHUB_TOKEN is not configured on the server; workflow dispatch requires GitHub Actions write permissions."
            })),
        ));
    };

    let clean_key = body.tool_key.trim().to_lowercase();
    let tool_row = sqlx::query(
        "SELECT ecosystem, installed_version, latest_version FROM tooling_catalog WHERE tool_key = $1 LIMIT 1",
    )
    .bind(&clean_key)
    .fetch_optional(pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    let Some(tr) = tool_row else {
        return Err((
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "Allowlisted tool key not found in catalog." })),
        ));
    };

    let ecosystem: String = tr.try_get("ecosystem").unwrap_or_default();
    if !matches!(
        ecosystem.as_str(),
        "crates.io" | "pypi" | "github" | "npm" | "github-actions"
    ) {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Unsupported tooling ecosystem for workflow dispatch." })),
        ));
    }

    let from_version: String = tr.try_get("installed_version").unwrap_or_default();
    let default_target: String = tr.try_get("latest_version").unwrap_or_default();
    let to_version = body
        .target_version
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(default_target.as_str())
        .to_string();
    if !is_safe_version_token(&to_version) {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Target version contains invalid characters." })),
        ));
    }

    let repo = resolve_github_repo();
    let dispatch_url =
        format!("https://api.github.com/repos/{repo}/actions/workflows/deploy.yml/dispatches");
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .user_agent("ExoNovelAdminServices/1.0 (+https://exonovel.exosystems.net)")
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    let dispatch_payload = serde_json::json!({
        "ref": "main",
        "inputs": {
            "upgrade_ecosystem": ecosystem,
            "upgrade_tool_key": clean_key,
            "upgrade_target_version": to_version,
            "requested_by_did": admin_did,
        }
    });

    let mut run_id: Option<i64> = None;
    let mut html_url = format!("https://github.com/{repo}/actions/workflows/deploy.yml");
    let mut audit_status = "dispatched".to_string();
    let mut error_detail = String::new();

    match client
        .post(&dispatch_url)
        .bearer_auth(&gh_token)
        .header("Accept", "application/vnd.github+json")
        .json(&dispatch_payload)
        .send()
        .await
    {
        Ok(resp) if resp.status().is_success() => {
            if let Ok(text) = resp.text().await {
                if !text.trim().is_empty() {
                    if let Ok(val) = serde_json::from_str::<serde_json::Value>(&text) {
                        run_id = val.get("workflow_run_id").and_then(|v| v.as_i64());
                        if let Some(u) = val
                            .get("html_url")
                            .and_then(|v| v.as_str())
                            .filter(|u| u.starts_with("https://github.com/"))
                        {
                            html_url = u.to_string();
                        }
                    }
                }
            }
        }
        Ok(resp) => {
            let code = resp.status().as_u16();
            let err_txt = resp.text().await.unwrap_or_default();
            audit_status = "failed".to_string();
            error_detail = format!(
                "GitHub workflow dispatch HTTP {code}: {}",
                err_txt.chars().take(240).collect::<String>()
            );
        }
        Err(e) => {
            audit_status = "failed".to_string();
            error_detail = format!("GitHub API request error: {e}");
        }
    }

    let admin_email = user.email.clone().unwrap_or_default();
    let audit_id: i32 = sqlx::query_scalar(
        r#"
        INSERT INTO admin_upgrade_audits (
            approved_by_did, approved_by_email, action_kind, ecosystem,
            tool_key, from_version, to_version, target_ref,
            github_run_id, github_html_url, status, error_detail
        )
        VALUES ($1, $2, 'workflow_dispatch', $3, $4, $5, $6, 'main', $7, $8, $9, $10)
        RETURNING id
        "#,
    )
    .bind(&admin_did)
    .bind(&admin_email)
    .bind(&ecosystem)
    .bind(&clean_key)
    .bind(&from_version)
    .bind(&to_version)
    .bind(run_id)
    .bind(&html_url)
    .bind(&audit_status)
    .bind(&error_detail)
    .fetch_one(pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    if audit_status == "failed" {
        return Err((
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({
                "error": error_detail,
                "auditId": audit_id,
            })),
        ));
    }

    if let Some(pid) = body.proposal_id {
        let _ = sqlx::query("UPDATE maturity_proposal_notes SET status = 'accepted' WHERE id = $1")
            .bind(pid)
            .execute(pool)
            .await;
    }

    emit_live_patch(
        Some(pool),
        &state.live_bus,
        "authorized",
        "tooling",
        &clean_key,
        "update",
        vec!["upgradeAudits".to_string()],
        serde_json::json!({ "toolKey": clean_key, "auditId": audit_id, "runId": run_id, "htmlUrl": html_url }),
    )
    .await;

    Ok(Json(serde_json::json!({
        "ok": true,
        "auditId": audit_id,
        "runId": run_id,
        "htmlUrl": html_url,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DependabotActionBody {
    pub action: String,
    pub pr_number: Option<u64>,
    pub head_sha: Option<String>,
    pub branch: Option<String>,
}

pub async fn api_cms_dependabot_action(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    headers: HeaderMap,
    Json(body): Json<DependabotActionBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !verify_same_origin(&headers) {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Cross-origin request rejected." })),
        ));
    }
    if !user.is_admin {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Admin privileges required." })),
        ));
    }
    let Some(admin_did) = user
        .did_peer
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
    else {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Active did:peer session required." })),
        ));
    };
    let Some(pool_handle) = state.writer_db().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;
    let Some(gh_token) = github_api_token() else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({
                "error": "GITHUB_TOKEN is not configured on the server; Dependabot actions require GitHub write permissions."
            })),
        ));
    };

    let repo = resolve_github_repo();
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .user_agent("ExoNovelAdminServices/1.0 (+https://exonovel.exosystems.net)")
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    let mut run_id: Option<i64> = None;
    let mut html_url = format!("https://github.com/{repo}/pulls");
    let mut tool_key_log = String::new();
    let mut to_ver_log = String::new();
    let mut target_ref_log = "main".to_string();

    let res = match body.action.as_str() {
        "merge_pr" => {
            let Some(pr_num) = body.pr_number.filter(|n| *n > 0) else {
                return Err((
                    StatusCode::BAD_REQUEST,
                    Json(serde_json::json!({ "error": "Valid pull request number required." })),
                ));
            };
            let head_sha = body.head_sha.as_deref().unwrap_or("").trim();
            if head_sha.len() < 7
                || head_sha.len() > 64
                || !head_sha.chars().all(|c| c.is_ascii_hexdigit())
            {
                return Err((
                    StatusCode::BAD_REQUEST,
                    Json(serde_json::json!({ "error": "Valid PR head SHA required." })),
                ));
            }
            tool_key_log = format!("dependabot-pr-{pr_num}");
            to_ver_log = head_sha.chars().take(8).collect();
            html_url = format!("https://github.com/{repo}/pull/{pr_num}");
            let merge_url = format!("https://api.github.com/repos/{repo}/pulls/{pr_num}/merge");
            client
                .put(&merge_url)
                .bearer_auth(&gh_token)
                .header("Accept", "application/vnd.github+json")
                .json(&serde_json::json!({
                    "merge_method": "squash",
                    "sha": head_sha,
                }))
                .send()
                .await
        }
        "delete_branch" => {
            let branch = body.branch.as_deref().unwrap_or("").trim();
            let safe_branch = branch.starts_with("dependabot/")
                && !branch.contains("..")
                && branch.len() <= 180
                && branch
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_' | '.'));
            if !safe_branch {
                return Err((
                    StatusCode::BAD_REQUEST,
                    Json(serde_json::json!({ "error": "Branch must be a valid dependabot/* reference." })),
                ));
            }
            tool_key_log = branch.to_string();
            target_ref_log = branch.to_string();
            html_url = format!("https://github.com/{repo}/branches");
            let del_url =
                format!("https://api.github.com/repos/{repo}/git/refs/heads/{branch}");
            client
                .delete(&del_url)
                .bearer_auth(&gh_token)
                .header("Accept", "application/vnd.github+json")
                .send()
                .await
        }
        "cleanup_all" => {
            tool_key_log = "cleanup-dependabot.yml".to_string();
            html_url = format!("https://github.com/{repo}/actions/workflows/cleanup-dependabot.yml");
            let url = format!(
                "https://api.github.com/repos/{repo}/actions/workflows/cleanup-dependabot.yml/dispatches"
            );
            client
                .post(&url)
                .bearer_auth(&gh_token)
                .header("Accept", "application/vnd.github+json")
                .json(&serde_json::json!({ "ref": "main" }))
                .send()
                .await
        }
        _ => {
            return Err((
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": "Unsupported Dependabot action." })),
            ));
        }
    };

    let mut audit_status = "dispatched".to_string();
    let mut error_detail = String::new();
    match res {
        Ok(resp) if resp.status().is_success() => {
            if let Ok(text) = resp.text().await {
                if !text.trim().is_empty() {
                    if let Ok(val) = serde_json::from_str::<serde_json::Value>(&text) {
                        run_id = val.get("workflow_run_id").and_then(|v| v.as_i64());
                        if let Some(u) = val
                            .get("html_url")
                            .and_then(|v| v.as_str())
                            .filter(|u| u.starts_with("https://github.com/"))
                        {
                            html_url = u.to_string();
                        }
                    }
                }
            }
        }
        Ok(resp) => {
            let code = resp.status().as_u16();
            let err_txt = resp.text().await.unwrap_or_default();
            audit_status = "failed".to_string();
            error_detail = format!(
                "GitHub API HTTP {code}: {}",
                err_txt.chars().take(240).collect::<String>()
            );
        }
        Err(e) => {
            audit_status = "failed".to_string();
            error_detail = format!("GitHub API request error: {e}");
        }
    }

    let admin_email = user.email.clone().unwrap_or_default();
    let audit_id: i32 = sqlx::query_scalar(
        r#"
        INSERT INTO admin_upgrade_audits (
            approved_by_did, approved_by_email, action_kind, ecosystem,
            tool_key, from_version, to_version, target_ref,
            github_run_id, github_html_url, status, error_detail
        )
        VALUES ($1, $2, $3, 'dependabot', $4, '', $5, $6, $7, $8, $9, $10)
        RETURNING id
        "#,
    )
    .bind(&admin_did)
    .bind(&admin_email)
    .bind(body.action.trim())
    .bind(&tool_key_log)
    .bind(&to_ver_log)
    .bind(&target_ref_log)
    .bind(run_id)
    .bind(&html_url)
    .bind(&audit_status)
    .bind(&error_detail)
    .fetch_one(pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    if audit_status == "failed" {
        return Err((
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({
                "error": error_detail,
                "auditId": audit_id,
            })),
        ));
    }

    emit_live_patch(
        Some(pool),
        &state.live_bus,
        "authorized",
        "tooling",
        &tool_key_log,
        "update",
        vec!["dependabotPrs".to_string(), "upgradeAudits".to_string()],
        serde_json::json!({ "action": body.action, "auditId": audit_id }),
    )
    .await;

    Ok(Json(serde_json::json!({
        "ok": true,
        "auditId": audit_id,
        "runId": run_id,
        "htmlUrl": html_url,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SiblingBootstrapBody {
    #[serde(default)]
    pub author_email: String,
    pub account_label: Option<String>,
    pub client_host: Option<String>,
    pub hub_token: Option<String>,
}

fn sha256_const_eq(a: &str, b: &str) -> bool {
    let ha = Sha256::digest(a.as_bytes());
    let hb = Sha256::digest(b.as_bytes());
    let mut diff: u8 = 0;
    for (x, y) in ha.iter().zip(hb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn html_escape(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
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

fn random_hex(bytes_len: usize) -> String {
    let mut buf = vec![0_u8; bytes_len];
    OsRng.fill_bytes(&mut buf);
    hex_encode(&buf)
}

fn random_user_code() -> String {
    // Ambiguity-free, vowel-free uppercase charset recommended by RFC 8628 Section 6.1
    const CHARSET: &[u8] = b"BCDFGHJKLMNPQRSTVWXZ23456789";
    let mut raw = [0_u8; 8];
    OsRng.fill_bytes(&mut raw);
    let mut code = String::with_capacity(9);
    for (idx, &b) in raw.iter().enumerate() {
        if idx == 4 {
            code.push('-');
        }
        code.push(CHARSET[(b as usize) % CHARSET.len()] as char);
    }
    code
}

fn normalize_user_code(raw: &str) -> String {
    let clean: String = raw
        .trim()
        .to_ascii_uppercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect();
    if clean.len() == 8 {
        format!("{}-{}", &clean[..4], &clean[4..])
    } else {
        raw.trim().to_ascii_uppercase()
    }
}

fn device_csrf_secret() -> String {
    first_env("EXO_POOL_KEY")
        .or_else(|| first_env("EXONOVEL_POOL_KEY"))
        .or_else(|| first_env("DID_KEY_ENCRYPTION_SECRET"))
        .or_else(|| first_env("ADMIN_SESSION_SECRET"))
        .unwrap_or_else(|| "exonovel-device-csrf-fallback".to_string())
}

fn unix_secs_now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn sign_device_csrf(device_code: &str, admin_did: &str) -> String {
    let ts = unix_secs_now();
    let payload = format!("{}:{device_code}:{admin_did}:{ts}", device_csrf_secret());
    let sig = hex_encode(&Sha256::digest(payload.as_bytes()));
    format!("{ts}.{sig}")
}

fn verify_device_csrf(token: &str, device_code: &str, admin_did: &str) -> bool {
    let Some((ts_str, provided_sig)) = token.trim().split_once('.') else {
        return false;
    };
    let Ok(ts) = ts_str.parse::<u64>() else {
        return false;
    };
    let now = unix_secs_now();
    if now.saturating_sub(ts) > 960 || ts > now.saturating_add(60) {
        return false;
    }
    let payload = format!("{}:{device_code}:{admin_did}:{ts}", device_csrf_secret());
    let expected_sig = hex_encode(&Sha256::digest(payload.as_bytes()));
    sha256_const_eq(provided_sig.trim(), &expected_sig)
}

async fn ensure_workspace_device_codes_schema(pool: &PgPool) -> Result<(), String> {
    sqlx::query("CREATE SCHEMA IF NOT EXISTS sync_console")
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS sync_console.workspace_device_codes (
            device_code TEXT PRIMARY KEY,
            user_code TEXT NOT NULL,
            author_email TEXT,
            account_label TEXT,
            client_host TEXT,
            status TEXT NOT NULL DEFAULT 'pending',
            approved_by_did TEXT,
            approved_by_email TEXT,
            expires_at TIMESTAMPTZ NOT NULL,
            approved_at TIMESTAMPTZ,
            consumed_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| e.to_string())?;
    sqlx::query(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_device_codes_user_code ON sync_console.workspace_device_codes (user_code)",
    )
    .execute(pool)
    .await
    .map_err(|e| e.to_string())?;
    Ok(())
}

async fn collect_sibling_bootstrap_bundle(
    pool: &PgPool,
    author_email: &str,
    account_label: Option<&str>,
    client_host: Option<&str>,
) -> Result<(serde_json::Map<String, serde_json::Value>, Vec<crate::db::SiblingAccountRow>, String), String> {
    let siblings = upsert_and_list_siblings(pool, author_email, account_label, client_host).await?;

    let mut env_map = serde_json::Map::new();
    for var_name in [
        "EXO_POOL_KEY",
        "EXO_POOL_DB_URL",
        "EXO_REBALANCE_INTERVAL_HOURS",
        "EXO_REBALANCE_HYSTERESIS",
        "EXONOVEL_POOL_KEY",
        "DID_KEY_ENCRYPTION_SECRET",
        "ADMIN_EMAIL",
        "DATABASE_URL",
        "DATABASE_URL_UNPOOLED",
        "DBOS_SYSTEM_DATABASE_URL",
        "DATABASE_URL_BACKUP",
        "DATABASE_URL_BACKUP_UNPOOLED",
        "DBOS_SYSTEM_DATABASE_URL_BACKUP",
        "DATABASE_MIGRATION_URL_BACKUP",
        "DATABASE_MIGRATION_URL",
        "NEON_API_KEY",
        "NEON_API_KEY_BACKUP",
        "NEON_PROJECT_ID",
        "NEON_PROJECT_ID_BACKUP",
        "NEON_BRANCH_NAME",
        "NEON_BRANCH_NAME_BACKUP",
        "NEON_DATABASE_NAME",
        "NEON_DATABASE_NAME_BACKUP",
        "NEON_ROLE_NAME",
        "NEON_ROLE_NAME_BACKUP",
        "NEON_COMPUTE_HOURS_CAP",
        "NEON_QUOTA_WATERMARK",
        "NEON_AUTH_BASE_URL",
        "NEON_AUTH_BASE_URL_BACKUP",
        "NEON_AUTH_JWKS_URL",
        "NEON_AUTH_JWKS_URL_BACKUP",
        "NEON_PIN_WRITER",
        "GITHUB_PAT",
        "GITHUB_TOKEN",
        "EXONOVEL_GITHUB_REPO",
        "BREVO_SMTP_KEY",
        "BREVO_API_KEY",
        "OPENCODE_API_KEY",
        "NVIDIA_NIM_API_KEY",
        "NVIDIA_API_KEY",
        "OPENROUTER_API_KEY",
        "GEMINI_API_KEY",
        "GROQ_API_KEY",
        "CEREBRAS_API_KEY",
        "MISTRAL_API_KEY",
        "GOOGLE_OAUTH_CLIENT_ID",
        "GOOGLE_OAUTH_CLIENT_SECRET",
        "ADMIN_SESSION_SECRET",
        "SESSION_SIGNING_SECRET",
        "EXONOVEL_HUB_TOKEN",
        "EXONOVEL_HUB_URL",
        "PRODUCTION_SITE_URL",
        "PUBLIC_SITE_URL",
    ] {
        if let Some(val) = first_env(var_name) {
            env_map.insert(var_name.to_string(), serde_json::Value::String(val));
        }
    }
    for (k, v) in std::env::vars() {
        let trimmed = v.trim();
        if k.starts_with("NEON_EU_") && !trimmed.is_empty() && !env_map.contains_key(&k) {
            env_map.insert(k, serde_json::Value::String(trimmed.to_string()));
        }
    }
    env_map.insert(
        "EXONOVEL_SESSION_AUTHOR".to_string(),
        serde_json::Value::String(author_email.to_string()),
    );

    let mut pooled = list_provider_pool_secrets(pool, "inference", None).await;
    pooled.extend(list_provider_pool_secrets(pool, "email", None).await);
    pooled.extend(list_provider_pool_secrets(pool, "repo", None).await);
    pooled.extend(list_provider_pool_secrets(pool, "hub", None).await);
    pooled.extend(list_provider_pool_secrets(pool, "database", None).await);
    for entry in pooled {
        let key_opt: Option<String> = match (entry.service_kind.as_str(), entry.provider.as_str()) {
            ("repo", "github") => Some("GITHUB_PAT".to_string()),
            ("hub", "exohub") => Some("EXONOVEL_HUB_TOKEN".to_string()),
            ("database", "neon") if !entry.secret.starts_with("postgres") => {
                let norm = entry.label.trim().to_ascii_lowercase();
                if norm == "neon-eu-01" {
                    Some("NEON_API_KEY".to_string())
                } else if norm == "neon-eu-02" {
                    Some("NEON_API_KEY_BACKUP".to_string())
                } else if norm.starts_with("neon-eu-") {
                    Some(norm.replace('-', "_").to_ascii_uppercase())
                } else {
                    None
                }
            }
            ("database", _)
                if entry.secret.starts_with("postgres")
                    && (entry.label.eq_ignore_ascii_case("neon-eu-02")
                        || entry.label.to_ascii_lowercase().contains("backup")) =>
            {
                Some("DATABASE_URL_BACKUP".to_string())
            }
            ("inference", "opencode") => Some("OPENCODE_API_KEY".to_string()),
            ("inference", "nvidia_nim") => Some("NVIDIA_NIM_API_KEY".to_string()),
            ("inference", "openrouter") => Some("OPENROUTER_API_KEY".to_string()),
            ("inference", "google_ai_studio") => Some("GEMINI_API_KEY".to_string()),
            ("inference", "groq") => Some("GROQ_API_KEY".to_string()),
            ("inference", "cerebras") => Some("CEREBRAS_API_KEY".to_string()),
            ("inference", "mistral") => Some("MISTRAL_API_KEY".to_string()),
            ("email", "brevo") => Some("BREVO_SMTP_KEY".to_string()),
            _ => None,
        };
        if let Some(env_key) = key_opt {
            if !env_map.contains_key(&env_key) {
                env_map.insert(env_key, serde_json::Value::String(entry.secret));
            }
        }
    }

    let hub_url = first_env("EXONOVEL_HUB_URL")
        .unwrap_or_else(|| "https://exonovel.exosystems.net".to_string());
    Ok((env_map, siblings, hub_url))
}

pub async fn api_cms_sibling_bootstrap(
    State(state): State<AppState>,
    headers: HeaderMap,
    OptionalAuthUser(user_opt): OptionalAuthUser,
    Json(body): Json<SiblingBootstrapBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let is_admin_session = user_opt.as_ref().is_some_and(|u| u.is_admin);
    let candidate_token = headers
        .get("x-exonovel-hub-token")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            headers
                .get(header::AUTHORIZATION)
                .and_then(|v| v.to_str().ok())
                .and_then(|s| s.strip_prefix("Bearer "))
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
        })
        .or_else(|| {
            body.hub_token
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
        });

    let Some(pool_handle) = state.writer_db().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;

    let mut token_authorized = candidate_token.as_deref().is_some_and(|tok| {
        first_env("EXONOVEL_HUB_TOKEN")
            .is_some_and(|expected| sha256_const_eq(tok, &expected))
    });
    if !token_authorized && !is_admin_session {
        if let Some(tok) = candidate_token.as_deref() {
            let hub_entries = list_provider_pool_secrets(pool, "hub", None).await;
            token_authorized = hub_entries
                .iter()
                .any(|entry| sha256_const_eq(tok, &entry.secret));
        }
    }

    if !is_admin_session && !token_authorized {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({
                "error": "Valid EXONOVEL_HUB_TOKEN or authenticated ExoNovel administrator session is required.",
            })),
        ));
    }

    let raw_author = if body.author_email.trim().is_empty() {
        user_opt
            .as_ref()
            .and_then(|u| u.email.clone())
            .unwrap_or_default()
    } else {
        body.author_email.clone()
    };
    let author_email = raw_author.trim().to_ascii_lowercase();
    if author_email.is_empty() || !author_email.contains('@') {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "authorEmail must be a valid email address." })),
        ));
    }

    let (env_map, siblings, hub_url) = collect_sibling_bootstrap_bundle(
        pool,
        &author_email,
        body.account_label.as_deref(),
        body.client_host.as_deref(),
    )
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
    })?;

    let mut resp = Json(serde_json::json!({
        "ok": true,
        "hubUrl": hub_url,
        "authorEmail": author_email,
        "env": env_map,
        "siblings": siblings,
    }))
    .into_response();
    resp.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-store"),
    );
    Ok(resp)
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DeviceAuthStartBody {
    #[serde(default)]
    pub author_email: String,
    pub account_label: Option<String>,
    pub client_host: Option<String>,
}

pub async fn api_cms_device_auth_start(
    State(state): State<AppState>,
    Json(body): Json<DeviceAuthStartBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let Some(pool_handle) = state.writer_db().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;

    if let Err(err) = ensure_workspace_device_codes_schema(pool).await {
        return Err((
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": err })),
        ));
    }

    let _ = sqlx::query(
        "DELETE FROM sync_console.workspace_device_codes WHERE expires_at < NOW() - INTERVAL '1 hour'",
    )
    .execute(pool)
    .await;

    let device_code = random_hex(32);
    let mut user_code = random_user_code();
    let author_opt = Some(body.author_email.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty());
    let label_opt = body
        .account_label
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let host_opt = body
        .client_host
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let mut inserted = false;
    for _ in 0..4 {
        let res = sqlx::query(
            r#"
            INSERT INTO sync_console.workspace_device_codes (
                device_code, user_code, author_email, account_label, client_host, status, expires_at
            )
            VALUES ($1, $2, $3, $4, $5, 'pending', NOW() + INTERVAL '15 minutes')
            "#,
        )
        .bind(&device_code)
        .bind(&user_code)
        .bind(&author_opt)
        .bind(&label_opt)
        .bind(&host_opt)
        .execute(pool)
        .await;
        if res.is_ok() {
            inserted = true;
            break;
        }
        user_code = random_user_code();
    }
    if !inserted {
        return Err((
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": "Unable to allocate device authorization challenge." })),
        ));
    }

    let hub_url = first_env("EXONOVEL_HUB_URL")
        .unwrap_or_else(|| "https://exonovel.exosystems.net".to_string());
    let base_verification = format!("{}/device-authorize", hub_url.trim_end_matches('/'));
    let verification_url = format!("{base_verification}?code={user_code}");

    let mut resp = Json(serde_json::json!({
        "ok": true,
        "deviceCode": device_code,
        "userCode": user_code,
        "verificationUri": base_verification,
        "verificationUrl": verification_url,
        "expiresIn": 900,
        "interval": 3,
    }))
    .into_response();
    resp.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-store"),
    );
    Ok(resp)
}

#[derive(Deserialize, Default)]
pub struct DeviceAuthorizeQuery {
    #[serde(default)]
    pub code: Option<String>,
}

fn render_device_auth_html(title: &str, body_html: &str) -> Html<String> {
    Html(format!(
        r#"<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} — ExoNovel</title>
<style>
  body {{ font-family: system-ui, -apple-system, sans-serif; background: #FAF8F4; color: #1C1917; margin: 0; padding: 24px; display: flex; align-items: center; justify-content: center; min-height: 100vh; }}
  .card {{ width: 100%; max-width: 480px; background: #FFFFFF; border: 1px solid #E5E0D5; border-radius: 10px; padding: 24px; box-sizing: border-box; }}
  h1 {{ margin: 0 0 8px; font-size: 20px; font-weight: 600; }}
  p {{ margin: 0 0 16px; color: #57534E; font-size: 14px; line-height: 1.5; }}
  .meta {{ background: #FAF8F4; border: 1px solid #E5E0D5; border-radius: 6px; padding: 12px 14px; margin: 16px 0; font-size: 13px; }}
  .meta div {{ margin: 4px 0; }}
  .code {{ font-family: ui-monospace, monospace; font-size: 20px; font-weight: 700; letter-spacing: 0.08em; color: #1D4ED8; }}
  .actions {{ display: flex; gap: 10px; margin-top: 18px; flex-wrap: wrap; }}
  button, a.btn {{ display: inline-flex; align-items: center; justify-content: center; padding: 10px 16px; border-radius: 6px; font-size: 14px; font-weight: 600; text-decoration: none; cursor: pointer; border: 1px solid #E5E0D5; background: #FAF8F4; color: #1C1917; }}
  button.primary, a.btn.primary {{ background: #1D4ED8; color: #FFFFFF; border-color: #1D4ED8; }}
  input[type="text"] {{ width: 100%; box-sizing: border-box; padding: 10px 12px; font-size: 15px; font-family: ui-monospace, monospace; text-transform: uppercase; border: 1px solid #E5E0D5; border-radius: 6px; background: #FAF8F4; color: #1C1917; }}
  @media (prefers-color-scheme: dark) {{
    body {{ background: #111317; color: #ECEEF2; }}
    .card {{ background: #171A21; border-color: #262B36; }}
    p {{ color: #9CA3AF; }}
    .meta {{ background: #111317; border-color: #262B36; }}
    .code {{ color: #60A5FA; }}
    button, a.btn {{ background: #111317; color: #ECEEF2; border-color: #262B36; }}
    input[type="text"] {{ background: #111317; color: #ECEEF2; border-color: #262B36; }}
  }}
</style>
</head>
<body><main class="card">{body_html}</main></body>
</html>"#,
        title = html_escape(title)
    ))
}

pub async fn page_device_authorize(
    State(state): State<AppState>,
    OptionalAuthUser(user_opt): OptionalAuthUser,
    Query(query): Query<DeviceAuthorizeQuery>,
) -> impl IntoResponse {
    let raw_code = query.code.as_deref().unwrap_or("");
    let normalized_code = normalize_user_code(raw_code);

    let Some(user) = user_opt else {
        let html = render_device_auth_html(
            "Sign in Required",
            r#"<h1>Administrator Sign-In Required</h1>
<p>Sign in with an ExoNovel administrator account first, then return to this page to approve the sibling workspace.</p>
<div class="actions"><a class="btn primary" href="/signin">Sign in to ExoNovel</a></div>"#,
        );
        return (StatusCode::OK, html).into_response();
    };

    if !user.is_admin {
        let email_disp = html_escape(user.email.as_deref().unwrap_or("Unknown account"));
        let html = render_device_auth_html(
            "Administrator Required",
            &format!(
                r#"<h1>Administrator Privileges Required</h1>
<p>Signed in as <strong>{email_disp}</strong>. Workspace credential provisioning requires an active ExoNovel administrator session.</p>"#
            ),
        );
        return (StatusCode::FORBIDDEN, html).into_response();
    }

    if normalized_code.is_empty() {
        let html = render_device_auth_html(
            "Authorize Workspace",
            r#"<h1>Authorize Sibling Workspace</h1>
<p>Enter the verification code shown inside the AI Studio Sync Console or setup script.</p>
<form method="GET" action="/device-authorize">
  <input type="text" name="code" placeholder="XXXX-XXXX" required autocomplete="off" />
  <div class="actions"><button type="submit" class="primary">Continue</button></div>
</form>"#,
        );
        return (StatusCode::OK, html).into_response();
    }

    let Some(pool_handle) = state.reader_db().await else {
        let html = render_device_auth_html(
            "Service Unavailable",
            "<h1>Database Unavailable</h1><p>Try again in a moment.</p>",
        );
        return (StatusCode::SERVICE_UNAVAILABLE, html).into_response();
    };
    let pool = &pool_handle;

    let row = sqlx::query(
        r#"
        SELECT device_code, user_code, author_email, account_label, client_host, status,
               expires_at <= NOW() AS is_expired,
               to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI "UTC"') AS created_text
        FROM sync_console.workspace_device_codes
        WHERE user_code = $1
        LIMIT 1
        "#,
    )
    .bind(&normalized_code)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten();

    let Some(r) = row else {
        let esc_code = html_escape(&normalized_code);
        let html = render_device_auth_html(
            "Code Not Found",
            &format!(
                r#"<h1>Verification Code Not Found</h1>
<p>No workspace authorization request matches <span class="code">{esc_code}</span>.</p>
<div class="actions"><a class="btn" href="/device-authorize">Try Another Code</a></div>"#
            ),
        );
        return (StatusCode::NOT_FOUND, html).into_response();
    };

    let device_code: String = r.try_get("device_code").unwrap_or_default();
    let user_code: String = r.try_get("user_code").unwrap_or_default();
    let status: String = r.try_get("status").unwrap_or_default();
    let is_expired: bool = r.try_get("is_expired").unwrap_or(true);
    let author_email: Option<String> = r.try_get("author_email").ok().flatten();
    let account_label: Option<String> = r.try_get("account_label").ok().flatten();
    let client_host: Option<String> = r.try_get("client_host").ok().flatten();
    let created_text: String = r.try_get("created_text").unwrap_or_default();

    if status != "pending" || is_expired {
        let reason = if is_expired {
            "expired"
        } else {
            status.as_str()
        };
        let html = render_device_auth_html(
            "Request Inactive",
            &format!(
                r#"<h1>Authorization Request Unavailable</h1>
<p>Code <span class="code">{}</span> is currently <strong>{}</strong>.</p>"#,
                html_escape(&user_code),
                html_escape(reason)
            ),
        );
        return (StatusCode::GONE, html).into_response();
    }

    let admin_did = user.did_peer.as_deref().unwrap_or("");
    let csrf = sign_device_csrf(&device_code, admin_did);
    let meta_html = format!(
        r#"<div class="meta">
  <div>Verification Code: <span class="code">{}</span></div>
  <div>Contributor Email: <strong>{}</strong></div>
  <div>Workspace Label: <strong>{}</strong></div>
  <div>Workspace Host: <strong>{}</strong></div>
  <div>Requested At: <strong>{}</strong></div>
</div>"#,
        html_escape(&user_code),
        html_escape(author_email.as_deref().unwrap_or("(will use administrator email)")),
        html_escape(account_label.as_deref().unwrap_or("AI Studio Workspace")),
        html_escape(client_host.as_deref().unwrap_or("AI Studio Preview")),
        html_escape(&created_text),
    );

    let html = render_device_auth_html(
        "Approve Workspace",
        &format!(
            r#"<h1>Approve Sibling Workspace</h1>
<p>Confirm the code matches the Sync Console or setup prompt before releasing workspace credentials.</p>
{meta_html}
<form method="POST" action="/device-authorize">
  <input type="hidden" name="device_code" value="{dc}" />
  <input type="hidden" name="user_code" value="{uc}" />
  <input type="hidden" name="csrf" value="{csrf}" />
  <div class="actions">
    <button type="submit" name="decision" value="approve" class="primary">Approve Workspace</button>
    <button type="submit" name="decision" value="deny">Deny Request</button>
  </div>
</form>"#,
            dc = html_escape(&device_code),
            uc = html_escape(&user_code),
            csrf = html_escape(&csrf),
        ),
    );
    (StatusCode::OK, html).into_response()
}

#[derive(Deserialize)]
pub struct DeviceAuthorizeForm {
    pub device_code: String,
    pub user_code: String,
    pub csrf: String,
    #[serde(default)]
    pub decision: String,
}

pub async fn page_device_authorize_submit(
    State(state): State<AppState>,
    headers: HeaderMap,
    AuthUser(user): AuthUser,
    Form(form): Form<DeviceAuthorizeForm>,
) -> impl IntoResponse {
    if !verify_same_origin(&headers) {
        return (
            StatusCode::FORBIDDEN,
            render_device_auth_html(
                "Origin Rejected",
                "<h1>Cross-Origin Request Rejected</h1><p>Submit the approval directly from ExoNovel.</p>",
            ),
        )
            .into_response();
    }
    if !user.is_admin {
        return (
            StatusCode::FORBIDDEN,
            render_device_auth_html(
                "Forbidden",
                "<h1>Administrator Privileges Required</h1>",
            ),
        )
            .into_response();
    }

    let admin_did = user.did_peer.as_deref().unwrap_or("");
    if !verify_device_csrf(&form.csrf, form.device_code.trim(), admin_did) {
        return (
            StatusCode::FORBIDDEN,
            render_device_auth_html(
                "Session Expired",
                "<h1>Confirmation Token Expired</h1><p>Reload the verification page and try again.</p>",
            ),
        )
            .into_response();
    }

    let Some(pool_handle) = state.writer_db().await else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            render_device_auth_html("Unavailable", "<h1>Database Unavailable</h1>"),
        )
            .into_response();
    };
    let pool = &pool_handle;

    let next_status = if form.decision.trim() == "deny" {
        "denied"
    } else {
        "approved"
    };
    let admin_email = user.email.as_deref().unwrap_or("");
    let norm_code = normalize_user_code(&form.user_code);

    let updated = sqlx::query(
        r#"
        UPDATE sync_console.workspace_device_codes
        SET status = $1,
            approved_by_did = $2,
            approved_by_email = $3,
            approved_at = NOW()
        WHERE device_code = $4
          AND user_code = $5
          AND status = 'pending'
          AND expires_at > NOW()
        "#,
    )
    .bind(next_status)
    .bind(admin_did)
    .bind(admin_email)
    .bind(form.device_code.trim())
    .bind(&norm_code)
    .execute(pool)
    .await;

    match updated {
        Ok(res) if res.rows_affected() == 1 => {
            if next_status == "denied" {
                (
                    StatusCode::OK,
                    render_device_auth_html(
                        "Request Denied",
                        "<h1>Workspace Request Denied</h1><p>No credentials were released.</p>",
                    ),
                )
                    .into_response()
            } else {
                (
                    StatusCode::OK,
                    render_device_auth_html(
                        "Workspace Approved",
                        &format!(
                            r#"<h1>Workspace Approved</h1>
<p>Code <span class="code">{}</span> is authorized. Return to your AI Studio workspace — Sync Console will finish connecting automatically.</p>"#,
                            html_escape(&norm_code)
                        ),
                    ),
                )
                    .into_response()
            }
        }
        _ => (
            StatusCode::GONE,
            render_device_auth_html(
                "Request Expired",
                "<h1>Authorization Request Expired</h1><p>Start a new authorization request in Sync Console.</p>",
            ),
        )
            .into_response(),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceAuthApproveBody {
    pub user_code: String,
    #[serde(default)]
    pub deny: bool,
}

pub async fn api_cms_device_auth_approve(
    State(state): State<AppState>,
    headers: HeaderMap,
    AuthUser(user): AuthUser,
    Json(body): Json<DeviceAuthApproveBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    if !verify_same_origin(&headers) {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Cross-origin request rejected." })),
        ));
    }
    if !user.is_admin {
        return Err((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Administrator privileges required." })),
        ));
    }
    let norm_code = normalize_user_code(&body.user_code);
    if norm_code.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "userCode is required." })),
        ));
    }

    let Some(pool_handle) = state.writer_db().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;

    let next_status = if body.deny { "denied" } else { "approved" };
    let res = sqlx::query(
        r#"
        UPDATE sync_console.workspace_device_codes
        SET status = $1,
            approved_by_did = $2,
            approved_by_email = $3,
            approved_at = NOW()
        WHERE user_code = $4
          AND status = 'pending'
          AND expires_at > NOW()
        "#,
    )
    .bind(next_status)
    .bind(user.did_peer.as_deref().unwrap_or(""))
    .bind(user.email.as_deref().unwrap_or(""))
    .bind(&norm_code)
    .execute(pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    if res.rows_affected() != 1 {
        return Err((
            StatusCode::GONE,
            Json(serde_json::json!({ "error": "Pending device authorization code not found or expired." })),
        ));
    }

    Ok(Json(serde_json::json!({
        "ok": true,
        "userCode": norm_code,
        "status": next_status,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceAuthExchangeBody {
    pub device_code: String,
    #[serde(default)]
    pub author_email: String,
}

pub async fn api_cms_device_auth_exchange(
    State(state): State<AppState>,
    Json(body): Json<DeviceAuthExchangeBody>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    let device_code = body.device_code.trim();
    if device_code.is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "deviceCode is required." })),
        ));
    }

    let Some(pool_handle) = state.writer_db().await else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "error": "Database unavailable." })),
        ));
    };
    let pool = &pool_handle;

    if let Err(err) = ensure_workspace_device_codes_schema(pool).await {
        return Err((
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": err })),
        ));
    }

    let consumed = sqlx::query(
        r#"
        UPDATE sync_console.workspace_device_codes
        SET status = 'consumed',
            consumed_at = NOW()
        WHERE device_code = $1
          AND status = 'approved'
          AND expires_at > NOW()
        RETURNING author_email, account_label, client_host, approved_by_email
        "#,
    )
    .bind(device_code)
    .fetch_optional(pool)
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
    })?;

    let Some(row) = consumed else {
        let state_row = sqlx::query(
            r#"
            SELECT status, expires_at <= NOW() AS is_expired
            FROM sync_console.workspace_device_codes
            WHERE device_code = $1
            LIMIT 1
            "#,
        )
        .bind(device_code)
        .fetch_optional(pool)
        .await
        .ok()
        .flatten();

        let Some(sr) = state_row else {
            return Err((
                StatusCode::NOT_FOUND,
                Json(serde_json::json!({ "status": "unknown", "error": "Unknown device code." })),
            ));
        };
        let status: String = sr.try_get("status").unwrap_or_default();
        let is_expired: bool = sr.try_get("is_expired").unwrap_or(false);
        if status == "denied" {
            return Err((
                StatusCode::FORBIDDEN,
                Json(serde_json::json!({ "status": "denied", "error": "Authorization request was denied." })),
            ));
        }
        if is_expired || status == "expired" || status == "consumed" {
            return Err((
                StatusCode::GONE,
                Json(serde_json::json!({ "status": "expired", "error": "Device authorization code expired or already used." })),
            ));
        }
        return Ok((
            StatusCode::ACCEPTED,
            Json(serde_json::json!({ "ok": false, "status": "pending" })),
        )
            .into_response());
    };

    let stored_author: Option<String> = row.try_get("author_email").ok().flatten();
    let approved_by: Option<String> = row.try_get("approved_by_email").ok().flatten();
    let account_label: Option<String> = row.try_get("account_label").ok().flatten();
    let client_host: Option<String> = row.try_get("client_host").ok().flatten();

    let resolved_email = [
        Some(body.author_email.trim().to_ascii_lowercase()).filter(|s| s.contains('@')),
        stored_author.filter(|s| s.contains('@')),
        approved_by.filter(|s| s.contains('@')),
    ]
    .into_iter()
    .flatten()
    .next()
    .unwrap_or_else(get_admin_email);

    let (env_map, siblings, hub_url) = collect_sibling_bootstrap_bundle(
        pool,
        &resolved_email,
        account_label.as_deref(),
        client_host.as_deref(),
    )
    .await
    .map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e })),
        )
    })?;

    let mut resp = Json(serde_json::json!({
        "ok": true,
        "status": "approved",
        "hubUrl": hub_url,
        "authorEmail": resolved_email,
        "env": env_map,
        "siblings": siblings,
    }))
    .into_response();
    resp.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-store"),
    );
    Ok(resp)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_satisfies_supports_ranges_and_cargo_carets() {
        assert!(semver_satisfies("0.4.0", ">=0.4.0"));
        assert!(semver_satisfies("0.4.2", ">=0.4.0"));
        assert!(!semver_satisfies("0.3.9", ">=0.4.0"));
        assert!(!semver_satisfies("0.4.0-alpha.1", ">=0.4.0"));
        assert!(semver_satisfies("0.4.0-alpha.1", ">=0.4.0-alpha.1"));

        assert!(semver_satisfies("1.18", ">=1.10.0"));
        assert!(semver_satisfies("1.18.0", "^1.10.0"));
        assert!(!semver_satisfies("2.0.0", "^1.10.0"));

        assert!(semver_satisfies("0.8.23", "^0.8.6"));
        assert!(!semver_satisfies("0.9.0", "^0.8.6"));
        assert!(semver_satisfies("0.8.9", "~0.8.6"));
        assert!(!semver_satisfies("0.9.0", "~0.8.6"));

        assert!(semver_satisfies("v0.23.1", ">=0.20.0, <1.0.0"));
        assert!(semver_satisfies("5.7.0", "5.x"));
        assert!(!semver_satisfies("on-hold (not installed)", ">=0.4.0"));
    }

    #[test]
    fn canonical_madr_export_includes_willow_frontmatter_and_options() {
        let deps = vec![AdrToolDependencyView {
            tool_key: "willow25".to_string(),
            tool_name: "Willow (willow25)".to_string(),
            installed_version: "on-hold (not installed)".to_string(),
            latest_version: "0.3.0".to_string(),
            required_constraint: ">=0.4.0".to_string(),
            blocking_capability: "Meadowcap sync".to_string(),
            is_satisfied: false,
        }];
        let opts = serde_json::json!(["Option A — SPSC engine", "Option B — Wait for 0.4.0"]);
        let md = serialize_adr_madr_markdown(
            "002-002. P2P Transport",
            "on-hold",
            "Owner",
            "Rust WG",
            "All contributors",
            "Need local-first replication.",
            "Sovereignty",
            &opts,
            "Hold until 0.4.0",
            "Good parity",
            "CI green",
            "exonovel",
            "shared",
            "/cms/docs/adr/002-data/002-iroh.md",
            1734160000000000,
            &deps,
        );
        assert!(md.contains("willow-namespace: exonovel"));
        assert!(md.contains("willow-path: /cms/docs/adr/002-data/002-iroh.md"));
        assert!(md.contains("## Considered Options"));
        assert!(md.contains("- Option A — SPSC engine"));
        assert!(md.contains("consulted: Rust WG"));
        assert!(md.contains("informed: All contributors"));
        assert!(md.contains("## Tooling Dependencies"));
    }
}

