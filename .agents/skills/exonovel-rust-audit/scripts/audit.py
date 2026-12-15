#!/usr/bin/env python3
"""Deterministic static structural audit for ExoNovel Rust crates."""

from __future__ import annotations

import glob
import os
import re
import sys


def strip_comments_and_strings(src: str) -> str:
    """Replace comments and string literal bodies with spaces while keeping line breaks."""
    out: list[str] = []
    i = 0
    n = len(src)
    while i < n:
        ch = src[i]
        nxt = src[i + 1] if i + 1 < n else ""
        if ch == "/" and nxt == "/":
            while i < n and src[i] != "\n":
                out.append(" ")
                i += 1
        elif ch == "/" and nxt == "*":
            out.extend("  ")
            i += 2
            depth = 1
            while i < n and depth > 0:
                if src[i] == "/" and i + 1 < n and src[i + 1] == "*":
                    depth += 1
                    out.extend("  ")
                    i += 2
                elif src[i] == "*" and i + 1 < n and src[i + 1] == "/":
                    depth -= 1
                    out.extend("  ")
                    i += 2
                else:
                    out.append("\n" if src[i] == "\n" else " ")
                    i += 1
        elif ch == "r" and nxt in ('"', "#"):
            hashes = 0
            j = i + 1
            while j < n and src[j] == "#":
                hashes += 1
                j += 1
            if j < n and src[j] == '"':
                out.extend(" " * (j - i + 1))
                i = j + 1
                end_seq = '"' + ("#" * hashes)
                while i < n:
                    if src.startswith(end_seq, i):
                        out.extend(" " * len(end_seq))
                        i += len(end_seq)
                        break
                    out.append("\n" if src[i] == "\n" else " ")
                    i += 1
                continue
            out.append(ch)
            i += 1
        elif ch == '"':
            out.append('"')
            i += 1
            while i < n:
                if src[i] == "\\":
                    out.extend("  ")
                    i += 2
                elif src[i] == '"':
                    out.append('"')
                    i += 1
                    break
                else:
                    out.append("\n" if src[i] == "\n" else " ")
                    i += 1
        elif ch == "'" and i + 2 < n:
            if nxt == "\\":
                end_q = i + 2
                while end_q < n and src[end_q] != "\n":
                    if src[end_q] == "'" and src[end_q - 1] != "\\":
                        break
                    if src[end_q] == "'" and end_q >= i + 3 and src[end_q - 1] == "\\" and src[end_q - 2] == "\\":
                        break
                    end_q += 1
                if end_q < n and src[end_q] == "'":
                    out.extend(" " * (end_q - i + 1))
                    i = end_q + 1
                    continue
            elif nxt not in ("'", "\n") and src[i + 2] == "'":
                out.extend("   ")
                i += 3
                continue
            out.append(ch)
            i += 1
        else:
            out.append(ch)
            i += 1
    return "".join(out)


def find_matching_brace(text: str, open_idx: int, open_ch: str = "{", close_ch: str = "}") -> int:
    depth = 0
    for idx in range(open_idx, len(text)):
        if text[idx] == open_ch:
            depth += 1
        elif text[idx] == close_ch:
            depth -= 1
            if depth == 0:
                return idx
    return -1


def check_brace_balance(path: str, masked: str) -> list[str]:
    stack: list[tuple[str, int]] = []
    pairs = {"(": ")", "[": "]", "{": "}"}
    closing = {v: k for k, v in pairs.items()}
    line = 1
    for ch in masked:
        if ch == "\n":
            line += 1
        elif ch in pairs:
            stack.append((ch, line))
        elif ch in closing:
            if not stack or stack[-1][0] != closing[ch]:
                return [f"{path}:{line}: unmatched closing `{ch}`"]
            stack.pop()
    if stack:
        ch, ln = stack[-1]
        return [f"{path}:{ln}: unclosed `{ch}`"]
    return []


