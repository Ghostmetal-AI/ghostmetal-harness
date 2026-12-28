use bytes::Bytes;
use futures_util::Stream;
use http_body_util::combinators::BoxBody;
use http_body_util::{BodyExt, Full, Limited, StreamBody};
use hyper::body::{Frame, Incoming};
use hyper::header::{AUTHORIZATION, CACHE_CONTROL, CONTENT_TYPE};
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::convert::Infallible;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll};
use std::time::Duration;
use tauri::Manager;
use tokio::net::TcpListener;
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use zeroize::Zeroizing;

use crate::memory::{MemoryPutInput, MemoryStore};
use crate::proxy::read_system_proxy;
use crate::sidecar::{default_dsh_home, generate_sidecar_token};
use crate::transport::{
    execute_chat_stream, SseStreamEvent, TransportManager, TransportRequest,
    TransportTelemetryRecord,
};
use crate::vault::{vault_delete_inner, vault_get_inner, vault_set_inner};
use crate::workspace::{search_workspace, workspace_index_stats_impl, WorkspaceSearchRequest};

const MAX_RPC_BODY_BYTES: usize = 32 * 1024 * 1024;
const SSE_KEEPALIVE_INTERVAL: Duration = Duration::from_secs(15);
const SSE_KEEPALIVE_FRAME: &[u8] = b": keepalive\n\n";
const RPC_ENGINE_NAME: &str = "rust-tauri-v2";
const RPC_MODULES: [&str; 6] = ["vault", "memory", "workspace", "proxy", "transport", "pty"];

type RpcBody = BoxBody<Bytes, Infallible>;

#[derive(Clone)]
enum TransportSource {
    Arc(Arc<TransportManager>),
    TauriApp(tauri::AppHandle),
}

impl TransportSource {
    fn register_token(&self, request_id: &str) -> Result<(u64, CancellationToken), String> {
        match self {
            Self::Arc(mgr) => Ok(mgr.register_token(request_id)),
            Self::TauriApp(app) => app
                .try_state::<TransportManager>()
                .map(|mgr| mgr.register_token(request_id))
                .ok_or_else(|| "TransportManager state unavailable".to_string()),
        }
    }

    fn remove_token(&self, request_id: &str, token_id: u64) {
        match self {
            Self::Arc(mgr) => mgr.remove_token(request_id, token_id),
            Self::TauriApp(app) => {
                if let Some(mgr) = app.try_state::<TransportManager>() {
                    mgr.remove_token(request_id, token_id);
                }
            }
        }
    }

    fn cancel(&self, request_id: &str) -> bool {
        match self {
            Self::Arc(mgr) => mgr.cancel(request_id),
            Self::TauriApp(app) => app
                .try_state::<TransportManager>()
                .map(|mgr| mgr.cancel(request_id))
                .unwrap_or(false),
        }
    }

    fn cancel_all(&self) {
        match self {
            Self::Arc(mgr) => mgr.cancel_all(),
            Self::TauriApp(app) => {
                if let Some(mgr) = app.try_state::<TransportManager>() {
                    mgr.cancel_all();
                }
            }
        }
    }

    fn record_telemetry(&self, record: TransportTelemetryRecord) {
        match self {
            Self::Arc(mgr) => mgr.record_telemetry(record),
            Self::TauriApp(app) => {
                if let Some(mgr) = app.try_state::<TransportManager>() {
                    mgr.record_telemetry(record);
                }
            }
        }
    }

    fn telemetry_snapshot(&self) -> Vec<TransportTelemetryRecord> {
        match self {
            Self::Arc(mgr) => mgr.telemetry_snapshot(),
            Self::TauriApp(app) => app
                .try_state::<TransportManager>()
                .map(|mgr| mgr.telemetry_snapshot())
                .unwrap_or_default(),
        }
    }
}

struct BridgeTokenGuard {
    transport: TransportSource,
    request_id: String,
    token_id: u64,
}

impl Drop for BridgeTokenGuard {
    fn drop(&mut self) {
        self.transport.remove_token(&self.request_id, self.token_id);
    }
}

struct SseChannelStream {
    rx: mpsc::UnboundedReceiver<Bytes>,
    cancel_token: CancellationToken,
    completed: Arc<AtomicBool>,
}

impl Stream for SseChannelStream {
    type Item = Result<Frame<Bytes>, Infallible>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        match self.rx.poll_recv(cx) {
            Poll::Ready(Some(chunk)) => Poll::Ready(Some(Ok(Frame::data(chunk)))),
            Poll::Ready(None) => {
                self.completed.store(true, Ordering::SeqCst);
                Poll::Ready(None)
            }
            Poll::Pending => Poll::Pending,
        }
    }
}

impl Drop for SseChannelStream {
    fn drop(&mut self) {
        if !self.completed.load(Ordering::SeqCst) {
            self.cancel_token.cancel();
        }
    }
}

pub struct RpcBridge {
    addr: SocketAddr,
    base_url: String,
    token: Zeroizing<String>,
    transport: TransportSource,
    shutdown_token: CancellationToken,
    task_handle: Mutex<Option<tokio::task::JoinHandle<()>>>,
}

impl RpcBridge {
    pub async fn start(transport_mgr: Arc<TransportManager>) -> Result<Self, String> {
        Self::start_with_source(TransportSource::Arc(transport_mgr)).await
    }

    pub async fn start_for_app(app: tauri::AppHandle) -> Result<Self, String> {
        Self::start_with_source(TransportSource::TauriApp(app)).await
    }

