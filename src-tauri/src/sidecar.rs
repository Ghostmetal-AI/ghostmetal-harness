use crate::rpc_bridge::RpcBridge;
use rand::rngs::OsRng;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use zeroize::{Zeroize, Zeroizing};

const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(90);
pub const SIDECAR_BOOT_PROGRESS_EVENT: &str = "sidecar-boot-progress";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SidecarBootProgress {
    pub progress: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SidecarHandshake {
    pub port: u16,
    pub pid: u32,
    pub ready: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SidecarBootstrap {
    pub base_url: String,
    pub ws_url: String,
    pub bearer_token: String,
    pub port: u16,
    pub pid: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SidecarStatus {
    pub running: bool,
    pub port: Option<u16>,
    pub pid: Option<u32>,
    pub base_url: Option<String>,
    pub error: Option<String>,
}

#[cfg(windows)]
pub(crate) mod win_job {
    use std::os::windows::io::AsRawHandle;
    use std::process::Child;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    pub struct JobGuard {
        handle: HANDLE,
    }

    // Win32 Job HANDLE is safe to send and close from another thread.
    unsafe impl Send for JobGuard {}
    unsafe impl Sync for JobGuard {}

    impl JobGuard {
        pub fn attach(child: &Child) -> Result<Self, String> {
            unsafe {
                let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if job.is_null() {
                    return Err("CreateJobObjectW failed".to_string());
                }
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let ok = SetInformationJobObject(
                    job,
                    JobObjectExtendedLimitInformation,
                    &info as *const _ as *const _,
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                );
                if ok == 0 {
                    CloseHandle(job);
                    return Err("SetInformationJobObject failed".to_string());
                }
                let proc_handle = child.as_raw_handle() as HANDLE;
                if AssignProcessToJobObject(job, proc_handle) == 0 {
                    CloseHandle(job);
                    return Err("AssignProcessToJobObject failed".to_string());
                }
                Ok(Self { handle: job })
            }
        }
    }

    impl Drop for JobGuard {
        fn drop(&mut self) {
            unsafe {
                if !self.handle.is_null() {
                    CloseHandle(self.handle);
                    self.handle = std::ptr::null_mut();
                }
            }
        }
    }
}

struct SidecarProcess {
    child: Child,
    // Kept open until shutdown so EOF on stdin signals immediate sidecar exit.
    stdin: Option<ChildStdin>,
    #[cfg(windows)]
    _job: Option<win_job::JobGuard>,
    port: u16,
    pid: u32,
    token: Zeroizing<String>,
}

impl SidecarProcess {
    fn is_alive(&mut self) -> bool {
        match self.child.try_wait() {
            Ok(None) => true,
            Ok(Some(_)) | Err(_) => false,
        }
    }

    fn shutdown(&mut self) {
        // Close stdin first to trigger parent-death EOF handling in Node.
        drop(self.stdin.take());
        let deadline = Instant::now() + Duration::from_millis(2000);
        while Instant::now() < deadline {
            match self.child.try_wait() {
                Ok(Some(_)) => {
                    #[cfg(windows)]
                    drop(self._job.take());
                    return;
                }
                Ok(None) => std::thread::sleep(Duration::from_millis(25)),
                Err(_) => break,
            }
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
        #[cfg(windows)]
        drop(self._job.take());
    }
}

impl Drop for SidecarProcess {
    fn drop(&mut self) {
        self.shutdown();
    }
}

pub struct SidecarState {
    inner: Mutex<Option<SidecarProcess>>,
    rpc_bridge: Mutex<Option<RpcBridge>>,
    start_lock: tokio::sync::Mutex<()>,
    shutting_down: AtomicBool,
    last_error: Mutex<Option<String>>,
}

impl SidecarState {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(None),
            rpc_bridge: Mutex::new(None),
            start_lock: tokio::sync::Mutex::new(()),
            shutting_down: AtomicBool::new(false),
            last_error: Mutex::new(None),
        }
    }

    pub fn active_port(&self) -> Option<u16> {
        let mut guard = self.inner.lock().ok()?;
        let proc = guard.as_mut()?;
        if proc.is_alive() {
            Some(proc.port)
        } else {
            *guard = None;
            None
        }
    }

    pub fn shutdown(&self) {
        self.shutting_down.store(true, Ordering::SeqCst);
        if let Ok(mut guard) = self.inner.lock() {
            if let Some(mut proc) = guard.take() {
                proc.shutdown();
            }
        }
        if let Ok(mut rpc_guard) = self.rpc_bridge.lock() {
            if let Some(bridge) = rpc_guard.take() {
                bridge.shutdown();
            }
        }
    }
}

impl Default for SidecarState {
    fn default() -> Self {
        Self::new()
    }
}

/// Generates a 256-bit CSPRNG hex token wrapped in `Zeroizing<String>`.
pub fn generate_sidecar_token() -> Zeroizing<String> {
    let mut raw = [0u8; 32];
    OsRng.fill_bytes(&mut raw);
    let encoded = hex::encode(raw);
    raw.zeroize();
    Zeroizing::new(encoded)
}

#[derive(Deserialize)]
struct RawBootProgressLine {
    progress: String,
    message: String,
    #[serde(default)]
    ready: Option<bool>,
}

/// Parses a structured boot progress JSON line emitted on stdout by the sidecar.
pub fn parse_boot_progress_line(line: &str) -> Result<SidecarBootProgress, String> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return Err("Empty progress line".to_string());
    }
    let parsed: RawBootProgressLine =
        serde_json::from_str(trimmed).map_err(|e| format!("Invalid progress JSON: {e}"))?;
    if parsed.ready == Some(true) {
        return Err("Line is a handshake frame, not a progress frame".to_string());
    }
    let progress = parsed.progress.trim().to_string();
    let message = parsed.message.trim().to_string();
    if progress.is_empty() || message.is_empty() {
        return Err("Boot progress requires non-empty progress and message".to_string());
    }
    Ok(SidecarBootProgress { progress, message })
}