def check_iterator_move_captures(path: str, src: str, masked: str) -> list[str]:
    """Flag outer `let var = ...` (especially `.get()` / owned non-Copy values) moved into an inner `move` closure inside `.map(...)`."""
    errors: list[str] = []
    # Find enclosing closure blocks before `.into_iter().map(`
    for m in re.finditer(r"\.into_iter\(\)\.map\(\s*(?:move\s*)?\|([^|]*)\|\s*\{", masked):
        map_start = m.start()
        body_open = m.end() - 1
        body_end = find_matching_brace(masked, body_open, "{", "}")
        if body_end == -1:
            continue
        map_body = masked[body_open + 1 : body_end]
        # Collect outer `let ident = ...;` bindings declared in the preceding 40 lines at outer block scope
        prefix_start = max(0, masked.rfind("move || {", 0, map_start))
        outer_block = masked[prefix_start:map_start]
        outer_lets = set(re.findall(r"\blet\s+(?:mut\s+)?([a-z_][a-zA-Z0-9_]*)\s*=", outer_block))
        # Exclude variables shadowed inside the map body itself
        inner_lets = set(re.findall(r"\blet\s+(?:mut\s+)?([a-z_][a-zA-Z0-9_]*)\s*=", map_body))
        param_names = {p.strip().lstrip("mut ").split(":")[0].strip() for p in m.group(1).split(",") if p.strip()}
        candidate_outer = outer_lets - inner_lets - param_names

        # Check every inner `move ||` or `move |_|` closure inside map_body
        for inner in re.finditer(r"\bmove\s*\|[^|]*\|\s*", map_body):
            after = map_body[inner.end() :]
            if after.startswith("{"):
                end_rel = find_matching_brace(after, 0, "{", "}")
                closure_txt = after[: end_rel + 1] if end_rel != -1 else after[:300]
            else:
                stmt_end = after.find(",")
                nl_end = after.find("\n")
                cut = min([x for x in (stmt_end, nl_end, 220) if x != -1])
                closure_txt = after[:cut]

            # Look for non-method bare identifier usage of outer_let likely owning String/Vec (heuristic: outer assignment uses .get() without .len()/.is_empty() or to_string/clone/format)
            for ident in sorted(candidate_outer):
                if re.search(rf"\b{re.escape(ident)}\b(?!\s*\.\s*(?:get|get_untracked|set|update|with|tr|tr_untracked|anim_class)\s*\()", closure_txt):
                    assign_match = re.search(rf"\blet\s+(?:mut\s+)?{re.escape(ident)}\s*=\s*([^;]+);", outer_block)
                    rhs = assign_match.group(1) if assign_match else ""
                    # Likely Copy if literal bool/number or .len()/.is_empty()/.is_some()/.is_none()
                    if re.search(r"\b(true|false)\b|\.\s*(len|is_empty|is_some|is_none|chars)\s*\(", rhs):
                        continue
                    if re.search(r"\.\s*(get|to_string|clone)\s*\(|format!\s*\(", rhs):
                        ln = masked[: body_open + 1 + inner.start()].count("\n") + 1
                        errors.append(
                            f"{path}:{ln}: outer non-Copy `{ident}` moved into inner `move` closure inside `.into_iter().map(...)`"
                        )
    return errors


def check_try_with_value_mutation(path: str, masked: str) -> list[str]:
    """Flag direct field assignments (`param.field = ...`) inside immutable `.try_with_value` / `.with_value` closures."""
    if not path.startswith("crates/app/"):
        return []
    scan_txt = strip_cfg_tests(masked)
    errors: list[str] = []
    for m in re.finditer(r"\.(?:try_with_value|with_value)\s*\(\s*(?:move\s*)?\|([^|]+)\|\s*\{", scan_txt):
        raw_param = m.group(1).split(",")[0].strip().lstrip("&").strip()
        if raw_param.startswith("mut "):
            raw_param = raw_param[4:].strip()
        param = raw_param.split(":")[0].strip()
        if not param or param == "_":
            continue
        open_brace = m.end() - 1
        close_brace = find_matching_brace(scan_txt, open_brace, "{", "}")
        if close_brace == -1:
            continue
        body = scan_txt[open_brace + 1 : close_brace]
        for assign_m in re.finditer(
            rf"(?<![.\w])\b{re.escape(param)}\s*\.\s*[a-z_][a-zA-Z0-9_]*\s*(?:=|\+=|-=|\*=|/=)(?![=>])",
            body,
        ):
            ln = scan_txt[: open_brace + 1 + assign_m.start()].count("\n") + 1
            errors.append(
                f"{path}:{ln}: field assignment on immutable `{param}` inside `.try_with_value` / `.with_value`; use `.try_update_value` / `.update_value`"
            )
    return errors


def check_no_target_dir() -> list[str]:
    if os.path.exists("target"):
        return ["target/ directory exists locally; remove it to comply with 4 GB container limits."]
    return []


def check_ftl_keys() -> list[str]:
    app_keys: set[str] = set()
    for p in glob.glob("crates/app/src/*.rs"):
        txt = open(p, encoding="utf-8").read()
        for m in re.finditer(r'i18n\.tr(?:_untracked)?\(\s*"([a-z0-9_]+)"', txt):
            app_keys.add(m.group(1).replace("_", "-"))
    i18n_src = open("crates/server/src/i18n.rs", encoding="utf-8").read()
    defined = set(re.findall(r"^\s*([a-z0-9][a-z0-9-]*)\s*=", i18n_src, flags=re.MULTILINE))
    defined |= {k.replace("_", "-") for k in re.findall(r"\b([a-z0-9_]+)\s*:\s*&'static str", i18n_src)}
    missing = sorted(k for k in app_keys if k not in defined)
    if missing:
        return [f"Missing FTL keys in crates/server/src/i18n.rs: {', '.join(missing[:10])}"]
    return []


