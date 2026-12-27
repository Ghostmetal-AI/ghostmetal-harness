use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;
use tauri::State;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PtySpawnOptions {
    pub shell: Option<String>,
    pub args: Option<Vec<String>>,
    pub cwd: Option<String>,
    pub env: Option<HashMap<String, String>>,
    pub cols: Option<u16>,
    pub rows: Option<u16>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PtyChunk {
    Data {
        #[serde(rename = "sessionId")]
        session_id: String,
        data: String,
    },
    Exit {
        #[serde(rename = "sessionId")]
        session_id: String,
        #[serde(rename = "exitCode")]
        exit_code: Option<u32>,
    },
}

struct PtySession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

impl PtySession {
    fn shutdown(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

pub struct PtyManager {
    sessions: Arc<Mutex<HashMap<String, PtySession>>>,
    next_id: AtomicU64,
}

impl PtyManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            next_id: AtomicU64::new(1),
        }
    }

    pub fn spawn_with_sink<F>(
        &self,
        options: PtySpawnOptions,
        on_chunk: F,
    ) -> Result<String, String>
    where
        F: Fn(PtyChunk) + Send + Sync + 'static,
    {
        let cols = options.cols.unwrap_or(80).max(1);
        let rows = options.rows.unwrap_or(24).max(1);

        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("Failed to open PTY: {e}"))?;

        let shell_program = options.shell.unwrap_or_else(default_shell);
        let mut cmd = CommandBuilder::new(&shell_program);
        for key in crate::security::SCRUBBED_PTY_ENV_KEYS {
            cmd.env_remove(key);
        }
        if let Some(args) = options.args {
            for arg in args {
                cmd.arg(arg);
            }
        }
        if let Some(cwd) = options.cwd {
            if !cwd.trim().is_empty() {
                cmd.cwd(cwd);
            }
        }
        if let Some(envs) = options.env {
            for (k, v) in envs {
                if crate::security::is_forbidden_pty_env_key(&k) || v.contains('\0') {
                    return Err(format!("Forbidden PTY environment variable: {k}"));
                }
                cmd.env(k, v);
            }
        }

        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("Failed to spawn PTY command ({shell_program}): {e}"))?;

        // Drop slave side immediately so EOF propagates cleanly on child exit.
        drop(pair.slave);

        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| format!("Failed to clone PTY reader: {e}"))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| format!("Failed to acquire PTY writer: {e}"))?;

        let session_id = format!("pty-{}", self.next_id.fetch_add(1, Ordering::Relaxed));

        {
            let mut guard = self
                .sessions
                .lock()
                .map_err(|_| "PTY session map lock poisoned".to_string())?;
            guard.insert(
                session_id.clone(),
                PtySession {
                    master: pair.master,
                    writer,
                    child,
                },
            );
        }

        let sessions_ref = Arc::clone(&self.sessions);
        let sid = session_id.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            let mut pending_utf8 = Vec::<u8>::new();
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        pending_utf8.extend_from_slice(&buf[..n]);
                        let emitted = drain_valid_utf8(&mut pending_utf8, false);
                        if !emitted.is_empty() {
                            on_chunk(PtyChunk::Data {
                                session_id: sid.clone(),
                                data: emitted,
                            });
                        }
                    }
                    Err(_) => break,
                }
            }

            if !pending_utf8.is_empty() {
                let emitted = drain_valid_utf8(&mut pending_utf8, true);
                if !emitted.is_empty() {
                    on_chunk(PtyChunk::Data {
                        session_id: sid.clone(),
                        data: emitted,
                    });
                }
            }

            let exit_code = {
                if let Ok(mut guard) = sessions_ref.lock() {
                    if let Some(mut session) = guard.remove(&sid) {
                        session.child.wait().ok().map(|s| s.exit_code())
                    } else {
                        None
                    }
                } else {
                    None
                }
            };

            on_chunk(PtyChunk::Exit {
                session_id: sid,
                exit_code,
            });
        });

        Ok(session_id)
    }

    pub fn write(&self, session_id: &str, data: &str) -> Result<(), String> {
        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| "PTY session map lock poisoned".to_string())?;
        let session = guard
            .get_mut(session_id)
            .ok_or_else(|| format!("Unknown PTY session: {session_id}"))?;
        session
            .writer
            .write_all(data.as_bytes())
            .and_then(|_| session.writer.flush())
            .map_err(|e| format!("Failed writing to PTY {session_id}: {e}"))
    }

    pub fn resize(&self, session_id: &str, cols: u16, rows: u16) -> Result<(), String> {
        resize_session(&self.sessions, session_id, cols, rows)
    }

    pub async fn resize_async(
        &self,
        session_id: String,
        cols: u16,
        rows: u16,
    ) -> Result<(), String> {
        let sessions = Arc::clone(&self.sessions);
        tauri::async_runtime::spawn_blocking(move || {
            resize_session(&sessions, &session_id, cols, rows)
        })
        .await
        .map_err(|e| format!("PTY resize task failed: {e}"))?
    }

    pub fn kill(&self, session_id: &str) -> Result<(), String> {
        let removed = {
            let mut guard = self
                .sessions
                .lock()
                .map_err(|_| "PTY session map lock poisoned".to_string())?;
            guard.remove(session_id)
        };
        if let Some(mut session) = removed {
            session.shutdown();
        }
        Ok(())
    }

    pub fn kill_all(&self) {
        let drained: Vec<PtySession> = {
            if let Ok(mut guard) = self.sessions.lock() {
                guard.drain().map(|(_, s)| s).collect()
            } else {
                Vec::new()
            }
        };
        for mut session in drained {
            session.shutdown();
        }
    }

    pub fn active_count(&self) -> usize {
        self.sessions.lock().map(|g| g.len()).unwrap_or(0)
    }
}

