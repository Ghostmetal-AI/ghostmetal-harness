use crate::memory::{contains_secret, strip_verbatim_prefix};
use ignore::{WalkBuilder, WalkState};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Instant;
use unicode_normalization::UnicodeNormalization;

const DEFAULT_MAX_RESULTS: usize = 30;
const MAX_RESULTS_LIMIT: usize = 100;
const DEFAULT_MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
const BINARY_SNIFF_BYTES: usize = 8 * 1024;
const SNIPPET_MAX_CHARS: usize = 240;

const SKIP_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    ".venv",
    "venv",
    "__pycache__",
    ".next",
    "dist",
    "build",
    ".cache",
    ".build",
    ".codex",
    ".agents",
    "target",
    "models",
];

static SENSITIVE_FILENAME_RE: OnceLock<Regex> = OnceLock::new();

fn sensitive_filename_re() -> &'static Regex {
    SENSITIVE_FILENAME_RE.get_or_init(|| {
        Regex::new(r"(?i)(?:^|[._ -])(?:secrets?|credentials?|tokens?|passwords?)(?:[._ -]|$)")
            .expect("valid sensitive filename regex")
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSearchRequest {
    pub root: String,
    pub query: String,
    pub extensions: Option<Vec<String>>,
    pub max_results: Option<usize>,
    pub max_file_bytes: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceMatch {
    pub path: String,
    pub relative_path: String,
    pub line: usize,
    pub snippet: String,
    pub score: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSearchResult {
    pub matches: Vec<WorkspaceMatch>,
    pub scanned_files: usize,
    pub skipped_files: usize,
    pub elapsed_ms: u64,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionCount {
    pub extension: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceStats {
    pub file_count: usize,
    pub total_bytes: u64,
    pub top_extensions: Vec<ExtensionCount>,
    pub elapsed_ms: u64,
}

fn is_skip_dir(name: &str) -> bool {
    let lower = name.to_lowercase();
    SKIP_DIRS.contains(&lower.as_str())
}

fn is_sensitive_filename(file_name: &str) -> bool {
    let lower = file_name.to_lowercase();
    if lower.starts_with("~$") || lower == ".env" || lower.starts_with(".env.") {
        return true;
    }
    if sensitive_filename_re().is_match(file_name) {
        return true;
    }
    if let Some(ext) = Path::new(&lower).extension().and_then(|e| e.to_str()) {
        if matches!(ext, "dpapi" | "pem" | "p12" | "pfx") || ext.starts_with("sqlite") {
            return true;
        }
    }
    false
}

fn validate_workspace_root(root: &Path) -> Result<PathBuf, String> {
    let raw = root.to_string_lossy();
    if raw.trim().is_empty() || raw.contains('\0') {
        return Err("Workspace root must be a non-empty valid path.".to_string());
    }
    if !root.exists() {
        return Err(format!("Workspace root does not exist: {}", raw));
    }
    if !root.is_dir() {
        return Err(format!("Workspace root is not a directory: {}", raw));
    }
    let canonical = std::fs::canonicalize(root)
        .map_err(|e| format!("Failed to canonicalize workspace root: {e}"))?;
    let stripped = PathBuf::from(strip_verbatim_prefix(&canonical.to_string_lossy()));
    if stripped.parent().is_none() || canonical.parent().is_none() {
        return Err("Filesystem root is not an allowed workspace scope.".to_string());
    }
    Ok(stripped)
}

fn normalize_text(value: &str) -> String {
    value
        .nfkc()
        .collect::<String>()
        .to_lowercase()
        .replace('ё', "е")
}

fn make_snippet(line: &str, max_chars: usize) -> String {
    let trimmed = line.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_string();
    }
    let cut: String = trimmed.chars().take(max_chars.saturating_sub(3)).collect();
    format!("{cut}...")
}

fn build_walker(canonical_root: &Path) -> WalkBuilder {
    let mut builder = WalkBuilder::new(canonical_root);
    builder
        .git_ignore(true)
        .git_global(false)
        .git_exclude(true)
        .require_git(false)
        .hidden(false)
        .follow_links(false)
        .filter_entry(|entry| {
            if entry.depth() == 0 {
                return true;
            }
            if entry.file_type().is_some_and(|ft| ft.is_symlink()) {
                return false;
            }
            if entry.file_type().is_some_and(|ft| ft.is_dir()) {
                let name = entry.file_name().to_string_lossy();
                return !is_skip_dir(&name);
            }
            true
        });
    builder
}

fn read_searchable_text(path: &Path, max_file_bytes: u64) -> Option<String> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > max_file_bytes {
        return None;
    }

    let mut file = File::open(path).ok()?;
    let mut sniff = vec![0u8; BINARY_SNIFF_BYTES.min(meta.len() as usize)];
    let n = file.read(&mut sniff).ok()?;
    if sniff[..n].contains(&0u8) {
        return None;
    }

    let mut buf = Vec::with_capacity(meta.len() as usize);
    buf.extend_from_slice(&sniff[..n]);
    file.read_to_end(&mut buf).ok()?;

    if buf.len() as u64 > max_file_bytes {
        return None;
    }
    String::from_utf8(buf).ok()
}

pub fn search_workspace(request: WorkspaceSearchRequest) -> Result<WorkspaceSearchResult, String> {
    let started = Instant::now();
    let canonical_root = validate_workspace_root(Path::new(&request.root))?;

    let max_results = match request.max_results {
        None => DEFAULT_MAX_RESULTS,
        Some(0) => return Err("maxResults must be a positive integer.".to_string()),
        Some(v) => v.min(MAX_RESULTS_LIMIT),
    };
    let max_file_bytes = request.max_file_bytes.unwrap_or(DEFAULT_MAX_FILE_BYTES);
    if max_file_bytes == 0 {
        return Err("maxFileBytes must be positive.".to_string());
    }

    let norm_query = normalize_text(&request.query).trim().to_string();
    if norm_query.is_empty() {
        return Ok(WorkspaceSearchResult {
            matches: Vec::new(),
            scanned_files: 0,
            skipped_files: 0,
            elapsed_ms: started.elapsed().as_millis() as u64,
            truncated: false,
        });
    }
    let terms: Vec<String> = norm_query
        .split_whitespace()
        .map(str::to_string)
        .collect();

    let ext_filter: Option<HashSet<String>> = request.extensions.and_then(|exts| {
        let cleaned: HashSet<String> = exts
            .into_iter()
            .map(|e| e.trim().trim_start_matches('.').to_lowercase())
            .filter(|e| !e.is_empty())
            .collect();
        if cleaned.is_empty() {
            None
        } else {
            Some(cleaned)
        }
    });

    let scanned_files = AtomicUsize::new(0);
    let skipped_files = AtomicUsize::new(0);
    let collected: Mutex<Vec<WorkspaceMatch>> = Mutex::new(Vec::new());

    build_walker(&canonical_root).build_parallel().run(|| {
        let norm_query = &norm_query;
        let terms = &terms;
        let ext_filter = &ext_filter;
        let canonical_root = &canonical_root;
        let scanned_files = &scanned_files;
        let skipped_files = &skipped_files;
        let collected = &collected;

        Box::new(move |entry_res| {
            let entry = match entry_res {
                Ok(e) => e,
                Err(_) => return WalkState::Continue,
            };

            if !entry.file_type().is_some_and(|ft| ft.is_file()) {
                return WalkState::Continue;
            }
            if entry.path_is_symlink() {
                skipped_files.fetch_add(1, Ordering::Relaxed);
                return WalkState::Continue;
            }

            let file_name = entry.file_name().to_string_lossy();
            if is_sensitive_filename(&file_name) {
                skipped_files.fetch_add(1, Ordering::Relaxed);
                return WalkState::Continue;
            }

            let path = entry.path();
            if let Some(allowed) = ext_filter {
                let ext = path
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.to_lowercase())
                    .unwrap_or_default();
                if !allowed.contains(&ext) {
                    return WalkState::Continue;
                }
            }

            let Some(text) = read_searchable_text(path, max_file_bytes) else {
                skipped_files.fetch_add(1, Ordering::Relaxed);
                return WalkState::Continue;
            };

            scanned_files.fetch_add(1, Ordering::Relaxed);

            let display_path = strip_verbatim_prefix(&path.to_string_lossy());
            let rel_path = path
                .strip_prefix(canonical_root)
                .unwrap_or(path)
                .to_string_lossy()
                .replace('\\', "/");
            let norm_rel = normalize_text(&rel_path);
            let fn_exact = norm_rel.contains(norm_query.as_str());
            let fn_all_terms = !fn_exact
                && terms.len() > 1
                && terms.iter().all(|t| norm_rel.contains(t.as_str()));

            let mut file_matches = Vec::new();
            for (idx, raw_line) in text.lines().enumerate() {
                if contains_secret(raw_line) {
                    continue;
                }
                let norm_line = normalize_text(raw_line);
                let line_exact = norm_line.contains(norm_query.as_str());
                let line_all_terms = !line_exact
                    && terms.len() > 1
                    && terms.iter().all(|t| norm_line.contains(t.as_str()));

                if line_exact || line_all_terms {
                    let base = if line_exact { 100.0 } else { 60.0 };
                    let fn_bonus = if fn_exact {
                        30.0
                    } else if fn_all_terms {
                        15.0
                    } else {
                        0.0
                    };
                    let length_tiebreak = 1.0 / (1.0 + raw_line.chars().count() as f64 * 0.01);
                    file_matches.push(WorkspaceMatch {
                        path: display_path.clone(),
                        relative_path: rel_path.clone(),
                        line: idx + 1,
                        snippet: make_snippet(raw_line, SNIPPET_MAX_CHARS),
                        score: base + fn_bonus + length_tiebreak,
                    });
                }
            }

            if file_matches.is_empty() && (fn_exact || fn_all_terms) {
                file_matches.push(WorkspaceMatch {
                    path: display_path,
                    relative_path: rel_path.clone(),
                    line: 0,
                    snippet: rel_path,
                    score: if fn_exact { 40.0 } else { 25.0 },
                });
            }

            if !file_matches.is_empty() {
                let mut guard = collected.lock().expect("workspace match mutex poisoned");
                guard.extend(file_matches);
            }

            WalkState::Continue
        })
    });

    let mut matches = collected
        .into_inner()
        .expect("workspace match mutex poisoned");
    matches.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.relative_path.cmp(&b.relative_path))
            .then_with(|| a.line.cmp(&b.line))
    });

    let truncated = matches.len() > max_results;
    if truncated {
        matches.truncate(max_results);
    }

    Ok(WorkspaceSearchResult {
        matches,
        scanned_files: scanned_files.load(Ordering::Relaxed),
        skipped_files: skipped_files.load(Ordering::Relaxed),
        elapsed_ms: started.elapsed().as_millis() as u64,
        truncated,
    })
}