fn emit_boot_progress(app: Option<&AppHandle>, progress: &str, message: &str) {
    if let Some(handle) = app {
        let _ = handle.emit(
            SIDECAR_BOOT_PROGRESS_EVENT,
            SidecarBootProgress {
                progress: progress.to_string(),
                message: message.to_string(),
            },
        );
    }
}

/// Parses and validates the stdout JSON handshake emitted by the Node sidecar.
pub fn parse_handshake_line(line: &str) -> Result<SidecarHandshake, String> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return Err("Empty handshake line".to_string());
    }
    let parsed: SidecarHandshake =
        serde_json::from_str(trimmed).map_err(|e| format!("Invalid handshake JSON: {e}"))?;
    if !parsed.ready {
        return Err("Sidecar handshake reported ready=false".to_string());
    }
    if parsed.port == 0 {
        return Err("Sidecar handshake reported invalid port 0".to_string());
    }
    if parsed.pid == 0 {
        return Err("Sidecar handshake reported invalid pid 0".to_string());
    }
    Ok(parsed)
}

fn find_on_path(binary_name: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(binary_name);
        if candidate.is_file() {
            return Some(candidate);
        }
        #[cfg(windows)]
        if Path::new(binary_name).extension().is_none() {
            let exe = dir.join(format!("{binary_name}.exe"));
            if exe.is_file() {
                return Some(exe);
            }
        }
    }
    None
}

pub fn strip_verbatim_prefix_str(raw: &str) -> String {
    if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{rest}");
    }
    if let Some(rest) = raw.strip_prefix(r"\\?\") {
        let bytes = rest.as_bytes();
        if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
            return rest.to_string();
        }
    }
    raw.to_string()
}

pub fn strip_windows_verbatim_prefix(path: &Path) -> PathBuf {
    let raw = path.to_string_lossy();
    let stripped = strip_verbatim_prefix_str(&raw);
    if stripped.as_str() == raw.as_ref() {
        path.to_path_buf()
    } else {
        PathBuf::from(stripped)
    }
}