impl Default for PtyManager {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for PtyManager {
    fn drop(&mut self) {
        self.kill_all();
    }
}

fn resize_session(
    sessions: &Arc<Mutex<HashMap<String, PtySession>>>,
    session_id: &str,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let guard = sessions
        .lock()
        .map_err(|_| "PTY session map lock poisoned".to_string())?;
    let session = guard
        .get(session_id)
        .ok_or_else(|| format!("Unknown PTY session: {session_id}"))?;
    session
        .master
        .resize(PtySize {
            rows: rows.max(1),
            cols: cols.max(1),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("Failed resizing PTY {session_id}: {e}"))
}

fn default_shell() -> String {
    #[cfg(windows)]
    {
        std::env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".to_string())
    }
    #[cfg(not(windows))]
    {
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".to_string())
    }
}

fn drain_valid_utf8(pending: &mut Vec<u8>, flush: bool) -> String {
    let mut out = String::new();
    loop {
        match std::str::from_utf8(pending) {
            Ok(valid) => {
                out.push_str(valid);
                pending.clear();
                break;
            }
            Err(err) => {
                let valid_up_to = err.valid_up_to();
                if valid_up_to > 0 {
                    let valid = std::str::from_utf8(&pending[..valid_up_to]).unwrap_or("");
                    out.push_str(valid);
                    pending.drain(..valid_up_to);
                }
                match err.error_len() {
                    Some(invalid_len) => {
                        out.push('\u{FFFD}');
                        pending.drain(..invalid_len);
                    }
                    None => {
                        if flush && !pending.is_empty() {
                            out.push('\u{FFFD}');
                            pending.clear();
                        }
                        break;
                    }
                }
            }
        }
    }
    out
}

#[tauri::command]
pub fn pty_spawn(
    webview: tauri::Webview,
    sidecar: State<'_, crate::sidecar::SidecarState>,
    state: State<'_, PtyManager>,
    channel: Channel<PtyChunk>,
    options: Option<PtySpawnOptions>,
) -> Result<String, String> {
    crate::security::assert_webview_ipc_origin(&webview, &sidecar, false)?;
    let opts = options.unwrap_or(PtySpawnOptions {
        shell: None,
        args: None,
        cwd: None,
        env: None,
        cols: None,
        rows: None,
    });
    state.spawn_with_sink(opts, move |chunk| {
        let _ = channel.send(chunk);
    })
}

#[tauri::command]
pub fn pty_write(
    webview: tauri::Webview,
    sidecar: State<'_, crate::sidecar::SidecarState>,
    state: State<'_, PtyManager>,
    session_id: String,
    data: String,
) -> Result<(), String> {
    crate::security::assert_webview_ipc_origin(&webview, &sidecar, false)?;
    state.write(&session_id, &data)
}

#[tauri::command]
pub async fn pty_resize(
    webview: tauri::Webview,
    sidecar: State<'_, crate::sidecar::SidecarState>,
    state: State<'_, PtyManager>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    crate::security::assert_webview_ipc_origin(&webview, &sidecar, false)?;
    state.resize_async(session_id, cols, rows).await
}

#[tauri::command]
pub fn pty_kill(
    webview: tauri::Webview,
    sidecar: State<'_, crate::sidecar::SidecarState>,
    state: State<'_, PtyManager>,
    session_id: String,
) -> Result<(), String> {
    crate::security::assert_webview_ipc_origin(&webview, &sidecar, false)?;
    state.kill(&session_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    #[test]
    fn spawns_captures_stdout_resizes_and_cleans_up() {
        let mgr = PtyManager::new();
        let (tx, rx) = mpsc::channel::<PtyChunk>();

        #[cfg(windows)]
        let (shell, args) = (
            Some("cmd.exe".to_string()),
            Some(vec!["/Q".to_string(), "/K".to_string(), "echo pty_ready".to_string()]),
        );
        #[cfg(not(windows))]
        let (shell, args) = (
            Some("/bin/sh".to_string()),
            Some(vec!["-c".to_string(), "echo pty_ready; cat".to_string()]),
        );

        let sid = mgr
            .spawn_with_sink(
                PtySpawnOptions {
                    shell,
                    args,
                    cwd: None,
                    env: None,
                    cols: Some(80),
                    rows: Some(24),
                },
                move |chunk| {
                    let _ = tx.send(chunk);
                },
            )
            .expect("PTY spawn should succeed");

        assert_eq!(mgr.active_count(), 1);
        mgr.resize(&sid, 100, 32).expect("PTY resize should succeed");
        mgr.write(&sid, "echo pty_second\r\n")
            .expect("PTY write should succeed");

        let mut output = String::new();
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline && !output.contains("pty_ready") {
            if let Ok(chunk) = rx.recv_timeout(Duration::from_millis(200)) {
                if let PtyChunk::Data { data, .. } = chunk {
                    output.push_str(&data);
                }
            }
        }
        assert!(
            output.contains("pty_ready"),
            "expected 'pty_ready' in PTY output, got: {output:?}"
        );

        mgr.kill(&sid).expect("PTY kill should succeed");
        assert_eq!(mgr.active_count(), 0);

        let mut saw_exit = false;
        let exit_deadline = Instant::now() + Duration::from_secs(3);
        while Instant::now() < exit_deadline {
            if let Ok(PtyChunk::Exit { .. }) = rx.recv_timeout(Duration::from_millis(200)) {
                saw_exit = true;
                break;
            }
        }
        assert!(saw_exit, "expected PtyChunk::Exit after kill");
    }

    #[tokio::test]
    async fn resize_async_offloads_resize_and_handles_missing_session() {
        let mgr = PtyManager::new();
        let err = mgr
            .resize_async("pty-missing".to_string(), 80, 24)
            .await
            .expect_err("missing session should fail");
        assert!(err.contains("Unknown PTY session: pty-missing"));

        #[cfg(windows)]
        let (shell, args) = (
            Some("cmd.exe".to_string()),
            Some(vec!["/Q".to_string(), "/K".to_string()]),
        );
        #[cfg(not(windows))]
        let (shell, args) = (
            Some("/bin/sh".to_string()),
            Some(vec!["-c".to_string(), "cat".to_string()]),
        );

        let sid = mgr
            .spawn_with_sink(
                PtySpawnOptions {
                    shell,
                    args,
                    cwd: None,
                    env: None,
                    cols: Some(80),
                    rows: Some(24),
                },
                |_| {},
            )
            .expect("PTY spawn should succeed");

        mgr.resize_async(sid.clone(), 120, 40)
            .await
            .expect("async PTY resize should succeed");

        mgr.kill(&sid).expect("PTY kill should succeed");
    }

    #[test]
    fn rejects_forbidden_pty_env_variables() {
        let mgr = PtyManager::new();
        for key in ["LD_PRELOAD", "NODE_OPTIONS", "GM_SIDECAR_TOKEN"] {
            let mut env = HashMap::new();
            env.insert(key.to_string(), "1".to_string());
            let err = mgr
                .spawn_with_sink(
                    PtySpawnOptions {
                        shell: None,
                        args: None,
                        cwd: None,
                        env: Some(env),
                        cols: Some(80),
                        rows: Some(24),
                    },
                    |_| {},
                )
                .expect_err("forbidden env key should fail before spawn");
            assert!(err.contains("Forbidden PTY environment variable"));
        }
    }
}