pub fn workspace_index_stats_impl(root: &Path) -> Result<WorkspaceStats, String> {
    let started = Instant::now();
    let canonical_root = validate_workspace_root(root)?;

    let file_count = AtomicUsize::new(0);
    let total_bytes = AtomicU64::new(0);
    let ext_counts: Mutex<HashMap<String, usize>> = Mutex::new(HashMap::new());

    build_walker(&canonical_root).build_parallel().run(|| {
        let file_count = &file_count;
        let total_bytes = &total_bytes;
        let ext_counts = &ext_counts;

        Box::new(move |entry_res| {
            let entry = match entry_res {
                Ok(e) => e,
                Err(_) => return WalkState::Continue,
            };

            if !entry.file_type().is_some_and(|ft| ft.is_file()) {
                return WalkState::Continue;
            }
            if entry.path_is_symlink() {
                return WalkState::Continue;
            }
            let file_name = entry.file_name().to_string_lossy();
            if is_sensitive_filename(&file_name) {
                return WalkState::Continue;
            }

            if let Ok(meta) = entry.metadata() {
                file_count.fetch_add(1, Ordering::Relaxed);
                total_bytes.fetch_add(meta.len(), Ordering::Relaxed);
                let ext = entry
                    .path()
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.to_lowercase())
                    .filter(|e| !e.is_empty())
                    .unwrap_or_else(|| "(none)".to_string());
                let mut guard = ext_counts.lock().expect("ext_counts mutex poisoned");
                *guard.entry(ext).or_insert(0) += 1;
            }

            WalkState::Continue
        })
    });

    let mut top_extensions: Vec<ExtensionCount> = ext_counts
        .into_inner()
        .expect("ext_counts mutex poisoned")
        .into_iter()
        .map(|(extension, count)| ExtensionCount { extension, count })
        .collect();
    top_extensions.sort_by(|a, b| {
        b.count
            .cmp(&a.count)
            .then_with(|| a.extension.cmp(&b.extension))
    });
    top_extensions.truncate(15);

    Ok(WorkspaceStats {
        file_count: file_count.load(Ordering::Relaxed),
        total_bytes: total_bytes.load(Ordering::Relaxed),
        top_extensions,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

/// Fast, ignore-aware relative file path listing for interactive `@file` autocomplete.
pub fn list_workspace_files(root: &Path, query: &str, max_results: usize) -> Result<Vec<String>, String> {
    let canonical_root = validate_workspace_root(root)?;
    let limit = max_results.clamp(1, 200);
    let norm_query = normalize_text(query).trim().to_string();
    let terms: Vec<String> = norm_query.split_whitespace().map(str::to_string).collect();
    let collected: Mutex<Vec<(i32, String)>> = Mutex::new(Vec::new());

    build_walker(&canonical_root).build_parallel().run(|| {
        let canonical_root = &canonical_root;
        let norm_query = &norm_query;
        let terms = &terms;
        let collected = &collected;

        Box::new(move |entry_res| {
            let entry = match entry_res {
                Ok(e) => e,
                Err(_) => return WalkState::Continue,
            };
            if !entry.file_type().is_some_and(|ft| ft.is_file()) {
                return WalkState::Continue;
            }
            if entry.path_is_symlink() {
                return WalkState::Continue;
            }
            let file_name = entry.file_name().to_string_lossy();
            if is_sensitive_filename(&file_name) {
                return WalkState::Continue;
            }

            let rel_path = entry
                .path()
                .strip_prefix(canonical_root)
                .unwrap_or_else(|_| entry.path())
                .to_string_lossy()
                .replace('\\', "/");
            let norm_rel = normalize_text(&rel_path);
            let norm_base = normalize_text(&file_name);

            let rank = if norm_query.is_empty() {
                10
            } else if norm_base.starts_with(norm_query.as_str()) {
                0
            } else if norm_base.contains(norm_query.as_str()) {
                1
            } else if norm_rel.contains(norm_query.as_str()) {
                2
            } else if terms.len() > 1 && terms.iter().all(|t| norm_rel.contains(t.as_str())) {
                3
            } else {
                return WalkState::Continue;
            };

            let mut guard = collected.lock().expect("workspace file list mutex poisoned");
            guard.push((rank, rel_path));
            WalkState::Continue
        })
    });

    let mut rows = collected
        .into_inner()
        .expect("workspace file list mutex poisoned");
    rows.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.len().cmp(&b.1.len())).then_with(|| a.1.cmp(&b.1)));
    rows.truncate(limit);
    Ok(rows.into_iter().map(|(_, p)| p).collect())
}

