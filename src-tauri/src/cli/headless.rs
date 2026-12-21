use crate::cli::args::CliArgs;
use crate::cli::bridge::{BridgeClient, BridgeIncoming};
use serde_json::{json, Value};
use std::io::{self, IsTerminal, Read, Write};
use std::path::Path;
use tokio::sync::mpsc;

pub fn resolve_prompt_input(args: &CliArgs) -> Result<Option<String>, String> {
    if !args.prompt.is_empty() {
        let joined = args.prompt.join(" ");
        if joined.trim().is_empty() {
            return Err("Prompt must not be blank.".to_string());
        }
        return Ok(Some(joined));
    }

    let stdin = io::stdin();
    if !stdin.is_terminal() {
        let mut buf = String::new();
        stdin
            .lock()
            .read_to_string(&mut buf)
            .map_err(|e| format!("Failed reading prompt from stdin: {e}"))?;
        if buf.trim().is_empty() {
            if args.print || args.json {
                return Err("No prompt provided on command line or stdin.".to_string());
            }
            return Ok(None);
        }
        return Ok(Some(buf));
    }

    if args.print || args.json {
        return Err("No prompt provided. Pass a prompt argument or pipe input to stdin.".to_string());
    }
    Ok(None)
}

async fn setup_session(
    bridge: &BridgeClient,
    args: &CliArgs,
    workspace: &Path,
) -> Result<String, String> {
    let session_id = if let Some(ref target) = args.resume {
        let res = bridge
            .call(
                "session/resume",
                json!({ "sessionId": target, "maxMessages": 20 }),
            )
            .await?;
        res.get("sessionId")
            .and_then(Value::as_str)
            .map(str::to_string)
            .unwrap_or_else(|| target.clone())
    } else if args.continue_latest {
        let listed = bridge.call("session/list", json!({ "limit": 1 })).await?;
        let latest = listed
            .get("items")
            .and_then(Value::as_array)
            .and_then(|arr| arr.first())
            .and_then(|item| item.get("sessionId"))
            .and_then(Value::as_str)
            .ok_or_else(|| "No persisted session found to continue.".to_string())?
            .to_string();
        let _ = bridge
            .call(
                "session/resume",
                json!({ "sessionId": latest, "maxMessages": 20 }),
            )
            .await?;
        latest
    } else {
        let created = bridge
            .call(
                "session/create",
                json!({ "cwd": workspace.to_string_lossy() }),
            )
            .await?;
        created
            .get("sessionId")
            .and_then(Value::as_str)
            .ok_or_else(|| "session/create did not return sessionId.".to_string())?
            .to_string()
    };

    if args.model.is_some() || args.effort.is_some() {
        let (provider, model_id) = match args.model.as_deref() {
            Some(raw) if raw.contains('/') => {
                let (p, m) = raw.split_once('/').unwrap();
                (p.to_string(), m.to_string())
            }
            Some(raw) => ("ghostmetal".to_string(), raw.to_string()),
            None => ("ghostmetal".to_string(), "glm-5.3-long".to_string()),
        };
        let mut params = json!({
            "sessionId": session_id,
            "provider": provider,
            "model": model_id,
        });
        if let Some(ref effort) = args.effort {
            params["reasoningEffort"] = json!(effort);
        }
        bridge.call("session/selectModel", params).await?;
    }

    if let Some(ref preset) = args.permission {
        let cmd = format!("/permission {}", preset.trim());
        let _ = bridge
            .call(
                "session/prompt",
                json!({ "sessionId": session_id, "text": cmd }),
            )
            .await?;
    }

    Ok(session_id)
}

pub async fn run_headless(
    args: &CliArgs,
    home: &Path,
    workspace: &Path,
    prompt: &str,
) -> i32 {
    let resources_dir = args.resources.as_deref();
    let (bridge, mut rx) = match BridgeClient::start(resources_dir, home, workspace).await {
        Ok(pair) => pair,
        Err(err) => {
            eprintln!("gm: {err}");
            return 1;
        }
    };

    let session_id = match setup_session(&bridge, args, workspace).await {
        Ok(id) => id,
        Err(err) => {
            eprintln!("gm: {err}");
            bridge.shutdown().await;
            return 1;
        }
    };

    let submit = bridge
        .call(
            "session/prompt",
            json!({
                "sessionId": session_id,
                "text": prompt,
                "delivery": "queue",
            }),
        )
        .await;

    match submit {
        Ok(val) => {
            if args.json {
                let _ = writeln!(io::stdout(), "{}", serde_json::json!({
                    "type": "session.accepted",
                    "sessionId": session_id,
                    "result": val
                }));
            }
            if val.get("kind").and_then(Value::as_str) == Some("command") {
                if let Some(text) = val.pointer("/execution/result/text").and_then(Value::as_str) {
                    if !args.json && !text.is_empty() {
                        println!("{text}");
                    }
                }
                let ok = val.pointer("/execution/result/kind").and_then(Value::as_str) != Some("error");
                bridge.shutdown().await;
                return if ok { 0 } else { 1 };
            }
        }
        Err(err) => {
            eprintln!("gm: {err}");
            bridge.shutdown().await;
            return 1;
        }
    }

    let exit_code = stream_until_idle(&bridge, &mut rx, &session_id, args.json).await;
    bridge.shutdown().await;
    exit_code
}