    pub fn start_on_runtime(transport_mgr: Arc<TransportManager>) -> Result<Self, String> {
        if tokio::runtime::Handle::try_current().is_ok() {
            let std_listener = std::net::TcpListener::bind("127.0.0.1:0")
                .map_err(|e| format!("Failed to bind RPC bridge listener: {e}"))?;
            std_listener
                .set_nonblocking(true)
                .map_err(|e| format!("Failed to set RPC bridge listener nonblocking: {e}"))?;
            let listener = TcpListener::from_std(std_listener)
                .map_err(|e| format!("Failed to adopt RPC bridge listener: {e}"))?;
            Ok(Self::spawn_with_listener(
                listener,
                TransportSource::Arc(transport_mgr),
            )?)
        } else {
            tauri::async_runtime::block_on(Self::start(transport_mgr))
        }
    }

    async fn start_with_source(transport: TransportSource) -> Result<Self, String> {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| format!("Failed to bind RPC bridge listener on 127.0.0.1:0: {e}"))?;
        Self::spawn_with_listener(listener, transport)
    }

    fn spawn_with_listener(
        listener: TcpListener,
        transport: TransportSource,
    ) -> Result<Self, String> {
        let addr = listener
            .local_addr()
            .map_err(|e| format!("Failed to read RPC bridge local address: {e}"))?;
        let base_url = format!("http://127.0.0.1:{}", addr.port());
        let token = generate_sidecar_token();
        let shutdown_token = CancellationToken::new();

        let state = Arc::new(RpcServerState {
            token: token.clone(),
            transport: transport.clone(),
            shutdown_token: shutdown_token.clone(),
        });

        let task_handle = tokio::spawn(run_accept_loop(listener, state));

        Ok(Self {
            addr,
            base_url,
            token,
            transport,
            shutdown_token,
            task_handle: Mutex::new(Some(task_handle)),
        })
    }

    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    pub fn port(&self) -> u16 {
        self.addr.port()
    }

    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    pub fn token(&self) -> &str {
        self.token.as_str()
    }

    pub fn token_zeroizing(&self) -> Zeroizing<String> {
        self.token.clone()
    }

    pub fn shutdown(&self) {
        self.transport.cancel_all();
        self.shutdown_token.cancel();
        if let Ok(mut guard) = self.task_handle.lock() {
            if let Some(handle) = guard.take() {
                handle.abort();
            }
        }
    }
}

impl Drop for RpcBridge {
    fn drop(&mut self) {
        self.shutdown();
    }
}

struct RpcServerState {
    token: Zeroizing<String>,
    transport: TransportSource,
    shutdown_token: CancellationToken,
}

async fn run_accept_loop(listener: TcpListener, state: Arc<RpcServerState>) {
    loop {
        tokio::select! {
            biased;
            _ = state.shutdown_token.cancelled() => break,
            accepted = listener.accept() => {
                match accepted {
                    Ok((stream, _peer)) => {
                        let conn_state = state.clone();
                        tokio::spawn(async move {
                            let io = TokioIo::new(stream);
                            let svc_state = conn_state.clone();
                            let svc = service_fn(move |req| {
                                handle_request(req, svc_state.clone())
                            });
                            let conn = hyper::server::conn::http1::Builder::new()
                                .serve_connection(io, svc);
                            tokio::pin!(conn);
                            tokio::select! {
                                _ = conn.as_mut() => {}
                                _ = conn_state.shutdown_token.cancelled() => {
                                    conn.as_mut().graceful_shutdown();
                                    let _ = conn.await;
                                }
                            }
                        });
                    }
                    Err(_) => {
                        if state.shutdown_token.is_cancelled() {
                            break;
                        }
                    }
                }
            }
        }
    }
}

fn constant_time_token_eq(a: &[u8], b: &[u8]) -> bool {
    let digest_a = Sha256::digest(a);
    let digest_b = Sha256::digest(b);
    let mut diff = 0u8;
    for i in 0..32 {
        diff |= digest_a[i] ^ digest_b[i];
    }
    diff == 0 && a.len() == b.len()
}

fn is_authorized(req: &Request<Incoming>, expected_token: &str) -> bool {
    let Some(header_val) = req.headers().get(AUTHORIZATION) else {
        return false;
    };
    let Ok(raw) = header_val.to_str() else {
        return false;
    };
    let trimmed = raw.trim();
    if trimmed.len() < 7 {
        return false;
    }
    let (scheme, rest) = trimmed.split_at(6);
    if !scheme.eq_ignore_ascii_case("bearer") {
        return false;
    }
    if !rest.starts_with(char::is_whitespace) {
        return false;
    }
    let candidate = rest.trim();
    if candidate.is_empty() || candidate.contains(char::is_whitespace) {
        return false;
    }
    constant_time_token_eq(candidate.as_bytes(), expected_token.as_bytes())
}

fn json_response<T: Serialize>(status: StatusCode, payload: &T) -> Response<RpcBody> {
    match serde_json::to_vec(payload) {
        Ok(bytes) => Response::builder()
            .status(status)
            .header(CONTENT_TYPE, "application/json")
            .header(CACHE_CONTROL, "no-store")
            .body(Full::new(Bytes::from(bytes)).boxed())
            .unwrap_or_else(|_| empty_error(StatusCode::INTERNAL_SERVER_ERROR, "Response build failed")),
        Err(err) => empty_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            &format!("Response serialization failed: {err}"),
        ),
    }
}

fn error_response(status: StatusCode, message: &str) -> Response<RpcBody> {
    json_response(status, &json!({ "error": message }))
}

fn empty_error(status: StatusCode, message: &str) -> Response<RpcBody> {
    let body = serde_json::to_vec(&json!({ "error": message }))
        .unwrap_or_else(|_| b"{\"error\":\"internal error\"}".to_vec());
    Response::builder()
        .status(status)
        .header(CONTENT_TYPE, "application/json")
        .body(Full::new(Bytes::from(body)).boxed())
        .expect("static error response should build")
}