#[tauri::command]
pub async fn workspace_search(
    request: WorkspaceSearchRequest,
) -> Result<WorkspaceSearchResult, String> {
    tokio::task::spawn_blocking(move || search_workspace(request))
        .await
        .map_err(|e| format!("workspace_search task failed: {e}"))?
}

#[tauri::command]
pub async fn workspace_index_stats(root: String) -> Result<WorkspaceStats, String> {
    tokio::task::spawn_blocking(move || workspace_index_stats_impl(Path::new(&root)))
        .await
        .map_err(|e| format!("workspace_index_stats task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_workspace(label: &str) -> PathBuf {
        let unique = format!(
            "gm-ws-test-{label}-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let dir = std::env::temp_dir().join(unique);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn rejects_filesystem_root() {
        let root_path = if cfg!(windows) { r"C:\" } else { "/" };
        let err = search_workspace(WorkspaceSearchRequest {
            root: root_path.to_string(),
            query: "anything".to_string(),
            extensions: None,
            max_results: None,
            max_file_bytes: None,
        })
        .unwrap_err();
        assert!(err.contains("Filesystem root"), "got: {err}");

        let stats_err = workspace_index_stats_impl(Path::new(root_path)).unwrap_err();
        assert!(stats_err.contains("Filesystem root"), "got: {stats_err}");
    }

    #[test]
    fn respects_gitignore_and_excludes_skip_dirs_and_sensitive_files() {
        let root = temp_workspace("ignore");
        std::fs::write(root.join(".gitignore"), "ignored_dir/\n*.log\n").unwrap();

        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::write(root.join("src").join("main.rs"), "fn needle_hit() {}\n").unwrap();

        std::fs::create_dir_all(root.join("ignored_dir")).unwrap();
        std::fs::write(root.join("ignored_dir").join("a.rs"), "needle_hit\n").unwrap();
        std::fs::write(root.join("debug.log"), "needle_hit\n").unwrap();

        for skip in [".git", "node_modules", ".venv", ".build", "target"] {
            let d = root.join(skip);
            std::fs::create_dir_all(&d).unwrap();
            std::fs::write(d.join("noise.rs"), "needle_hit\n").unwrap();
        }

        // Sensitive files and binary file should be skipped
        std::fs::write(root.join(".env.local"), "needle_hit\n").unwrap();
        std::fs::write(root.join("secrets.txt"), "needle_hit\n").unwrap();
        std::fs::write(root.join("cert.pem"), "needle_hit\n").unwrap();
        std::fs::write(root.join("bin.dat"), b"needle_hit\x00binary").unwrap();

        let res = search_workspace(WorkspaceSearchRequest {
            root: root.to_string_lossy().to_string(),
            query: "needle_hit".to_string(),
            extensions: None,
            max_results: None,
            max_file_bytes: None,
        })
        .unwrap();

        assert_eq!(res.matches.len(), 1);
        assert_eq!(res.matches[0].relative_path, "src/main.rs");
        assert_eq!(res.matches[0].line, 1);

        let stats = workspace_index_stats_impl(&root).unwrap();
        assert_eq!(stats.file_count, 3); // .gitignore, src/main.rs, bin.dat (non-sensitive files not ignored)

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn redacts_secret_lines_and_matches_cyrillic_and_english_with_exact_lines() {
        let root = temp_workspace("search");
        let gm_secret = format!("{}{}", "gm1_", "test_secret_1234567890");
        let content = format!(
            "first line\n\
             Настройка чёткой маршрутизации токенов\n\
             secret_line_marker {gm_secret}\n\
             Fourth line with SearchMarker here\n"
        );
        std::fs::write(root.join("notes.md"), content).unwrap();

        // Secret line must never be returned
        let secret_res = search_workspace(WorkspaceSearchRequest {
            root: root.to_string_lossy().to_string(),
            query: "secret_line_marker".to_string(),
            extensions: None,
            max_results: None,
            max_file_bytes: None,
        })
        .unwrap();
        assert!(secret_res.matches.is_empty());

        // Cyrillic ё/е normalization + exact line 2
        let ru_res = search_workspace(WorkspaceSearchRequest {
            root: root.to_string_lossy().to_string(),
            query: "четкой маршрутизации".to_string(),
            extensions: Some(vec![".md".to_string()]),
            max_results: None,
            max_file_bytes: None,
        })
        .unwrap();
        assert_eq!(ru_res.matches.len(), 1);
        assert_eq!(ru_res.matches[0].line, 2);
        assert!(ru_res.matches[0].snippet.contains("чёткой"));

        // Case-insensitive English + exact line 4
        let en_res = search_workspace(WorkspaceSearchRequest {
            root: root.to_string_lossy().to_string(),
            query: "searchmarker".to_string(),
            extensions: None,
            max_results: None,
            max_file_bytes: None,
        })
        .unwrap();
        assert_eq!(en_res.matches.len(), 1);
        assert_eq!(en_res.matches[0].line, 4);

        let _ = std::fs::remove_dir_all(&root);
    }
}