pub fn resolve_node_executable(resources_dir: Option<&Path>) -> Result<PathBuf, String> {
    if let Ok(configured) = std::env::var("GM_NODE_EXECUTABLE") {
        let trimmed = configured.trim();
        if !trimmed.is_empty() {
            let path = PathBuf::from(trimmed);
            if path.is_file() {
                return Ok(strip_windows_verbatim_prefix(&path));
            }
            if let Some(found) = find_on_path(trimmed) {
                return Ok(strip_windows_verbatim_prefix(&found));
            }
            return Err(format!("Configured GM_NODE_EXECUTABLE not found: {trimmed}"));
        }
    }

    let bin_name = if cfg!(windows) { "node.exe" } else { "node" };
    if let Some(res) = resources_dir {
        let candidates = [
            res.join("runtime")
                .join("primary-runtime")
                .join("dependencies")
                .join("node")
                .join("bin")
                .join(bin_name),
            res.join("runtime")
                .join("primary-runtime")
                .join("dependencies")
                .join("node")
                .join(bin_name),
            res.join("runtime").join("node").join("bin").join(bin_name),
            res.join("runtime").join("node").join(bin_name),
        ];
        for candidate in candidates {
            if candidate.is_file() {
                return Ok(strip_windows_verbatim_prefix(&candidate));
            }
        }
    }

    if let Some(found) = find_on_path("node") {
        return Ok(strip_windows_verbatim_prefix(&found));
    }

    Err("Node executable could not be resolved (checked GM_NODE_EXECUTABLE, resources/runtime, and PATH)".to_string())
}

pub fn resolve_sidecar_entry(resources_dir: Option<&Path>) -> Result<PathBuf, String> {
    if let Ok(configured) = std::env::var("GM_SIDECAR_ENTRY") {
        let trimmed = configured.trim();
        if !trimmed.is_empty() {
            let path = PathBuf::from(trimmed);
            if path.is_file() {
                return Ok(strip_windows_verbatim_prefix(&path));
            }
            return Err(format!("Configured GM_SIDECAR_ENTRY not found: {trimmed}"));
        }
    }

    if let Some(res) = resources_dir {
        let candidates = [
            res.join("scripts").join("tauri").join("sidecar-entry.mjs"),
            res.join("app").join("scripts").join("tauri").join("sidecar-entry.mjs"),
        ];
        for candidate in candidates {
            if candidate.is_file() {
                return Ok(strip_windows_verbatim_prefix(&candidate));
            }
        }
    }

    // Dev fallback relative to workspace/manifest directory.
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    if let Some(workspace_root) = manifest_dir.parent() {
        let dev_entry = workspace_root
            .join("scripts")
            .join("tauri")
            .join("sidecar-entry.mjs");
        if dev_entry.is_file() {
            return Ok(strip_windows_verbatim_prefix(&dev_entry));
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        let cwd_entry = cwd.join("scripts").join("tauri").join("sidecar-entry.mjs");
        if cwd_entry.is_file() {
            return Ok(strip_windows_verbatim_prefix(&cwd_entry));
        }
    }

    Err("Sidecar entry script scripts/tauri/sidecar-entry.mjs not found".to_string())
}

pub fn default_dsh_home() -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("DSH_HOME") {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            return Some(PathBuf::from(trimmed));
        }
    }
    #[cfg(windows)]
    {
        if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
            if !local_app_data.trim().is_empty() {
                return Some(PathBuf::from(local_app_data).join("GhostMetal"));
            }
        }
        if let Ok(user_profile) = std::env::var("USERPROFILE") {
            if !user_profile.trim().is_empty() {
                return Some(
                    PathBuf::from(user_profile)
                        .join("AppData")
                        .join("Local")
                        .join("GhostMetal"),
                );
            }
        }
        None
    }
    #[cfg(target_os = "macos")]
    {
        std::env::var("HOME").ok().filter(|h| !h.trim().is_empty()).map(|home| {
            PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join("GhostMetal")
        })
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Ok(xdg) = std::env::var("XDG_DATA_HOME") {
            if !xdg.trim().is_empty() {
                return Some(PathBuf::from(xdg).join("GhostMetal"));
            }
        }
        std::env::var("HOME").ok().filter(|h| !h.trim().is_empty()).map(|home| {
            PathBuf::from(home)
                .join(".local")
                .join("share")
                .join("GhostMetal")
        })
    }
}

pub fn resolve_compile_cache_dir(home_override: Option<&Path>) -> Option<PathBuf> {
    let home = match home_override {
        Some(path) => Some(path.to_path_buf()),
        None => default_dsh_home(),
    }?;
    Some(strip_windows_verbatim_prefix(&home).join("node-compile-cache"))
}

