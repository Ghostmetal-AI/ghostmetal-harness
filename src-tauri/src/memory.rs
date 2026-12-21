use regex::Regex;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use unicode_normalization::UnicodeNormalization;
use uuid::Uuid;

pub const APPLICATION_ID: i32 = 1_196_240_205;
const MAX_LIMIT: usize = 100;
const CATEGORIES: &[&str] = &["preference", "project", "fact"];
const SCOPES: &[&str] = &["global", "project"];
const SHORT_TOPICS: &[&str] = &["gm", "ai", "ui", "ux", "ml"];

const STOPWORDS_RAW: &str = "\
а без более больше был была были было быть в вам вами вас весь во вот все всего всех всю вы \
где да даже для до его ее если есть еще ей ею же за зачем здесь и из или им ими их как какая \
какие каким каких какой когда кто куда ли либо мне мной мною много может можно мы на над надо \
нас наш не него нее нет ни них но ну нужно о об обо он она они оно от по под пока после потому \
почему при про раз с сам себя со так такая такие такой там тебе тебя тем теперь те то того \
тоже только том тот тут ты у уже чего чем через что чтобы чья чьи чье чьей чьем чью чья это \
эта эти этим этих эту я хочу пожалуйста расскажи расскажите объясни объясните подскажи подскажите \
помоги помогите узнать давай давайте сделать делай сделайте лучше еще вообще пожалуйста \
a an and are as at be been being but by can could did do does doing for from had has have he \
her here hers him his how i if in into is it its just me more most my no nor not of on once \
only or other our out over own same she should so some such than that the their them then \
there these they this those through to too under until up us very was we were what when \
where which while who why will with would you your please tell explain help want need";

static STOPWORDS: OnceLock<HashSet<&'static str>> = OnceLock::new();
static SECRET_PATTERNS: OnceLock<Vec<Regex>> = OnceLock::new();

fn stopwords() -> &'static HashSet<&'static str> {
    STOPWORDS.get_or_init(|| STOPWORDS_RAW.split_whitespace().collect())
}

fn secret_patterns() -> &'static Vec<Regex> {
    SECRET_PATTERNS.get_or_init(|| {
        let patterns = [
            r"(?:^|[^A-Za-z0-9_-])gm1_[A-Za-z0-9_-]{10,4092}(?:$|[^A-Za-z0-9_-])",
            r"(?i)-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----",
            r"\b(?:AKIA|ASIA|AIDA|AROA)[0-9A-Z]{16}\b",
            r"\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b",
            r"(?i)\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|amqps|mssql|sqlserver)://[^/\s:@]+:[^/\s@]+@",
            r"(?i)\b(?:sk|ghp|gho|github_pat|xox[baprs])[_-][a-z0-9_-]{12,}\b",
            r"(?i)\bbearer\s+[a-z0-9._~+/-]{12,}",
            r#"(?i)\b(?:api[_ -]?key|access[_ -]?token|secret[_ -]?key|password|passwd|пароль|токен)\s*[:=]\s*["']?[^\s"']{8,}"#,
            r"(?i)[?&](?:api_key|apikey|access_token|token|key)=[^\s&#]{8,}",
        ];
        patterns
            .iter()
            .map(|p| Regex::new(p).expect("valid built-in secret regex"))
            .collect()
    })
}

pub fn contains_secret(value: &str) -> bool {
    secret_patterns().iter().any(|re| re.is_match(value))
}

pub(crate) fn strip_verbatim_prefix(path: &str) -> String {
    if let Some(rest) = path.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{rest}");
    }
    if let Some(rest) = path.strip_prefix(r"\\?\unc\") {
        return format!(r"\\{rest}");
    }
    if let Some(rest) = path.strip_prefix(r"\\?\") {
        return rest.to_string();
    }
    path.to_string()
}

fn field(value: &str, name: &str, max: usize, allow_empty: bool) -> Result<String, String> {
    let normalized: String = value.nfkc().collect();
    let trimmed = normalized.trim().to_string();
    let char_len = trimmed.chars().count();
    if (!allow_empty && trimmed.is_empty()) || char_len > max || trimmed.contains('\0') {
        let min = if allow_empty { 0 } else { 1 };
        return Err(format!(
            "{name} must contain {min}-{max} characters without NUL."
        ));
    }
    Ok(trimmed)
}

fn limit_value(value: Option<usize>, fallback: usize) -> Result<usize, String> {
    match value {
        None => Ok(fallback),
        Some(0) => Err("limit must be a positive integer.".to_string()),
        Some(v) => Ok(v.min(MAX_LIMIT)),
    }
}

fn is_windows_drive_path(s: &str) -> bool {
    let bytes = s.as_bytes();
    bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'\\' || bytes[2] == b'/')
}

fn is_windows_unc_path(s: &str) -> bool {
    let Some(rest) = s.strip_prefix(r"\\") else {
        return false;
    };
    let mut parts = rest.split('\\');
    let host = parts.next().unwrap_or("");
    let share = parts.next().unwrap_or("");
    !host.is_empty() && !share.is_empty()
}

