pub mod account;
pub mod args;
pub mod bridge;
pub mod headless;
pub mod render;
pub mod tui;

use args::{CliArgs, CliCommand, MemoryCommand};
use crate::memory::MemoryStore;
use crate::sidecar::default_dsh_home;
use crate::workspace::search_workspace;
use serde_json::json;
use std::path::PathBuf;

pub fn resolve_dsh_home(explicit: Option<&PathBuf>) -> Result<PathBuf, String> {
    if let Some(p) = explicit {
        return Ok(p.clone());
    }
    default_dsh_home().ok_or_else(|| "Unable to resolve GhostMetal profile directory.".to_string())
}

pub fn resolve_workspace_cwd(explicit: Option<&PathBuf>) -> Result<PathBuf, String> {
    match explicit {
        Some(p) => {
            if !p.is_dir() {
                return Err(format!("Workspace directory does not exist: {}", p.display()));
            }
            std::fs::canonicalize(p).map_err(|e| format!("Failed resolving --cwd: {e}"))
        }
        None => std::env::current_dir().map_err(|e| format!("Failed reading cwd: {e}")),
    }
}

pub async fn run_cli(args: CliArgs) -> i32 {
    let home = match resolve_dsh_home(args.home.as_ref()) {
        Ok(h) => h,
        Err(err) => {
            eprintln!("gm: {err}");
            return 1;
        }
    };
    let workspace = match resolve_workspace_cwd(args.cwd.as_ref()) {
        Ok(w) => w,
        Err(err) => {
            eprintln!("gm: {err}");
            return 1;
        }
    };

    match &args.command {
        Some(CliCommand::Login(login_args)) => {
            match account::run_login(&home, args::LoginArgs {
                key: login_args.key.clone(),
                browser: login_args.browser,
            }).await {
                Ok(()) => 0,
                Err(err) => {
                    eprintln!("gm login: {err}");
                    1
                }
            }
        }
        Some(CliCommand::Logout) => match account::run_logout(&home).await {
            Ok(()) => 0,
            Err(err) => {
                eprintln!("gm logout: {err}");
                1
            }
        },
        Some(CliCommand::Status) => match account::run_status(&home, args.json).await {
            Ok(()) => 0,
            Err(err) => {
                eprintln!("gm status: {err}");
                1
            }
        },
        Some(CliCommand::Models) => match account::run_models(&home).await {
            Ok(()) => 0,
            Err(err) => {
                eprintln!("gm models: {err}");
                1
            }
        },
        Some(CliCommand::Search(search_args)) => {
            match search_workspace(crate::workspace::WorkspaceSearchRequest {
                root: workspace.to_string_lossy().into_owned(),
                query: search_args.query.clone(),
                extensions: None,
                max_results: Some(search_args.max),
                max_file_bytes: None,
            }) {
                Ok(res) => {
                    if args.json {
                        println!("{}", serde_json::to_string_pretty(&res).unwrap_or_default());
                    } else if res.matches.is_empty() {
                        println!("No matches found (scanned {} files in {} ms).", res.scanned_files, res.elapsed_ms);
                    } else {
                        for m in &res.matches {
                            if m.line > 0 {
                                println!("{}:{}: {}", m.relative_path, m.line, m.snippet);
                            } else {
                                println!("{}: (filename match)", m.relative_path);
                            }
                        }
                        println!(
                            "--- {} matches across {} scanned files ({} ms) ---",
                            res.matches.len(),
                            res.scanned_files,
                            res.elapsed_ms
                        );
                    }
                    0
                }
                Err(err) => {
                    eprintln!("gm search: {err}");
                    1
                }
            }
        }
        Some(CliCommand::Memory(mem_cmd)) => run_memory_subcommand(&home, &workspace, mem_cmd, args.json),
        Some(CliCommand::Sessions(sess_args)) => {
            let (bridge, _rx) = match bridge::BridgeClient::start(
                args.resources.as_deref(),
                &home,
                &workspace,
            )
            .await
            {
                Ok(pair) => pair,
                Err(err) => {
                    eprintln!("gm sessions: {err}");
                    return 1;
                }
            };
            let res = bridge
                .call("session/list", json!({ "limit": sess_args.limit }))
                .await;
            bridge.shutdown().await;
            match res {
                Ok(val) => {
                    if args.json {
                        println!("{}", serde_json::to_string_pretty(&val).unwrap_or_default());
                    } else if let Some(items) = val.get("items").and_then(|v| v.as_array()) {
                        if items.is_empty() {
                            println!("No sessions found in {}", home.display());
                        } else {
                            for item in items {
                                let id = item.get("sessionId").and_then(|v| v.as_str()).unwrap_or("-");
                                let raw_title = item
                                    .get("title")
                                    .and_then(|v| v.as_str())
                                    .or_else(|| item.pointer("/projections/values/title").and_then(|v| v.as_str()))
                                    .map(str::trim)
                                    .filter(|s| !s.is_empty());
                                let is_blank = item.get("blank").and_then(|v| v.as_bool()) == Some(true);
                                let title = match raw_title {
                                    Some(t) => t,
                                    None if is_blank => "New session",
                                    None => "(no messages)",
                                };
                                let cwd = item.get("cwd").and_then(|v| v.as_str()).unwrap_or("");
                                println!("{id}  {title}  [{cwd}]");
                            }
                        }
                    }
                    0
                }
                Err(err) => {
                    eprintln!("gm sessions: {err}");
                    1
                }
            }
        }
        None => match headless::resolve_prompt_input(&args) {
            Ok(Some(prompt)) => headless::run_headless(&args, &home, &workspace, &prompt).await,
            Ok(None) => tui::run_tui(&args, &home, &workspace).await,
            Err(err) => {
                eprintln!("gm: {err}");
                1
            }
        },
    }
}