fn has_staged_layout(dir: &Path) -> bool {
    dir.join("runtime").is_dir() || dir.join("scripts").is_dir()
}

pub fn resolve_effective_resources_dir_with_exe(
    raw: Option<&Path>,
    exe_dir: Option<&Path>,
) -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("GM_RESOURCES_DIR") {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            let p = PathBuf::from(trimmed);
            if p.is_dir() {
                return Some(strip_windows_verbatim_prefix(&p));
            }
        }
    }

    let mut candidates = Vec::new();
    if let Some(r) = raw {
        candidates.push(r.join("resources"));
        candidates.push(r.to_path_buf());
    }
    if let Some(exe) = exe_dir {
        candidates.push(exe.join("resources"));
        candidates.push(exe.to_path_buf());
        #[cfg(target_os = "macos")]
        if let Some(contents) = exe.parent() {
            candidates.push(contents.join("Resources").join("resources"));
            candidates.push(contents.join("Resources"));
        }
    }
    #[cfg(target_os = "linux")]
    {
        candidates.push(PathBuf::from("/usr/lib/ghostmetal-desktop/resources"));
        candidates.push(PathBuf::from("/usr/lib/GhostMetal/resources"));
        candidates.push(PathBuf::from("/usr/lib/ghost-metal/resources"));
        candidates.push(PathBuf::from("/opt/GhostMetal/resources"));
    }

    for candidate in &candidates {
        if has_staged_layout(candidate) {
            return Some(strip_windows_verbatim_prefix(candidate));
        }
    }
    raw.map(strip_windows_verbatim_prefix)
        .or_else(|| exe_dir.map(strip_windows_verbatim_prefix))
}

pub fn resolve_effective_resources_dir(raw: Option<&Path>) -> Option<PathBuf> {
    let exe_path = std::env::current_exe().ok();
    let exe_dir = exe_path.as_deref().and_then(|p| p.parent());
    resolve_effective_resources_dir_with_exe(raw, exe_dir)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SidecarStdinHandshake<'a> {
    token: &'a str,
    rust_rpc_url: &'a str,
    rust_rpc_token: &'a str,
}

fn format_stdin_handshake(
    token: &str,
    rust_rpc_url: &str,
    rust_rpc_token: &str,
) -> Result<Zeroizing<String>, String> {
    let json = serde_json::to_string(&SidecarStdinHandshake {
        token,
        rust_rpc_url,
        rust_rpc_token,
    })
    .map_err(|e| format!("Failed to serialize sidecar stdin handshake: {e}"))?;
    Ok(Zeroizing::new(format!("{json}\n")))
}