async fn read_json_body<T: for<'de> Deserialize<'de>>(
    req: Request<Incoming>,
    allow_empty_object: bool,
) -> Result<T, Response<RpcBody>> {
    let collected = Limited::new(req.into_body(), MAX_RPC_BODY_BYTES)
        .collect()
        .await
        .map_err(|e| error_response(StatusCode::BAD_REQUEST, &format!("Failed reading request body: {e}")))?;
    let bytes = collected.to_bytes();
    if bytes.is_empty() && allow_empty_object {
        return serde_json::from_slice(b"{}").map_err(|e| {
            error_response(StatusCode::BAD_REQUEST, &format!("Invalid JSON payload: {e}"))
        });
    }
    serde_json::from_slice(&bytes).map_err(|e| {
        error_response(StatusCode::BAD_REQUEST, &format!("Invalid JSON payload: {e}"))
    })
}

fn resolve_memory_db_path(database_path: Option<String>) -> Result<PathBuf, String> {
    if let Some(explicit) = database_path {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            return Ok(PathBuf::from(trimmed));
        }
    }
    let dsh_home = default_dsh_home()
        .ok_or_else(|| "Unable to resolve DSH_HOME for memory database".to_string())?;
    Ok(dsh_home.join("memory").join("memory.sqlite"))
}