fn normalize_windows_lexical(input: &str) -> String {
    let replaced = input.replace('/', "\\");
    if is_windows_unc_path(&replaced) {
        let rest = replaced.trim_start_matches('\\');
        let mut parts = rest.split('\\').filter(|s| !s.is_empty());
        let host = parts.next().unwrap_or("");
        let share = parts.next().unwrap_or("");
        let mut stack: Vec<&str> = Vec::new();
        for seg in parts {
            match seg {
                "." => {}
                ".." => {
                    stack.pop();
                }
                other => stack.push(other),
            }
        }
        let mut out = format!(r"\\{host}\{share}");
        for seg in stack {
            out.push('\\');
            out.push_str(seg);
        }
        out.to_lowercase()
    } else {
        let mut chars = replaced.chars();
        let drive = chars.next().unwrap_or('c').to_ascii_lowercase();
        let _colon = chars.next();
        let rest: String = chars.collect();
        let mut stack: Vec<&str> = Vec::new();
        for seg in rest.split('\\') {
            match seg {
                "" | "." => {}
                ".." => {
                    stack.pop();
                }
                other => stack.push(other),
            }
        }
        if stack.is_empty() {
            format!("{drive}:\\")
        } else {
            let mut out = format!("{drive}:");
            for seg in stack {
                out.push('\\');
                out.push_str(&seg.to_lowercase());
            }
            out
        }
    }
}

fn normalize_posix_lexical(input: &str) -> String {
    let mut stack: Vec<&str> = Vec::new();
    for seg in input.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                stack.pop();
            }
            other => stack.push(other),
        }
    }
    if stack.is_empty() {
        "/".to_string()
    } else {
        format!("/{}", stack.join("/"))
    }
}

/// Preserve Windows identity while keeping POSIX paths case-sensitive.
pub fn normalize_project(value: Option<&str>) -> Result<String, String> {
    let Some(raw) = value else {
        return Ok(String::new());
    };
    if raw.is_empty() {
        return Ok(String::new());
    }
    let nfkc: String = raw.nfkc().collect();
    if nfkc.contains('\0') || nfkc.chars().count() > 2048 {
        return Err("project must be an absolute path without NUL.".to_string());
    }

    let stripped_input = strip_verbatim_prefix(&nfkc);
    let trimmed_for_win = stripped_input.trim();
    let windows = is_windows_drive_path(trimmed_for_win) || is_windows_unc_path(trimmed_for_win);

    if windows {
        let input = field(trimmed_for_win, "project", 2048, false)?;
        let mut resolved = input.clone();
        #[cfg(windows)]
        {
            match std::fs::canonicalize(&input) {
                Ok(canon) => {
                    resolved = strip_verbatim_prefix(&canon.to_string_lossy());
                }
                Err(err) => {
                    if !matches!(
                        err.kind(),
                        std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory
                    ) {
                        // Fall back to lexical normalization only for missing paths.
                        return Err(format!("Failed to canonicalize project path: {err}"));
                    }
                }
            }
        }
        Ok(normalize_windows_lexical(&resolved))
    } else {
        if !nfkc.starts_with('/') {
            return Err("project must be an absolute path.".to_string());
        }
        let resolved = {
            #[cfg(not(windows))]
            {
                match std::fs::canonicalize(&nfkc) {
                    Ok(canon) => canon.to_string_lossy().to_string(),
                    Err(err) => {
                        if !matches!(
                            err.kind(),
                            std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory
                        ) {
                            return Err(format!("Failed to canonicalize project path: {err}"));
                        }
                        nfkc
                    }
                }
            }
            #[cfg(windows)]
            {
                nfkc
            }
        };
        Ok(normalize_posix_lexical(&resolved))
    }
}

pub fn normalized_words(value: &str) -> Vec<String> {
    let normalized: String = value
        .nfkc()
        .collect::<String>()
        .to_lowercase()
        .replace('ё', "е");
    let mut words = Vec::new();
    let mut current = String::new();
    for ch in normalized.chars() {
        if ch.is_alphanumeric() {
            current.push(ch);
        } else if !current.is_empty() {
            words.push(std::mem::take(&mut current));
        }
    }
    if !current.is_empty() {
        words.push(current);
    }
    words
}