fn spawn_sidecar(
    resources_dir: Option<&Path>,
    rust_rpc_url: &str,
    rust_rpc_token: Zeroizing<String>,
    app: Option<&AppHandle>,
) -> Result<SidecarProcess, String> {
    let effective_resources = resolve_effective_resources_dir(resources_dir);
    let res_ref = effective_resources.as_deref();
    let node_bin = resolve_node_executable(res_ref)?;
    let entry_script = resolve_sidecar_entry(res_ref)?;
    let token = generate_sidecar_token();

    let mut cmd = Command::new(&node_bin);
    cmd.arg(&entry_script)
        .env("GM_DESKTOP_RUNTIME", "tauri")
        .env("GM_SIDECAR_PORT", "0")
        .env("GM_SIDECAR_PROGRESS", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if let Some(res) = res_ref {
        cmd.env("GM_RESOURCES_DIR", strip_windows_verbatim_prefix(res));
    } else if let Some(parent) = entry_script
        .parent()
        .and_then(|p| p.parent())
        .and_then(|p| p.parent())
    {
        cmd.env("GM_RESOURCES_DIR", strip_windows_verbatim_prefix(parent));
    }

    if std::env::var_os("NODE_COMPILE_CACHE")
        .map(|v| v.to_string_lossy().trim().is_empty())
        .unwrap_or(true)
    {
        if let Some(cache_dir) = resolve_compile_cache_dir(None) {
            let _ = std::fs::create_dir_all(&cache_dir);
            cmd.env("NODE_COMPILE_CACHE", cache_dir);
        }
    }

    if let Some(dsh_home) = default_dsh_home() {
        cmd.env("DSH_HOME", dsh_home);
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    emit_boot_progress(app, "spawning_sidecar", "Launching local runtime...");

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn Node sidecar ({}): {e}", node_bin.display()))?;

    #[cfg(windows)]
    let job = match win_job::JobGuard::attach(&child) {
        Ok(guard) => Some(guard),
        Err(err) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("Failed to bind sidecar to Windows Job Object: {err}"));
        }
    };

    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Sidecar stdin handle missing".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Sidecar stdout handle missing".to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "Sidecar stderr handle missing".to_string())?;

    // Deliver the ephemeral bearer tokens over stdin only (never via CLI args).
    let auth_payload =
        format_stdin_handshake(token.as_str(), rust_rpc_url, rust_rpc_token.as_str())?;
    if let Err(err) = stdin.write_all(auth_payload.as_bytes()).and_then(|_| stdin.flush()) {
        let _ = child.kill();
        let _ = child.wait();
        return Err(format!("Failed to write sidecar stdin auth token: {err}"));
    }

    // Drain stderr asynchronously so pipe buffer never stalls the child.
    let (stderr_tx, stderr_rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stderr);
        let mut line = String::new();
        while let Ok(n) = reader.read_line(&mut line) {
            if n == 0 {
                break;
            }
            let _ = stderr_tx.send(line.trim_end().to_string());
            line.clear();
        }
    });

    // Read stdout lines until a valid handshake line arrives, then keep draining stdout.
    let (hs_tx, hs_rx) = mpsc::channel::<Result<SidecarHandshake, String>>();
    let stdout_app = app.cloned();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let mut line = String::new();
        loop {
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) => {
                    let _ = hs_tx.send(Err("Sidecar stdout closed before handshake".to_string()));
                    break;
                }
                Ok(_) => {
                    if let Ok(hs) = parse_handshake_line(&line) {
                        let _ = hs_tx.send(Ok(hs));
                        // Drain remaining stdout bytes to prevent pipe backpressure.
                        let mut sink = [0u8; 4096];
                        while let Ok(n) = reader.read(&mut sink) {
                            if n == 0 {
                                break;
                            }
                        }
                        break;
                    }
                    if let Ok(ev) = parse_boot_progress_line(&line) {
                        emit_boot_progress(stdout_app.as_ref(), &ev.progress, &ev.message);
                    }
                }
                Err(err) => {
                    let _ = hs_tx.send(Err(format!("Failed reading sidecar stdout: {err}")));
                    break;
                }
            }
        }
    });

    let handshake = match hs_rx.recv_timeout(HANDSHAKE_TIMEOUT) {
        Ok(Ok(hs)) => hs,
        Ok(Err(err)) => {
            let stderr_tail: Vec<String> = stderr_rx.try_iter().take(10).collect();
            let _ = child.kill();
            let _ = child.wait();
            let extra = if stderr_tail.is_empty() {
                String::new()
            } else {
                format!(" | stderr: {}", stderr_tail.join(" ; "))
            };
            return Err(format!("{err}{extra}"));
        }
        Err(_) => {
            let stderr_tail: Vec<String> = stderr_rx.try_iter().take(10).collect();
            let _ = child.kill();
            let _ = child.wait();
            let extra = if stderr_tail.is_empty() {
                String::new()
            } else {
                format!(" | stderr: {}", stderr_tail.join(" ; "))
            };
            return Err(format!("Timed out waiting for sidecar handshake{extra}"));
        }
    };

    Ok(SidecarProcess {
        child,
        stdin: Some(stdin),
        #[cfg(windows)]
        _job: job,
        port: handshake.port,
        pid: handshake.pid,
        token,
    })
}

fn bootstrap_from_process(proc: &SidecarProcess) -> SidecarBootstrap {
    SidecarBootstrap {
        base_url: format!("http://127.0.0.1:{}", proc.port),
        ws_url: format!("ws://127.0.0.1:{}", proc.port),
        bearer_token: proc.token.as_str().to_string(),
        port: proc.port,
        pid: proc.pid,
    }
}