LEPTOS_BUILTIN_COMPONENTS = {
    "AnimatedShow",
    "Await",
    "ErrorBoundary",
    "Fallback",
    "For",
    "ForEnumerate",
    "HashedStylesheet",
    "HydrationScripts",
    "Link",
    "Meta",
    "Outlet",
    "ParentRoute",
    "Portal",
    "Provider",
    "Redirect",
    "Route",
    "Router",
    "Routes",
    "Show",
    "Stylesheet",
    "Suspense",
    "Title",
    "Transition",
}


def check_component_imports(path: str, masked: str) -> list[str]:
    """Flag <PascalCaseComponent> tags in view! macros when the symbol is neither defined nor imported in the file."""
    if not path.startswith("crates/app/"):
        return []
    errors: list[str] = []
    # Match JSX-style Leptos component tags (<MyComponent ...> or <MyComponent/>), ignoring <Vec<T>>, etc.
    used_components = set(re.findall(r"view!\s*\{", masked))
    if not used_components:
        return []
    # Collect all <PascalCase followed by whitespace, >, or />
    candidates = set(re.findall(r"<\s*([A-Z][A-Za-z0-9_]*)\b(?=\s|/|>(?!>))", masked))
    # Remove Rust generic type names inside turbofish/Type<...> like Option<String> or Result<Foo>
    generic_ctx = set(re.findall(r"[A-Za-z0-9_:]<\s*([A-Z][A-Za-z0-9_]*)", masked))
    for comp in sorted(candidates - LEPTOS_BUILTIN_COMPONENTS - generic_ctx):
        # Skip common std/library type names that appear in Option<T> etc. if any slip through
        if comp in {"String", "Vec", "Option", "Result", "Box", "RwSignal", "ReadSignal", "WriteSignal", "Signal", "Callback"}:
            continue
        # Check if defined (`fn Comp`, `struct Comp`, `enum Comp`) or imported (`use ... Comp`)
        defined_or_imported = re.search(
            rf"(?:\b(?:fn|struct|enum|type)\s+{re.escape(comp)}\b|\buse\b[^;]*\b{re.escape(comp)}\b)",
            masked,
            flags=re.DOTALL,
        )
        if not defined_or_imported:
            errors.append(
                f"{path}: component `<{comp} ...>` is not defined or imported (`use ... {comp}`) in this module"
            )
    return errors


def check_view_attribute_clone_move(path: str, masked: str) -> list[str]:
    """Flag <tag attr=var.clone() ...>{var}</tag> where tachys evaluates child `{var}` before attr `.clone()`."""
    if not path.startswith("crates/app/"):
        return []
    errors: list[str] = []
    for m in re.finditer(r"<\s*[a-zA-Z0-9_]+[^>]*\b[a-zA-Z0-9_:-]+\s*=\s*([a-z_][a-zA-Z0-9_]*)\.clone\(\)[^>]*>", masked):
        var = m.group(1)
        tag_end = m.end()
        snippet = masked[tag_end : tag_end + 150]
        if re.search(rf"\{{{re.escape(var)}\}}", snippet):
            ln = masked[: m.start()].count("\n") + 1
            errors.append(
                f"{path}:{ln}: attribute `{var}.clone()` followed by `{{{var}}}` causes E0382 in tachys `view!`; bind a separate clone first"
            )
    return errors


def strip_cfg_tests(masked: str) -> str:
    """Replace `#[cfg(test)] mod ... { ... }` sections with spaces/newlines to preserve line numbers."""
    out = list(masked)
    for m in re.finditer(r"#\s*\[\s*cfg\s*\(\s*test\s*\)\s*\]\s*(?:pub\s+)?mod\s+[A-Za-z0-9_]+\s*\{", masked):
        open_idx = m.end() - 1
        close_idx = find_matching_brace(masked, open_idx, "{", "}")
        if close_idx != -1:
            for k in range(m.start(), close_idx + 1):
                if out[k] != "\n":
                    out[k] = " "
    return "".join(out)