fn run_memory_subcommand(
    home: &PathBuf,
    workspace: &PathBuf,
    cmd: &MemoryCommand,
    json_out: bool,
) -> i32 {
    let db_path = home.join("memory").join("memory.sqlite");
    let ws_str = workspace.to_string_lossy().into_owned();
    let mut store = match MemoryStore::open(&db_path) {
        Ok(s) => s,
        Err(err) => {
            eprintln!("gm memory: {err}");
            return 1;
        }
    };

    match cmd {
        MemoryCommand::Stats => match store.status() {
            Ok(st) => {
                if json_out {
                    println!("{}", serde_json::to_string_pretty(&st).unwrap_or_default());
                } else {
                    println!("Database:  {}", db_path.display());
                    println!("Total:     {} (global={}, project={})", st.total, st.global, st.project);
                    println!("Processed: {} sources", st.processed_sources);
                    println!("Schema:    app_id={} user_version={}", st.application_id, st.user_version);
                }
                0
            }
            Err(err) => {
                eprintln!("gm memory stats: {err}");
                1
            }
        },
        MemoryCommand::List { scope, limit } => {
            match store.list(Some(&ws_str), scope.as_deref(), Some(*limit)) {
                Ok(rows) => {
                    if json_out {
                        println!("{}", serde_json::to_string_pretty(&rows).unwrap_or_default());
                    } else if rows.is_empty() {
                        println!("No memories found.");
                    } else {
                        for r in &rows {
                            println!("[{}] ({}) {} - {}", r.id, r.scope, r.key, r.text);
                        }
                    }
                    0
                }
                Err(err) => {
                    eprintln!("gm memory list: {err}");
                    1
                }
            }
        }
        MemoryCommand::Search { query, limit } => {
            match store.search(query, Some(&ws_str), Some(*limit)) {
                Ok(rows) => {
                    if json_out {
                        println!("{}", serde_json::to_string_pretty(&rows).unwrap_or_default());
                    } else if rows.is_empty() {
                        println!("No matching memories.");
                    } else {
                        for r in &rows {
                            println!("[{}] ({}) {} - {}", r.id, r.scope, r.key, r.text);
                        }
                    }
                    0
                }
                Err(err) => {
                    eprintln!("gm memory search: {err}");
                    1
                }
            }
        }
        MemoryCommand::Forget { id, scope } => {
            let proj = if scope == "project" { Some(ws_str.as_str()) } else { None };
            match store.forget(id, scope, proj) {
                Ok(removed) => {
                    if removed {
                        println!("Deleted memory {id}.");
                        0
                    } else {
                        eprintln!("Memory {id} not found in scope `{scope}`.");
                        1
                    }
                }
                Err(err) => {
                    eprintln!("gm memory forget: {err}");
                    1
                }
            }
        }
    }
}
