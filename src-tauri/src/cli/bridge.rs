use crate::rpc_bridge::RpcBridge;
#[cfg(windows)]
use crate::sidecar::win_job::JobGuard;
use crate::sidecar::{
    generate_sidecar_token, resolve_compile_cache_dir, resolve_node_executable,
    strip_windows_verbatim_prefix,
};
use crate::transport::TransportManager;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpListener;
use tokio::sync::{mpsc, oneshot, Mutex};

const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(90);

#[derive(Debug, Clone)]
pub enum BridgeIncoming {
    Event {
        event: String,
        payload: Value,
    },
    ServerRequest {
        id: String,
        method: String,
        params: Value,
    },
    Disconnected(String),
}

#[derive(Debug, Deserialize)]
struct HelloFrame {
    #[serde(rename = "type")]
    frame_type: Option<String>,
    token: Option<String>,
}

#[derive(Debug, Serialize)]
struct StartupStdinPayload<'a> {
    #[serde(rename = "cliBridgePort")]
    cli_bridge_port: u16,
    #[serde(rename = "cliBridgeToken")]
    cli_bridge_token: &'a str,
    #[serde(rename = "rustRpcUrl")]
    rust_rpc_url: &'a str,
    #[serde(rename = "rustRpcToken")]
    rust_rpc_token: &'a str,
    home: String,
    workspace: String,
    profile: &'a str,
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() || bb.is_empty() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn resolve_resources_dir(explicit: Option<&Path>) -> Result<PathBuf, String> {
    if let Some(dir) = explicit {
        if dir.join("scripts").join("tauri").join("cli-entry.mjs").is_file() {
            return Ok(strip_windows_verbatim_prefix(dir));
        }
        return Err(format!("CLI resources not found in {}", dir.display()));
    }
    if let Ok(env_dir) = std::env::var("GM_RESOURCES_DIR") {
        let trimmed = env_dir.trim();
        if !trimmed.is_empty() {
            let p = PathBuf::from(trimmed);
            if p.join("scripts").join("tauri").join("cli-entry.mjs").is_file() {
                return Ok(strip_windows_verbatim_prefix(&p));
            }
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        let exe = std::fs::canonicalize(&exe).unwrap_or(exe);
        if let Some(parent) = exe.parent() {
            let res = parent.join("resources");
            if res.join("scripts").join("tauri").join("cli-entry.mjs").is_file() {
                return Ok(strip_windows_verbatim_prefix(&res));
            }
            if parent.join("scripts").join("tauri").join("cli-entry.mjs").is_file() {
                return Ok(strip_windows_verbatim_prefix(parent));
            }
            #[cfg(target_os = "macos")]
            if let Some(contents) = parent.parent() {
                let mac_res = contents.join("Resources").join("resources");
                if mac_res.join("scripts").join("tauri").join("cli-entry.mjs").is_file() {
                    return Ok(strip_windows_verbatim_prefix(&mac_res));
                }
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        let app_res = Path::new("/Applications/GhostMetal.app/Contents/Resources/resources");
        if app_res.join("scripts").join("tauri").join("cli-entry.mjs").is_file() {
            return Ok(strip_windows_verbatim_prefix(app_res));
        }
    }
    #[cfg(target_os = "linux")]
    {
        for dir in [
            "/usr/lib/ghostmetal-desktop/resources",
            "/usr/lib/GhostMetal/resources",
            "/usr/lib/ghost-metal/resources",
            "/opt/GhostMetal/resources",
        ] {
            let p = Path::new(dir);
            if p.join("scripts").join("tauri").join("cli-entry.mjs").is_file() {
                return Ok(strip_windows_verbatim_prefix(p));
            }
        }
    }
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    if let Some(root) = manifest_dir.parent() {
        let dev_release = root
            .join(".build")
            .join("tauri-release")
            .join("tauri-p1-smoke")
            .join("resources");
        if dev_release.join("scripts").join("tauri").join("cli-entry.mjs").is_file() {
            return Ok(strip_windows_verbatim_prefix(&dev_release));
        }
        if root.join("scripts").join("tauri").join("cli-entry.mjs").is_file()
            && root.join(".build").join("tauri-resources").join("tauri-p1-smoke").join("runtime").is_dir()
        {
            return Ok(strip_windows_verbatim_prefix(
                &root.join(".build").join("tauri-resources").join("tauri-p1-smoke"),
            ));
        }
    }
    Err("GhostMetal CLI resources directory could not be resolved. Pass --resources <dir> or reinstall GhostMetal.".to_string())
}

pub struct BridgeClient {
    writer: mpsc::UnboundedSender<String>,
    pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>>,
    next_id: AtomicU64,
    rpc_bridge: Option<RpcBridge>,
    child: Mutex<Option<Child>>,
    stdin: Mutex<Option<ChildStdin>>,
    #[cfg(windows)]
    _job: Mutex<Option<JobGuard>>,
    reader_task: Mutex<Option<tokio::task::JoinHandle<()>>>,
    writer_task: Mutex<Option<tokio::task::JoinHandle<()>>>,
}

impl BridgeClient {
    pub async fn start(
        resources_dir: Option<&Path>,
        home: &Path,
        workspace: &Path,
    ) -> Result<(Arc<Self>, mpsc::UnboundedReceiver<BridgeIncoming>), String> {
        let resolved_res = resolve_resources_dir(resources_dir)?;
        let cli_entry = resolved_res.join("scripts").join("tauri").join("cli-entry.mjs");
        if !cli_entry.is_file() {
            return Err(format!("Missing CLI launcher: {}", cli_entry.display()));
        }
        let node_bin = resolve_node_executable(Some(&resolved_res))?;
        let transport_mgr = Arc::new(TransportManager::new());
        let rpc_bridge = RpcBridge::start(transport_mgr).await?;

        let bridge_token = generate_sidecar_token();
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| format!("Failed to bind CLI bridge listener: {e}"))?;
        let bridge_port = listener
            .local_addr()
            .map_err(|e| format!("Failed to inspect CLI bridge port: {e}"))?
            .port();

        let mut cmd = Command::new(&node_bin);
        cmd.arg(&cli_entry)
            .arg("--resources-dir")
            .arg(&resolved_res)
            .arg("--home")
            .arg(home)
            .arg("--workspace")
            .arg(workspace)
            .arg("--profile")
            .arg("web")
            .current_dir(workspace)
            .env_remove("GM_SIDECAR_TOKEN")
            .env_remove("GM_RUST_RPC_TOKEN")
            .env_remove("GM_CLI_BRIDGE_TOKEN")
            .env("DSH_HOME", home)
            .env("GM_STATE_DIR", home)
            .env("GM_DESKTOP_RUNTIME", "tauri")
            .env("GM_RESOURCES_DIR", &resolved_res)
            .env("DSH_TELEMETRY_DISABLED", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());

        if std::env::var_os("NODE_COMPILE_CACHE")
            .map(|v| v.to_string_lossy().trim().is_empty())
            .unwrap_or(true)
        {
            if let Some(cache_dir) = resolve_compile_cache_dir(Some(home)) {
                let _ = std::fs::create_dir_all(&cache_dir);
                cmd.env("NODE_COMPILE_CACHE", cache_dir);
            }
        }

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to spawn Node CLI backend: {e}"))?;

        #[cfg(windows)]
        let job = JobGuard::attach(&child).ok();

        let stderr_buf = Self::spawn_stderr_drain(child.stderr.take());

        let mut child_stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Failed to attach stdin pipe to Node CLI backend".to_string())?;

        let startup = StartupStdinPayload {
            cli_bridge_port: bridge_port,
            cli_bridge_token: bridge_token.as_str(),
            rust_rpc_url: rpc_bridge.base_url(),
            rust_rpc_token: rpc_bridge.token(),
            home: home.to_string_lossy().into_owned(),
            workspace: workspace.to_string_lossy().into_owned(),
            profile: "web",
        };
        let mut startup_line = serde_json::to_string(&startup)
            .map_err(|e| format!("Failed to encode CLI startup payload: {e}"))?;
        startup_line.push('\n');
        if let Err(e) = child_stdin
            .write_all(startup_line.as_bytes())
            .and_then(|_| child_stdin.flush())
        {
            tokio::time::sleep(Duration::from_millis(50)).await;
            let suffix = Self::format_stderr_suffix(&stderr_buf);
            let _ = child.kill();
            let _ = child.wait();
            rpc_bridge.shutdown();
            return Err(format!("Failed to send CLI startup payload: {e}{suffix}"));
        }

        let (stream, incoming_rx, child) = match Self::accept_authenticated_or_exit(
            listener,
            &bridge_token,
            HANDSHAKE_TIMEOUT,
            child,
            stderr_buf,
        )
        .await
        {
            Ok(res) => res,
            Err(err) => {
                rpc_bridge.shutdown();
                return Err(err);
            }
        };

        let (client, events_rx) = Self::from_stream(
            stream,
            incoming_rx,
            Some(rpc_bridge),
            Some(child),
            Some(child_stdin),
            #[cfg(windows)]
            job,
        );

        let _ = client.call("ping", json!({})).await?;
        Ok((client, events_rx))
    }

    fn spawn_stderr_drain(stderr: Option<std::process::ChildStderr>) -> Arc<std::sync::Mutex<String>> {
        const STDERR_CAP: usize = 8192;
        let buf = Arc::new(std::sync::Mutex::new(String::new()));
        if let Some(mut reader) = stderr {
            let buf_clone = buf.clone();
            std::thread::spawn(move || {
                let mut chunk = [0u8; 2048];
                loop {
                    match reader.read(&mut chunk) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            let text = String::from_utf8_lossy(&chunk[..n]);
                            if let Ok(mut guard) = buf_clone.lock() {
                                if guard.len() < STDERR_CAP {
                                    let remain = STDERR_CAP - guard.len();
                                    let slice: String = text.chars().take(remain).collect();
                                    guard.push_str(&slice);
                                }
                            }
                        }
                    }
                }
            });
        }
        buf
    }

    fn format_stderr_suffix(stderr_buf: &Arc<std::sync::Mutex<String>>) -> String {
        let raw = stderr_buf
            .lock()
            .map(|g| g.trim().to_string())
            .unwrap_or_default();
        if raw.is_empty() {
            String::new()
        } else {
            format!(" | stderr: {raw}")
        }
    }

    async fn accept_authenticated_or_exit(
        listener: TcpListener,
        expected_token: &str,
        timeout: Duration,
        mut child: Child,
        stderr_buf: Arc<std::sync::Mutex<String>>,
    ) -> Result<(tokio::net::TcpStream, (), Child), String> {
        let accept_fut = Self::accept_authenticated(listener, expected_token, timeout);
        tokio::pin!(accept_fut);

        loop {
            tokio::select! {
                res = &mut accept_fut => {
                    match res {
                        Ok((stream, marker)) => return Ok((stream, marker, child)),
                        Err(err) => {
                            tokio::time::sleep(Duration::from_millis(50)).await;
                            let suffix = Self::format_stderr_suffix(&stderr_buf);
                            if matches!(child.try_wait(), Ok(None)) {
                                let _ = child.kill();
                                let _ = child.wait();
                            }
                            return Err(format!("{err}{suffix}"));
                        }
                    }
                }
                _ = tokio::time::sleep(Duration::from_millis(150)) => {
                    if let Ok(Some(status)) = child.try_wait() {
                        tokio::time::sleep(Duration::from_millis(50)).await;
                        let suffix = Self::format_stderr_suffix(&stderr_buf);
                        return Err(format!("GhostMetal CLI runtime exited early ({status}){suffix}"));
                    }
                }
            }
        }
    }

    async fn accept_authenticated(
        listener: TcpListener,
        expected_token: &str,
        timeout: Duration,
    ) -> Result<(tokio::net::TcpStream, ()), String> {
        let fut = async {
            loop {
                let (mut stream, _) = listener
                    .accept()
                    .await
                    .map_err(|e| format!("CLI bridge accept failed: {e}"))?;
                let mut reader = BufReader::new(&mut stream);
                let mut line = String::new();
                let n = tokio::time::timeout(Duration::from_secs(10), reader.read_line(&mut line))
                    .await
                    .map_err(|_| "Timed out waiting for hello frame".to_string())
                    .and_then(|r| r.map_err(|e| format!("Failed reading hello frame: {e}")))?;
                if n == 0 {
                    continue;
                }
                if let Ok(hello) = serde_json::from_str::<HelloFrame>(&line) {
                    if hello.frame_type.as_deref() == Some("hello")
                        && hello
                            .token
                            .as_deref()
                            .is_some_and(|tok| constant_time_eq(tok, expected_token))
                    {
                        return Ok((stream, ()));
                    }
                }
                // Reject unauthenticated peers and keep listening until timeout.
            }
        };
        tokio::time::timeout(timeout, fut)
            .await
            .map_err(|_| "Timed out waiting for GhostMetal agent runtime to connect".to_string())?
    }

    fn from_stream(
        stream: tokio::net::TcpStream,
        _marker: (),
        rpc_bridge: Option<RpcBridge>,
        child: Option<Child>,
        stdin: Option<ChildStdin>,
        #[cfg(windows)] job: Option<JobGuard>,
    ) -> (Arc<Self>, mpsc::UnboundedReceiver<BridgeIncoming>) {
        let (read_half, mut write_half) = stream.into_split();
        let (out_tx, mut out_rx) = mpsc::unbounded_channel::<String>();
        let (ev_tx, ev_rx) = mpsc::unbounded_channel::<BridgeIncoming>();
        let pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>> =
            Arc::new(Mutex::new(HashMap::new()));

        let writer_task = tokio::spawn(async move {
            while let Some(line) = out_rx.recv().await {
                if write_half.write_all(line.as_bytes()).await.is_err() {
                    break;
                }
                if write_half.flush().await.is_err() {
                    break;
                }
            }
        });

        let pending_reader = pending.clone();
        let ev_tx_reader = ev_tx.clone();
        let reader_task = tokio::spawn(async move {
            let mut reader = BufReader::new(read_half);
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line).await {
                    Ok(0) => {
                        let _ = ev_tx_reader.send(BridgeIncoming::Disconnected(
                            "Agent runtime disconnected.".to_string(),
                        ));
                        break;
                    }
                    Ok(_) => {
                        let trimmed = line.trim();
                        if trimmed.is_empty() {
                            continue;
                        }
                        let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
                            continue;
                        };
                        match val.get("type").and_then(Value::as_str) {
                            Some("response") => {
                                if let Some(id) = val.get("id").and_then(Value::as_u64) {
                                    let tx = {
                                        let mut guard = pending_reader.lock().await;
                                        guard.remove(&id)
                                    };
                                    if let Some(tx) = tx {
                                        if val.get("ok").and_then(Value::as_bool) == Some(true) {
                                            let _ = tx.send(Ok(val.get("result").cloned().unwrap_or(Value::Null)));
                                        } else {
                                            let msg = val
                                                .pointer("/error/message")
                                                .and_then(Value::as_str)
                                                .unwrap_or("Bridge request failed")
                                                .to_string();
                                            let _ = tx.send(Err(msg));
                                        }
                                    }
                                }
                            }
                            Some("event") => {
                                let event = val
                                    .get("event")
                                    .and_then(Value::as_str)
                                    .unwrap_or("")
                                    .to_string();
                                let _ = ev_tx_reader.send(BridgeIncoming::Event { event, payload: val });
                            }
                            Some("server_request") => {
                                let id = val
                                    .get("id")
                                    .and_then(Value::as_str)
                                    .unwrap_or("")
                                    .to_string();
                                let method = val
                                    .get("method")
                                    .and_then(Value::as_str)
                                    .unwrap_or("")
                                    .to_string();
                                let params = val.get("params").cloned().unwrap_or(Value::Null);
                                if !id.is_empty() && !method.is_empty() {
                                    let _ = ev_tx_reader.send(BridgeIncoming::ServerRequest {
                                        id,
                                        method,
                                        params,
                                    });
                                }
                            }
                            _ => {}
                        }
                    }
                    Err(e) => {
                        let _ = ev_tx_reader.send(BridgeIncoming::Disconnected(format!(
                            "CLI bridge read error: {e}"
                        )));
                        break;
                    }
                }
            }

            let mut guard = pending_reader.lock().await;
            for (_, tx) in guard.drain() {
                let _ = tx.send(Err("CLI bridge connection closed.".to_string()));
            }
        });

        let client = Arc::new(Self {
            writer: out_tx,
            pending,
            next_id: AtomicU64::new(1),
            rpc_bridge,
            child: Mutex::new(child),
            stdin: Mutex::new(stdin),
            #[cfg(windows)]
            _job: Mutex::new(job),
            reader_task: Mutex::new(Some(reader_task)),
            writer_task: Mutex::new(Some(writer_task)),
        });
        (client, ev_rx)
    }

    pub async fn call(&self, method: &str, params: Value) -> Result<Value, String> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        {
            let mut guard = self.pending.lock().await;
            guard.insert(id, tx);
        }
        let mut frame = serde_json::to_string(&json!({
            "type": "request",
            "id": id,
            "method": method,
            "params": params,
        }))
        .map_err(|e| format!("Failed to encode bridge request: {e}"))?;
        frame.push('\n');

        if self.writer.send(frame).is_err() {
            let mut guard = self.pending.lock().await;
            guard.remove(&id);
            return Err("CLI bridge channel closed.".to_string());
        }

        rx.await
            .map_err(|_| "CLI bridge request cancelled.".to_string())?
    }

    pub fn reply(&self, id: &str, result: Value) -> Result<(), String> {
        let mut frame = serde_json::to_string(&json!({
            "type": "reply",
            "id": id,
            "ok": true,
            "result": result,
        }))
        .map_err(|e| format!("Failed to encode bridge reply: {e}"))?;
        frame.push('\n');
        self.writer
            .send(frame)
            .map_err(|_| "CLI bridge channel closed.".to_string())
    }

    pub async fn shutdown(&self) {
        let _ = tokio::time::timeout(Duration::from_millis(800), self.call("shutdown", json!({}))).await;

        if let Some(handle) = self.reader_task.lock().await.take() {
            handle.abort();
        }
        if let Some(handle) = self.writer_task.lock().await.take() {
            handle.abort();
        }
        drop(self.stdin.lock().await.take());

        if let Some(mut child) = self.child.lock().await.take() {
            let deadline = tokio::time::Instant::now() + Duration::from_millis(1800);
            while tokio::time::Instant::now() < deadline {
                match child.try_wait() {
                    Ok(Some(_)) => break,
                    Ok(None) => tokio::time::sleep(Duration::from_millis(25)).await,
                    Err(_) => break,
                }
            }
            if matches!(child.try_wait(), Ok(None)) {
                let _ = child.kill();
                let _ = child.wait();
            }
        }

        if let Some(ref bridge) = self.rpc_bridge {
            bridge.shutdown();
        }
        #[cfg(windows)]
        drop(self._job.lock().await.take());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn bridge_rejects_bad_token_and_roundtrips_requests_events_and_server_requests() {
        let token = "valid_test_token_0123456789abcdef";
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();

        let accept_task = tokio::spawn(async move {
            BridgeClient::accept_authenticated(listener, token, Duration::from_secs(5)).await
        });

        // 1. Bad token peer is ignored/rejected without breaking listener.
        let mut bad_peer = tokio::net::TcpStream::connect(("127.0.0.1", port))
            .await
            .unwrap();
        bad_peer
            .write_all(b"{\"type\":\"hello\",\"token\":\"wrong\"}\n")
            .await
            .unwrap();
        drop(bad_peer);

        // 2. Valid peer connects with correct token.
        let good_peer = tokio::net::TcpStream::connect(("127.0.0.1", port))
            .await
            .unwrap();
        let (peer_read, mut peer_write) = good_peer.into_split();
        peer_write
            .write_all(format!("{{\"type\":\"hello\",\"token\":\"{token}\"}}\n").as_bytes())
            .await
            .unwrap();

        let (stream, ()) = accept_task.await.unwrap().unwrap();
        let (client, mut rx) = BridgeClient::from_stream(
            stream,
            (),
            None,
            None,
            None,
            #[cfg(windows)]
            None,
        );

        let peer_handle = tokio::spawn(async move {
            let mut reader = BufReader::new(peer_read);
            let mut buf = String::new();
            reader.read_line(&mut buf).await.unwrap();
            let req: Value = serde_json::from_str(&buf).unwrap();
            let req_id = req.get("id").and_then(Value::as_u64).unwrap();
            assert_eq!(req.get("method").and_then(Value::as_str), Some("ping"));
            peer_write
                .write_all(
                    format!("{{\"type\":\"response\",\"id\":{req_id},\"ok\":true,\"result\":{{\"pong\":true}}}}\n")
                        .as_bytes(),
                )
                .await
                .unwrap();

            peer_write
                .write_all(b"{\"type\":\"server_request\",\"id\":\"srv-1\",\"method\":\"approval/request\",\"params\":{\"toolName\":\"bash\"}}\n")
                .await
                .unwrap();
            buf.clear();
            reader.read_line(&mut buf).await.unwrap();
            let reply: Value = serde_json::from_str(&buf).unwrap();
            assert_eq!(reply.get("id").and_then(Value::as_str), Some("srv-1"));
            assert_eq!(reply.pointer("/result/outcome").and_then(Value::as_str), Some("allowed-once"));
        });

        let ping_res = client.call("ping", json!({})).await.unwrap();
        assert_eq!(ping_res.get("pong").and_then(Value::as_bool), Some(true));

        let incoming = rx.recv().await.unwrap();
        match incoming {
            BridgeIncoming::ServerRequest { id, method, params } => {
                assert_eq!(id, "srv-1");
                assert_eq!(method, "approval/request");
                assert_eq!(params.get("toolName").and_then(Value::as_str), Some("bash"));
                client.reply(&id, json!({ "outcome": "allowed-once" })).unwrap();
            }
            other => panic!("Unexpected incoming frame: {other:?}"),
        }

        peer_handle.await.unwrap();
        client.shutdown().await;
    }

    #[tokio::test]
    async fn accept_authenticated_or_exit_fails_fast_with_stderr_on_child_crash() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        #[cfg(windows)]
        let mut cmd = {
            let mut c = Command::new("cmd.exe");
            c.args(["/C", "echo boom-cli-crash 1>&2 && exit /b 7"]);
            c
        };
        #[cfg(not(windows))]
        let mut cmd = {
            let mut c = Command::new("sh");
            c.args(["-c", "echo boom-cli-crash >&2; exit 7"]);
            c
        };
        cmd.stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        let mut child = cmd.spawn().unwrap();
        let stderr_buf = BridgeClient::spawn_stderr_drain(child.stderr.take());

        let started = std::time::Instant::now();
        let err = BridgeClient::accept_authenticated_or_exit(
            listener,
            "unused_token_0123456789abcdef",
            Duration::from_secs(30),
            child,
            stderr_buf,
        )
        .await
        .expect_err("expected early exit error");

        assert!(started.elapsed() < Duration::from_secs(3));
        assert!(err.contains("exited early"), "unexpected err: {err}");
        assert!(err.contains("boom-cli-crash"), "missing stderr: {err}");
    }
}
