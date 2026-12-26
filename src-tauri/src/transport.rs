use futures_util::FutureExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, VecDeque};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tauri::State;
use tokio_util::sync::CancellationToken;
use url::Url;

const DEFAULT_TIMEOUT_MS: u64 = 30_000;
const DEFAULT_STREAM_IDLE_TIMEOUT_MS: u64 = 30_000;
const TELEMETRY_CAPACITY: usize = 200;
const MAX_ERROR_BODY_BYTES: usize = 16 * 1024;
const OUTCOME_UNKNOWN_CODE: &str = "TRANSPORT_OUTCOME_UNKNOWN";
const CONNECT_ERROR_CODE: &str = "TRANSPORT_CONNECT_ERROR";
const ABORTED_CODE: &str = "ABORTED";

fn default_timeout_ms() -> u64 {
    DEFAULT_TIMEOUT_MS
}

fn default_stream_idle_timeout_ms() -> u64 {
    DEFAULT_STREAM_IDLE_TIMEOUT_MS
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum RetryMode {
    #[default]
    Normal,
    Always,
    Never,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RetryPolicy {
    #[serde(default)]
    pub mode: RetryMode,
    #[serde(default = "default_max_retries")]
    pub max_retries: u32,
    #[serde(default = "default_initial_delay_ms")]
    pub initial_delay_ms: u64,
    #[serde(default = "default_max_delay_ms")]
    pub max_delay_ms: u64,
}

fn default_max_retries() -> u32 {
    1
}

fn default_initial_delay_ms() -> u64 {
    150
}

fn default_max_delay_ms() -> u64 {
    2_000
}

impl Default for RetryPolicy {
    fn default() -> Self {
        Self {
            mode: RetryMode::Normal,
            max_retries: default_max_retries(),
            initial_delay_ms: default_initial_delay_ms(),
            max_delay_ms: default_max_delay_ms(),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum ProxyMode {
    #[default]
    Direct,
    System,
    Manual,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProxyConfig {
    #[serde(default)]
    pub mode: ProxyMode,
    pub url: Option<String>,
    #[serde(default)]
    pub bypass: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CacheAffinityConfig {
    pub enabled: bool,
    #[serde(default)]
    pub models: Vec<String>,
    pub session_id: String,
    pub prompt_cache_key: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransportRequest {
    pub request_id: String,
    pub endpoint: String,
    pub api_key: String,
    pub model: String,
    pub body_json: Value,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    #[serde(default = "default_timeout_ms")]
    pub timeout_ms: u64,
    #[serde(default = "default_stream_idle_timeout_ms")]
    pub stream_idle_timeout_ms: u64,
    #[serde(default)]
    pub retry_policy: RetryPolicy,
    #[serde(default)]
    pub proxy: ProxyConfig,
    pub affinity: Option<CacheAffinityConfig>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AttemptPhase {
    PreSend,
    Dispatched,
    HeadersReceived,
    Streaming,
    Completed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum SseStreamEvent {
    #[serde(rename_all = "camelCase")]
    ResponseStarted { status: u16 },
    #[serde(rename_all = "camelCase")]
    TextDelta { text: String },
    #[serde(rename_all = "camelCase")]
    ReasoningDelta { text: String },
    #[serde(rename_all = "camelCase")]
    ToolCallDelta {
        index: u32,
        id: Option<String>,
        name: Option<String>,
        arguments_delta: String,
    },
    #[serde(rename_all = "camelCase")]
    Usage { usage: Value },
    #[serde(rename_all = "camelCase")]
    Finish { finish_reason: String },
    #[serde(rename_all = "camelCase")]
    Interrupted {
        partial_text: String,
        partial_reasoning: String,
    },
    #[serde(rename_all = "camelCase")]
    Error {
        code: String,
        message: String,
        partial_text: String,
        partial_reasoning: String,
        outcome_unknown: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        status: Option<u16>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ghostmetal_state: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        raw_body: Option<String>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TransportTelemetryRecord {
    pub request_id: String,
    pub model: String,
    pub endpoint: String,
    pub status: Option<u16>,
    pub connect_ms: Option<u64>,
    pub ttfb_ms: Option<u64>,
    pub total_ms: u64,
    pub attempts: u32,
    pub body_bytes: usize,
    pub body_sha256: String,
    pub cache_headers: HashMap<String, String>,
    pub outcome: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TransportResult {
    pub finish_reason: String,
    pub text: String,
    pub reasoning: String,
    pub usage: Option<Value>,
    pub telemetry: TransportTelemetryRecord,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TransportError {
    pub code: String,
    pub message: String,
    pub partial_text: String,
    pub partial_reasoning: String,
    pub outcome_unknown: bool,
    pub attempts: u32,
    pub status: Option<u16>,
    pub telemetry: Option<TransportTelemetryRecord>,
}

impl std::fmt::Display for TransportError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for TransportError {}

pub struct TransportManager {
    active: Mutex<HashMap<String, (u64, CancellationToken)>>,
    next_token_id: AtomicU64,
    telemetry: Mutex<VecDeque<TransportTelemetryRecord>>,
    telemetry_path: Option<PathBuf>,
}

impl Default for TransportManager {
    fn default() -> Self {
        Self::new()
    }
}

impl TransportManager {
    pub fn new() -> Self {
        Self {
            active: Mutex::new(HashMap::new()),
            next_token_id: AtomicU64::new(1),
            telemetry: Mutex::new(VecDeque::with_capacity(TELEMETRY_CAPACITY)),
            telemetry_path: None,
        }
    }

    pub fn with_telemetry_path(telemetry_path: PathBuf) -> Self {
        Self {
            active: Mutex::new(HashMap::new()),
            next_token_id: AtomicU64::new(1),
            telemetry: Mutex::new(VecDeque::with_capacity(TELEMETRY_CAPACITY)),
            telemetry_path: Some(telemetry_path),
        }
    }

    pub fn register_token(&self, request_id: &str) -> (u64, CancellationToken) {
        let token_id = self.next_token_id.fetch_add(1, Ordering::Relaxed);
        let token = CancellationToken::new();
        if let Ok(mut map) = self.active.lock() {
            if let Some((_, previous)) = map.insert(request_id.to_string(), (token_id, token.clone()))
            {
                previous.cancel();
            }
        }
        (token_id, token)
    }

    pub fn remove_token(&self, request_id: &str, token_id: u64) {
        if let Ok(mut map) = self.active.lock() {
            if let Some((current_id, _)) = map.get(request_id) {
                if *current_id == token_id {
                    map.remove(request_id);
                }
            }
        }
    }

    pub fn cancel(&self, request_id: &str) -> bool {
        if let Ok(map) = self.active.lock() {
            if let Some((_, token)) = map.get(request_id) {
                token.cancel();
                return true;
            }
        }
        false
    }

    pub fn cancel_all(&self) {
        if let Ok(mut map) = self.active.lock() {
            for (_, (_, token)) in map.drain() {
                token.cancel();
            }
        }
    }

    pub fn record_telemetry(&self, record: TransportTelemetryRecord) {
        if let Some(path) = &self.telemetry_path {
            if let Some(parent) = path.parent() {
                let _ = fs::create_dir_all(parent);
            }
            if let Ok(line) = serde_json::to_string(&record) {
                if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
                    let _ = writeln!(file, "{line}");
                }
            }
        }
        if let Ok(mut queue) = self.telemetry.lock() {
            while queue.len() >= TELEMETRY_CAPACITY {
                queue.pop_front();
            }
            queue.push_back(record);
        }
    }

    pub fn telemetry_snapshot(&self) -> Vec<TransportTelemetryRecord> {
        self.telemetry
            .lock()
            .map(|q| q.iter().cloned().collect())
            .unwrap_or_default()
    }
}

struct ActiveTokenGuard<'a> {
    manager: &'a TransportManager,
    request_id: String,
    token_id: u64,
}

impl Drop for ActiveTokenGuard<'_> {
    fn drop(&mut self) {
        self.manager.remove_token(&self.request_id, self.token_id);
    }
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

pub fn legacy_affinity_key(session_id: &str) -> String {
    let digest = sha256_hex(session_id.as_bytes());
    format!("gm-{}", &digest[..40])
}

/// Injects session cache-affinity headers and `prompt_cache_key` when enabled
/// for a configured model without mutating `messages`, `reasoning_effort`, or images.
pub fn apply_cache_affinity(
    model: &str,
    body_json: &mut Value,
    headers: &mut HashMap<String, String>,
    affinity: Option<&CacheAffinityConfig>,
) -> Option<String> {
    let cfg = affinity?;
    if !cfg.enabled || cfg.session_id.trim().is_empty() {
        return None;
    }
    if !cfg.models.iter().any(|m| m == "*" || m == model) {
        return None;
    }

    let obj = body_json.as_object_mut()?;
    if let Some(body_model) = obj.get("model").and_then(Value::as_str) {
        if !cfg.models.iter().any(|m| m == "*" || m == body_model) {
            return None;
        }
    }

    let legacy = legacy_affinity_key(&cfg.session_id);
    let resolved_key = obj
        .get("prompt_cache_key")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .or_else(|| {
            cfg.prompt_cache_key
                .as_deref()
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
        })
        .unwrap_or_else(|| legacy.clone());

    for target in ["x-session-affinity", "session_id"] {
        let matching_key = headers
            .keys()
            .find(|k| k.eq_ignore_ascii_case(target))
            .cloned();
        let should_set = match matching_key.as_deref().and_then(|k| headers.get(k)) {
            None => true,
            Some(existing) => {
                existing.is_empty() || existing == &cfg.session_id || existing == &legacy
            }
        };
        if should_set {
            if let Some(prev) = matching_key {
                if prev != target {
                    headers.remove(&prev);
                }
            }
            headers.insert(target.to_string(), resolved_key.clone());
        }
    }

    let missing_prompt_cache_key = match obj.get("prompt_cache_key") {
        None => true,
        Some(Value::Null) => true,
        _ => false,
    };
    if missing_prompt_cache_key {
        obj.insert(
            "prompt_cache_key".to_string(),
            Value::String(resolved_key.clone()),
        );
    }

    Some(resolved_key)
}

fn wildcard_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let (mut star_pi, mut star_ti) = (None, 0usize);

    while ti < t.len() {
        if pi < p.len() && p[pi] == t[ti] {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star_pi = Some(pi);
            star_ti = ti;
            pi += 1;
        } else if let Some(sp) = star_pi {
            pi = sp + 1;
            star_ti += 1;
            ti = star_ti;
        } else {
            return false;
        }
    }

    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

fn host_matches_bypass_pattern(host: &str, port: u16, pattern_raw: &str) -> bool {
    let pattern = pattern_raw.trim();
    if pattern.is_empty() {
        return false;
    }
    if pattern.eq_ignore_ascii_case("<local>") {
        return !host.contains('.');
    }

    let (host_pat, port_pat) = if !pattern.starts_with('[') {
        if let Some((h, p)) = pattern.rsplit_once(':') {
            if let Ok(parsed_port) = p.parse::<u16>() {
                (h, Some(parsed_port))
            } else {
                (pattern, None)
            }
        } else {
            (pattern, None)
        }
    } else {
        (pattern, None)
    };

    if let Some(expected_port) = port_pat {
        if port != expected_port {
            return false;
        }
    }

    let host_l = host.trim_matches(['[', ']']).to_ascii_lowercase();
    let pat_l = host_pat.trim_matches(['[', ']']).to_ascii_lowercase();
    if pat_l == "*" {
        return true;
    }
    if let Some(suffix) = pat_l.strip_prefix('.') {
        return host_l == suffix || host_l.ends_with(&pat_l);
    }
    if pat_l.contains('*') {
        return wildcard_match(&pat_l, &host_l);
    }
    host_l == pat_l
}

fn endpoint_is_bypassed(endpoint: &Url, bypass: &[String]) -> bool {
    let Some(host) = endpoint.host_str() else {
        return false;
    };
    let Some(port) = endpoint.port_or_known_default() else {
        return false;
    };
    bypass
        .iter()
        .any(|pattern| host_matches_bypass_pattern(host, port, pattern))
}

fn normalize_manual_proxy_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Manual proxy URL is empty".to_string());
    }
    let candidate = if trimmed.contains("://") {
        trimmed.to_string()
    } else {
        format!("http://{trimmed}")
    };
    let parsed = Url::parse(&candidate).map_err(|e| format!("Invalid proxy URL: {e}"))?;
    let scheme = parsed.scheme().to_ascii_lowercase();
    if !matches!(scheme.as_str(), "http" | "https" | "socks5" | "socks5h") {
        return Err(format!("Unsupported proxy scheme: {scheme}"));
    }
    if parsed.host_str().is_none() {
        return Err("Proxy URL has no host".to_string());
    }
    Ok(parsed.to_string())
}

fn resolve_proxy_url(endpoint: &Url, proxy: &ProxyConfig) -> Result<Option<String>, String> {
    match proxy.mode {
        ProxyMode::Direct => Ok(None),
        ProxyMode::Manual => {
            if endpoint_is_bypassed(endpoint, &proxy.bypass) {
                return Ok(None);
            }
            let raw = proxy
                .url
                .as_deref()
                .ok_or_else(|| "Manual proxy mode requires a proxy URL".to_string())?;
            normalize_manual_proxy_url(raw).map(Some)
        }
        ProxyMode::System => {
            let sys = crate::proxy::read_system_proxy()?;
            if !sys.enabled {
                return Ok(None);
            }
            let mut combined_bypass = sys.bypass;
            combined_bypass.extend(proxy.bypass.iter().cloned());
            if endpoint_is_bypassed(endpoint, &combined_bypass) {
                return Ok(None);
            }
            let selected = match endpoint.scheme().to_ascii_lowercase().as_str() {
                "https" => sys.https.or(sys.http).or(sys.socks),
                "http" => sys.http.or(sys.socks),
                _ => None,
            };
            Ok(selected)
        }
    }
}

fn build_http_client(
    endpoint: &Url,
    proxy: &ProxyConfig,
    connect_timeout_ms: u64,
) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy();
    if connect_timeout_ms > 0 {
        builder = builder.connect_timeout(Duration::from_millis(connect_timeout_ms));
    }
    if let Some(proxy_url) = resolve_proxy_url(endpoint, proxy)? {
        let reqwest_proxy =
            reqwest::Proxy::all(&proxy_url).map_err(|e| format!("Invalid proxy config: {e}"))?;
        builder = builder.proxy(reqwest_proxy);
    }
    builder
        .build()
        .map_err(|e| format!("Failed to construct HTTP client: {e}"))
}

#[derive(Default)]
struct SseLineParser {
    raw_buf: Vec<u8>,
    data_lines: Vec<String>,
    saw_done: bool,
    observed_finish_reason: Option<String>,
    last_usage: Option<Value>,
    partial_text: String,
    partial_reasoning: String,
    stream_error: Option<(Option<String>, String)>,
}

impl SseLineParser {
    fn push_chunk(&mut self, bytes: &[u8], out: &mut Vec<SseStreamEvent>) -> bool {
        let mut semantic_activity = false;
        self.raw_buf.extend_from_slice(bytes);
        while let Some(pos) = self.raw_buf.iter().position(|&b| b == b'\n') {
            let mut line_bytes: Vec<u8> = self.raw_buf.drain(..=pos).collect();
            if line_bytes.last() == Some(&b'\n') {
                line_bytes.pop();
            }
            if line_bytes.last() == Some(&b'\r') {
                line_bytes.pop();
            }
            let line = String::from_utf8_lossy(&line_bytes);
            if self.process_line(&line, out) {
                semantic_activity = true;
            }
        }
        semantic_activity
    }

    fn finish(&mut self, out: &mut Vec<SseStreamEvent>) -> bool {
        let mut semantic_activity = false;
        if !self.raw_buf.is_empty() {
            let mut line_bytes = std::mem::take(&mut self.raw_buf);
            if line_bytes.last() == Some(&b'\r') {
                line_bytes.pop();
            }
            let line = String::from_utf8_lossy(&line_bytes);
            if self.process_line(&line, out) {
                semantic_activity = true;
            }
        }
        if !self.data_lines.is_empty() && self.dispatch_event(out) {
            semantic_activity = true;
        }
        semantic_activity
    }

    fn process_line(&mut self, line: &str, out: &mut Vec<SseStreamEvent>) -> bool {
        if line.is_empty() {
            return self.dispatch_event(out);
        }
        if line.starts_with(':') {
            // SSE comment / heartbeat: never triggers semantic activity.
            return false;
        }
        if let Some(rest) = line.strip_prefix("data:") {
            let value = rest.strip_prefix(' ').unwrap_or(rest);
            self.data_lines.push(value.to_string());
        }
        false
    }

    fn dispatch_event(&mut self, out: &mut Vec<SseStreamEvent>) -> bool {
        if self.data_lines.is_empty() {
            return false;
        }
        let payload = self.data_lines.join("\n");
        self.data_lines.clear();

        let trimmed = payload.trim();
        if trimmed.is_empty() {
            return false;
        }
        if trimmed == "[DONE]" {
            self.saw_done = true;
            return false;
        }

        let Ok(json) = serde_json::from_str::<Value>(trimmed) else {
            return false;
        };

        if let Some(err_obj) = json.get("error").filter(|v| !v.is_null()) {
            let code = err_obj
                .get("code")
                .and_then(Value::as_str)
                .map(ToString::to_string);
            let msg = err_obj
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("Upstream SSE stream returned an error payload")
                .to_string();
            self.stream_error = Some((code, msg));
            return false;
        }

        let mut semantic_activity = false;

        if let Some(usage) = json.get("usage").filter(|v| !v.is_null()) {
            self.last_usage = Some(usage.clone());
            out.push(SseStreamEvent::Usage {
                usage: usage.clone(),
            });
            semantic_activity = true;
        }

        if let Some(choice) = json
            .get("choices")
            .and_then(Value::as_array)
            .and_then(|arr| arr.first())
        {
            if let Some(delta) = choice.get("delta") {
                if let Some(content) = delta.get("content").and_then(Value::as_str) {
                    if !content.is_empty() {
                        self.partial_text.push_str(content);
                        out.push(SseStreamEvent::TextDelta {
                            text: content.to_string(),
                        });
                        semantic_activity = true;
                    }
                }

                let reasoning = delta
                    .get("reasoning_content")
                    .and_then(Value::as_str)
                    .or_else(|| delta.get("reasoning").and_then(Value::as_str));
                if let Some(r_text) = reasoning {
                    if !r_text.is_empty() {
                        self.partial_reasoning.push_str(r_text);
                        out.push(SseStreamEvent::ReasoningDelta {
                            text: r_text.to_string(),
                        });
                        semantic_activity = true;
                    }
                }

                if let Some(tool_calls) = delta.get("tool_calls").and_then(Value::as_array) {
                    for tc in tool_calls {
                        let index = tc.get("index").and_then(Value::as_u64).unwrap_or(0) as u32;
                        let id = tc.get("id").and_then(Value::as_str).map(ToString::to_string);
                        let function = tc.get("function");
                        let name = function
                            .and_then(|f| f.get("name"))
                            .and_then(Value::as_str)
                            .map(ToString::to_string);
                        let arguments_delta = function
                            .and_then(|f| f.get("arguments"))
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .to_string();
                        if id.is_some() || name.is_some() || !arguments_delta.is_empty() {
                            out.push(SseStreamEvent::ToolCallDelta {
                                index,
                                id,
                                name,
                                arguments_delta,
                            });
                            semantic_activity = true;
                        }
                    }
                }
            }

            if let Some(reason) = choice
                .get("finish_reason")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
            {
                self.observed_finish_reason = Some(reason.to_string());
                out.push(SseStreamEvent::Finish {
                    finish_reason: reason.to_string(),
                });
                semantic_activity = true;
            }
        }

        semantic_activity
    }
}

fn collect_cache_headers(headers: &reqwest::header::HeaderMap) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for (name, value) in headers {
        let lower = name.as_str().to_ascii_lowercase();
        if lower == "x-cache"
            || lower == "x-cache-status"
            || lower == "cf-cache-status"
            || lower == "x-session-affinity"
            || lower == "x-request-id"
            || lower.starts_with("x-prompt-cache")
            || lower.starts_with("x-ghostmetal")
        {
            if let Ok(v) = value.to_str() {
                out.insert(lower, v.to_string());
            }
        }
    }
    out
}

fn has_header_ci(headers: &HashMap<String, String>, target: &str) -> bool {
    headers.keys().any(|k| k.eq_ignore_ascii_case(target))
}

fn build_telemetry(
    request: &TransportRequest,
    status: Option<u16>,
    ttfb_ms: Option<u64>,
    overall_start: Instant,
    attempts: u32,
    body_bytes: usize,
    body_sha256: &str,
    cache_headers: HashMap<String, String>,
    outcome: &str,
) -> TransportTelemetryRecord {
    TransportTelemetryRecord {
        request_id: request.request_id.clone(),
        model: request.model.clone(),
        endpoint: request.endpoint.clone(),
        status,
        connect_ms: None,
        ttfb_ms,
        total_ms: overall_start.elapsed().as_millis() as u64,
        attempts,
        body_bytes,
        body_sha256: body_sha256.to_string(),
        cache_headers,
        outcome: outcome.to_string(),
    }
}

#[allow(clippy::too_many_arguments)]
fn fail_with_event<F>(
    on_event: &mut F,
    request: &TransportRequest,
    code: &str,
    message: String,
    partial_text: String,
    partial_reasoning: String,
    outcome_unknown: bool,
    attempts: u32,
    status: Option<u16>,
    ttfb_ms: Option<u64>,
    overall_start: Instant,
    body_bytes: usize,
    body_sha256: &str,
    cache_headers: HashMap<String, String>,
    outcome: &str,
) -> TransportError
where
    F: FnMut(SseStreamEvent),
{
    fail_with_event_details(
        on_event,
        request,
        code,
        message,
        partial_text,
        partial_reasoning,
        outcome_unknown,
        attempts,
        status,
        ttfb_ms,
        overall_start,
        body_bytes,
        body_sha256,
        cache_headers,
        outcome,
        None,
        None,
    )
}

#[allow(clippy::too_many_arguments)]
fn fail_with_event_details<F>(
    on_event: &mut F,
    request: &TransportRequest,
    code: &str,
    message: String,
    partial_text: String,
    partial_reasoning: String,
    outcome_unknown: bool,
    attempts: u32,
    status: Option<u16>,
    ttfb_ms: Option<u64>,
    overall_start: Instant,
    body_bytes: usize,
    body_sha256: &str,
    cache_headers: HashMap<String, String>,
    outcome: &str,
    ghostmetal_state: Option<String>,
    raw_body: Option<String>,
) -> TransportError
where
    F: FnMut(SseStreamEvent),
{
    let telemetry = build_telemetry(
        request,
        status,
        ttfb_ms,
        overall_start,
        attempts,
        body_bytes,
        body_sha256,
        cache_headers,
        outcome,
    );
    on_event(SseStreamEvent::Error {
        code: code.to_string(),
        message: message.clone(),
        partial_text: partial_text.clone(),
        partial_reasoning: partial_reasoning.clone(),
        outcome_unknown,
        status,
        ghostmetal_state,
        raw_body,
    });
    TransportError {
        code: code.to_string(),
        message,
        partial_text,
        partial_reasoning,
        outcome_unknown,
        attempts,
        status,
        telemetry: Some(telemetry),
    }
}

fn abort_with_event<F>(
    on_event: &mut F,
    request: &TransportRequest,
    partial_text: String,
    partial_reasoning: String,
    attempts: u32,
    status: Option<u16>,
    ttfb_ms: Option<u64>,
    overall_start: Instant,
    body_bytes: usize,
    body_sha256: &str,
    cache_headers: HashMap<String, String>,
) -> TransportError
where
    F: FnMut(SseStreamEvent),
{
    let telemetry = build_telemetry(
        request,
        status,
        ttfb_ms,
        overall_start,
        attempts,
        body_bytes,
        body_sha256,
        cache_headers,
        "interrupted",
    );
    on_event(SseStreamEvent::Interrupted {
        partial_text: partial_text.clone(),
        partial_reasoning: partial_reasoning.clone(),
    });
    TransportError {
        code: ABORTED_CODE.to_string(),
        message: "Request cancelled by user".to_string(),
        partial_text,
        partial_reasoning,
        outcome_unknown: false,
        attempts,
        status,
        telemetry: Some(telemetry),
    }
}

async fn read_bounded_error_body(
    mut response: reqwest::Response,
    cancel_token: &CancellationToken,
) -> String {
    let mut buf = Vec::new();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(2);
    loop {
        if buf.len() >= MAX_ERROR_BODY_BYTES {
            break;
        }
        tokio::select! {
            biased;
            _ = cancel_token.cancelled() => break,
            _ = tokio::time::sleep_until(deadline) => break,
            chunk = response.chunk() => {
                match chunk {
                    Ok(Some(bytes)) => {
                        let remaining = MAX_ERROR_BODY_BYTES - buf.len();
                        let take = bytes.len().min(remaining);
                        buf.extend_from_slice(&bytes[..take]);
                    }
                    Ok(None) | Err(_) => break,
                }
            }
        }
    }
    String::from_utf8_lossy(&buf).trim().to_string()
}

pub async fn execute_chat_stream<F>(
    request: &TransportRequest,
    cancel_token: CancellationToken,
    on_event: F,
) -> Result<TransportResult, TransportError>
where
    F: FnMut(SseStreamEvent),
{
    execute_chat_stream_with_retry_hook(request, cancel_token, on_event, |_| {}).await
}

async fn execute_chat_stream_with_retry_hook<F, R>(
    request: &TransportRequest,
    cancel_token: CancellationToken,
    mut on_event: F,
    mut on_pre_send_retry: R,
) -> Result<TransportResult, TransportError>
where
    F: FnMut(SseStreamEvent),
    R: FnMut(u32),
{
    let overall_start = Instant::now();

    let mut body_json = request.body_json.clone();
    let mut headers = request.headers.clone();
    apply_cache_affinity(
        &request.model,
        &mut body_json,
        &mut headers,
        request.affinity.as_ref(),
    );

    let body_bytes_vec = serde_json::to_vec(&body_json).map_err(|e| {
        fail_with_event(
            &mut on_event,
            request,
            "SERIALIZE_ERROR",
            format!("Failed to serialize request body: {e}"),
            String::new(),
            String::new(),
            false,
            0,
            None,
            None,
            overall_start,
            0,
            "",
            HashMap::new(),
            "serialize_error",
        )
    })?;
    let body_bytes = body_bytes_vec.len();
    let body_sha256 = sha256_hex(&body_bytes_vec);

    if cancel_token.is_cancelled() {
        return Err(abort_with_event(
            &mut on_event,
            request,
            String::new(),
            String::new(),
            0,
            None,
            None,
            overall_start,
            body_bytes,
            &body_sha256,
            HashMap::new(),
        ));
    }

    let endpoint_url = Url::parse(&request.endpoint).map_err(|e| {
        fail_with_event(
            &mut on_event,
            request,
            CONNECT_ERROR_CODE,
            format!("Invalid endpoint URL: {e}"),
            String::new(),
            String::new(),
            false,
            0,
            None,
            None,
            overall_start,
            body_bytes,
            &body_sha256,
            HashMap::new(),
            "invalid_endpoint",
        )
    })?;

    let timeout_ms = if request.timeout_ms == 0 {
        DEFAULT_TIMEOUT_MS
    } else {
        request.timeout_ms
    };
    let stream_idle_timeout_ms = if request.stream_idle_timeout_ms == 0 {
        DEFAULT_STREAM_IDLE_TIMEOUT_MS
    } else {
        request.stream_idle_timeout_ms
    };

    let client = build_http_client(&endpoint_url, &request.proxy, timeout_ms).map_err(|e| {
        fail_with_event(
            &mut on_event,
            request,
            CONNECT_ERROR_CODE,
            e,
            String::new(),
            String::new(),
            false,
            0,
            None,
            None,
            overall_start,
            body_bytes,
            &body_sha256,
            HashMap::new(),
            "proxy_config_error",
        )
    })?;

    let mut attempt: u32 = 0;

    loop {
        attempt += 1;
        let mut phase = AttemptPhase::PreSend;

        if cancel_token.is_cancelled() {
            return Err(abort_with_event(
                &mut on_event,
                request,
                String::new(),
                String::new(),
                attempt.saturating_sub(1),
                None,
                None,
                overall_start,
                body_bytes,
                &body_sha256,
                HashMap::new(),
            ));
        }

        let mut req_builder = client.post(endpoint_url.clone());
        for (k, v) in &headers {
            if k.eq_ignore_ascii_case("content-length") {
                continue;
            }
            req_builder = req_builder.header(k.as_str(), v.as_str());
        }
        if !has_header_ci(&headers, "content-type") {
            req_builder = req_builder.header("content-type", "application/json");
        }
        if !has_header_ci(&headers, "accept") {
            req_builder = req_builder.header("accept", "text/event-stream");
        }
        if !request.api_key.trim().is_empty() && !has_header_ci(&headers, "authorization") {
            req_builder =
                req_builder.header("authorization", format!("Bearer {}", request.api_key.trim()));
        }
        req_builder = req_builder.body(body_bytes_vec.clone());

        let send_start = Instant::now();
        let header_deadline = tokio::time::Instant::now() + Duration::from_millis(timeout_ms);

        enum SendOutcome {
            Response(Result<reqwest::Response, reqwest::Error>),
            Cancelled,
            HeaderTimeout,
        }

        let send_outcome = tokio::select! {
            biased;
            _ = cancel_token.cancelled() => SendOutcome::Cancelled,
            _ = tokio::time::sleep_until(header_deadline) => SendOutcome::HeaderTimeout,
            res = req_builder.send() => SendOutcome::Response(res),
        };

        let response = match send_outcome {
            SendOutcome::Cancelled => {
                return Err(abort_with_event(
                    &mut on_event,
                    request,
                    String::new(),
                    String::new(),
                    attempt,
                    None,
                    None,
                    overall_start,
                    body_bytes,
                    &body_sha256,
                    HashMap::new(),
                ));
            }
            SendOutcome::HeaderTimeout => {
                // Request may have already been dispatched on the socket before headers arrived.
                let _ = AttemptPhase::Dispatched;
                return Err(fail_with_event(
                    &mut on_event,
                    request,
                    OUTCOME_UNKNOWN_CODE,
                    format!(
                        "Pre-header response timeout after {timeout_ms}ms; автоматический повтор не выполнен"
                    ),
                    String::new(),
                    String::new(),
                    true,
                    attempt,
                    None,
                    None,
                    overall_start,
                    body_bytes,
                    &body_sha256,
                    HashMap::new(),
                    "outcome_unknown",
                ));
            }
            SendOutcome::Response(Err(err)) => {
                if err.is_connect() {
                    // Strictly PreSend: connection/DNS/proxy handshake failed before request bytes were sent.
                    debug_assert_eq!(phase, AttemptPhase::PreSend);
                    let can_retry = phase == AttemptPhase::PreSend
                        && request.retry_policy.mode != RetryMode::Never
                        && attempt <= request.retry_policy.max_retries
                        && !cancel_token.is_cancelled();

                    if can_retry {
                        on_pre_send_retry(attempt);
                        let shift = (attempt - 1).min(10);
                        let delay_ms = request
                            .retry_policy
                            .initial_delay_ms
                            .saturating_mul(1u64 << shift)
                            .min(request.retry_policy.max_delay_ms);
                        if delay_ms > 0 {
                            let cancelled_during_backoff = tokio::select! {
                                biased;
                                _ = cancel_token.cancelled() => true,
                                _ = tokio::time::sleep(Duration::from_millis(delay_ms)) => false,
                            };
                            if cancelled_during_backoff {
                                return Err(abort_with_event(
                                    &mut on_event,
                                    request,
                                    String::new(),
                                    String::new(),
                                    attempt,
                                    None,
                                    None,
                                    overall_start,
                                    body_bytes,
                                    &body_sha256,
                                    HashMap::new(),
                                ));
                            }
                        }
                        continue;
                    }

                    return Err(fail_with_event(
                        &mut on_event,
                        request,
                        CONNECT_ERROR_CODE,
                        format!("Pre-send connection error: {err}"),
                        String::new(),
                        String::new(),
                        false,
                        attempt,
                        None,
                        None,
                        overall_start,
                        body_bytes,
                        &body_sha256,
                        HashMap::new(),
                        "connect_error",
                    ));
                }

                // Any non-connect error from send() (reset after POST accepted, broken pipe,
                // incomplete message, etc.) is post-dispatch and MUST NOT retry.
                phase = AttemptPhase::Dispatched;
                let _ = phase;
                return Err(fail_with_event(
                    &mut on_event,
                    request,
                    OUTCOME_UNKNOWN_CODE,
                    format!("transport: {err}; автоматический повтор не выполнен"),
                    String::new(),
                    String::new(),
                    true,
                    attempt,
                    None,
                    None,
                    overall_start,
                    body_bytes,
                    &body_sha256,
                    HashMap::new(),
                    "outcome_unknown",
                ));
            }
            SendOutcome::Response(Ok(resp)) => resp,
        };

        phase = AttemptPhase::HeadersReceived;
        let _ = phase;
        let ttfb_ms = Some(send_start.elapsed().as_millis() as u64);
        let status = response.status();
        let status_code = status.as_u16();
        let cache_headers = collect_cache_headers(response.headers());

        if status.is_redirection() {
            let location = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("<missing>");
            return Err(fail_with_event(
                &mut on_event,
                request,
                OUTCOME_UNKNOWN_CODE,
                format!(
                    "Unexpected redirect HTTP {status_code} ({location}) after POST dispatch; автоматический повтор не выполнен"
                ),
                String::new(),
                String::new(),
                true,
                attempt,
                Some(status_code),
                ttfb_ms,
                overall_start,
                body_bytes,
                &body_sha256,
                cache_headers,
                "outcome_unknown",
            ));
        }

        if !status.is_success() {
            let ghostmetal_state = response
                .headers()
                .get("x-ghostmetal-state")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let err_body = read_bounded_error_body(response, &cancel_token).await;
            if cancel_token.is_cancelled() {
                return Err(abort_with_event(
                    &mut on_event,
                    request,
                    String::new(),
                    String::new(),
                    attempt,
                    Some(status_code),
                    ttfb_ms,
                    overall_start,
                    body_bytes,
                    &body_sha256,
                    cache_headers,
                ));
            }
            let mut message = if err_body.is_empty() {
                format!("Upstream returned HTTP {status_code}")
            } else {
                format!("Upstream returned HTTP {status_code}: {err_body}")
            };
            if let Some(ref st) = ghostmetal_state {
                if !message
                    .to_ascii_lowercase()
                    .contains(&st.to_ascii_lowercase())
                {
                    message.push_str(&format!(" [state: {st}]"));
                }
            }
            return Err(fail_with_event_details(
                &mut on_event,
                request,
                &format!("HTTP_{status_code}"),
                message,
                String::new(),
                String::new(),
                false,
                attempt,
                Some(status_code),
                ttfb_ms,
                overall_start,
                body_bytes,
                &body_sha256,
                cache_headers,
                &format!("http_{status_code}"),
                ghostmetal_state,
                Some(err_body),
            ));
        }

        on_event(SseStreamEvent::ResponseStarted {
            status: status_code,
        });

        let mut response = response;
        let mut parser = SseLineParser::default();
        let idle_duration = Duration::from_millis(stream_idle_timeout_ms);
        let mut semantic_idle_deadline = tokio::time::Instant::now() + idle_duration;
        let mut pending_events = Vec::new();

        loop {
            enum ChunkStep<B> {
                Chunk(Result<Option<B>, reqwest::Error>),
                Cancelled,
                IdleTimeout,
            }

            let step = tokio::select! {
                biased;
                _ = cancel_token.cancelled() => ChunkStep::Cancelled,
                _ = tokio::time::sleep_until(semantic_idle_deadline) => ChunkStep::IdleTimeout,
                res = response.chunk() => ChunkStep::Chunk(res),
            };

            match step {
                ChunkStep::Cancelled => {
                    return Err(abort_with_event(
                        &mut on_event,
                        request,
                        parser.partial_text,
                        parser.partial_reasoning,
                        attempt,
                        Some(status_code),
                        ttfb_ms,
                        overall_start,
                        body_bytes,
                        &body_sha256,
                        cache_headers,
                    ));
                }
                ChunkStep::IdleTimeout => {
                    return Err(fail_with_event(
                        &mut on_event,
                        request,
                        OUTCOME_UNKNOWN_CODE,
                        format!(
                            "stream idle timeout after {stream_idle_timeout_ms}ms; автоматический повтор не выполнен"
                        ),
                        parser.partial_text,
                        parser.partial_reasoning,
                        true,
                        attempt,
                        Some(status_code),
                        ttfb_ms,
                        overall_start,
                        body_bytes,
                        &body_sha256,
                        cache_headers,
                        "outcome_unknown",
                    ));
                }
                ChunkStep::Chunk(Ok(Some(bytes))) => {
                    pending_events.clear();
                    let semantic_activity = parser.push_chunk(&bytes, &mut pending_events);
                    for ev in pending_events.drain(..) {
                        on_event(ev);
                    }
                    if !parser.partial_text.is_empty() || !parser.partial_reasoning.is_empty() {
                        phase = AttemptPhase::Streaming;
                        let _ = phase;
                    }
                    if let Some((err_code, err_msg)) = parser.stream_error.take() {
                        let detail = match err_code {
                            Some(c) => format!("{c}: {err_msg}"),
                            None => err_msg,
                        };
                        return Err(fail_with_event(
                            &mut on_event,
                            request,
                            OUTCOME_UNKNOWN_CODE,
                            format!("transport: stream error ({detail}); автоматический повтор не выполнен"),
                            parser.partial_text,
                            parser.partial_reasoning,
                            true,
                            attempt,
                            Some(status_code),
                            ttfb_ms,
                            overall_start,
                            body_bytes,
                            &body_sha256,
                            cache_headers,
                            "outcome_unknown",
                        ));
                    }
                    if semantic_activity {
                        semantic_idle_deadline = tokio::time::Instant::now() + idle_duration;
                    }
                }
                ChunkStep::Chunk(Ok(None)) => {
                    pending_events.clear();
                    let _ = parser.finish(&mut pending_events);
                    for ev in pending_events.drain(..) {
                        on_event(ev);
                    }
                    if let Some((err_code, err_msg)) = parser.stream_error.take() {
                        let detail = match err_code {
                            Some(c) => format!("{c}: {err_msg}"),
                            None => err_msg,
                        };
                        return Err(fail_with_event(
                            &mut on_event,
                            request,
                            OUTCOME_UNKNOWN_CODE,
                            format!("transport: stream error ({detail}); автоматический повтор не выполнен"),
                            parser.partial_text,
                            parser.partial_reasoning,
                            true,
                            attempt,
                            Some(status_code),
                            ttfb_ms,
                            overall_start,
                            body_bytes,
                            &body_sha256,
                            cache_headers,
                            "outcome_unknown",
                        ));
                    }
                    if let Some(finish_reason) = parser.observed_finish_reason {
                        phase = AttemptPhase::Completed;
                        let _ = phase;
                        let telemetry = build_telemetry(
                            request,
                            Some(status_code),
                            ttfb_ms,
                            overall_start,
                            attempt,
                            body_bytes,
                            &body_sha256,
                            cache_headers,
                            "completed",
                        );
                        return Ok(TransportResult {
                            finish_reason,
                            text: parser.partial_text,
                            reasoning: parser.partial_reasoning,
                            usage: parser.last_usage,
                            telemetry,
                        });
                    }
                    return Err(fail_with_event(
                        &mut on_event,
                        request,
                        OUTCOME_UNKNOWN_CODE,
                        "Stream closed cleanly without finish_reason; автоматический повтор не выполнен"
                            .to_string(),
                        parser.partial_text,
                        parser.partial_reasoning,
                        true,
                        attempt,
                        Some(status_code),
                        ttfb_ms,
                        overall_start,
                        body_bytes,
                        &body_sha256,
                        cache_headers,
                        "outcome_unknown",
                    ));
                }
                ChunkStep::Chunk(Err(err)) => {
                    return Err(fail_with_event(
                        &mut on_event,
                        request,
                        OUTCOME_UNKNOWN_CODE,
                        format!("transport: {err}; автоматический повтор не выполнен"),
                        parser.partial_text,
                        parser.partial_reasoning,
                        true,
                        attempt,
                        Some(status_code),
                        ttfb_ms,
                        overall_start,
                        body_bytes,
                        &body_sha256,
                        cache_headers,
                        "outcome_unknown",
                    ));
                }
            }
        }
    }
}

#[tauri::command]
pub async fn transport_chat_stream(
    state: State<'_, TransportManager>,
    request: TransportRequest,
    on_event: Channel<SseStreamEvent>,
) -> Result<TransportResult, TransportError> {
    let (token_id, cancel_token) = state.register_token(&request.request_id);
    let _guard = ActiveTokenGuard {
        manager: state.inner(),
        request_id: request.request_id.clone(),
        token_id,
    };

    // Ensure future cancellation drops cleanly even if caller disconnects.
    let result = execute_chat_stream(&request, cancel_token, move |ev| {
        let _ = on_event.send(ev);
    })
    .fuse()
    .await;

    match &result {
        Ok(ok) => state.record_telemetry(ok.telemetry.clone()),
        Err(err) => {
            if let Some(telemetry) = &err.telemetry {
                state.record_telemetry(telemetry.clone());
            }
        }
    }
    result
}

#[tauri::command]
pub fn transport_cancel(
    state: State<'_, TransportManager>,
    request_id: String,
) -> Result<bool, String> {
    Ok(state.cancel(&request_id))
}

#[tauri::command]
pub fn transport_telemetry_snapshot(
    state: State<'_, TransportManager>,
) -> Result<Vec<TransportTelemetryRecord>, String> {
    Ok(state.telemetry_snapshot())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::AtomicUsize;
    use std::sync::Arc;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    fn synthetic_key() -> String {
        format!("{}{}", "gm1_", "synthetic_test_0001")
    }

    fn base_request(endpoint: String, policy: RetryPolicy) -> TransportRequest {
        TransportRequest {
            request_id: "req-test-1".to_string(),
            endpoint,
            api_key: synthetic_key(),
            model: "glm-5.3".to_string(),
            body_json: json!({
                "model": "glm-5.3",
                "messages": [{ "role": "user", "content": "Hello" }],
                "stream": true
            }),
            headers: HashMap::new(),
            timeout_ms: 3_000,
            stream_idle_timeout_ms: 3_000,
            retry_policy: policy,
            proxy: ProxyConfig {
                mode: ProxyMode::Direct,
                url: None,
                bypass: Vec::new(),
            },
            affinity: None,
        }
    }

    async fn read_http_request_head(stream: &mut tokio::net::TcpStream) -> Vec<u8> {
        let mut buf = Vec::new();
        let mut tmp = [0u8; 4096];
        let mut expected_total: Option<usize> = None;
        loop {
            let n = match stream.read(&mut tmp).await {
                Ok(0) | Err(_) => break,
                Ok(n) => n,
            };
            buf.extend_from_slice(&tmp[..n]);
            if expected_total.is_none() {
                if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                    let head_end = pos + 4;
                    let head_str = String::from_utf8_lossy(&buf[..head_end]);
                    let content_len = head_str
                        .lines()
                        .find_map(|line| {
                            let (k, v) = line.split_once(':')?;
                            if k.trim().eq_ignore_ascii_case("content-length") {
                                v.trim().parse::<usize>().ok()
                            } else {
                                None
                            }
                        })
                        .unwrap_or(0);
                    expected_total = Some(head_end + content_len);
                }
            }
            if let Some(total) = expected_total {
                if buf.len() >= total {
                    break;
                }
            }
        }
        buf
    }

    fn sse_delta_frame(text: &str) -> String {
        let chunk = json!({
            "choices": [{
                "delta": { "content": text },
                "finish_reason": Value::Null
            }]
        });
        format!("data: {chunk}\n\n")
    }

    fn sse_finish_frame(reason: &str) -> String {
        let chunk = json!({
            "choices": [{
                "delta": {},
                "finish_reason": reason
            }]
        });
        format!("data: {chunk}\n\ndata: [DONE]\n\n")
    }

    #[tokio::test]
    async fn accepted_post_immediate_tcp_reset_is_unknown_with_zero_retries() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let posts = Arc::new(AtomicUsize::new(0));
        let posts_srv = posts.clone();

        let server = tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let _ = read_http_request_head(&mut stream).await;
                posts_srv.fetch_add(1, Ordering::SeqCst);
                drop(stream);
            }
        });

        let req = base_request(
            format!("http://{addr}/v1/chat/completions"),
            RetryPolicy {
                mode: RetryMode::Always,
                max_retries: 2,
                initial_delay_ms: 1,
                max_delay_ms: 1,
            },
        );
        let mut events = Vec::new();
        let err = execute_chat_stream(&req, CancellationToken::new(), |ev| events.push(ev))
            .await
            .unwrap_err();

        server.abort();
        assert_eq!(posts.load(Ordering::SeqCst), 1);
        assert_eq!(err.code, OUTCOME_UNKNOWN_CODE);
        assert!(err.outcome_unknown);
        assert_eq!(err.attempts, 1);
        assert!(err.message.contains("автоматический повтор не выполнен"));
    }

    #[tokio::test]
    async fn http_200_no_sse_data_then_reset_is_unknown_even_with_always_policy() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let posts = Arc::new(AtomicUsize::new(0));
        let posts_srv = posts.clone();

        let server = tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let _ = read_http_request_head(&mut stream).await;
                posts_srv.fetch_add(1, Ordering::SeqCst);
                let _ = stream
                    .write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n")
                    .await;
                let _ = stream.flush().await;
                tokio::time::sleep(Duration::from_millis(20)).await;
                drop(stream);
            }
        });

        let req = base_request(
            format!("http://{addr}/v1/chat/completions"),
            RetryPolicy {
                mode: RetryMode::Always,
                max_retries: 3,
                initial_delay_ms: 1,
                max_delay_ms: 1,
            },
        );
        let err = execute_chat_stream(&req, CancellationToken::new(), |_| {})
            .await
            .unwrap_err();

        server.abort();
        assert_eq!(posts.load(Ordering::SeqCst), 1);
        assert_eq!(err.code, OUTCOME_UNKNOWN_CODE);
        assert!(err.outcome_unknown);
        assert_eq!(err.attempts, 1);
        assert!(err.message.contains("автоматический повтор не выполнен"));
    }

    #[tokio::test]
    async fn partial_sse_reset_preserves_exact_cyrillic_text_without_replay() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let posts = Arc::new(AtomicUsize::new(0));
        let posts_srv = posts.clone();
        let prefix = "Сохранённая часть";

        let server = tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let _ = read_http_request_head(&mut stream).await;
                posts_srv.fetch_add(1, Ordering::SeqCst);
                let frame = sse_delta_frame("Сохранённая часть");
                let chunk = format!("{:X}\r\n{}\r\n", frame.len(), frame);
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n{chunk}"
                );
                let _ = stream.write_all(resp.as_bytes()).await;
                let _ = stream.flush().await;
                tokio::time::sleep(Duration::from_millis(20)).await;
                drop(stream);
            }
        });

        let req = base_request(
            format!("http://{addr}/v1/chat/completions"),
            RetryPolicy {
                mode: RetryMode::Always,
                max_retries: 2,
                initial_delay_ms: 1,
                max_delay_ms: 1,
            },
        );
        let mut events = Vec::new();
        let err = execute_chat_stream(&req, CancellationToken::new(), |ev| events.push(ev))
            .await
            .unwrap_err();

        server.abort();
        assert_eq!(posts.load(Ordering::SeqCst), 1);
        assert_eq!(err.code, OUTCOME_UNKNOWN_CODE);
        assert!(err.outcome_unknown);
        assert_eq!(err.attempts, 1);
        assert_eq!(err.partial_text, prefix);
        assert!(err.message.contains("автоматический повтор не выполнен"));
        assert!(events.iter().any(|ev| matches!(
            ev,
            SseStreamEvent::TextDelta { text } if text == prefix
        )));
    }

    #[tokio::test]
    async fn clean_eof_without_finish_reason_is_unknown_with_zero_retries() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let posts = Arc::new(AtomicUsize::new(0));
        let posts_srv = posts.clone();

        let server = tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let _ = read_http_request_head(&mut stream).await;
                posts_srv.fetch_add(1, Ordering::SeqCst);
                let body = sse_delta_frame("Partial before EOF");
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(resp.as_bytes()).await;
                let _ = stream.shutdown().await;
            }
        });

        let req = base_request(
            format!("http://{addr}/v1/chat/completions"),
            RetryPolicy {
                mode: RetryMode::Normal,
                max_retries: 2,
                initial_delay_ms: 1,
                max_delay_ms: 1,
            },
        );
        let err = execute_chat_stream(&req, CancellationToken::new(), |_| {})
            .await
            .unwrap_err();

        server.abort();
        assert_eq!(posts.load(Ordering::SeqCst), 1);
        assert_eq!(err.code, OUTCOME_UNKNOWN_CODE);
        assert!(err.outcome_unknown);
        assert_eq!(err.attempts, 1);
        assert_eq!(err.partial_text, "Partial before EOF");
        assert!(err.message.contains("without finish_reason"));
        assert!(err.message.contains("автоматический повтор не выполнен"));
    }

    #[tokio::test]
    async fn accepted_post_redirect_307_is_not_followed_and_is_unknown() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let posts = Arc::new(AtomicUsize::new(0));
        let posts_srv = posts.clone();

        let server = tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let _ = read_http_request_head(&mut stream).await;
                posts_srv.fetch_add(1, Ordering::SeqCst);
                let resp = "HTTP/1.1 307 Temporary Redirect\r\nLocation: http://missing.fixture.invalid/v1/chat/completions\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                let _ = stream.write_all(resp.as_bytes()).await;
                let _ = stream.shutdown().await;
            }
        });

        let req = base_request(
            format!("http://{addr}/v1/chat/completions"),
            RetryPolicy {
                mode: RetryMode::Always,
                max_retries: 2,
                initial_delay_ms: 1,
                max_delay_ms: 1,
            },
        );
        let err = execute_chat_stream(&req, CancellationToken::new(), |_| {})
            .await
            .unwrap_err();

        server.abort();
        assert_eq!(posts.load(Ordering::SeqCst), 1);
        assert_eq!(err.code, OUTCOME_UNKNOWN_CODE);
        assert!(err.outcome_unknown);
        assert_eq!(err.attempts, 1);
        assert_eq!(err.status, Some(307));
        assert!(err.message.contains("автоматический повтор не выполнен"));
    }

    #[tokio::test]
    async fn pre_send_connect_failure_permits_bounded_retry_with_single_post() {
        let probe = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = probe.local_addr().unwrap().port();
        drop(probe);

        let posts = Arc::new(AtomicUsize::new(0));
        let posts_srv = posts.clone();
        let server_handle: Arc<Mutex<Option<tokio::task::JoinHandle<()>>>> =
            Arc::new(Mutex::new(None));
        let server_handle_hook = server_handle.clone();

        let req = base_request(
            format!("http://127.0.0.1:{port}/v1/chat/completions"),
            RetryPolicy {
                mode: RetryMode::Normal,
                max_retries: 1,
                initial_delay_ms: 5,
                max_delay_ms: 5,
            },
        );

        let result = execute_chat_stream_with_retry_hook(
            &req,
            CancellationToken::new(),
            |_| {},
            move |_failed_attempt| {
                let listener = std::net::TcpListener::bind(("127.0.0.1", port)).unwrap();
                listener.set_nonblocking(true).unwrap();
                let async_listener = TcpListener::from_std(listener).unwrap();
                let posts_inner = posts_srv.clone();
                let handle = tokio::spawn(async move {
                    if let Ok((mut stream, _)) = async_listener.accept().await {
                        let _ = read_http_request_head(&mut stream).await;
                        posts_inner.fetch_add(1, Ordering::SeqCst);
                        let body =
                            format!("{}{}", sse_delta_frame("Complete"), sse_finish_frame("stop"));
                        let resp = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            body.len(),
                            body
                        );
                        let _ = stream.write_all(resp.as_bytes()).await;
                        let _ = stream.shutdown().await;
                    }
                });
                *server_handle_hook.lock().unwrap() = Some(handle);
            },
        )
        .await
        .unwrap();

        if let Some(handle) = server_handle.lock().unwrap().take() {
            handle.abort();
        }
        assert_eq!(posts.load(Ordering::SeqCst), 1);
        assert_eq!(result.finish_reason, "stop");
        assert_eq!(result.text, "Complete");
        assert_eq!(result.telemetry.attempts, 2);
    }

    #[tokio::test]
    async fn instant_cancellation_after_partial_sse_aborts_immediately_without_retry() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let posts = Arc::new(AtomicUsize::new(0));
        let posts_srv = posts.clone();

        let server = tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let _ = read_http_request_head(&mut stream).await;
                posts_srv.fetch_add(1, Ordering::SeqCst);
                let frame = sse_delta_frame("Mid-stream prefix");
                let chunk = format!("{:X}\r\n{}\r\n", frame.len(), frame);
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n{chunk}"
                );
                let _ = stream.write_all(resp.as_bytes()).await;
                let _ = stream.flush().await;
                tokio::time::sleep(Duration::from_secs(35)).await;
            }
        });

        let mut req = base_request(
            format!("http://{addr}/v1/chat/completions"),
            RetryPolicy {
                mode: RetryMode::Always,
                max_retries: 2,
                initial_delay_ms: 1,
                max_delay_ms: 1,
            },
        );
        req.stream_idle_timeout_ms = 30_000;

        let cancel_token = CancellationToken::new();
        let cancel_on_delta = cancel_token.clone();
        let mut events = Vec::new();
        let started = Instant::now();

        let err = execute_chat_stream(&req, cancel_token, |ev| {
            if matches!(&ev, SseStreamEvent::TextDelta { .. }) {
                cancel_on_delta.cancel();
            }
            events.push(ev);
        })
        .await
        .unwrap_err();

        let elapsed = started.elapsed();
        server.abort();
        assert!(
            elapsed < Duration::from_millis(500),
            "expected immediate cancellation (<500ms), took {elapsed:?}"
        );
        assert_eq!(posts.load(Ordering::SeqCst), 1);
        assert_eq!(err.code, ABORTED_CODE);
        assert_eq!(err.attempts, 1);
        assert_eq!(err.partial_text, "Mid-stream prefix");
        assert!(events.iter().any(|ev| matches!(
            ev,
            SseStreamEvent::Interrupted { partial_text, .. } if partial_text == "Mid-stream prefix"
        )));
    }

    #[test]
    fn apply_cache_affinity_sets_headers_and_key_without_mutating_messages_or_effort() {
        let original_messages = json!([
            { "role": "user", "content": [{ "type": "text", "text": "Keep intact" }] }
        ]);
        let mut body = json!({
            "model": "glm-5.3",
            "messages": original_messages,
            "reasoning_effort": "low"
        });
        let mut headers = HashMap::new();
        let cfg = CacheAffinityConfig {
            enabled: true,
            models: vec!["glm-5.3".to_string(), "glm-5.3-long".to_string()],
            session_id: "session-alpha-42".to_string(),
            prompt_cache_key: Some("gm-custom-lineage-key-123".to_string()),
        };

        let applied = apply_cache_affinity("glm-5.3", &mut body, &mut headers, Some(&cfg));
        assert_eq!(applied.as_deref(), Some("gm-custom-lineage-key-123"));
        assert_eq!(
            headers.get("x-session-affinity").map(String::as_str),
            Some("gm-custom-lineage-key-123")
        );
        assert_eq!(
            headers.get("session_id").map(String::as_str),
            Some("gm-custom-lineage-key-123")
        );
        assert_eq!(
            body.get("prompt_cache_key").and_then(Value::as_str),
            Some("gm-custom-lineage-key-123")
        );
        assert_eq!(body.get("messages"), Some(&original_messages));
        assert_eq!(
            body.get("reasoning_effort").and_then(Value::as_str),
            Some("low")
        );

        // Existing distinct non-legacy header and body prompt_cache_key must be preserved.
        let mut body2 = json!({
            "model": "glm-5.3-long",
            "messages": original_messages,
            "reasoning_effort": "medium",
            "prompt_cache_key": "explicit-body-key"
        });
        let mut headers2 = HashMap::new();
        headers2.insert(
            "x-session-affinity".to_string(),
            "custom-non-legacy-header".to_string(),
        );
        let cfg2 = CacheAffinityConfig {
            enabled: true,
            models: vec!["glm-5.3".to_string(), "glm-5.3-long".to_string()],
            session_id: "session-beta-99".to_string(),
            prompt_cache_key: None,
        };
        let applied2 = apply_cache_affinity("glm-5.3-long", &mut body2, &mut headers2, Some(&cfg2));
        assert_eq!(applied2.as_deref(), Some("explicit-body-key"));
        assert_eq!(
            headers2.get("x-session-affinity").map(String::as_str),
            Some("custom-non-legacy-header")
        );
        assert_eq!(
            headers2.get("session_id").map(String::as_str),
            Some("explicit-body-key")
        );
        assert_eq!(
            body2.get("prompt_cache_key").and_then(Value::as_str),
            Some("explicit-body-key")
        );
        assert_eq!(
            body2.get("reasoning_effort").and_then(Value::as_str),
            Some("medium")
        );
    }

    #[test]
    fn apply_cache_affinity_supports_wildcard_for_all_models() {
        let original_messages = json!([
            { "role": "user", "content": [{ "type": "text", "text": "Hello" }] }
        ]);
        let wildcard_cfg = CacheAffinityConfig {
            enabled: true,
            models: vec!["*".to_string()],
            session_id: "session-wildcard-1".to_string(),
            prompt_cache_key: None,
        };
        let expected_key = legacy_affinity_key("session-wildcard-1");
        for model in ["deepseek-4.1-1214", "qwen-3.8-next"] {
            let mut body = json!({
                "model": model,
                "messages": original_messages,
            });
            let mut headers = HashMap::new();
            let applied = apply_cache_affinity(model, &mut body, &mut headers, Some(&wildcard_cfg));
            assert_eq!(applied.as_deref(), Some(expected_key.as_str()));
            assert_eq!(
                headers.get("x-session-affinity").map(String::as_str),
                Some(expected_key.as_str())
            );
            assert_eq!(
                headers.get("session_id").map(String::as_str),
                Some(expected_key.as_str())
            );
            assert_eq!(
                body.get("prompt_cache_key").and_then(Value::as_str),
                Some(expected_key.as_str())
            );
        }

        // Explicit list without "*" must still skip unlisted models.
        let strict_cfg = CacheAffinityConfig {
            enabled: true,
            models: vec!["glm-5.3".to_string()],
            session_id: "session-strict-1".to_string(),
            prompt_cache_key: None,
        };
        let mut strict_body = json!({
            "model": "deepseek-4.1-1214",
            "messages": original_messages,
        });
        let mut strict_headers = HashMap::new();
        assert_eq!(
            apply_cache_affinity(
                "deepseek-4.1-1214",
                &mut strict_body,
                &mut strict_headers,
                Some(&strict_cfg)
            ),
            None
        );
        assert!(strict_headers.is_empty());
        assert!(strict_body.get("prompt_cache_key").is_none());
    }

    #[tokio::test]
    async fn semantic_idle_timeout_ignores_sse_heartbeats_and_never_retries() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let posts = Arc::new(AtomicUsize::new(0));
        let posts_srv = posts.clone();

        let server = tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let _ = read_http_request_head(&mut stream).await;
                posts_srv.fetch_add(1, Ordering::SeqCst);
                let _ = stream
                    .write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n")
                    .await;
                let _ = stream.flush().await;
                loop {
                    let hb = ": heartbeat\n\n";
                    let chunk = format!("{:X}\r\n{}\r\n", hb.len(), hb);
                    if stream.write_all(chunk.as_bytes()).await.is_err() {
                        break;
                    }
                    let _ = stream.flush().await;
                    tokio::time::sleep(Duration::from_millis(15)).await;
                }
            }
        });

        let mut req = base_request(
            format!("http://{addr}/v1/chat/completions"),
            RetryPolicy {
                mode: RetryMode::Always,
                max_retries: 2,
                initial_delay_ms: 1,
                max_delay_ms: 1,
            },
        );
        req.stream_idle_timeout_ms = 120;

        let err = execute_chat_stream(&req, CancellationToken::new(), |_| {})
            .await
            .unwrap_err();

        server.abort();
        assert_eq!(posts.load(Ordering::SeqCst), 1);
        assert_eq!(err.code, OUTCOME_UNKNOWN_CODE);
        assert!(err.outcome_unknown);
        assert_eq!(err.attempts, 1);
        assert!(err.message.contains("stream idle timeout"));
        assert!(err.message.contains("автоматический повтор не выполнен"));
    }

    #[tokio::test]
    async fn http_4xx_5xx_returns_structured_status_without_retry() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let posts = Arc::new(AtomicUsize::new(0));
        let posts_srv = posts.clone();

        let server = tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let _ = read_http_request_head(&mut stream).await;
                posts_srv.fetch_add(1, Ordering::SeqCst);
                let body = r#"{"error":{"message":"rate limit"}}"#;
                let resp = format!(
                    "HTTP/1.1 429 Too Many Requests\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(resp.as_bytes()).await;
                let _ = stream.shutdown().await;
            }
        });

        let req = base_request(
            format!("http://{addr}/v1/chat/completions"),
            RetryPolicy {
                mode: RetryMode::Always,
                max_retries: 3,
                initial_delay_ms: 1,
                max_delay_ms: 1,
            },
        );
        let err = execute_chat_stream(&req, CancellationToken::new(), |_| {})
            .await
            .unwrap_err();

        server.abort();
        assert_eq!(posts.load(Ordering::SeqCst), 1);
        assert_eq!(err.code, "HTTP_429");
        assert!(!err.outcome_unknown);
        assert_eq!(err.attempts, 1);
        assert_eq!(err.status, Some(429));
    }

    #[test]
    fn sse_parser_handles_split_utf8_reasoning_tool_calls_and_usage() {
        let mut parser = SseLineParser::default();
        let mut events = Vec::new();
        let full = concat!(
            "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"Думаю \"},\"finish_reason\":null}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"Привет\",\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\"function\":{\"name\":\"read\",\"arguments\":\"{\\\"a\\\":1\"}}]},\"finish_reason\":null}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"}\"}}]},\"finish_reason\":\"tool_calls\"}],\"usage\":{\"total_tokens\":42}}\n\n",
            "data: [DONE]\n\n"
        );
        let bytes = full.as_bytes();
        // Split right through multi-byte Cyrillic UTF-8 sequences.
        for chunk in bytes.chunks(3) {
            parser.push_chunk(chunk, &mut events);
        }
        parser.finish(&mut events);

        assert_eq!(parser.partial_reasoning, "Думаю ");
        assert_eq!(parser.partial_text, "Привет");
        assert_eq!(parser.observed_finish_reason.as_deref(), Some("tool_calls"));
        assert!(parser.saw_done);
        assert!(events.iter().any(|e| matches!(
            e,
            SseStreamEvent::ToolCallDelta { index: 0, id: Some(id), name: Some(name), arguments_delta }
            if id == "call_1" && name == "read" && arguments_delta == "{\"a\":1"
        )));
        assert!(events.iter().any(|e| matches!(
            e,
            SseStreamEvent::Usage { usage } if usage.get("total_tokens").and_then(Value::as_u64) == Some(42)
        )));
    }

    #[test]
    fn proxy_bypass_and_manual_resolution_respects_patterns() {
        let endpoint = Url::parse("https://api.internal.local:8443/v1/chat/completions").unwrap();
        let bypassed = ProxyConfig {
            mode: ProxyMode::Manual,
            url: Some("127.0.0.1:7890".to_string()),
            bypass: vec!["*.internal.local".to_string()],
        };
        assert_eq!(resolve_proxy_url(&endpoint, &bypassed).unwrap(), None);

        let local_endpoint = Url::parse("http://localhost/v1").unwrap();
        let local_bypassed = ProxyConfig {
            mode: ProxyMode::Manual,
            url: Some("http://127.0.0.1:7890".to_string()),
            bypass: vec!["<local>".to_string()],
        };
        assert_eq!(
            resolve_proxy_url(&local_endpoint, &local_bypassed).unwrap(),
            None
        );

        let proxied = ProxyConfig {
            mode: ProxyMode::Manual,
            url: Some("127.0.0.1:7890".to_string()),
            bypass: vec!["other.example.com".to_string()],
        };
        assert_eq!(
            resolve_proxy_url(&endpoint, &proxied).unwrap().as_deref(),
            Some("http://127.0.0.1:7890/")
        );
    }

    #[test]
    fn transport_manager_cancels_and_bounds_telemetry_at_200() {
        let log_path = std::env::temp_dir().join(format!(
            "gm-transport-telemetry-{}.jsonl",
            uuid::Uuid::new_v4()
        ));
        let mgr = TransportManager::with_telemetry_path(log_path.clone());
        let (id1, tok1) = mgr.register_token("r1");
        let (_id2, tok2) = mgr.register_token("r2");
        assert!(mgr.cancel("r1"));
        assert!(tok1.is_cancelled());
        assert!(!tok2.is_cancelled());
        mgr.cancel_all();
        assert!(tok2.is_cancelled());
        mgr.remove_token("r1", id1);

        for i in 0..205 {
            mgr.record_telemetry(TransportTelemetryRecord {
                request_id: format!("req-{i}"),
                model: "glm-5.3".to_string(),
                endpoint: "https://api.ghostmetal.io/v1/chat/completions".to_string(),
                status: Some(200),
                connect_ms: None,
                ttfb_ms: Some(10),
                total_ms: 25,
                attempts: 1,
                body_bytes: 64,
                body_sha256: "abc".to_string(),
                cache_headers: HashMap::new(),
                outcome: "completed".to_string(),
            });
        }
        let snap = mgr.telemetry_snapshot();
        assert_eq!(snap.len(), 200);
        assert_eq!(snap.first().unwrap().request_id, "req-5");
        assert_eq!(snap.last().unwrap().request_id, "req-204");
        let _ = fs::remove_file(log_path);
    }

    #[tokio::test]
    async fn http_400_with_ghostmetal_state_preserves_state_status_and_raw_body() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            if let Ok((mut stream, _)) = listener.accept().await {
                let mut buf = vec![0u8; 4096];
                let _ = stream.read(&mut buf).await;
                let body = r#"{"error":{"message":"bad request"}}"#;
                let resp = format!(
                    "HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nX-Ghostmetal-State: context_length_exceeded\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes()).await;
            }
        });

        let req = TransportRequest {
            request_id: "req-ctx-overflow".to_string(),
            endpoint: format!("http://{addr}/v1/chat/completions"),
            api_key: "gm1_test_key".to_string(),
            model: "deepseek-4.1".to_string(),
            body_json: json!({
                "model": "deepseek-4.1",
                "messages": [{ "role": "user", "content": "hi" }],
                "stream": true
            }),
            headers: HashMap::new(),
            timeout_ms: 5_000,
            stream_idle_timeout_ms: 5_000,
            retry_policy: RetryPolicy {
                mode: RetryMode::Never,
                max_retries: 0,
                initial_delay_ms: 1,
                max_delay_ms: 1,
            },
            proxy: ProxyConfig {
                mode: ProxyMode::Direct,
                url: None,
                bypass: Vec::new(),
            },
            affinity: None,
        };

        let mut events = Vec::new();
        let err = execute_chat_stream(&req, CancellationToken::new(), |ev| events.push(ev))
            .await
            .expect_err("expected HTTP 400 error");
        assert_eq!(err.code, "HTTP_400");
        assert_eq!(err.status, Some(400));
        assert!(err.message.contains("[state: context_length_exceeded]"));
        assert!(events.iter().any(|ev| matches!(
            ev,
            SseStreamEvent::Error {
                status: Some(400),
                ghostmetal_state: Some(state),
                raw_body: Some(raw),
                ..
            } if state == "context_length_exceeded" && raw.contains("bad request")
        )));

        server.abort();
    }
}