#[tauri::command]
pub async fn sidecar_bootstrap(
    app: AppHandle,
    state: State<'_, SidecarState>,
) -> Result<SidecarBootstrap, String> {
    if state.shutting_down.load(Ordering::SeqCst) {
        return Err("Application is shutting down".to_string());
    }

    let _start_guard = state.start_lock.lock().await;
    if state.shutting_down.load(Ordering::SeqCst) {
        return Err("Application is shutting down".to_string());
    }

    {
        let mut guard = state
            .inner
            .lock()
            .map_err(|_| "Sidecar state lock poisoned".to_string())?;
        if let Some(existing) = guard.as_mut() {
            if existing.is_alive() {
                return Ok(bootstrap_from_process(existing));
            }
            *guard = None;
        }
    }

    let (rust_rpc_url, rust_rpc_token) = {
        let existing = {
            let guard = state
                .rpc_bridge
                .lock()
                .map_err(|_| "RPC bridge state lock poisoned".to_string())?;
            guard
                .as_ref()
                .map(|b| (b.base_url().to_string(), b.token_zeroizing()))
        };
        if let Some(pair) = existing {
            pair
        } else {
            let bridge = RpcBridge::start_for_app(app.clone()).await?;
            let pair = (bridge.base_url().to_string(), bridge.token_zeroizing());
            let mut guard = state
                .rpc_bridge
                .lock()
                .map_err(|_| "RPC bridge state lock poisoned".to_string())?;
            if state.shutting_down.load(Ordering::SeqCst) {
                bridge.shutdown();
                return Err("Application is shutting down".to_string());
            }
            *guard = Some(bridge);
            pair
        }
    };

    let resources_dir = app.path().resource_dir().ok();
    let app_for_spawn = app.clone();
    let spawn_result = tokio::task::spawn_blocking(move || {
        spawn_sidecar(
            resources_dir.as_deref(),
            &rust_rpc_url,
            rust_rpc_token,
            Some(&app_for_spawn),
        )
    })
    .await
    .map_err(|e| format!("Sidecar spawn task failed: {e}"))?;

    match spawn_result {
        Ok(mut proc) => {
            if state.shutting_down.load(Ordering::SeqCst) {
                proc.shutdown();
                return Err("Application is shutting down".to_string());
            }
            let payload = bootstrap_from_process(&proc);
            let mut guard = state
                .inner
                .lock()
                .map_err(|_| "Sidecar state lock poisoned".to_string())?;
            *guard = Some(proc);
            if let Ok(mut err_guard) = state.last_error.lock() {
                *err_guard = None;
            }
            Ok(payload)
        }
        Err(err) => {
            if let Ok(mut err_guard) = state.last_error.lock() {
                *err_guard = Some(err.clone());
            }
            Err(err)
        }
    }
}