def check_wasm_spawn_local_cleanup(path: str, masked: str) -> list[str]:
    """Enforce AliveGuard / on_cleanup liveness and `.try_*` reactive calls inside every `spawn_local` in `crates/app/src/`."""
    if not path.startswith("crates/app/src/"):
        return []
    scan_txt = strip_cfg_tests(masked)
    errors: list[str] = []
    # Match `spawn_local(async move { ... })` or `wasm_bindgen_futures::spawn_local(async move { ... })`
    for m in re.finditer(r"\bspawn_local\s*\(\s*async(?:\s+move)?\s*\{", scan_txt):
        open_idx = m.end() - 1
        close_idx = find_matching_brace(scan_txt, open_idx, "{", "}")
        if close_idx == -1:
            continue
        ln = scan_txt[: m.start()].count("\n") + 1
        body = scan_txt[open_idx + 1 : close_idx]

        # 1. Verify liveness protection: either enclosing function/effect/window declares AliveGuard / use_alive_guard / on_cleanup
        #    or body checks `.is_alive()`.
        prefix_start = max(0, m.start() - 1800)
        enclosing_fn = scan_txt.rfind("\nfn ", 0, m.start())
        enclosing_pub_fn = scan_txt.rfind("\npub fn ", 0, m.start())
        enclosing_async_fn = scan_txt.rfind("async fn ", 0, m.start())
        win_start = max(prefix_start, enclosing_fn, enclosing_pub_fn, enclosing_async_fn)
        prefix = scan_txt[win_start : m.start()]

        has_guard_decl = bool(
            re.search(r"\b(?:use_alive_guard|AliveGuard|on_cleanup)\b", prefix)
            or re.search(r"\.is_alive\s*\(\s*\)", body)
        )
        if not has_guard_decl:
            errors.append(
                f"{path}:{ln}: `spawn_local` lacks `AliveGuard` / `use_alive_guard()` / `on_cleanup` liveness protection"
            )

        # 2. Verify all reactive signal access inside `spawn_local` uses fallible `.try_*` variants
        if re.search(r"(?<![a-zA-Z0-9_])(?:get|get_untracked)\(\s*\)", body):
            errors.append(
                f"{path}:{ln}: unguarded `.get()` or `.get_untracked()` inside `spawn_local`; use `.try_get()` / `.try_get_untracked()`"
            )
        if re.search(r"(?<![a-zA-Z0-9_])update\(\s*(?:move\s*)?\|", body):
            errors.append(
                f"{path}:{ln}: unguarded `.update(|...|)` inside `spawn_local`; use `.try_update(...)`"
            )
        # Flag `.set(...)` on reactive signals (skip non-signal Rc<Cell<bool>> flags and EphemeralStore `.set(k, v)`)
        if re.search(
            r"(?<!\bimmediate_wake\.)(?<!\bopened_flag\.)(?<!\bwake_flag\.)(?<!\bephemeral\.)(?<!\bephemeral_store\.)(?<!\bstore\.)(?<![a-zA-Z0-9_])set\(",
            body,
        ):
            errors.append(
                f"{path}:{ln}: unguarded `.set(...)` inside `spawn_local`; use `.try_set(...)`"
            )
    return errors


def check_on_cleanup_safety(path: str, masked: str) -> list[str]:
    """Flag unguarded Leptos arena signal/StoredValue calls inside `on_cleanup` hooks where owner disposal may run first."""
    if not path.startswith("crates/app/src/"):
        return []
    scan_txt = strip_cfg_tests(masked)
    errors: list[str] = []
    for m in re.finditer(r"\bon_cleanup\s*\(\s*(?:move\s*)?\|\s*\|\s*\{", scan_txt):
        open_idx = m.end() - 1
        close_idx = find_matching_brace(scan_txt, open_idx, "{", "}")
        if close_idx == -1:
            continue
        ln = scan_txt[: m.start()].count("\n") + 1
        body = scan_txt[open_idx + 1 : close_idx]
        if re.search(
            r"(?<![a-zA-Z0-9_])(?:get|get_untracked|get_value|set|set_value|update|update_value|with|with_value)\(",
            body,
        ):
            errors.append(
                f"{path}:{ln}: unguarded reactive/StoredValue access inside `on_cleanup`; use `Arc<Mutex<...>>` or fallible `.try_*` methods"
            )
    return errors


def check_no_reactive_alloc_in_effect(path: str, masked: str) -> list[str]:
    """Flag reactive primitive allocations inside `Effect::new(...)` where component/owner setup belongs instead."""
    if not path.startswith("crates/app/src/"):
        return []
    scan_txt = strip_cfg_tests(masked)
    errors: list[str] = []
    alloc_re = re.compile(
        r"\b(?:StoredValue::new(?:_local)?|RwSignal::new|Memo::new|PresenceClientHandle::new)\s*\(|\bsignal\s*(?:::<[^>]+>)?\s*\("
    )
    for m in re.finditer(r"\bEffect::new\s*\(\s*(?:move\s*)?\|[^|]*\|\s*\{", scan_txt):
        open_idx = m.end() - 1
        close_idx = find_matching_brace(scan_txt, open_idx, "{", "}")
        if close_idx == -1:
            continue
        body = scan_txt[open_idx + 1 : close_idx]
        for alloc_m in alloc_re.finditer(body):
            ln = scan_txt[: open_idx + 1 + alloc_m.start()].count("\n") + 1
            errors.append(
                f"{path}:{ln}: reactive primitive `{alloc_m.group(0).strip()}` allocated inside `Effect::new(...)`; hoist to component/For-owner setup"
            )
    return errors