async fn run_blocking<F, T>(f: F) -> Result<T, Response<RpcBody>>
where
    F: FnOnce() -> Result<T, String> + Send + 'static,
    T: Send + 'static,
{
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| error_response(StatusCode::INTERNAL_SERVER_ERROR, &format!("Blocking task failed: {e}")))?
        .map_err(|e| error_response(StatusCode::BAD_REQUEST, &e))
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct VaultKeyRequest {
    key_path: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VaultSetRequest {
    key_path: Option<String>,
    value: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MemoryPutRpcRequest {
    database_path: Option<String>,
    input: MemoryPutInput,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MemorySearchRpcRequest {
    database_path: Option<String>,
    query: String,
    project: Option<String>,
    limit: Option<usize>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct MemoryListRpcRequest {
    database_path: Option<String>,
    project: Option<String>,
    scope: Option<String>,
    limit: Option<usize>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MemoryForgetRpcRequest {
    database_path: Option<String>,
    id: String,
    scope: String,
    project: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct MemoryStatsRpcRequest {
    database_path: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MemoryIsProcessedRpcRequest {
    database_path: Option<String>,
    source_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MemoryMarkProcessedRpcRequest {
    database_path: Option<String>,
    source_id: String,
    status: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceStatsRpcRequest {
    root: String,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum ChatStreamPayload {
    Wrapped { request: TransportRequest },
    Direct(TransportRequest),
}

impl ChatStreamPayload {
    fn into_request(self) -> TransportRequest {
        match self {
            Self::Wrapped { request } | Self::Direct(request) => request,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TransportCancelRpcRequest {
    request_id: String,
}

async fn handle_request(
    req: Request<Incoming>,
    state: Arc<RpcServerState>,
) -> Result<Response<RpcBody>, Infallible> {
    if !is_authorized(&req, state.token.as_str()) {
        return Ok(error_response(StatusCode::UNAUTHORIZED, "Unauthorized"));
    }

    let method = req.method().clone();
    let path = req.uri().path().to_string();

    let response = match (method, path.as_str()) {
        (Method::GET, "/rpc/health") => json_response(
            StatusCode::OK,
            &json!({
                "ok": true,
                "engine": RPC_ENGINE_NAME,
                "modules": RPC_MODULES,
            }),
        ),

        (Method::POST, "/rpc/vault/get") => match read_json_body::<VaultKeyRequest>(req, true).await
        {
            Ok(body) => match run_blocking(move || vault_get_inner(body.key_path)).await {
                Ok(value) => json_response(StatusCode::OK, &json!({ "value": value })),
                Err(resp) => resp,
            },
            Err(resp) => resp,
        },

        (Method::POST, "/rpc/vault/set") => match read_json_body::<VaultSetRequest>(req, false).await
        {
            Ok(body) => match run_blocking(move || vault_set_inner(body.value, body.key_path)).await {
                Ok(()) => json_response(StatusCode::OK, &json!({ "ok": true })),
                Err(resp) => resp,
            },
            Err(resp) => resp,
        },

        (Method::POST, "/rpc/vault/delete") => {
            match read_json_body::<VaultKeyRequest>(req, true).await {
                Ok(body) => match run_blocking(move || vault_delete_inner(body.key_path)).await {
                    Ok(()) => json_response(StatusCode::OK, &json!({ "ok": true })),
                    Err(resp) => resp,
                },
                Err(resp) => resp,
            }
        }

        (Method::POST, "/rpc/memory/put") => {
            match read_json_body::<MemoryPutRpcRequest>(req, false).await {
                Ok(body) => match run_blocking(move || {
                    let db_path = resolve_memory_db_path(body.database_path)?;
                    let mut store = MemoryStore::open(&db_path)?;
                    store.put(body.input)
                })
                .await
                {
                    Ok(record) => json_response(StatusCode::OK, &record),
                    Err(resp) => resp,
                },
                Err(resp) => resp,
            }
        }

        (Method::POST, "/rpc/memory/search") => {
            match read_json_body::<MemorySearchRpcRequest>(req, false).await {
                Ok(body) => match run_blocking(move || {
                    let db_path = resolve_memory_db_path(body.database_path)?;
                    let store = MemoryStore::open(&db_path)?;
                    store.search(&body.query, body.project.as_deref(), body.limit)
                })
                .await
                {
                    Ok(records) => json_response(StatusCode::OK, &records),
                    Err(resp) => resp,
                },
                Err(resp) => resp,
            }
        }

        (Method::POST, "/rpc/memory/list") => {
            match read_json_body::<MemoryListRpcRequest>(req, true).await {
                Ok(body) => match run_blocking(move || {
                    let db_path = resolve_memory_db_path(body.database_path)?;
                    let store = MemoryStore::open(&db_path)?;
                    store.list(body.project.as_deref(), body.scope.as_deref(), body.limit)
                })
                .await
                {
                    Ok(records) => json_response(StatusCode::OK, &records),
                    Err(resp) => resp,
                },
                Err(resp) => resp,
            }
        }

        (Method::POST, "/rpc/memory/forget") => {
            match read_json_body::<MemoryForgetRpcRequest>(req, false).await {
                Ok(body) => match run_blocking(move || {
                    let db_path = resolve_memory_db_path(body.database_path)?;
                    let mut store = MemoryStore::open(&db_path)?;
                    store.forget(&body.id, &body.scope, body.project.as_deref())
                })
                .await
                {
                    Ok(deleted) => json_response(StatusCode::OK, &json!({ "deleted": deleted })),
                    Err(resp) => resp,
                },
                Err(resp) => resp,
            }
        }

        (Method::POST, "/rpc/memory/stats") => {
            match read_json_body::<MemoryStatsRpcRequest>(req, true).await {
                Ok(body) => match run_blocking(move || {
                    let db_path = resolve_memory_db_path(body.database_path)?;
                    let store = MemoryStore::open(&db_path)?;
                    store.status()
                })
                .await
                {
                    Ok(st) => json_response(
                        StatusCode::OK,
                        &json!({
                            "records": st.total,
                            "global": st.global,
                            "project": st.project,
                            "processed": st.processed_sources,
                        }),
                    ),
                    Err(resp) => resp,
                },
                Err(resp) => resp,
            }
        }

        (Method::POST, "/rpc/memory/is-processed") => {
            match read_json_body::<MemoryIsProcessedRpcRequest>(req, false).await {
                Ok(body) => match run_blocking(move || {
                    let db_path = resolve_memory_db_path(body.database_path)?;
                    let store = MemoryStore::open(&db_path)?;
                    store.is_processed(&body.source_id)
                })
                .await
                {
                    Ok(processed) => {
                        json_response(StatusCode::OK, &json!({ "processed": processed }))
                    }
                    Err(resp) => resp,
                },
                Err(resp) => resp,
            }
        }

        (Method::POST, "/rpc/memory/mark-processed") => {
            match read_json_body::<MemoryMarkProcessedRpcRequest>(req, false).await {
                Ok(body) => match run_blocking(move || {
                    let db_path = resolve_memory_db_path(body.database_path)?;
                    let mut store = MemoryStore::open(&db_path)?;
                    let status = body.status.as_deref().unwrap_or("processed");
                    store.mark_processed(&body.source_id, status)
                })
                .await
                {
                    Ok(()) => json_response(StatusCode::OK, &json!({ "ok": true })),
                    Err(resp) => resp,
                },
                Err(resp) => resp,
            }
        }

        (Method::POST, "/rpc/workspace/search") => {
            match read_json_body::<WorkspaceSearchRequest>(req, false).await {
                Ok(body) => match run_blocking(move || search_workspace(body)).await {
                    Ok(result) => json_response(StatusCode::OK, &result),
                    Err(resp) => resp,
                },
                Err(resp) => resp,
            }
        }

        (Method::POST, "/rpc/workspace/stats") => {
            match read_json_body::<WorkspaceStatsRpcRequest>(req, false).await {
                Ok(body) => {
                    match run_blocking(move || workspace_index_stats_impl(Path::new(&body.root)))
                        .await
                    {
                        Ok(stats) => json_response(StatusCode::OK, &stats),
                        Err(resp) => resp,
                    }
                }
                Err(resp) => resp,
            }
        }

        (Method::GET, "/rpc/proxy/system") => match run_blocking(read_system_proxy).await {
            Ok(settings) => json_response(StatusCode::OK, &settings),
            Err(resp) => resp,
        },

        (Method::POST, "/rpc/transport/chat-stream") => {
            match read_json_body::<ChatStreamPayload>(req, false).await {
                Ok(payload) => handle_transport_chat_stream(payload.into_request(), &state),
                Err(resp) => resp,
            }
        }

        (Method::POST, "/rpc/transport/cancel") => {
            match read_json_body::<TransportCancelRpcRequest>(req, false).await {
                Ok(body) => {
                    let cancelled = state.transport.cancel(&body.request_id);
                    json_response(StatusCode::OK, &json!({ "cancelled": cancelled }))
                }
                Err(resp) => resp,
            }
        }

        (Method::GET, "/rpc/transport/telemetry") => {
            let snapshot = state.transport.telemetry_snapshot();
            json_response(StatusCode::OK, &snapshot)
        }

        (_, "/rpc/health")
        | (_, "/rpc/vault/get")
        | (_, "/rpc/vault/set")
        | (_, "/rpc/vault/delete")
        | (_, "/rpc/memory/put")
        | (_, "/rpc/memory/search")
        | (_, "/rpc/memory/list")
        | (_, "/rpc/memory/forget")
        | (_, "/rpc/memory/stats")
        | (_, "/rpc/memory/is-processed")
        | (_, "/rpc/memory/mark-processed")
        | (_, "/rpc/workspace/search")
        | (_, "/rpc/workspace/stats")
        | (_, "/rpc/proxy/system")
        | (_, "/rpc/transport/chat-stream")
        | (_, "/rpc/transport/cancel")
        | (_, "/rpc/transport/telemetry") => {
            error_response(StatusCode::METHOD_NOT_ALLOWED, "Method not allowed")
        }

        _ => error_response(StatusCode::NOT_FOUND, "Unknown RPC endpoint"),
    };

    Ok(response)
}

fn format_sse_event_bytes(ev: &SseStreamEvent) -> Option<Bytes> {
    let json = serde_json::to_string(ev).ok()?;
    Some(Bytes::from(format!("data: {json}\n\n")))
}

fn handle_transport_chat_stream(
    request: TransportRequest,
    state: &Arc<RpcServerState>,
) -> Response<RpcBody> {
    handle_transport_chat_stream_with_keepalive(request, state, SSE_KEEPALIVE_INTERVAL)
}

fn handle_transport_chat_stream_with_keepalive(
    request: TransportRequest,
    state: &Arc<RpcServerState>,
    keepalive_interval: Duration,
) -> Response<RpcBody> {
    let (token_id, cancel_token) = match state.transport.register_token(&request.request_id) {
        Ok(pair) => pair,
        Err(err) => return error_response(StatusCode::INTERNAL_SERVER_ERROR, &err),
    };

    let (tx, rx) = mpsc::unbounded_channel::<Bytes>();
    let completed = Arc::new(AtomicBool::new(false));
    let completed_task = completed.clone();
    let transport = state.transport.clone();
    let cancel_for_stream = cancel_token.clone();

    tokio::spawn(async move {
        let _guard = BridgeTokenGuard {
            transport: transport.clone(),
            request_id: request.request_id.clone(),
            token_id,
        };

        let keepalive_token = cancel_token.child_token();
        let keepalive_handle = if keepalive_interval > Duration::ZERO {
            let keepalive_tx = tx.clone();
            let cancel_ka = keepalive_token.clone();
            Some(tokio::spawn(async move {
                let mut ticker = tokio::time::interval(keepalive_interval);
                ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
                // First tick fires immediately; consume it so keepalive starts after one interval.
                ticker.tick().await;
                loop {
                    tokio::select! {
                        biased;
                        _ = cancel_ka.cancelled() => break,
                        _ = ticker.tick() => {
                            if keepalive_tx.send(Bytes::from_static(SSE_KEEPALIVE_FRAME)).is_err() {
                                break;
                            }
                        }
                    }
                }
            }))
        } else {
            None
        };

        let mut terminal_event_sent = false;
        let result = execute_chat_stream(&request, cancel_token.clone(), |ev| {
            if matches!(
                &ev,
                SseStreamEvent::Error { .. } | SseStreamEvent::Interrupted { .. }
            ) {
                terminal_event_sent = true;
            }
            if let Some(frame) = format_sse_event_bytes(&ev) {
                if tx.send(frame).is_err() {
                    cancel_token.cancel();
                }
            }
        })
        .await;

        keepalive_token.cancel();
        if let Some(handle) = keepalive_handle {
            let _ = handle.await;
        }

        match &result {
            Ok(ok) => transport.record_telemetry(ok.telemetry.clone()),
            Err(err) => {
                if let Some(telemetry) = &err.telemetry {
                    transport.record_telemetry(telemetry.clone());
                }
                if !terminal_event_sent {
                    let fallback = SseStreamEvent::Error {
                        code: err.code.clone(),
                        message: err.message.clone(),
                        partial_text: err.partial_text.clone(),
                        partial_reasoning: err.partial_reasoning.clone(),
                        outcome_unknown: err.outcome_unknown,
                        status: err.status,
                        ghostmetal_state: None,
                        raw_body: None,
                    };
                    if let Some(frame) = format_sse_event_bytes(&fallback) {
                        let _ = tx.send(frame);
                    }
                }
            }
        }

        completed_task.store(true, Ordering::SeqCst);
        drop(tx);
    });

    let stream = SseChannelStream {
        rx,
        cancel_token: cancel_for_stream,
        completed,
    };
    let body = StreamBody::new(stream).boxed();

    Response::builder()
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, "text/event-stream")
        .header(CACHE_CONTROL, "no-cache")
        .body(body)
        .unwrap_or_else(|_| empty_error(StatusCode::INTERNAL_SERVER_ERROR, "SSE stream build failed"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::transport::{ProxyConfig, ProxyMode, RetryMode, RetryPolicy};
    use serde_json::Value;
    use std::collections::HashMap;
    use std::sync::atomic::AtomicUsize;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    fn test_client() -> reqwest::Client {
        reqwest::Client::builder()
            .no_proxy()
            .build()
            .expect("test client should build")
    }

    fn temp_dir(label: &str) -> PathBuf {
        let unique = format!(
            "gm-rpc-test-{label}-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let dir = std::env::temp_dir().join(unique);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn synthetic_test_key() -> String {
        format!("{}{}", "gm1_", "rpc_bridge_test_0001")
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

    fn parse_sse_events(raw: &str) -> Vec<SseStreamEvent> {
        raw.split("\n\n")
            .filter_map(|frame| {
                let data = frame.trim().strip_prefix("data:")?.trim();
                serde_json::from_str::<SseStreamEvent>(data).ok()
            })
            .collect()
    }

    #[tokio::test]
    async fn unauthenticated_requests_return_401() {
        let transport = Arc::new(TransportManager::new());
        let bridge = RpcBridge::start(transport).await.unwrap();
        let client = test_client();

        let no_auth = client
            .get(format!("{}/rpc/health", bridge.base_url()))
            .send()
            .await
            .unwrap();
        assert_eq!(no_auth.status(), StatusCode::UNAUTHORIZED);

        let bad_token = client
            .get(format!("{}/rpc/health", bridge.base_url()))
            .bearer_auth("deadbeef")
            .send()
            .await
            .unwrap();
        assert_eq!(bad_token.status(), StatusCode::UNAUTHORIZED);

        let wrong_scheme = client
            .get(format!("{}/rpc/health", bridge.base_url()))
            .header("Authorization", format!("Basic {}", bridge.token()))
            .send()
            .await
            .unwrap();
        assert_eq!(wrong_scheme.status(), StatusCode::UNAUTHORIZED);

        bridge.shutdown();
    }

    #[tokio::test]
    async fn health_endpoint_reports_all_six_modules() {
        let transport = Arc::new(TransportManager::new());
        let bridge = RpcBridge::start(transport).await.unwrap();
        let client = test_client();

        let resp = client
            .get(format!("{}/rpc/health", bridge.base_url()))
            .bearer_auth(bridge.token())
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let body: Value = resp.json().await.unwrap();
        assert_eq!(body["ok"], json!(true));
        assert_eq!(body["engine"], json!("rust-tauri-v2"));
        assert_eq!(
            body["modules"],
            json!(["vault", "memory", "workspace", "proxy", "transport", "pty"])
        );

        bridge.shutdown();
    }

    #[tokio::test]
    async fn memory_rpc_round_trip() {
        let dir = temp_dir("memory");
        let db_path = dir.join("memory.sqlite").to_string_lossy().to_string();
        let transport = Arc::new(TransportManager::new());
        let bridge = RpcBridge::start(transport).await.unwrap();
        let client = test_client();

        let put_resp = client
            .post(format!("{}/rpc/memory/put", bridge.base_url()))
            .bearer_auth(bridge.token())
            .json(&json!({
                "databasePath": db_path,
                "input": {
                    "key": "rpc-style",
                    "text": "Always keep RPC responses deterministic and compact",
                    "category": "preference",
                    "scope": "global",
                    "project": null,
                    "keywords": ["rpc", "deterministic"],
                    "source": {
                        "sessionId": "sess-rpc-1",
                        "eventId": "evt-rpc-1",
                        "quote": "Always keep RPC responses deterministic"
                    },
                    "confidence": 0.95
                }
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(put_resp.status(), StatusCode::OK);
        let created: Value = put_resp.json().await.unwrap();
        let record_id = created["id"].as_str().unwrap().to_string();
        assert_eq!(created["key"], json!("rpc-style"));

        let search_resp = client
            .post(format!("{}/rpc/memory/search", bridge.base_url()))
            .bearer_auth(bridge.token())
            .json(&json!({
                "databasePath": db_path,
                "query": "deterministic",
                "project": null,
                "limit": 5
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(search_resp.status(), StatusCode::OK);
        let hits: Vec<Value> = search_resp.json().await.unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0]["id"], json!(record_id));

        let mark_resp = client
            .post(format!("{}/rpc/memory/mark-processed", bridge.base_url()))
            .bearer_auth(bridge.token())
            .json(&json!({
                "databasePath": db_path,
                "sourceId": "sess-rpc-1:evt-rpc-1",
                "status": null
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(mark_resp.status(), StatusCode::OK);
        assert_eq!(mark_resp.json::<Value>().await.unwrap(), json!({ "ok": true }));

        let is_proc_resp = client
            .post(format!("{}/rpc/memory/is-processed", bridge.base_url()))
            .bearer_auth(bridge.token())
            .json(&json!({
                "databasePath": db_path,
                "sourceId": "sess-rpc-1:evt-rpc-1"
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(is_proc_resp.status(), StatusCode::OK);
        assert_eq!(
            is_proc_resp.json::<Value>().await.unwrap(),
            json!({ "processed": true })
        );

        let stats_resp = client
            .post(format!("{}/rpc/memory/stats", bridge.base_url()))
            .bearer_auth(bridge.token())
            .json(&json!({ "databasePath": db_path }))
            .send()
            .await
            .unwrap();
        assert_eq!(stats_resp.status(), StatusCode::OK);
        assert_eq!(
            stats_resp.json::<Value>().await.unwrap(),
            json!({ "records": 1, "global": 1, "project": 0, "processed": 1 })
        );

        let forget_resp = client
            .post(format!("{}/rpc/memory/forget", bridge.base_url()))
            .bearer_auth(bridge.token())
            .json(&json!({
                "databasePath": db_path,
                "id": record_id,
                "scope": "global",
                "project": null
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(forget_resp.status(), StatusCode::OK);
        assert_eq!(
            forget_resp.json::<Value>().await.unwrap(),
            json!({ "deleted": true })
        );

        let stats_after = client
            .post(format!("{}/rpc/memory/stats", bridge.base_url()))
            .bearer_auth(bridge.token())
            .json(&json!({ "databasePath": db_path }))
            .send()
            .await
            .unwrap()
            .json::<Value>()
            .await
            .unwrap();
        assert_eq!(stats_after["records"], json!(0));

        bridge.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn workspace_search_and_stats_rpc() {
        let dir = temp_dir("workspace");
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::write(
            dir.join("src").join("alpha.rs"),
            "pub fn rpc_workspace_needle() {}\n",
        )
        .unwrap();
        std::fs::write(dir.join("README.md"), "# GhostMetal RPC test\n").unwrap();

        let transport = Arc::new(TransportManager::new());
        let bridge = RpcBridge::start(transport).await.unwrap();
        let client = test_client();
        let root_str = dir.to_string_lossy().to_string();

        let search_resp = client
            .post(format!("{}/rpc/workspace/search", bridge.base_url()))
            .bearer_auth(bridge.token())
            .json(&json!({
                "root": root_str,
                "query": "rpc_workspace_needle",
                "extensions": ["rs"],
                "maxResults": 10
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(search_resp.status(), StatusCode::OK);
        let search_json: Value = search_resp.json().await.unwrap();
        let matches = search_json["matches"].as_array().unwrap();
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0]["relativePath"], json!("src/alpha.rs"));
        assert_eq!(matches[0]["line"], json!(1));

        let stats_resp = client
            .post(format!("{}/rpc/workspace/stats", bridge.base_url()))
            .bearer_auth(bridge.token())
            .json(&json!({ "root": root_str }))
            .send()
            .await
            .unwrap();
        assert_eq!(stats_resp.status(), StatusCode::OK);
        let stats_json: Value = stats_resp.json().await.unwrap();
        assert_eq!(stats_json["fileCount"], json!(2));

        bridge.shutdown();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn transport_chat_stream_normal_and_midstream_reset() {
        let mock_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mock_addr = mock_listener.local_addr().unwrap();
        let mode = Arc::new(AtomicUsize::new(0));
        let mode_srv = mode.clone();

        let mock_server = tokio::spawn(async move {
            while let Ok((mut stream, _)) = mock_listener.accept().await {
                let _ = read_http_request_head(&mut stream).await;
                let current_mode = mode_srv.load(Ordering::SeqCst);
                if current_mode == 0 {
                    let delta = json!({
                        "choices": [{
                            "delta": { "content": "Hello via RPC" },
                            "finish_reason": Value::Null
                        }]
                    });
                    let finish = json!({
                        "choices": [{
                            "delta": {},
                            "finish_reason": "stop"
                        }]
                    });
                    let sse = format!("data: {delta}\n\ndata: {finish}\n\ndata: [DONE]\n\n");
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\n\r\n{}",
                        sse.len(),
                        sse
                    );
                    let _ = stream.write_all(resp.as_bytes()).await;
                    let _ = stream.flush().await;
                } else {
                    let delta = json!({
                        "choices": [{
                            "delta": { "content": "Partial chunk" },
                            "finish_reason": Value::Null
                        }]
                    });
                    let frame = format!("data: {delta}\n\n");
                    let chunk = format!("{:X}\r\n{}\r\n", frame.len(), frame);
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n{chunk}"
                    );
                    let _ = stream.write_all(resp.as_bytes()).await;
                    let _ = stream.flush().await;
                    tokio::time::sleep(std::time::Duration::from_millis(20)).await;
                    drop(stream);
                }
            }
        });

        let transport = Arc::new(TransportManager::new());
        let bridge = RpcBridge::start(transport).await.unwrap();
        let client = test_client();

        // Case 1: Normal streaming completion (wrapped payload)
        let req_ok = TransportRequest {
            request_id: "rpc-req-ok".to_string(),
            endpoint: format!("http://{mock_addr}/v1/chat/completions"),
            api_key: synthetic_test_key(),
            model: "glm-5.3".to_string(),
            body_json: json!({
                "model": "glm-5.3",
                "messages": [{ "role": "user", "content": "Hi" }],
                "stream": true
            }),
            headers: HashMap::new(),
            timeout_ms: 3_000,
            stream_idle_timeout_ms: 3_000,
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

        let resp_ok = client
            .post(format!("{}/rpc/transport/chat-stream", bridge.base_url()))
            .bearer_auth(bridge.token())
            .json(&json!({ "request": req_ok }))
            .send()
            .await
            .unwrap();
        assert_eq!(resp_ok.status(), StatusCode::OK);
        let text_ok = resp_ok.text().await.unwrap();
        let events_ok = parse_sse_events(&text_ok);
        assert!(events_ok
            .iter()
            .any(|ev| matches!(ev, SseStreamEvent::TextDelta { text } if text == "Hello via RPC")));
        assert!(events_ok
            .iter()
            .any(|ev| matches!(ev, SseStreamEvent::Finish { finish_reason } if finish_reason == "stop")));

        // Case 2: Mid-stream TCP reset -> TRANSPORT_OUTCOME_UNKNOWN (direct payload)
        mode.store(1, Ordering::SeqCst);
        let req_reset = TransportRequest {
            request_id: "rpc-req-reset".to_string(),
            endpoint: format!("http://{mock_addr}/v1/chat/completions"),
            api_key: synthetic_test_key(),
            model: "glm-5.3".to_string(),
            body_json: json!({
                "model": "glm-5.3",
                "messages": [{ "role": "user", "content": "Hi" }],
                "stream": true
            }),
            headers: HashMap::new(),
            timeout_ms: 3_000,
            stream_idle_timeout_ms: 3_000,
            retry_policy: RetryPolicy {
                mode: RetryMode::Always,
                max_retries: 2,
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

        let resp_reset = client
            .post(format!("{}/rpc/transport/chat-stream", bridge.base_url()))
            .bearer_auth(bridge.token())
            .json(&req_reset)
            .send()
            .await
            .unwrap();
        assert_eq!(resp_reset.status(), StatusCode::OK);
        let text_reset = resp_reset.text().await.unwrap();
        let events_reset = parse_sse_events(&text_reset);
        assert!(events_reset
            .iter()
            .any(|ev| matches!(ev, SseStreamEvent::TextDelta { text } if text == "Partial chunk")));
        assert!(events_reset.iter().any(|ev| matches!(
            ev,
            SseStreamEvent::Error {
                code,
                partial_text,
                outcome_unknown,
                ..
            } if code == "TRANSPORT_OUTCOME_UNKNOWN" && partial_text == "Partial chunk" && *outcome_unknown
        )));

        // Verify telemetry recorded both requests
        let telemetry: Vec<TransportTelemetryRecord> = client
            .get(format!("{}/rpc/transport/telemetry", bridge.base_url()))
            .bearer_auth(bridge.token())
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(telemetry.len(), 2);
        assert_eq!(telemetry[0].request_id, "rpc-req-ok");
        assert_eq!(telemetry[0].outcome, "completed");
        assert_eq!(telemetry[1].request_id, "rpc-req-reset");
        assert_eq!(telemetry[1].outcome, "outcome_unknown");

        mock_server.abort();
        bridge.shutdown();
    }

    #[tokio::test]
    async fn transport_cancel_and_proxy_system_and_start_on_runtime() {
        let mock_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mock_addr = mock_listener.local_addr().unwrap();

        let mock_server = tokio::spawn(async move {
            while let Ok((mut stream, _)) = mock_listener.accept().await {
                let _ = read_http_request_head(&mut stream).await;
                let delta = json!({
                    "choices": [{
                        "delta": { "content": "First part" },
                        "finish_reason": Value::Null
                    }]
                });
                let frame = format!("data: {delta}\n\n");
                let chunk = format!("{:X}\r\n{}\r\n", frame.len(), frame);
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n{chunk}"
                );
                let _ = stream.write_all(resp.as_bytes()).await;
                let _ = stream.flush().await;
                // Hold connection open until cancelled/dropped
                tokio::time::sleep(std::time::Duration::from_secs(5)).await;
            }
        });

        let transport = Arc::new(TransportManager::new());
        let bridge = RpcBridge::start_on_runtime(transport).unwrap();
        let client = test_client();

        // Check /rpc/proxy/system
        let proxy_resp = client
            .get(format!("{}/rpc/proxy/system", bridge.base_url()))
            .bearer_auth(bridge.token())
            .send()
            .await
            .unwrap();
        assert_eq!(proxy_resp.status(), StatusCode::OK);
        let proxy_json: Value = proxy_resp.json().await.unwrap();
        assert!(proxy_json["mode"].is_string());

        // Start a streaming request and cancel it via /rpc/transport/cancel
        let req = TransportRequest {
            request_id: "rpc-req-cancel".to_string(),
            endpoint: format!("http://{mock_addr}/v1/chat/completions"),
            api_key: synthetic_test_key(),
            model: "glm-5.3".to_string(),
            body_json: json!({
                "model": "glm-5.3",
                "messages": [{ "role": "user", "content": "Hi" }],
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

        let mut stream_resp = client
            .post(format!("{}/rpc/transport/chat-stream", bridge.base_url()))
            .bearer_auth(bridge.token())
            .json(&req)
            .send()
            .await
            .unwrap();
        assert_eq!(stream_resp.status(), StatusCode::OK);

        // Read SSE chunks until the first text delta arrives (skipping ResponseStarted / keepalive frames).
        let mut first_str = String::new();
        while !first_str.contains("First part") {
            let chunk = tokio::time::timeout(Duration::from_secs(3), stream_resp.chunk())
                .await
                .expect("timed out waiting for First part SSE chunk")
                .unwrap()
                .expect("stream ended before First part arrived");
            first_str.push_str(&String::from_utf8_lossy(&chunk));
        }
        assert!(first_str.contains("First part"));

        let cancel_resp = client
            .post(format!("{}/rpc/transport/cancel", bridge.base_url()))
            .bearer_auth(bridge.token())
            .json(&json!({ "requestId": "rpc-req-cancel" }))
            .send()
            .await
            .unwrap();
        assert_eq!(cancel_resp.status(), StatusCode::OK);
        assert_eq!(
            cancel_resp.json::<Value>().await.unwrap(),
            json!({ "cancelled": true })
        );

        let mut rest = first_str;
        while let Some(chunk) = stream_resp.chunk().await.unwrap() {
            rest.push_str(&String::from_utf8_lossy(&chunk));
        }
        let events = parse_sse_events(&rest);
        assert!(events.iter().any(|ev| matches!(
            ev,
            SseStreamEvent::Interrupted { partial_text, .. } if partial_text == "First part"
        )));

        mock_server.abort();
        bridge.shutdown();
    }

    #[tokio::test]
    async fn transport_chat_stream_emits_sse_keepalive_before_first_event() {
        let mock_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mock_addr = mock_listener.local_addr().unwrap();

        let mock_server = tokio::spawn(async move {
            if let Ok((mut stream, _)) = mock_listener.accept().await {
                let _ = read_http_request_head(&mut stream).await;
                tokio::time::sleep(Duration::from_millis(120)).await;
                let body = concat!(
                    "data: {\"choices\":[{\"delta\":{\"content\":\"Delayed ok\"},\"finish_reason\":null}]}\n\n",
                    "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n",
                    "data: [DONE]\n\n"
                );
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes()).await;
            }
        });

        let state = Arc::new(RpcServerState {
            token: Zeroizing::new("synthetic-keepalive-token".to_string()),
            transport: TransportSource::Arc(Arc::new(TransportManager::new())),
            shutdown_token: CancellationToken::new(),
        });
        let req = TransportRequest {
            request_id: "rpc-req-keepalive".to_string(),
            endpoint: format!("http://{mock_addr}/v1/chat/completions"),
            api_key: synthetic_test_key(),
            model: "glm-5.3".to_string(),
            body_json: json!({
                "model": "glm-5.3",
                "messages": [{ "role": "user", "content": "Hi" }],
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

        let resp =
            handle_transport_chat_stream_with_keepalive(req, &state, Duration::from_millis(25));
        assert_eq!(resp.status(), StatusCode::OK);
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        let raw = String::from_utf8_lossy(&bytes);
        let ka_pos = raw.find(": keepalive\n\n").expect("expected SSE keepalive frame");
        let data_pos = raw.find("Delayed ok").expect("expected delayed text delta");
        assert!(ka_pos < data_pos, "keepalive must arrive before delayed payload");
        let events = parse_sse_events(&raw);
        assert!(events.iter().any(|ev| matches!(
            ev,
            SseStreamEvent::TextDelta { text } if text == "Delayed ok"
        )));
        assert!(events.iter().any(|ev| matches!(
            ev,
            SseStreamEvent::Finish { finish_reason } if finish_reason == "stop"
        )));

        mock_server.abort();
    }
}