#[tauri::command]
pub fn sidecar_status(state: State<'_, SidecarState>) -> Result<SidecarStatus, String> {
    let mut guard = state
        .inner
        .lock()
        .map_err(|_| "Sidecar state lock poisoned".to_string())?;

    let error = state
        .last_error
        .lock()
        .ok()
        .and_then(|e| e.clone());

    if let Some(existing) = guard.as_mut() {
        if existing.is_alive() {
            return Ok(SidecarStatus {
                running: true,
                port: Some(existing.port),
                pid: Some(existing.pid),
                base_url: Some(format!("http://127.0.0.1:{}", existing.port)),
                error: None,
            });
        }
        *guard = None;
    }

    Ok(SidecarStatus {
        running: false,
        port: None,
        pid: None,
        base_url: None,
        error,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn generates_unique_256bit_hex_tokens() {
        let mut seen = HashSet::new();
        for _ in 0..16 {
            let tok = generate_sidecar_token();
            assert_eq!(tok.len(), 64);
            assert!(tok.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
            assert!(seen.insert(tok.to_string()));
        }
    }

    #[test]
    fn parses_valid_handshake() {
        let parsed = parse_handshake_line(r#"{"port":49152,"pid":12345,"ready":true}"#)
            .expect("valid handshake should parse");
        assert_eq!(
            parsed,
            SidecarHandshake {
                port: 49152,
                pid: 12345,
                ready: true,
            }
        );
    }

    #[test]
    fn rejects_invalid_port_or_unready_handshake() {
        assert!(parse_handshake_line(r#"{"port":0,"pid":123,"ready":true}"#).is_err());
        assert!(parse_handshake_line(r#"{"port":8080,"pid":123,"ready":false}"#).is_err());
        assert!(parse_handshake_line(r#"{"port":8080,"pid":0,"ready":true}"#).is_err());
        assert!(parse_handshake_line("not json").is_err());
        assert!(parse_handshake_line("").is_err());
    }

    #[test]
    fn resolves_portable_resources_subdir_for_node_and_sidecar_entry() {
        let base = std::env::temp_dir().join(format!(
            "gm-res-test-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let res_dir = base.join("resources");
        let node_bin = if cfg!(windows) {
            res_dir.join("runtime").join("node").join("node.exe")
        } else {
            res_dir.join("runtime").join("node").join("bin").join("node")
        };
        let entry = res_dir.join("scripts").join("tauri").join("sidecar-entry.mjs");
        std::fs::create_dir_all(node_bin.parent().unwrap()).unwrap();
        std::fs::create_dir_all(entry.parent().unwrap()).unwrap();
        std::fs::write(&node_bin, b"node").unwrap();
        std::fs::write(&entry, b"// entry").unwrap();

        let effective = resolve_effective_resources_dir_with_exe(Some(&base), Some(&base))
            .expect("should resolve effective resources dir");
        assert_eq!(effective, res_dir);
        assert_eq!(
            resolve_node_executable(Some(&effective)).unwrap(),
            node_bin
        );
        assert_eq!(resolve_sidecar_entry(Some(&effective)).unwrap(), entry);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn formats_stdin_handshake_with_rust_rpc_credentials() {
        let line = format_stdin_handshake("sidecar-tok", "http://127.0.0.1:54321", "rpc-tok")
            .expect("stdin handshake should serialize");
        assert!(line.ends_with('\n'));
        let parsed: serde_json::Value =
            serde_json::from_str(line.trim()).expect("stdin handshake should be valid JSON");
        assert_eq!(parsed["token"], serde_json::json!("sidecar-tok"));
        assert_eq!(
            parsed["rustRpcUrl"],
            serde_json::json!("http://127.0.0.1:54321")
        );
        assert_eq!(parsed["rustRpcToken"], serde_json::json!("rpc-tok"));
    }

    #[test]
    fn strips_windows_verbatim_prefixes_cleanly() {
        assert_eq!(
            strip_verbatim_prefix_str(r"\\?\C:\Users\Test\GhostMetal"),
            r"C:\Users\Test\GhostMetal"
        );
        assert_eq!(
            strip_verbatim_prefix_str(r"\\?\UNC\server\share\dir"),
            r"\\server\share\dir"
        );
        assert_eq!(strip_verbatim_prefix_str(r"C:\foo\bar"), r"C:\foo\bar");
        assert_eq!(strip_verbatim_prefix_str("/opt/GhostMetal"), "/opt/GhostMetal");
    }

    #[test]
    fn resolves_compile_cache_dir_under_home_override() {
        let home = PathBuf::from(r"\\?\C:\Users\Test\AppData\Local\GhostMetal");
        let cache = resolve_compile_cache_dir(Some(&home)).expect("compile cache path");
        assert_eq!(
            cache,
            PathBuf::from(r"C:\Users\Test\AppData\Local\GhostMetal").join("node-compile-cache")
        );
    }

    #[test]
    fn parses_boot_progress_lines_and_rejects_handshake_or_invalid() {
        let valid = parse_boot_progress_line(
            r#"{"progress":"starting_dsh","message":"Starting local runtime engine..."}"#,
        )
        .expect("valid boot progress line should parse");
        assert_eq!(
            valid,
            SidecarBootProgress {
                progress: "starting_dsh".to_string(),
                message: "Starting local runtime engine...".to_string(),
            }
        );
        assert!(parse_boot_progress_line(r#"{"port":49152,"pid":123,"ready":true}"#).is_err());
        assert!(parse_boot_progress_line(r#"{"progress":"","message":"hi"}"#).is_err());
        assert!(parse_boot_progress_line("not json").is_err());
    }
}