def check_show_move_capture(path: str, masked: str) -> list[str]:
    """Flag `<Show when=move || !?ident...>` when `ident` is a local non-signal binding reused afterward, and outer locals moved into inner `move` closures inside `<Show>`."""
    if not path.startswith("crates/app/"):
        return []
    errors: list[str] = []
    for m in re.finditer(r"<Show\s+when=move\s*\|\|\s*!?([a-z_][a-zA-Z0-9_]*)\.(?:is_empty|len|contains|starts_with|as_deref)", masked):
        ident = m.group(1)
        before = "\n".join(masked[: m.start()].splitlines()[-25:])
        if re.search(rf"\blet\s+(?:mut\s+)?{re.escape(ident)}\b", before):
            after = masked[m.end() : m.end() + 600]
            if re.search(rf"\b{re.escape(ident)}\b(?:\s*\.clone\(\)|\s*\.\s*into_iter\(\))", after):
                ln = masked[: m.start()].count("\n") + 1
                errors.append(
                    f"{path}:{ln}: local `{ident}` moved into `<Show when=move || ...>` and reused afterward; extract a Copy bool or use `.then(...)`"
                )
    for m in re.finditer(r"<Show\b[^>]*>(.*?)</Show>", masked, flags=re.S):
        body = m.group(1)
        if "<Show" in body or not re.search(r"\{\s*move\s*\|\|", body):
            continue
        before_lines = "\n".join(masked[: m.start()].splitlines()[-25:])
        for lm in re.finditer(r"\blet\s+([a-z_][a-zA-Z0-9_]*)\s*=\s*([^;]+);", before_lines):
            ident = lm.group(1)
            rhs = lm.group(2)
            if "StoredValue::new" in rhs or "signal(" in rhs or "RwSignal::new" in rhs or "Memo::new" in rhs:
                continue
            if re.search(rf"\blet\s+{re.escape(ident)}\b", body):
                continue
            if re.search(rf"\{{\s*move\s*\|\|[^{{}}]*\b{re.escape(ident)}\.clone\(\)", body, flags=re.S):
                ln = masked[: m.start()].count("\n") + 1
                errors.append(
                    f"{path}:{ln}: outer non-Copy local `{ident}` cloned inside inner `move ||` within `<Show>` causes E0525 FnOnce; wrap in `StoredValue::new(...)`"
                )
    for m in re.finditer(r"\blet\s+([a-z_][a-zA-Z0-9_]*)\s*=\s*match\s+[a-z_][a-zA-Z0-9_.]*\.as_str\(\)\s*\{([^}]+)\}", masked, flags=re.S):
        body = m.group(2)
        if re.search(r"=>\s*[a-z_][a-zA-Z0-9_]*\s*,", body) and ".to_string()" not in body:
            ln = masked[: m.start()].count("\n") + 1
            errors.append(
                f"{path}:{ln}: `match ...as_str()` returns a borrowed fallback `&str` bound to local `{m.group(1)}`; return `.to_string()` across all arms to avoid E0515 in `view!`"
            )
    return errors


def check_std_sync_rc(path: str, masked: str) -> list[str]:
    """Flag invalid `std::sync::...Rc` imports or paths that fail on wasm32/Rust."""
    errors: list[str] = []
    for m in re.finditer(r"\buse\s+std::sync::(?:\{[^;]*\bRc\b[^;]*\}|Rc\b)\s*;", masked):
        ln = masked[: m.start()].count("\n") + 1
        errors.append(
            f"{path}:{ln}: `Rc` imported from `std::sync`; use `std::rc::Rc` instead"
        )
    for m in re.finditer(r"\bstd::sync::Rc\b", masked):
        ln = masked[: m.start()].count("\n") + 1
        errors.append(
            f"{path}:{ln}: invalid `std::sync::Rc` path; use `std::rc::Rc` instead"
        )
    return errors


def check_alive_guard_copy(path: str, src: str) -> list[str]:
    """Verify AliveGuard in models.rs derives Copy and does not wrap Arc/Rc."""
    if path != "crates/app/src/models.rs":
        return []
    m = re.search(
        r"(#\s*\[\s*derive\(([^\)]*)\)\s*\]\s*pub\s+struct\s+AliveGuard\b([^;{]*(?:\{[^}]*\}|;)))",
        src,
        flags=re.DOTALL,
    )
    if not m:
        return [f"{path}: could not locate `#[derive(...)] pub struct AliveGuard`"]
    errors: list[str] = []
    derives = {d.strip() for d in m.group(2).split(",")}
    if "Copy" not in derives:
        ln = src[: m.start()].count("\n") + 1
        errors.append(f"{path}:{ln}: `AliveGuard` must derive `Copy` to avoid closure E0525/E0382 moves")
    if re.search(r"\b(?:Arc|Rc)\b", m.group(3)):
        ln = src[: m.start()].count("\n") + 1
        errors.append(f"{path}:{ln}: `AliveGuard` must not wrap non-Copy `Arc` or `Rc`")
    return errors


def check_live_sync_state_copy(path: str, src: str) -> list[str]:
    """Verify LiveSyncState in live.rs derives Copy so reactive view! closures stay Fn/FnMut."""
    if path != "crates/app/src/live.rs":
        return []
    m = re.search(
        r"(#\s*\[\s*derive\(([^\)]*)\)\s*\]\s*pub\s+struct\s+LiveSyncState\b)",
        src,
        flags=re.DOTALL,
    )
    if not m:
        return [f"{path}: could not locate `#[derive(...)] pub struct LiveSyncState`"]
    derives = {d.strip() for d in m.group(2).split(",")}
    if "Copy" not in derives:
        ln = src[: m.start()].count("\n") + 1
        return [f"{path}:{ln}: `LiveSyncState` must derive `Copy` to avoid closure E0525/E0277 moves"]
    return []