async fn stream_until_idle(
    bridge: &BridgeClient,
    rx: &mut mpsc::UnboundedReceiver<BridgeIncoming>,
    session_id: &str,
    json_mode: bool,
) -> i32 {
    let mut in_reasoning = false;
    let mut printed_any_text = false;
    let mut saw_running = false;
    let mut had_error = false;
    let mut stdout = io::stdout();
    let mut stderr = io::stderr();

    let close_reasoning = |in_reasoning: &mut bool, stderr: &mut io::Stderr| {
        if *in_reasoning {
            let _ = writeln!(stderr);
            let _ = stderr.flush();
            *in_reasoning = false;
        }
    };

    loop {
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {
                close_reasoning(&mut in_reasoning, &mut stderr);
                let _ = bridge.call("session/cancel", json!({ "sessionId": session_id })).await;
                return 130;
            }
            incoming = rx.recv() => {
                let Some(msg) = incoming else {
                    close_reasoning(&mut in_reasoning, &mut stderr);
                    return if had_error { 1 } else { 0 };
                };

                match msg {
                    BridgeIncoming::ServerRequest { id, method, params: _ } => {
                        if method == "approval/request" {
                            let _ = bridge.reply(&id, json!({ "outcome": "rejected" }));
                        } else if method == "user-question/ask" {
                            let _ = bridge.reply(&id, json!({ "cancelled": true }));
                        } else {
                            let _ = bridge.reply(&id, json!({ "cancelled": true }));
                        }
                    }
                    BridgeIncoming::Disconnected(reason) => {
                        close_reasoning(&mut in_reasoning, &mut stderr);
                        if !saw_running {
                            eprintln!("gm: {reason}");
                            return 1;
                        }
                        return if had_error { 1 } else { 0 };
                    }
                    BridgeIncoming::Event { event, payload } => {
                        let ev_sid = payload.get("sessionId").and_then(Value::as_str).unwrap_or("");
                        if ev_sid != session_id {
                            continue;
                        }
                        if json_mode {
                            let _ = writeln!(stdout, "{payload}");
                            let _ = stdout.flush();
                        }

                        match event.as_str() {
                            "assistant.stream" => {
                                let frame = &payload["frame"];
                                if frame.get("type").and_then(Value::as_str) == Some("chunk") {
                                    let chunk = &frame["chunk"];
                                    match chunk.get("type").and_then(Value::as_str) {
                                        Some("reasoning-delta") if !json_mode => {
                                            if let Some(t) = chunk.get("text").and_then(Value::as_str) {
                                                if !t.is_empty() {
                                                    if !in_reasoning {
                                                        let _ = writeln!(stderr, "[reasoning]");
                                                        in_reasoning = true;
                                                    }
                                                    let _ = write!(stderr, "{t}");
                                                    let _ = stderr.flush();
                                                }
                                            }
                                        }
                                        Some("text-delta") if !json_mode => {
                                            if let Some(t) = chunk.get("text").and_then(Value::as_str) {
                                                if !t.is_empty() {
                                                    close_reasoning(&mut in_reasoning, &mut stderr);
                                                    let _ = write!(stdout, "{t}");
                                                    let _ = stdout.flush();
                                                    printed_any_text = true;
                                                }
                                            }
                                        }
                                        _ => {}
                                    }
                                }
                            }
                            "session.event" => {
                                let ev = &payload["data"];
                                match ev.get("type").and_then(Value::as_str) {
                                    Some("tool/call") if !json_mode => {
                                        close_reasoning(&mut in_reasoning, &mut stderr);
                                        let name = ev.pointer("/data/name").and_then(Value::as_str).unwrap_or("tool");
                                        let _ = writeln!(stderr, "[tool] {name}");
                                        let _ = stderr.flush();
                                    }
                                    Some("tool/result") if !json_mode => {
                                        let is_err = ev.pointer("/data/message/isError").and_then(Value::as_bool) == Some(true);
                                        if is_err {
                                            let reason = ev.pointer("/data/error/reason").and_then(Value::as_str).unwrap_or("tool error");
                                            let _ = writeln!(stderr, "[tool:err] {reason}");
                                        }
                                    }
                                    Some("turn/end") => {
                                        let reason = ev.pointer("/data/reason/kind").and_then(Value::as_str).unwrap_or("");
                                        if reason == "error" {
                                            had_error = true;
                                        }
                                    }
                                    _ => {}
                                }
                            }
                            "session.status" => {
                                let st = payload.get("status").and_then(Value::as_str).unwrap_or("");
                                if st == "running" {
                                    saw_running = true;
                                } else if st == "idle" && saw_running {
                                    close_reasoning(&mut in_reasoning, &mut stderr);
                                    if !json_mode && printed_any_text {
                                        let _ = writeln!(stdout);
                                        let _ = stdout.flush();
                                    }
                                    return if had_error { 1 } else { 0 };
                                }
                            }
                            "session.error" => {
                                had_error = true;
                                close_reasoning(&mut in_reasoning, &mut stderr);
                                let msg = payload.get("message").and_then(Value::as_str).unwrap_or("Agent error");
                                if !json_mode {
                                    let _ = writeln!(stderr, "gm: {msg}");
                                }
                            }
                            _ => {}
                        }
                    }
                }
            }
        }
    }
}