pub fn search_expression(query: &str) -> String {
    let stops = stopwords();
    let mut seen = HashSet::new();
    let mut tokens = Vec::new();
    for word in normalized_words(query) {
        if seen.insert(word.clone()) {
            let char_len = word.chars().count();
            if !stops.contains(word.as_str())
                && (char_len >= 3 || SHORT_TOPICS.contains(&word.as_str()))
            {
                tokens.push(word);
                if tokens.len() >= 12 {
                    break;
                }
            }
        }
    }
    tokens
        .into_iter()
        .map(|word| {
            let has_cyrillic = word.chars().any(|c| ('\u{0400}'..='\u{04FF}').contains(&c));
            let max_chars = if has_cyrillic { 5 } else { 8 };
            let prefix: String = word.chars().take(max_chars).collect();
            format!("\"{prefix}\"*")
        })
        .collect::<Vec<_>>()
        .join(" OR ")
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MemorySource {
    pub session_id: String,
    pub event_id: String,
    pub quote: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryPutInput {
    pub key: String,
    pub text: String,
    pub category: String,
    pub scope: String,
    pub project: Option<String>,
    pub keywords: Option<Vec<String>>,
    pub source: MemorySource,
    pub confidence: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryRecord {
    pub id: String,
    pub key: String,
    pub text: String,
    pub category: String,
    pub scope: String,
    pub project: String,
    pub keywords: Vec<String>,
    pub source: MemorySource,
    pub confidence: f64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryStatus {
    pub application_id: i32,
    pub user_version: i32,
    pub total: i64,
    pub global: i64,
    pub project: i64,
    pub processed_sources: i64,
}

struct PreparedRecord {
    key: String,
    text: String,
    category: String,
    scope: String,
    project: String,
    keywords: Vec<String>,
    source: MemorySource,
    confidence: f64,
}

fn prepare_record(input: MemoryPutInput) -> Result<PreparedRecord, String> {
    let key = field(&input.key, "key", 120, false)?.to_lowercase();
    let text = field(&input.text, "text", 1600, false)?;
    if !CATEGORIES.contains(&input.category.as_str()) {
        return Err("Invalid memory category.".to_string());
    }
    if !SCOPES.contains(&input.scope.as_str()) {
        return Err("Invalid memory scope.".to_string());
    }
    let project = normalize_project(input.project.as_deref())?;
    if input.scope == "project" && project.is_empty() {
        return Err("Project memory requires a project.".to_string());
    }
    if input.scope == "global" && !project.is_empty() {
        return Err("Global memory must not have a project.".to_string());
    }

    let raw_keywords = input.keywords.unwrap_or_default();
    if raw_keywords.len() > 16 {
        return Err("keywords must contain at most 16 strings.".to_string());
    }
    let mut seen_kw = HashSet::new();
    let mut clean_keywords = Vec::new();
    for kw in raw_keywords {
        let clean = field(&kw, "keyword", 80, false)?.to_lowercase();
        if seen_kw.insert(clean.clone()) {
            clean_keywords.push(clean);
        }
    }

    let clean_source = MemorySource {
        session_id: field(&input.source.session_id, "source.sessionId", 200, false)?,
        event_id: field(&input.source.event_id, "source.eventId", 200, false)?,
        quote: field(&input.source.quote, "source.quote", 2000, false)?,
    };

    let confidence = input.confidence.unwrap_or(1.0);
    if !confidence.is_finite() || !(0.0..=1.0).contains(&confidence) {
        return Err("confidence must be between 0 and 1.".to_string());
    }

    let mut checked_parts = Vec::with_capacity(5 + clean_keywords.len());
    checked_parts.push(key.as_str());
    checked_parts.push(text.as_str());
    for kw in &clean_keywords {
        checked_parts.push(kw.as_str());
    }
    checked_parts.push(clean_source.session_id.as_str());
    checked_parts.push(clean_source.event_id.as_str());
    checked_parts.push(clean_source.quote.as_str());
    let checked_text = checked_parts.join("\n");

    if contains_secret(&checked_text) {
        return Err("Memory must not contain credential-like values.".to_string());
    }

    Ok(PreparedRecord {
        key,
        text,
        category: input.category,
        scope: input.scope,
        project,
        keywords: clean_keywords,
        source: clean_source,
        confidence,
    })
}

fn row_to_record(row: &rusqlite::Row<'_>) -> rusqlite::Result<MemoryRecord> {
    let keywords_json: String = row.get("keywords_json")?;
    let source_json: String = row.get("source_json")?;
    let keywords: Vec<String> = serde_json::from_str(&keywords_json).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(
            0,
            rusqlite::types::Type::Text,
            Box::new(e),
        )
    })?;
    let source: MemorySource = serde_json::from_str(&source_json).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(
            0,
            rusqlite::types::Type::Text,
            Box::new(e),
        )
    })?;
    Ok(MemoryRecord {
        id: row.get("id")?,
        key: row.get("key")?,
        text: row.get("text")?,
        category: row.get("category")?,
        scope: row.get("scope")?,
        project: row.get("project")?,
        keywords,
        source,
        confidence: row.get("confidence")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

pub struct MemoryStore {
    conn: Connection,
}

impl MemoryStore {
    pub fn open(database_path: &Path) -> Result<Self, String> {
        let is_memory = database_path == Path::new(":memory:");
        if !is_memory {
            if let Some(parent) = database_path.parent() {
                if !parent.as_os_str().is_empty() {
                    std::fs::create_dir_all(parent)
                        .map_err(|e| format!("Failed to create memory directory: {e}"))?;
                }
            }
        }

        let conn = if is_memory {
            Connection::open_in_memory()
        } else {
            Connection::open(database_path)
        }
        .map_err(|e| format!("Failed to open memory database: {e}"))?;

        conn.execute_batch("PRAGMA busy_timeout=5000;")
            .map_err(|e| format!("Failed to set busy_timeout: {e}"))?;

        let application_id: i32 = conn
            .pragma_query_value(None, "application_id", |r| r.get(0))
            .map_err(|e| format!("Failed to read application_id: {e}"))?;
        let user_version: i32 = conn
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .map_err(|e| format!("Failed to read user_version: {e}"))?;

        let existing_tables: Vec<String> = {
            let mut stmt = conn
                .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
                .map_err(|e| format!("Failed to inspect schema: {e}"))?;
            let rows = stmt
                .query_map([], |row| row.get(0))
                .map_err(|e| format!("Failed to query existing tables: {e}"))?;
            let mut out = Vec::new();
            for r in rows {
                out.push(r.map_err(|e| format!("Failed to read table name: {e}"))?);
            }
            out
        };

        if (application_id != 0 && application_id != APPLICATION_ID)
            || (application_id == 0 && !existing_tables.is_empty())
        {
            return Err("Memory database belongs to another application.".to_string());
        }
        if user_version > 1 {
            return Err("Memory database schema is newer than this plugin.".to_string());
        }

        conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             PRAGMA secure_delete=ON;
             PRAGMA application_id=1196240205;
             CREATE TABLE IF NOT EXISTS memories (
               rowid INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, key TEXT NOT NULL,
               text TEXT NOT NULL, category TEXT NOT NULL, scope TEXT NOT NULL, project TEXT NOT NULL,
               keywords_json TEXT NOT NULL, source_json TEXT NOT NULL, confidence REAL NOT NULL,
               created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
               UNIQUE(scope, project, key)
             ) STRICT;
             CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
               text, keywords, content='', contentless_delete=1, tokenize='unicode61'
             );
             CREATE TABLE IF NOT EXISTS processed_sources (
               id TEXT PRIMARY KEY, status TEXT NOT NULL, updated_at TEXT NOT NULL
             ) STRICT;
             PRAGMA user_version=1;",
        )
        .map_err(|e| format!("Failed to initialize memory schema: {e}"))?;

        Ok(Self { conn })
    }

    pub fn put(&mut self, input: MemoryPutInput) -> Result<MemoryRecord, String> {
        let record = prepare_record(input)?;
        let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let keywords_json = serde_json::to_string(&record.keywords)
            .map_err(|e| format!("Failed to serialize keywords: {e}"))?;
        let source_json = serde_json::to_string(&record.source)
            .map_err(|e| format!("Failed to serialize source: {e}"))?;

        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin memory transaction: {e}"))?;

        let existing: Option<(String, String)> = tx
            .query_row(
                "SELECT id, created_at FROM memories WHERE scope=?1 AND project=?2 AND key=?3",
                params![&record.scope, &record.project, &record.key],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(|e| format!("Failed to look up existing memory: {e}"))?;

        let (id, created_at) = match existing {
            Some((existing_id, existing_created)) => (existing_id, existing_created),
            None => (Uuid::new_v4().to_string(), now.clone()),
        };

        tx.execute(
            "INSERT INTO memories(id,key,text,category,scope,project,keywords_json,source_json,confidence,created_at,updated_at)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
             ON CONFLICT(scope,project,key) DO UPDATE SET
               text=excluded.text,
               category=excluded.category,
               keywords_json=excluded.keywords_json,
               source_json=excluded.source_json,
               confidence=excluded.confidence,
               updated_at=excluded.updated_at",
            params![
                &id,
                &record.key,
                &record.text,
                &record.category,
                &record.scope,
                &record.project,
                &keywords_json,
                &source_json,
                record.confidence,
                &created_at,
                &now
            ],
        )
        .map_err(|e| format!("Failed to upsert memory: {e}"))?;

        let (rowid, saved_record): (i64, MemoryRecord) = tx
            .query_row(
                "SELECT rowid, id, key, text, category, scope, project, keywords_json, source_json, confidence, created_at, updated_at
                 FROM memories WHERE id=?1",
                params![&id],
                |row| Ok((row.get("rowid")?, row_to_record(row)?)),
            )
            .map_err(|e| format!("Failed to read upserted memory: {e}"))?;

        tx.execute("DELETE FROM memory_fts WHERE rowid=?1", params![rowid])
            .map_err(|e| format!("Failed to clear old FTS row: {e}"))?;

        let fts_text = normalized_words(&record.text).join(" ");
        let fts_keywords = normalized_words(&record.keywords.join(" ")).join(" ");
        tx.execute(
            "INSERT INTO memory_fts(rowid,text,keywords) VALUES(?1,?2,?3)",
            params![rowid, fts_text, fts_keywords],
        )
        .map_err(|e| format!("Failed to update FTS index: {e}"))?;

        tx.commit()
            .map_err(|e| format!("Failed to commit memory transaction: {e}"))?;

        Ok(saved_record)
    }

    pub fn search(
        &self,
        query: &str,
        project: Option<&str>,
        limit: Option<usize>,
    ) -> Result<Vec<MemoryRecord>, String> {
        let text = field(query, "query", 2000, true)?;
        let expression = search_expression(&text);
        if expression.is_empty() {
            return Ok(Vec::new());
        }
        let current_project = normalize_project(project)?;
        let lim = limit_value(limit, 6)? as i64;

        let mut stmt = self
            .conn
            .prepare(
                "SELECT memories.id, memories.key, memories.text, memories.category, memories.scope,
                        memories.project, memories.keywords_json, memories.source_json,
                        memories.confidence, memories.created_at, memories.updated_at
                 FROM memory_fts
                 JOIN memories ON memories.rowid=memory_fts.rowid
                 WHERE memory_fts MATCH ?1
                   AND (memories.scope='global' OR (memories.scope='project' AND memories.project=?2))
                 ORDER BY bm25(memory_fts), memories.updated_at DESC, memories.id
                 LIMIT ?3",
            )
            .map_err(|e| format!("Failed to prepare search query: {e}"))?;

        let rows = stmt
            .query_map(params![expression, current_project, lim], row_to_record)
            .map_err(|e| format!("Failed to execute search query: {e}"))?;

        let mut results = Vec::new();
        for row in rows {
            results.push(row.map_err(|e| format!("Failed to decode search row: {e}"))?);
        }
        Ok(results)
    }

    pub fn list(
        &self,
        project: Option<&str>,
        scope: Option<&str>,
        limit: Option<usize>,
    ) -> Result<Vec<MemoryRecord>, String> {
        if let Some(s) = scope {
            if !SCOPES.contains(&s) {
                return Err("Invalid memory scope.".to_string());
            }
        }
        let current_project = normalize_project(project)?;
        if scope == Some("project") && current_project.is_empty() {
            return Ok(Vec::new());
        }
        let lim = limit_value(limit, 50)? as i64;

        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, key, text, category, scope, project, keywords_json, source_json,
                        confidence, created_at, updated_at
                 FROM memories
                 WHERE (scope='global' OR (scope='project' AND project=?1))
                   AND (?2 IS NULL OR scope=?2)
                 ORDER BY updated_at DESC, id
                 LIMIT ?3",
            )
            .map_err(|e| format!("Failed to prepare list query: {e}"))?;

        let rows = stmt
            .query_map(params![current_project, scope, lim], row_to_record)
            .map_err(|e| format!("Failed to execute list query: {e}"))?;

        let mut results = Vec::new();
        for row in rows {
            results.push(row.map_err(|e| format!("Failed to decode list row: {e}"))?);
        }
        Ok(results)
    }

    pub fn delete(
        &mut self,
        id: Option<&str>,
        scope: Option<&str>,
        project: Option<&str>,
        key: Option<&str>,
    ) -> Result<bool, String> {
        let has_id = id.is_some_and(|s| !s.trim().is_empty());
        let has_key = key.is_some_and(|s| !s.trim().is_empty());
        if !has_id && !has_key {
            return Err("Either id or key is required to delete a memory.".to_string());
        }

        if let Some(s) = scope {
            if !SCOPES.contains(&s) {
                return Err("Invalid memory scope.".to_string());
            }
        }

        let current_project = normalize_project(project)?;
        if let Some(s) = scope {
            if s == "project" && current_project.is_empty() {
                return Err("Project memory requires a project.".to_string());
            }
            if s == "global" && !current_project.is_empty() {
                return Err("Global memory must not have a project.".to_string());
            }
        }

        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| format!("Failed to begin delete transaction: {e}"))?;

        let rowid: Option<i64> = if let Some(raw_id) = id.filter(|s| !s.trim().is_empty()) {
            let clean_id = field(raw_id, "id", 200, false)?;
            match scope {
                Some(s) => tx
                    .query_row(
                        "SELECT rowid FROM memories WHERE id=?1 AND scope=?2 AND project=?3",
                        params![clean_id, s, current_project],
                        |row| row.get(0),
                    )
                    .optional(),
                None => tx
                    .query_row(
                        "SELECT rowid FROM memories WHERE id=?1",
                        params![clean_id],
                        |row| row.get(0),
                    )
                    .optional(),
            }
            .map_err(|e| format!("Failed to locate memory for deletion: {e}"))?
        } else {
            let s = scope.ok_or_else(|| {
                "Explicit scope is required when deleting a memory by key.".to_string()
            })?;
            let clean_key = field(key.unwrap_or(""), "key", 120, false)?.to_lowercase();
            tx.query_row(
                "SELECT rowid FROM memories WHERE scope=?1 AND project=?2 AND key=?3",
                params![s, current_project, clean_key],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed to locate memory by key for deletion: {e}"))?
        };

        let deleted = if let Some(rid) = rowid {
            tx.execute("DELETE FROM memory_fts WHERE rowid=?1", params![rid])
                .map_err(|e| format!("Failed to delete FTS entry: {e}"))?;
            tx.execute("DELETE FROM memories WHERE rowid=?1", params![rid])
                .map_err(|e| format!("Failed to delete memory row: {e}"))?;
            tx.execute("INSERT INTO memory_fts(memory_fts) VALUES('optimize')", [])
                .map_err(|e| format!("Failed to optimize FTS index: {e}"))?;
            true
        } else {
            false
        };

        tx.commit()
            .map_err(|e| format!("Failed to commit delete transaction: {e}"))?;

        if deleted {
            let _ = self.conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
        }

        Ok(deleted)
    }

    pub fn status(&self) -> Result<MemoryStatus, String> {
        let application_id: i32 = self
            .conn
            .pragma_query_value(None, "application_id", |r| r.get(0))
            .map_err(|e| format!("Failed to read application_id: {e}"))?;
        let user_version: i32 = self
            .conn
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .map_err(|e| format!("Failed to read user_version: {e}"))?;

        let (total, global, project): (i64, i64, i64) = self
            .conn
            .query_row(
                "SELECT COUNT(*),
                        COALESCE(SUM(CASE WHEN scope='global' THEN 1 ELSE 0 END), 0),
                        COALESCE(SUM(CASE WHEN scope='project' THEN 1 ELSE 0 END), 0)
                 FROM memories",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(|e| format!("Failed to query memory counts: {e}"))?;

        let processed_sources: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM processed_sources", [], |row| {
                row.get(0)
            })
            .map_err(|e| format!("Failed to query processed_sources count: {e}"))?;

        Ok(MemoryStatus {
            application_id,
            user_version,
            total,
            global,
            project,
            processed_sources,
        })
    }

    pub fn forget(
        &mut self,
        id: &str,
        scope: &str,
        project: Option<&str>,
    ) -> Result<bool, String> {
        self.delete(Some(id), Some(scope), project, None)
    }

    pub fn is_processed(&self, source_id: &str) -> Result<bool, String> {
        let clean_id = field(source_id, "sourceId", 450, false)?;
        let found: Option<i64> = self
            .conn
            .query_row(
                "SELECT 1 FROM processed_sources WHERE id=?1",
                params![clean_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed to query processed_sources: {e}"))?;
        Ok(found.is_some())
    }

    pub fn mark_processed(&mut self, source_id: &str, status: &str) -> Result<(), String> {
        let clean_id = field(source_id, "sourceId", 450, false)?;
        let clean_status = field(status, "status", 40, false)?;
        let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        self.conn
            .execute(
                "INSERT INTO processed_sources(id,status,updated_at) VALUES(?1,?2,?3)
                 ON CONFLICT(id) DO UPDATE SET status=excluded.status,updated_at=excluded.updated_at",
                params![clean_id, clean_status, now],
            )
            .map_err(|e| format!("Failed to mark processed source: {e}"))?;
        Ok(())
    }
}

fn resolve_database_path(database_path: Option<String>) -> Result<PathBuf, String> {
    if let Some(explicit) = database_path {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            return Ok(PathBuf::from(trimmed));
        }
    }
    let dsh_home = crate::sidecar::default_dsh_home()
        .ok_or_else(|| "Unable to resolve DSH_HOME for memory database".to_string())?;
    Ok(dsh_home.join("memory").join("memory.sqlite"))
}

#[tauri::command]
pub async fn memory_put(
    database_path: Option<String>,
    input: MemoryPutInput,
) -> Result<MemoryRecord, String> {
    tokio::task::spawn_blocking(move || {
        let path = resolve_database_path(database_path)?;
        let mut store = MemoryStore::open(&path)?;
        store.put(input)
    })
    .await
    .map_err(|e| format!("memory_put task failed: {e}"))?
}

#[tauri::command]
pub async fn memory_search(
    database_path: Option<String>,
    query: String,
    project: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<MemoryRecord>, String> {
    tokio::task::spawn_blocking(move || {
        let path = resolve_database_path(database_path)?;
        let store = MemoryStore::open(&path)?;
        store.search(&query, project.as_deref(), limit)
    })
    .await
    .map_err(|e| format!("memory_search task failed: {e}"))?
}

#[tauri::command]
pub async fn memory_list(
    database_path: Option<String>,
    project: Option<String>,
    scope: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<MemoryRecord>, String> {
    tokio::task::spawn_blocking(move || {
        let path = resolve_database_path(database_path)?;
        let store = MemoryStore::open(&path)?;
        store.list(project.as_deref(), scope.as_deref(), limit)
    })
    .await
    .map_err(|e| format!("memory_list task failed: {e}"))?
}

#[tauri::command]
pub async fn memory_delete(
    database_path: Option<String>,
    id: Option<String>,
    scope: Option<String>,
    project: Option<String>,
    key: Option<String>,
) -> Result<bool, String> {
    tokio::task::spawn_blocking(move || {
        let path = resolve_database_path(database_path)?;
        let mut store = MemoryStore::open(&path)?;
        store.delete(
            id.as_deref(),
            scope.as_deref(),
            project.as_deref(),
            key.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("memory_delete task failed: {e}"))?
}

#[tauri::command]
pub async fn memory_status(database_path: Option<String>) -> Result<MemoryStatus, String> {
    tokio::task::spawn_blocking(move || {
        let path = resolve_database_path(database_path)?;
        let store = MemoryStore::open(&path)?;
        store.status()
    })
    .await
    .map_err(|e| format!("memory_status task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_db_path(label: &str) -> (PathBuf, PathBuf) {
        let unique = format!(
            "gm-mem-test-{label}-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let dir = std::env::temp_dir().join(unique);
        std::fs::create_dir_all(&dir).unwrap();
        let db = dir.join("memory.sqlite");
        (dir, db)
    }

    fn sample_source() -> MemorySource {
        MemorySource {
            session_id: "sess-1".to_string(),
            event_id: "evt-1".to_string(),
            quote: "User stated preference".to_string(),
        }
    }

    #[test]
    fn schema_application_id_and_foreign_db_rejection() {
        let (dir, db_path) = temp_db_path("schema");
        {
            let store = MemoryStore::open(&db_path).expect("open fresh store");
            let status = store.status().expect("status");
            assert_eq!(status.application_id, APPLICATION_ID);
            assert_eq!(status.user_version, 1);
            assert_eq!(status.total, 0);
            assert_eq!(status.global, 0);
            assert_eq!(status.project, 0);
            assert_eq!(status.processed_sources, 0);
        }

        // Foreign DB with tables and application_id == 0 must be rejected.
        let foreign_path = dir.join("foreign.sqlite");
        {
            let conn = Connection::open(&foreign_path).unwrap();
            conn.execute_batch("CREATE TABLE unrelated (id INTEGER PRIMARY KEY);")
                .unwrap();
        }
        let err = match MemoryStore::open(&foreign_path) {
            Ok(_) => panic!("foreign DB with existing table must fail"),
            Err(e) => e,
        };
        assert!(err.contains("another application"), "got: {err}");

        // Foreign DB with different application_id must be rejected.
        let other_app_path = dir.join("other_app.sqlite");
        {
            let conn = Connection::open(&other_app_path).unwrap();
            conn.execute_batch("PRAGMA application_id = 42;").unwrap();
        }
        let err2 = match MemoryStore::open(&other_app_path) {
            Ok(_) => panic!("foreign application_id must fail"),
            Err(e) => e,
        };
        assert!(err2.contains("another application"), "got: {err2}");

        // Higher user_version must be rejected.
        let future_path = dir.join("future.sqlite");
        {
            let conn = Connection::open(&future_path).unwrap();
            conn.execute_batch(&format!(
                "PRAGMA application_id = {APPLICATION_ID}; PRAGMA user_version = 2;"
            ))
            .unwrap();
        }
        let err3 = match MemoryStore::open(&future_path) {
            Ok(_) => panic!("future schema version must fail"),
            Err(e) => e,
        };
        assert!(err3.contains("newer"), "got: {err3}");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn secret_rejection_across_patterns() {
        let gm_secret = format!("{}{}", "gm1_", "test_secret_1234567890");
        let pem_secret = format!(
            "{}PRIVATE KEY{}\nABC\n{}END PRIVATE KEY{}",
            "-----BEGIN ", "-----", "-----", "-----"
        );
        let sk_secret = format!("{}{}", "sk-", "abcdefghijklmnop123456");
        let aws_secret = format!("{}{}", "AKIA", "0123456789ABCDEF");
        let jwt_secret = format!(
            "{}.{}.{}",
            "eyJaaaaaaaaaaaa", "eyJbbbbbbbbbbbb", "cccccccccccc"
        );
        let db_uri = format!("{}user:superpass123@localhost/db", "postgres://");
        let bearer_secret = format!("{} {}", "Bearer", "abcdefghijklmnop");
        let kv_ru = format!("{} = {}", "пароль", "supersecret99");
        let qs_secret = format!("https://example.com/cb?api_key={}", "secret_value_123");

        let samples = [
            gm_secret,
            pem_secret,
            sk_secret,
            aws_secret,
            jwt_secret,
            db_uri,
            bearer_secret,
            kv_ru,
            qs_secret,
        ];

        let mut store = MemoryStore::open(Path::new(":memory:")).unwrap();
        for (idx, sample) in samples.iter().enumerate() {
            assert!(
                contains_secret(sample),
                "expected sample #{idx} to be detected as secret"
            );
            let res = store.put(MemoryPutInput {
                key: format!("secret-key-{idx}"),
                text: format!("Do not store {sample}"),
                category: "fact".to_string(),
                scope: "global".to_string(),
                project: None,
                keywords: None,
                source: sample_source(),
                confidence: Some(0.9),
            });
            assert!(res.is_err(), "put should reject secret sample #{idx}");
        }
    }

    #[test]
    fn normalize_project_paths() {
        assert_eq!(normalize_project(None).unwrap(), "");
        assert_eq!(normalize_project(Some("")).unwrap(), "");
        assert!(normalize_project(Some("relative/path")).is_err());
        assert!(normalize_project(Some("C:\\bad\0path")).is_err());

        assert_eq!(
            normalize_project(Some("C:/Users/synthetic-user/Repo/")).unwrap(),
            r"c:\users\synthetic-user\repo"
        );
        assert_eq!(
            normalize_project(Some(r"C:\")).unwrap(),
            r"c:\"
        );
        assert_eq!(
            normalize_project(Some(r"\\Server\Share\Folder\")).unwrap(),
            r"\\server\share\folder"
        );
        assert_eq!(
            normalize_project(Some("/var/tmp/MyRepo/sub/../")).unwrap(),
            "/var/tmp/MyRepo"
        );
        assert_eq!(normalize_project(Some("/")).unwrap(), "/");

        // Canonicalization on real temp subdir strips verbatim prefix on Windows.
        let (dir, _) = temp_db_path("norm");
        let norm = normalize_project(Some(dir.to_str().unwrap())).unwrap();
        assert!(!norm.starts_with(r"\\?\"), "verbatim prefix leaked: {norm}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn put_upsert_search_russian_and_english_list_delete() {
        let (dir, db_path) = temp_db_path("crud");
        let project_dir = dir.join("proj-a");
        let other_dir = dir.join("proj-b");
        std::fs::create_dir_all(&project_dir).unwrap();
        std::fs::create_dir_all(&other_dir).unwrap();

        let proj_str = project_dir.to_string_lossy().to_string();
        let other_str = other_dir.to_string_lossy().to_string();

        let mut store = MemoryStore::open(&db_path).unwrap();

        // Global memory in Russian using 'ё'
        let g1 = store
            .put(MemoryPutInput {
                key: "style".to_string(),
                text: "Предпочитает чёткие и короткие ответы без воды".to_string(),
                category: "preference".to_string(),
                scope: "global".to_string(),
                project: None,
                keywords: Some(vec!["ответы".to_string(), "стиль".to_string()]),
                source: sample_source(),
                confidence: Some(0.95),
            })
            .unwrap();

        // Project memory in English
        let p1 = store
            .put(MemoryPutInput {
                key: "deploy-target".to_string(),
                text: "Production builds deploy via Docker Compose over SSH".to_string(),
                category: "project".to_string(),
                scope: "project".to_string(),
                project: Some(proj_str.clone()),
                keywords: Some(vec!["docker".to_string(), "ui".to_string()]),
                source: sample_source(),
                confidence: None,
            })
            .unwrap();
        assert_eq!(p1.confidence, 1.0);

        // Upsert same (scope, project, key) preserves ID and createdAt
        let p1_updated = store
            .put(MemoryPutInput {
                key: "DEPLOY-TARGET".to_string(),
                text: "Staging and production builds deploy via Docker Compose over SSH"
                    .to_string(),
                category: "project".to_string(),
                scope: "project".to_string(),
                project: Some(proj_str.clone()),
                keywords: Some(vec!["docker".to_string(), "ssh".to_string()]),
                source: sample_source(),
                confidence: Some(0.85),
            })
            .unwrap();
        assert_eq!(p1_updated.id, p1.id);
        assert_eq!(p1_updated.created_at, p1.created_at);

        // Search with Russian 'е' instead of 'ё' and inflected ending + stopwords
        let ru_hits = store
            .search(
                "пожалуйста расскажи какие четким ответами предпочитаем",
                Some(&proj_str),
                None,
            )
            .unwrap();
        assert_eq!(ru_hits.len(), 1);
        assert_eq!(ru_hits[0].id, g1.id);

        // Search English scoped to project_dir vs other_dir
        let en_hits_a = store.search("docker compose", Some(&proj_str), None).unwrap();
        assert_eq!(en_hits_a.len(), 1);
        assert_eq!(en_hits_a[0].id, p1.id);

        let en_hits_b = store.search("docker compose", Some(&other_str), None).unwrap();
        assert!(en_hits_b.is_empty());

        // List scoped
        let listed_all_a = store.list(Some(&proj_str), None, None).unwrap();
        assert_eq!(listed_all_a.len(), 2);
        let listed_proj_only = store
            .list(Some(&proj_str), Some("project"), None)
            .unwrap();
        assert_eq!(listed_proj_only.len(), 1);
        let listed_global_only = store.list(None, Some("global"), None).unwrap();
        assert_eq!(listed_global_only.len(), 1);

        // Status counts
        let st = store.status().unwrap();
        assert_eq!(st.total, 2);
        assert_eq!(st.global, 1);
        assert_eq!(st.project, 1);

        // Delete project memory by key, global by id
        assert!(store
            .delete(None, Some("project"), Some(&proj_str), Some("deploy-target"))
            .unwrap());
        assert!(!store
            .delete(None, Some("project"), Some(&proj_str), Some("deploy-target"))
            .unwrap());
        assert!(store
            .search("docker compose", Some(&proj_str), None)
            .unwrap()
            .is_empty());

        assert!(store.delete(Some(&g1.id), Some("global"), None, None).unwrap());
        let st_after = store.status().unwrap();
        assert_eq!(st_after.total, 0);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