def check_tenant_tx_result_error(path: str, masked: str) -> list[str]:
    """Flag `Result<..., sqlx::Error>` blocks calling `begin_tenant_tx` / `with_tenant_tx` with bare `?`."""
    if not path.startswith("crates/server/"):
        return []
    errors: list[str] = []
    for m in re.finditer(r"Result<\s*[^,>]+\s*,\s*sqlx::Error\s*>", masked):
        open_brace = masked.find("{", m.end())
        if open_brace == -1:
            continue
        close_brace = find_matching_brace(masked, open_brace, "{", "}")
        if close_brace == -1:
            continue
        body = masked[open_brace + 1 : close_brace]
        for tx_m in re.finditer(r"\b(?:begin_tenant_tx|with_tenant_tx)\s*\([^;]*?\)\s*\.await\s*\?", body, flags=re.S):
            ln = masked[: open_brace + 1 + tx_m.start()].count("\n") + 1
            errors.append(
                f"{path}:{ln}: `begin_tenant_tx`/`with_tenant_tx` returns `Result<_, String>` and cannot use `?` inside `Result<_, sqlx::Error>`"
            )
    return errors


def check_axum_error_double_wrap(path: str, masked: str) -> list[str]:
    """Flag `.map_err(|e| ... serde_json::json!({ \"error\": e }))` on helpers already returning `(StatusCode, Json<Value>)`."""
    if not path.startswith("crates/server/"):
        return []
    errors: list[str] = []
    helpers = r"(?:build_verified_user_from_did|resolve_active_device_user|verify_neon_auth_token)"
    pattern = rf"(?<!fn\s)\b{helpers}\s*\([^;{{}}]*?\)\s*\.await\s*\.map_err\("
    for m in re.finditer(pattern, masked, flags=re.S):
        ln = masked[: m.start()].count("\n") + 1
        errors.append(
            f"{path}:{ln}: auth helper already returns `(StatusCode, Json<Value>)`; propagate with `?` instead of `.map_err(...)`"
        )
    return errors


def strip_comments_keep_strings(src: str) -> str:
    """Strip C-style comments cleanly while keeping string literals intact and preserving line count."""
    out: list[str] = []
    i = 0
    n = len(src)
    while i < n:
        ch = src[i]
        nxt = src[i + 1] if i + 1 < n else ""
        if ch == "/" and nxt == "/":
            while i < n and src[i] != "\n":
                out.append(" ")
                i += 1
        elif ch == "/" and nxt == "*":
            out.extend("  ")
            i += 2
            depth = 1
            while i < n and depth > 0:
                if src[i] == "/" and i + 1 < n and src[i + 1] == "*":
                    depth += 1
                    out.extend("  ")
                    i += 2
                elif src[i] == "*" and i + 1 < n and src[i + 1] == "/":
                    depth -= 1
                    out.extend("  ")
                    i += 2
                else:
                    out.append("\n" if src[i] == "\n" else " ")
                    i += 1
        else:
            out.append(ch)
            i += 1
    return "".join(out)


def check_unpinned_client_requests(path: str, raw: str) -> list[str]:
    """Ensure client modules use authed_*/unpinned_authed_* (X-Expected-Did) instead of raw Request:: for authenticated APIs."""
    if not path.startswith("crates/app/src/") or path == "crates/app/src/models.rs":
        return []
    no_comments = strip_comments_keep_strings(raw)
    scan_txt = strip_cfg_tests(no_comments)
    errors: list[str] = []
    public_ok = re.compile(
        r"/api/(?:auth-config|i18n|guides|invites/preview)|sign-in|sign-up|sign-out"
    )
    for m in re.finditer(r"\bRequest::(?:get|post|put|delete)\s*\(", scan_txt):
        win_start = max(0, m.start() - 260)
        win_end = min(len(scan_txt), m.end() + 140)
        snippet = scan_txt[win_start:win_end]
        if not public_ok.search(snippet):
            ln = scan_txt[: m.start()].count("\n") + 1
            errors.append(
                f"{path}:{ln}: raw `Request::*` outside `models.rs` on non-public endpoint; use `authed_*` or `unpinned_authed_*`"
            )
    return errors


def check_static_user_props(path: str, masked: str) -> list[str]:
    """Flag `*View` components accepting non-reactive `user: VerifiedUser` snapshots instead of `ReadSignal<Option<VerifiedUser>>`."""
    if not path.startswith("crates/app/src/"):
        return []
    errors: list[str] = []
    for m in re.finditer(r"\b(?:pub\s+)?fn\s+[A-Za-z0-9_]*View\s*\(", masked):
        open_idx = m.end() - 1
        close_idx = find_matching_brace(masked, open_idx, "(", ")")
        if close_idx == -1:
            continue
        sig = masked[open_idx : close_idx + 1]
        if re.search(r"\b[A-Za-z0-9_]*user\s*:\s*VerifiedUser\b", sig):
            ln = masked[: m.start()].count("\n") + 1
            errors.append(
                f"{path}:{ln}: View component takes non-reactive `VerifiedUser` snapshot; pass `ReadSignal<Option<VerifiedUser>>` instead"
            )
    return errors


RUST_GENERIC_NAMES = {
    "Option",
    "Result",
    "Vec",
    "Memo",
    "Signal",
    "ReadSignal",
    "WriteSignal",
    "RwSignal",
    "Callback",
    "StoredValue",
    "Arc",
    "Rc",
    "Box",
    "HashMap",
    "HashSet",
    "BTreeMap",
    "Future",
    "Pin",
}


def check_view_component_tags(path: str, masked: str) -> list[str]:
    """Verify every <PascalCaseComponent> opened in view! matches its closing </PascalCaseComponent> tag."""
    if not path.startswith("crates/app/src/"):
        return []
    errors: list[str] = []
    for vm in re.finditer(r"\bview!\s*\{", masked):
        open_idx = vm.end() - 1
        close_idx = find_matching_brace(masked, open_idx, "{", "}")
        if close_idx == -1:
            continue
        vtxt = masked[open_idx : close_idx + 1]
        base_line = masked[:open_idx].count("\n") + 1
        stack: list[tuple[str, int]] = []
        for tm in re.finditer(r"<(/?)([A-Z][A-Za-z0-9_]*)(?=\s|>|/>)", vtxt):
            is_close = tm.group(1) == "/"
            name = tm.group(2)
            if name in RUST_GENERIC_NAMES:
                continue
            ln = base_line + vtxt[: tm.start()].count("\n")
            if is_close:
                if not stack or stack[-1][0] != name:
                    exp = f"</{stack[-1][0]}> (opened line {stack[-1][1]})" if stack else "no open tag"
                    errors.append(f"{path}:{ln}: mismatched closing tag </{name}>, expected {exp}")
                    break
                stack.pop()
            else:
                i = tm.end()
                bdepth = 0
                self_close = False
                while i < len(vtxt):
                    c = vtxt[i]
                    if c == "{":
                        bdepth += 1
                    elif c == "}":
                        bdepth -= 1
                    elif bdepth == 0 and vtxt[i : i + 2] == "/>":
                        self_close = True
                        break
                    elif bdepth == 0 and c == ">" and (i == 0 or vtxt[i - 1] != "="):
                        break
                    i += 1
                if not self_close:
                    stack.append((name, ln))
        if stack:
            errors.append(
                f"{path}:{stack[-1][1]}: unclosed component tag <{stack[-1][0]}> in view!"
            )
    return errors


def check_verified_user_default(path: str, src: str) -> list[str]:
    """Ensure VerifiedUser in models.rs implements Default cleanly."""
    if path != "crates/app/src/models.rs":
        return []
    m = re.search(
        r"(#\s*\[\s*derive\(([^\)]*)\)\s*\]\s*(?:#\[[^\]]*\]\s*)*pub\s+struct\s+VerifiedUser\b)",
        src,
        flags=re.DOTALL,
    )
    if not m:
        return [f"{path}: could not locate `pub struct VerifiedUser`"]
    derives = {d.strip() for d in m.group(2).split(",")}
    if "Default" not in derives:
        ln = src[: m.start()].count("\n") + 1
        return [f"{path}:{ln}: `VerifiedUser` must derive `Default` (or implement `Default`)"]
    return []


def check_ssr_hydrate_parity(path: str, masked: str) -> list[str]:
    """Ensure non-SSR WASM code imports all sync/timer primitives it uses and keeps `mut self` when mutating `Pin<&mut Self>`."""
    if not path.startswith("crates/app/src/"):
        return []
    scan_txt = strip_cfg_tests(masked)
    errors: list[str] = []

    use_block = "\n".join(re.findall(r"(?m)^\s*(?:#\[cfg[^\]]*\]\s*)?use\s+[^;]+;", scan_txt))
    # Verify common std::sync types & DebounceTimer referenced anywhere in client module have matching imports
    checks = (
        ("Arc", r"\bArc\s*(?:<|::)", r"\bstd::sync::(?:.*\bArc\b|\*)"),
        ("Mutex", r"\bMutex\s*(?:<|::)", r"\bstd::sync::(?:.*\bMutex\b|\*)"),
        ("AtomicBool", r"\bAtomicBool\b", r"\bAtomicBool\b"),
        ("Ordering", r"\bOrdering::", r"\bOrdering\b"),
        ("DebounceTimer", r"\bDebounceTimer\b", r"\bDebounceTimer\b"),
    )
    for sym, usage_pat, import_pat in checks:
        if re.search(usage_pat, scan_txt):
            # Ignore fully qualified `std::sync::...`
            if sym in ("Arc", "Mutex") and re.search(rf"std::sync::{sym}", scan_txt):
                continue
            if not re.search(import_pat, scan_txt, flags=re.DOTALL):
                m_use = re.search(usage_pat, scan_txt)
                ln = scan_txt[: m_use.start()].count("\n") + 1 if m_use else 1
                errors.append(
                    f"{path}:{ln}: references `{sym}` (likely inside non-SSR hydrate target) without an active import in scope"
                )

    for m in re.finditer(r"\bfn\s+poll\s*\(\s*self\s*:\s*(?:std::pin::)?Pin<\s*&mut\s+Self\s*>", scan_txt):
        open_brace = scan_txt.find("{", m.end())
        if open_brace == -1:
            continue
        close_brace = find_matching_brace(scan_txt, open_brace, "{", "}")
        if close_brace == -1:
            continue
        body = scan_txt[open_brace + 1 : close_brace]
        if re.search(r"\bself\.[a-z_][a-zA-Z0-9_]*\s*=", body):
            ln = scan_txt[: m.start()].count("\n") + 1
            errors.append(
                f"{path}:{ln}: `fn poll(self: Pin<&mut Self>, ...)` assigns to `self.<field>` and requires `mut self`"
            )

    _ = use_block
    return errors


def check_npm_lockfile_sync() -> list[str]:
    """Ensure package-lock.json stays synchronized with package.json, bun.lock is gitignored, and CI uses npm."""
    errors: list[str] = []
    if not os.path.isfile("package-lock.json"):
        errors.append("package-lock.json is missing; run `npm install --package-lock-only` to keep npm CI reproducible")
    else:
        try:
            import json
            pkg = json.load(open("package.json", encoding="utf-8"))
            lock = json.load(open("package-lock.json", encoding="utf-8"))
            if not isinstance(lock.get("lockfileVersion"), int):
                errors.append("package-lock.json is missing integer lockfileVersion")
            root_pkg = (lock.get("packages") or {}).get("") or {}
            for section in ("dependencies", "devDependencies"):
                for name, spec in (pkg.get(section) or {}).items():
                    if (root_pkg.get(section) or {}).get(name) != spec:
                        errors.append(
                            f"package-lock.json root `{section}.{name}` does not match package.json (`{spec}`)"
                        )
        except Exception as exc:
            errors.append(f"Failed to validate package-lock.json against package.json: {exc}")

    if os.path.isfile(".gitignore"):
        gi = {ln.strip() for ln in open(".gitignore", encoding="utf-8").read().splitlines()}
        if "bun.lock" not in gi:
            errors.append(".gitignore must ignore `bun.lock` so AI Studio local lockfiles do not sync to GitHub")

    if os.path.isfile(".github/workflows/deploy.yml"):
        wf = open(".github/workflows/deploy.yml", encoding="utf-8").read()
        if "npm install" not in wf and "npm ci" not in wf:
            errors.append(".github/workflows/deploy.yml must install Node verification dependencies using `npm install` or `npm ci`")
        if "bun.lock" in wf or "setup-bun" in wf:
            errors.append(".github/workflows/deploy.yml must not depend on Bun or `bun.lock`")

    return errors


def main() -> int:
    issues: list[str] = []
    issues.extend(check_no_target_dir())
    issues.extend(check_npm_lockfile_sync())
    for p in sorted(glob.glob("crates/**/*.rs", recursive=True)):
        raw = open(p, encoding="utf-8").read()
        masked = strip_comments_and_strings(raw)
        issues.extend(check_brace_balance(p, masked))
        issues.extend(check_iterator_move_captures(p, raw, masked))
        issues.extend(check_component_imports(p, masked))
        issues.extend(check_view_component_tags(p, masked))
        issues.extend(check_view_attribute_clone_move(p, masked))
        issues.extend(check_show_move_capture(p, masked))
        issues.extend(check_wasm_spawn_local_cleanup(p, masked))
        issues.extend(check_on_cleanup_safety(p, masked))
        issues.extend(check_no_reactive_alloc_in_effect(p, masked))
        issues.extend(check_std_sync_rc(p, masked))
        issues.extend(check_alive_guard_copy(p, raw))
        issues.extend(check_verified_user_default(p, raw))
        issues.extend(check_ssr_hydrate_parity(p, masked))
        issues.extend(check_live_sync_state_copy(p, raw))
        issues.extend(check_tenant_tx_result_error(p, masked))
        issues.extend(check_axum_error_double_wrap(p, masked))
        issues.extend(check_try_with_value_mutation(p, masked))
        issues.extend(check_unpinned_client_requests(p, raw))
        issues.extend(check_static_user_props(p, masked))
    issues.extend(check_ftl_keys())
    if issues:
        print("AUDIT FAILED:")
        for item in issues:
            print(" -", item)
        return 1
    print("AUDIT PASSED: npm lockfile, braces, view-tags, iterator-closure captures, component imports, view-move checks, wasm async safety, no-Effect reactive allocs, std::sync::Rc, AliveGuard Copy, VerifiedUser Default, LiveSyncState Copy, try_with_value immutability, X-Expected-Did request pinning, reactive user props, tenant_tx/axum error parity, i18n keys, and workspace boundaries clean.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
