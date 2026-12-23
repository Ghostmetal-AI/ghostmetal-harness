use crate::cli::args::CliArgs;
use crate::cli::bridge::{BridgeClient, BridgeIncoming};
use crate::cli::render::{
    render_markdown_lines, style_diff_or_code_line, wrap_spans, ACCENT_BLUE, BG_BASE,
    BG_MODAL, BG_PANEL, BORDER_DEFAULT, BORDER_SUBTLE, COLOR_ERR, COLOR_OK, COLOR_WARN, FG_BODY,
    FG_DIM, FG_MUTED, FG_PRIMARY,
};
use crate::memory::MemoryStore;
use crate::workspace::list_workspace_files;
use crossterm::event::{
    DisableBracketedPaste, DisableMouseCapture, EnableBracketedPaste, EnableMouseCapture, Event,
    EventStream, KeyCode, KeyEvent, KeyEventKind, KeyModifiers, MouseEventKind,
};
use crossterm::execute;
use crossterm::terminal::{
    disable_raw_mode, enable_raw_mode, EnterAlternateScreen, LeaveAlternateScreen,
};
use futures_util::StreamExt;
use ratatui::backend::CrosstermBackend;
use ratatui::layout::{Constraint, Direction, Layout, Rect};
use ratatui::style::{Modifier, Style};
use ratatui::text::{Line, Span};
use ratatui::widgets::{Block, Borders, Clear, List, ListItem, Paragraph, Wrap};
use ratatui::Terminal;
use serde_json::{json, Value};
use std::io::{self, Stdout};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::sync::mpsc;

const BRAILLE_SPINNER: &[&str] = &["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const ACTIVITY_WAVE: &[&str] = &[
    "▁▂▃▄", "▂▃▄▅", "▃▄▅▆", "▄▅▆▇", "▅▆▇▆",
    "▆▇▆▅", "▇▆▅▄", "▆▅▄▃", "▅▄▃▂", "▄▃▂▁",
];

const SLASH_COMMANDS: &[(&str, &str)] = &[
    ("/model", "Switch active model & reasoning effort"),
    ("/sessions", "Browse and resume persisted sessions"),
    ("/plan", "Toggle or steer plan mode (modal or /plan [off|msg])"),
    ("/compact", "Compact conversation history (confirm modal)"),
    ("/permission", "Switch permission preset (modal or /permission <preset>)"),
    ("/goal", "Create or manage autonomous goal (modal or /goal <action>)"),
    ("/new", "Start a fresh conversation session"),
    ("/status", "Show account, session & runtime status"),
    ("/login", "Refresh browser login / check auth"),
    ("/logout", "Sign out from GhostMetal OS keyring"),
    ("/clear", "Clear visible transcript buffer"),
    ("/help", "Show keybindings and commands"),
    ("/exit", "Exit GhostMetal CLI"),
];

struct TerminalGuard {
    active: bool,
}

impl TerminalGuard {
    fn enter() -> Result<(Self, Terminal<CrosstermBackend<Stdout>>), String> {
        enable_raw_mode().map_err(|e| format!("Failed enabling raw terminal mode: {e}"))?;
        let mut stdout = io::stdout();
        execute!(
            stdout,
            EnterAlternateScreen,
            EnableMouseCapture,
            EnableBracketedPaste
        )
        .map_err(|e| {
            let _ = disable_raw_mode();
            format!("Failed entering alternate screen: {e}")
        })?;
        let backend = CrosstermBackend::new(stdout);
        let terminal = Terminal::new(backend).map_err(|e| {
            let _ = disable_raw_mode();
            let _ = execute!(
                io::stdout(),
                DisableBracketedPaste,
                DisableMouseCapture,
                LeaveAlternateScreen
            );
            format!("Failed creating ratatui terminal: {e}")
        })?;
        Ok((Self { active: true }, terminal))
    }
}

impl Drop for TerminalGuard {
    fn drop(&mut self) {
        if self.active {
            self.active = false;
            let _ = disable_raw_mode();
            let _ = execute!(
                io::stdout(),
                DisableBracketedPaste,
                DisableMouseCapture,
                LeaveAlternateScreen
            );
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum ToolStatus {
    Running,
    Success,
    Error,
}

#[derive(Debug, Clone)]
enum TranscriptEntry {
    User {
        text: String,
    },
    Assistant {
        reasoning: String,
        text: String,
        streaming: bool,
    },
    Tool {
        call_id: String,
        name: String,
        args: String,
        output: String,
        status: ToolStatus,
    },
    System {
        text: String,
        is_error: bool,
    },
}

#[derive(Debug, Clone)]
enum ActiveModal {
    Approval {
        request_id: String,
        tool_name: String,
        reason: Option<String>,
    },
    Question {
        request_id: String,
        questions: Vec<QuestionItem>,
        q_idx: usize,
        opt_idx: usize,
        answers: Vec<Value>,
        custom_input: String,
        typing_custom: bool,
    },
    ModelPicker {
        items: Vec<ModelItem>,
        selected: usize,
        effort_idx: usize,
    },
    SessionPicker {
        items: Vec<SessionItem>,
        selected: usize,
    },
    PermissionPicker {
        options: Vec<PermissionOption>,
        current: String,
        selected: usize,
    },
    PlanPicker {
        selected: usize,
        typing_msg: bool,
        message: String,
    },
    CompactConfirm,
    GoalModal {
        selected: usize,
        input_mode: Option<GoalInputKind>,
        input_text: String,
    },
    Status(StatusSnapshot),
    Help,
}

#[derive(Debug, Clone)]
struct StatusSnapshot {
    auth_status: String,
    has_key: bool,
    account_id: Option<String>,
    plan: Option<String>,
    sub_state: Option<String>,
    credits_available: Option<f64>,
    credits_reserved: Option<f64>,
    credits_unit: String,
    usd_per_credit: Option<f64>,
    api_access: Option<bool>,
    can_start_request: Option<bool>,
    access_reason: Option<String>,
    requests_count: Option<u64>,
    tokens_in: Option<u64>,
    tokens_out: Option<u64>,
    tokens_cached: Option<u64>,
    checked_at: Option<String>,
    stale: bool,
    auth_error: Option<String>,
    session_id: String,
    session_title: String,
    cwd: String,
    agent_status: String,
    user_turns: usize,
    assistant_turns: usize,
    tool_calls: usize,
    model: String,
    effort: String,
    permission: String,
    home_dir: String,
    cli_version: String,
    memory_stats: Option<(usize, usize, usize)>,
}

#[derive(Debug, Clone)]
struct PermissionOption {
    name: String,
    label: String,
    description: String,
    sandbox: String,
    approval: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum GoalInputKind {
    Create,
    Edit,
}

const PLAN_MODAL_ITEMS: &[&str] = &[
    "Enter plan mode",
    "Enter plan mode with instructions...",
    "Exit plan mode (/plan off)",
];

const GOAL_MODAL_ITEMS: &[&str] = &[
    "Show current goal status",
    "Set new goal objective...",
    "Edit goal objective...",
    "Pause goal",
    "Resume goal",
    "Clear goal",
];

#[derive(Debug, Clone)]
struct QuestionItem {
    id: String,
    prompt: String,
    options: Vec<String>,
}

#[derive(Debug, Clone)]
struct ModelItem {
    provider: String,
    id: String,
    name: String,
    efforts: Vec<String>,
}

#[derive(Debug, Clone)]
struct SessionItem {
    id: String,
    title: String,
    cwd: String,
    updated_at: Option<u64>,
    blank: bool,
}

enum PopupMode {
    None,
    Slash {
        matches: Vec<(&'static str, &'static str)>,
        selected: usize,
    },
    FileAt {
        token_start_char: usize,
        matches: Vec<String>,
        selected: usize,
    },
}

enum BootMessage {
    Ready {
        bridge: Arc<BridgeClient>,
        rx: mpsc::UnboundedReceiver<BridgeIncoming>,
        session_id: String,
        session_title: Option<String>,
        history: Vec<Value>,
        model: String,
        effort: String,
    },
    Failed(String),
}

struct AppState {
    cwd: PathBuf,
    home: PathBuf,
    bridge: Option<Arc<BridgeClient>>,
    session_id: Option<String>,
    session_title: Option<String>,
    agent_status: String,
    model: String,
    effort: String,
    permission: String,
    entries: Vec<TranscriptEntry>,
    input: String,
    cursor_char: usize,
    history: Vec<String>,
    history_idx: Option<usize>,
    scroll_offset: u16,
    auto_scroll: bool,
    show_reasoning: bool,
    show_tool_output: bool,
    spinner_tick: usize,
    boot_started_at: Instant,
    turn_started_at: Option<Instant>,
    active_tool_name: Option<String>,
    stream_chars: usize,
    stream_phase: &'static str,
    modal: Option<ActiveModal>,
    popup: PopupMode,
    last_interrupt_at: Option<Instant>,
    should_quit: bool,
}

impl AppState {
    fn new(cwd: PathBuf, home: PathBuf, args: &CliArgs) -> Self {
        Self {
            cwd,
            home,
            bridge: None,
            session_id: None,
            session_title: None,
            agent_status: "BOOTING".to_string(),
            model: args
                .model
                .clone()
                .unwrap_or_else(|| "glm-5.3-long".to_string()),
            effort: args.effort.clone().unwrap_or_else(|| "low".to_string()),
            permission: args
                .permission
                .clone()
                .unwrap_or_else(|| "ask".to_string()),
            entries: vec![TranscriptEntry::System {
                text: "Starting GhostMetal runtime & Rust RPC bridge...".to_string(),
                is_error: false,
            }],
            input: String::new(),
            cursor_char: 0,
            history: Vec::new(),
            history_idx: None,
            scroll_offset: 0,
            auto_scroll: true,
            show_reasoning: false,
            show_tool_output: true,
            spinner_tick: 0,
            boot_started_at: Instant::now(),
            turn_started_at: None,
            active_tool_name: None,
            stream_chars: 0,
            stream_phase: "Thinking",
            modal: None,
            popup: PopupMode::None,
            last_interrupt_at: None,
            should_quit: false,
        }
    }

    fn is_generating(&self) -> bool {
        self.agent_status == "THINKING"
            || self.agent_status == "TOOL"
            || self
                .entries
                .iter()
                .any(|e| matches!(e, TranscriptEntry::Assistant { streaming: true, .. }))
    }

    fn begin_turn(&mut self, phase: &'static str) {
        self.agent_status = "THINKING".to_string();
        self.turn_started_at.get_or_insert_with(Instant::now);
        self.stream_phase = phase;
        self.active_tool_name = None;
    }

    fn end_turn(&mut self, next_status: &str) {
        self.agent_status = next_status.to_string();
        self.turn_started_at = None;
        self.active_tool_name = None;
        self.stream_chars = 0;
        self.finish_streaming_assistants();
    }

    fn active_elapsed_secs(&self) -> f64 {
        if self.agent_status == "BOOTING" {
            self.boot_started_at.elapsed().as_secs_f64()
        } else {
            self.turn_started_at
                .map(|t| t.elapsed().as_secs_f64())
                .unwrap_or(0.0)
        }
    }

    fn push_system(&mut self, text: impl Into<String>, is_error: bool) {
        self.entries.push(TranscriptEntry::System {
            text: text.into(),
            is_error,
        });
        self.auto_scroll = true;
    }

    fn ensure_streaming_assistant(&mut self) -> usize {
        if let Some(last) = self.entries.last() {
            if matches!(last, TranscriptEntry::Assistant { streaming: true, .. }) {
                return self.entries.len() - 1;
            }
        }
        self.entries.push(TranscriptEntry::Assistant {
            reasoning: String::new(),
            text: String::new(),
            streaming: true,
        });
        self.entries.len() - 1
    }

    fn finish_streaming_assistants(&mut self) {
        for entry in &mut self.entries {
            if let TranscriptEntry::Assistant { streaming, .. } = entry {
                *streaming = false;
            }
        }
    }

    fn update_popup(&mut self) {
        let trimmed = self.input.trim_start();
        if trimmed.starts_with('/') && !trimmed.contains(' ') && !trimmed.contains('\n') {
            let needle = trimmed.to_ascii_lowercase();
            let matches: Vec<_> = SLASH_COMMANDS
                .iter()
                .copied()
                .filter(|(cmd, _)| cmd.starts_with(&needle))
                .collect();
            self.popup = if matches.is_empty() {
                PopupMode::None
            } else {
                PopupMode::Slash {
                    matches,
                    selected: 0,
                }
            };
            return;
        }

        // Check `@file` token immediately before cursor
        let chars: Vec<char> = self.input.chars().collect();
        let cur = self.cursor_char.min(chars.len());
        let mut start = cur;
        while start > 0 && !chars[start - 1].is_whitespace() {
            start -= 1;
        }
        let token: String = chars[start..cur].iter().collect();
        if let Some(query) = token.strip_prefix('@') {
            if let Ok(files) = list_workspace_files(&self.cwd, query, 10) {
                self.popup = if files.is_empty() {
                    PopupMode::None
                } else {
                    PopupMode::FileAt {
                        token_start_char: start,
                        matches: files,
                        selected: 0,
                    }
                };
                return;
            }
        }
        self.popup = PopupMode::None;
    }

    fn insert_char(&mut self, c: char) {
        let mut chars: Vec<char> = self.input.chars().collect();
        let idx = self.cursor_char.min(chars.len());
        chars.insert(idx, c);
        self.input = chars.into_iter().collect();
        self.cursor_char = idx + 1;
        self.update_popup();
    }

    fn insert_str(&mut self, s: &str) {
        let mut chars: Vec<char> = self.input.chars().collect();
        let idx = self.cursor_char.min(chars.len());
        let inserted: Vec<char> = s.chars().collect();
        let len = inserted.len();
        chars.splice(idx..idx, inserted);
        self.input = chars.into_iter().collect();
        self.cursor_char = idx + len;
        self.update_popup();
    }

    fn backspace(&mut self) {
        if self.cursor_char == 0 {
            return;
        }
        let mut chars: Vec<char> = self.input.chars().collect();
        let idx = self.cursor_char.min(chars.len());
        if idx > 0 {
            chars.remove(idx - 1);
            self.input = chars.into_iter().collect();
            self.cursor_char = idx - 1;
            self.update_popup();
        }
    }

    fn apply_popup_selection(&mut self) -> bool {
        match &self.popup {
            PopupMode::Slash { matches, selected } => {
                if let Some((cmd, _)) = matches.get(*selected) {
                    self.input = format!("{cmd} ");
                    self.cursor_char = self.input.chars().count();
                    self.popup = PopupMode::None;
                    return true;
                }
            }
            PopupMode::FileAt {
                token_start_char,
                matches,
                selected,
            } => {
                if let Some(file) = matches.get(*selected).cloned() {
                    let start = *token_start_char;
                    let mut chars: Vec<char> = self.input.chars().collect();
                    let cur = self.cursor_char.min(chars.len());
                    let replacement: Vec<char> = format!("@{file} ").chars().collect();
                    let new_cur = start + replacement.len();
                    chars.splice(start..cur, replacement);
                    self.input = chars.into_iter().collect();
                    self.cursor_char = new_cur;
                    self.popup = PopupMode::None;
                    return true;
                }
            }
            PopupMode::None => {}
        }
        false
    }
}

pub async fn run_tui(args: &CliArgs, home: &Path, workspace: &Path) -> i32 {
    let orig_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let _ = disable_raw_mode();
        let _ = execute!(
            io::stdout(),
            DisableBracketedPaste,
            DisableMouseCapture,
            LeaveAlternateScreen
        );
        orig_hook(info);
    }));

    let (guard, mut terminal) = match TerminalGuard::enter() {
        Ok(pair) => pair,
        Err(err) => {
            eprintln!("gm: {err}");
            return 1;
        }
    };

    let mut state = AppState::new(workspace.to_path_buf(), home.to_path_buf(), args);

    let (boot_tx, mut boot_rx) = mpsc::unbounded_channel::<BootMessage>();
    {
        let resources = args.resources.clone();
        let home = home.to_path_buf();
        let workspace = workspace.to_path_buf();
        let resume = args.resume.clone();
        let continue_latest = args.continue_latest;
        let req_model = args.model.clone();
        let req_effort = args.effort.clone();
        let req_perm = args.permission.clone();

        tokio::spawn(async move {
            match BridgeClient::start(resources.as_deref(), &home, &workspace).await {
                Ok((bridge, rx)) => {
                    let mut history = Vec::new();
                    let mut session_title: Option<String> = None;
                    let sid_res = if let Some(target) = resume {
                        bridge
                            .call("session/resume", json!({ "sessionId": target, "maxMessages": 80 }))
                            .await
                            .map(|val| {
                                session_title = val
                                    .get("title")
                                    .and_then(Value::as_str)
                                    .and_then(|s| clean_title_preview(s, 80));
                                if let Some(h) = val.get("history").and_then(Value::as_array) {
                                    history = h.clone();
                                }
                                target
                            })
                    } else if continue_latest {
                        match bridge.call("session/list", json!({ "limit": 1 })).await {
                            Ok(listed) => {
                                if let Some(latest) = listed
                                    .pointer("/items/0/sessionId")
                                    .and_then(Value::as_str)
                                    .map(str::to_string)
                                {
                                    let list_title = listed
                                        .pointer("/items/0/title")
                                        .and_then(Value::as_str)
                                        .and_then(|s| clean_title_preview(s, 80));
                                    bridge
                                        .call(
                                            "session/resume",
                                            json!({ "sessionId": latest, "maxMessages": 80 }),
                                        )
                                        .await
                                        .map(|val| {
                                            session_title = val
                                                .get("title")
                                                .and_then(Value::as_str)
                                                .and_then(|s| clean_title_preview(s, 80))
                                                .or(list_title);
                                            if let Some(h) =
                                                val.get("history").and_then(Value::as_array)
                                            {
                                                history = h.clone();
                                            }
                                            latest
                                        })
                                } else {
                                    bridge
                                        .call(
                                            "session/create",
                                            json!({ "cwd": workspace.to_string_lossy() }),
                                        )
                                        .await
                                        .and_then(|v| {
                                            v.get("sessionId")
                                                .and_then(Value::as_str)
                                                .map(str::to_string)
                                                .ok_or_else(|| "Missing sessionId".to_string())
                                        })
                                }
                            }
                            Err(e) => Err(e),
                        }
                    } else {
                        bridge
                            .call(
                                "session/create",
                                json!({ "cwd": workspace.to_string_lossy() }),
                            )
                            .await
                            .and_then(|v| {
                                v.get("sessionId")
                                    .and_then(Value::as_str)
                                    .map(str::to_string)
                                    .ok_or_else(|| "Missing sessionId".to_string())
                            })
                    };

                    match sid_res {
                        Ok(session_id) => {
                            let model = req_model.unwrap_or_else(|| "glm-5.3-long".to_string());
                            let effort = req_effort.unwrap_or_else(|| "low".to_string());
                            if args_has_model_override(&model, &effort) {
                                let (provider, model_id) = match model.split_once('/') {
                                    Some((p, m)) => (p.to_string(), m.to_string()),
                                    None => ("ghostmetal".to_string(), model.clone()),
                                };
                                let _ = bridge
                                    .call(
                                        "session/selectModel",
                                        json!({
                                            "sessionId": session_id,
                                            "provider": provider,
                                            "model": model_id,
                                            "reasoningEffort": effort,
                                        }),
                                    )
                                    .await;
                            }
                            if let Some(perm) = req_perm {
                                let _ = bridge
                                    .call(
                                        "session/prompt",
                                        json!({ "sessionId": session_id, "text": format!("/permission {perm}") }),
                                    )
                                    .await;
                            }
                            let _ = boot_tx.send(BootMessage::Ready {
                                bridge,
                                rx,
                                session_id,
                                session_title,
                                history,
                                model,
                                effort,
                            });
                        }
                        Err(err) => {
                            bridge.shutdown().await;
                            let _ = boot_tx.send(BootMessage::Failed(err));
                        }
                    }
                }
                Err(err) => {
                    let _ = boot_tx.send(BootMessage::Failed(err));
                }
            }
        });
    }

    let mut bridge_rx: Option<mpsc::UnboundedReceiver<BridgeIncoming>> = None;
    let mut term_events = EventStream::new();
    let mut ticker = tokio::time::interval(Duration::from_millis(80));

    while !state.should_quit {
        let _ = terminal.draw(|f| draw_ui(f, &mut state));

        tokio::select! {
            _ = ticker.tick() => {
                state.spinner_tick = state.spinner_tick.wrapping_add(1);
            }
            Some(boot_msg) = boot_rx.recv() => {
                match boot_msg {
                    BootMessage::Ready { bridge, rx, session_id, session_title, history, model, effort } => {
                        state.bridge = Some(bridge);
                        bridge_rx = Some(rx);
                        state.session_id = Some(session_id.clone());
                        state.session_title = session_title;
                        state.model = model;
                        state.effort = effort;
                        state.end_turn("IDLE");
                        state.entries.clear();
                        if history.is_empty() {
                            state.push_system(
                                format!("Ready ({session_id}). Type a prompt, / for commands, @ for files."),
                                false,
                            );
                        } else {
                            hydrate_history(&mut state, &history);
                            if state.session_title.is_none() {
                                state.session_title = first_user_title(&state.entries);
                            }
                            let label = state
                                .session_title
                                .as_deref()
                                .unwrap_or(session_id.as_str());
                            state.push_system(format!("Resumed session: {label}"), false);
                        }
                    }
                    BootMessage::Failed(err) => {
                        state.agent_status = "ERROR".to_string();
                        state.push_system(format!("Runtime startup failed: {err}"), true);
                    }
                }
            }
            incoming = async {
                match bridge_rx.as_mut() {
                    Some(rx) => rx.recv().await,
                    None => std::future::pending().await,
                }
            } => {
                if let Some(msg) = incoming {
                    handle_bridge_incoming(&mut state, msg);
                } else {
                    bridge_rx = None;
                    state.agent_status = "DISCONNECTED".to_string();
                }
            }
            maybe_ev = term_events.next() => {
                if let Some(Ok(ev)) = maybe_ev {
                    handle_terminal_event(&mut state, ev).await;
                }
            }
        }
    }

    if let Some(bridge) = state.bridge.take() {
        bridge.shutdown().await;
    }
    drop(guard);
    0
}

fn args_has_model_override(model: &str, effort: &str) -> bool {
    model != "glm-5.3-long" || effort != "low"
}

fn hydrate_history(state: &mut AppState, history: &[Value]) {
    for rec in history {
        let ev = rec.get("event").unwrap_or(rec);
        let ev_type = ev.get("type").and_then(Value::as_str).unwrap_or("");
        match ev_type {
            "user/message" => {
                if ev.pointer("/data/source/kind").and_then(Value::as_str) == Some("user") {
                    let mut text = String::new();
                    if let Some(arr) = ev.pointer("/data/content").and_then(Value::as_array) {
                        for block in arr {
                            if block.get("type").and_then(Value::as_str) == Some("text") {
                                if let Some(t) = block.get("text").and_then(Value::as_str) {
                                    text.push_str(t);
                                }
                            }
                        }
                    }
                    if !text.trim().is_empty() {
                        state.entries.push(TranscriptEntry::User { text });
                    }
                }
            }
            "assistant/message" => {
                let mut reasoning = String::new();
                let mut text = String::new();
                if let Some(arr) = ev.pointer("/data/message/content").and_then(Value::as_array) {
                    for block in arr {
                        match block.get("type").and_then(Value::as_str) {
                            Some("reasoning") => {
                                if let Some(t) = block.get("text").and_then(Value::as_str) {
                                    reasoning.push_str(t);
                                }
                            }
                            Some("text") => {
                                if let Some(t) = block.get("text").and_then(Value::as_str) {
                                    text.push_str(t);
                                }
                            }
                            _ => {}
                        }
                    }
                }
                if !reasoning.is_empty() || !text.is_empty() {
                    state.entries.push(TranscriptEntry::Assistant {
                        reasoning,
                        text,
                        streaming: false,
                    });
                }
            }
            "tool/call" => {
                let call_id = ev
                    .pointer("/data/callId")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let name = ev
                    .pointer("/data/name")
                    .and_then(Value::as_str)
                    .unwrap_or("tool")
                    .to_string();
                let args = ev
                    .pointer("/data/arguments")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                state.entries.push(TranscriptEntry::Tool {
                    call_id,
                    name,
                    args,
                    output: String::new(),
                    status: ToolStatus::Success,
                });
            }
            "tool/result" => {
                let call_id = ev
                    .pointer("/data/message/toolCallId")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let is_err = ev
                    .pointer("/data/message/isError")
                    .and_then(Value::as_bool)
                    == Some(true);
                let out = extract_tool_result_text(ev);
                if let Some(TranscriptEntry::Tool {
                    output, status, ..
                }) = state.entries.iter_mut().rev().find(|e| {
                    matches!(e, TranscriptEntry::Tool { call_id: cid, .. } if cid == call_id)
                }) {
                    *output = out;
                    *status = if is_err {
                        ToolStatus::Error
                    } else {
                        ToolStatus::Success
                    };
                }
            }
            _ => {}
        }
    }
}

fn extract_tool_result_text(ev: &Value) -> String {
    let mut parts = Vec::new();
    if let Some(arr) = ev.pointer("/data/message/content").and_then(Value::as_array) {
        for item in arr {
            if let Some(t) = item.get("text").and_then(Value::as_str) {
                parts.push(t.to_string());
            }
        }
    }
    if parts.is_empty() {
        if let Some(reason) = ev.pointer("/data/error/reason").and_then(Value::as_str) {
            return reason.to_string();
        }
    }
    parts.join("\n")
}

fn handle_bridge_incoming(state: &mut AppState, msg: BridgeIncoming) {
    match msg {
        BridgeIncoming::Disconnected(reason) => {
            state.end_turn("DISCONNECTED");
            state.push_system(reason, true);
        }
        BridgeIncoming::ServerRequest { id, method, params } => match method.as_str() {
            "approval/request" => {
                let tool_name = params
                    .get("toolName")
                    .and_then(Value::as_str)
                    .unwrap_or("tool")
                    .to_string();
                let reason = params
                    .get("reason")
                    .and_then(Value::as_str)
                    .map(str::to_string);
                state.agent_status = "APPROVAL".to_string();
                state.modal = Some(ActiveModal::Approval {
                    request_id: id,
                    tool_name,
                    reason,
                });
            }
            "user-question/ask" => {
                let mut questions = Vec::new();
                if let Some(arr) = params.get("questions").and_then(Value::as_array) {
                    for q in arr {
                        let qid = q.get("id").and_then(Value::as_str).unwrap_or("").to_string();
                        let prompt = q
                            .get("prompt")
                            .or_else(|| q.get("question"))
                            .and_then(Value::as_str)
                            .unwrap_or("Question")
                            .to_string();
                        let mut options = Vec::new();
                        if let Some(opts) = q.get("options").and_then(Value::as_array) {
                            for o in opts {
                                if let Some(lbl) = o.get("label").and_then(Value::as_str) {
                                    options.push(lbl.to_string());
                                } else if let Some(s) = o.as_str() {
                                    options.push(s.to_string());
                                }
                            }
                        }
                        questions.push(QuestionItem {
                            id: qid,
                            prompt,
                            options,
                        });
                    }
                }
                if questions.is_empty() {
                    if let Some(ref b) = state.bridge {
                        let _ = b.reply(&id, json!({ "cancelled": true }));
                    }
                } else {
                    state.agent_status = "QUESTION".to_string();
                    state.modal = Some(ActiveModal::Question {
                        request_id: id,
                        questions,
                        q_idx: 0,
                        opt_idx: 0,
                        answers: Vec::new(),
                        custom_input: String::new(),
                        typing_custom: false,
                    });
                }
            }
            _ => {
                if let Some(ref b) = state.bridge {
                    let _ = b.reply(&id, json!({ "cancelled": true }));
                }
            }
        },
        BridgeIncoming::Event { event, payload } => {
            let ev_sid = payload.get("sessionId").and_then(Value::as_str).unwrap_or("");
            if state.session_id.as_deref() != Some(ev_sid) {
                return;
            }
            match event.as_str() {
                "assistant.stream" => {
                    let frame = &payload["frame"];
                    if frame.get("type").and_then(Value::as_str) == Some("chunk") {
                        let chunk = &frame["chunk"];
                        match chunk.get("type").and_then(Value::as_str) {
                            Some("reasoning-delta") => {
                                if let Some(t) = chunk.get("text").and_then(Value::as_str) {
                                    state.turn_started_at.get_or_insert_with(Instant::now);
                                    state.stream_phase = "Reasoning";
                                    state.stream_chars += t.chars().count();
                                    let idx = state.ensure_streaming_assistant();
                                    if let TranscriptEntry::Assistant { reasoning, .. } =
                                        &mut state.entries[idx]
                                    {
                                        reasoning.push_str(t);
                                    }
                                    state.auto_scroll = true;
                                }
                            }
                            Some("text-delta") => {
                                if let Some(t) = chunk.get("text").and_then(Value::as_str) {
                                    state.turn_started_at.get_or_insert_with(Instant::now);
                                    state.stream_phase = "Generating response";
                                    state.stream_chars += t.chars().count();
                                    let idx = state.ensure_streaming_assistant();
                                    if let TranscriptEntry::Assistant { text, .. } =
                                        &mut state.entries[idx]
                                    {
                                        text.push_str(t);
                                    }
                                    state.auto_scroll = true;
                                }
                            }
                            _ => {}
                        }
                    } else if frame.get("type").and_then(Value::as_str) == Some("end") {
                        state.finish_streaming_assistants();
                    }
                }
                "session.event" => {
                    let ev = &payload["data"];
                    match ev.get("type").and_then(Value::as_str) {
                        Some("session/title") => {
                            if let Some(t) = ev
                                .pointer("/data/title")
                                .and_then(Value::as_str)
                                .and_then(|s| clean_title_preview(s, 80))
                            {
                                state.session_title = Some(t);
                            }
                        }
                        Some("tool/call") => {
                            state.finish_streaming_assistants();
                            state.agent_status = "TOOL".to_string();
                            state.turn_started_at.get_or_insert_with(Instant::now);
                            let call_id = ev
                                .pointer("/data/callId")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .to_string();
                            let name = ev
                                .pointer("/data/name")
                                .and_then(Value::as_str)
                                .unwrap_or("tool")
                                .to_string();
                            let args = ev
                                .pointer("/data/arguments")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .to_string();
                            state.active_tool_name = Some(name.clone());
                            state.stream_phase = "Running tool";
                            state.entries.push(TranscriptEntry::Tool {
                                call_id,
                                name,
                                args,
                                output: String::new(),
                                status: ToolStatus::Running,
                            });
                            state.auto_scroll = true;
                        }
                        Some("tool/result") => {
                            let call_id = ev
                                .pointer("/data/message/toolCallId")
                                .and_then(Value::as_str)
                                .unwrap_or("");
                            let is_err = ev
                                .pointer("/data/message/isError")
                                .and_then(Value::as_bool)
                                == Some(true);
                            let out = extract_tool_result_text(ev);
                            if let Some(TranscriptEntry::Tool {
                                output, status, ..
                            }) = state.entries.iter_mut().rev().find(|e| {
                                matches!(e, TranscriptEntry::Tool { call_id: cid, .. } if cid == call_id)
                            }) {
                                *output = out;
                                *status = if is_err {
                                    ToolStatus::Error
                                } else {
                                    ToolStatus::Success
                                };
                            }
                            state.agent_status = "THINKING".to_string();
                            state.active_tool_name = None;
                            state.stream_phase = "Thinking";
                            state.auto_scroll = true;
                        }
                        _ => {}
                    }
                }
                "session.status" => {
                    let st = payload.get("status").and_then(Value::as_str).unwrap_or("");
                    if st == "running" {
                        state.agent_status = "THINKING".to_string();
                        state.turn_started_at.get_or_insert_with(Instant::now);
                    } else if st == "idle" {
                        state.end_turn("IDLE");
                    }
                }
                "session.error" => {
                    state.end_turn("ERROR");
                    let msg = payload
                        .get("message")
                        .and_then(Value::as_str)
                        .unwrap_or("Agent error");
                    state.push_system(msg, true);
                }
                _ => {}
            }
        }
    }
}

async fn handle_terminal_event(state: &mut AppState, ev: Event) {
    match ev {
        Event::Mouse(m) => match m.kind {
            MouseEventKind::ScrollUp => {
                state.auto_scroll = false;
                state.scroll_offset = state.scroll_offset.saturating_sub(3);
            }
            MouseEventKind::ScrollDown => {
                state.scroll_offset = state.scroll_offset.saturating_add(3);
            }
            _ => {}
        },
        Event::Paste(text) => {
            if state.modal.is_none() {
                state.insert_str(&text);
            }
        }
        Event::Key(key) => {
            if key.kind != KeyEventKind::Press && key.kind != KeyEventKind::Repeat {
                return;
            }
            if state.modal.is_some() {
                handle_modal_key(state, key).await;
                return;
            }
            handle_main_key(state, key).await;
        }
        _ => {}
    }
}

async fn handle_modal_key(state: &mut AppState, key: KeyEvent) {
    let Some(modal) = state.modal.take() else {
        return;
    };
    match modal {
        ActiveModal::Status(snap) => match key.code {
            KeyCode::Esc | KeyCode::Enter | KeyCode::Char('q') | KeyCode::Char('Q') => {}
            KeyCode::Char('r') | KeyCode::Char('R') => {
                if let Some(b) = state.bridge.clone() {
                    match b.call("account/refresh", json!({})).await {
                        Ok(val) => {
                            let refreshed = build_status_snapshot(state, &val);
                            state.modal = Some(ActiveModal::Status(refreshed));
                        }
                        Err(e) => {
                            let mut updated = snap;
                            updated.auth_error = Some(e);
                            state.modal = Some(ActiveModal::Status(updated));
                        }
                    }
                } else {
                    state.modal = Some(ActiveModal::Status(snap));
                }
            }
            _ => {
                state.modal = Some(ActiveModal::Status(snap));
            }
        },
        ActiveModal::Help => {
            if matches!(
                key.code,
                KeyCode::Esc | KeyCode::Enter | KeyCode::Char('q')
            ) {
                return;
            }
            state.modal = Some(ActiveModal::Help);
        }
        ActiveModal::Approval {
            request_id,
            tool_name,
            reason,
        } => {
            let outcome = match key.code {
                KeyCode::Char('y') | KeyCode::Char('Y') | KeyCode::Enter => Some("allowed-once"),
                KeyCode::Char('n') | KeyCode::Char('N') => Some("rejected"),
                KeyCode::Esc => Some("cancelled"),
                _ => None,
            };
            if let Some(decision) = outcome {
                if let Some(ref b) = state.bridge {
                    let _ = b.reply(&request_id, json!({ "outcome": decision }));
                }
                state.agent_status = "THINKING".to_string();
                state.push_system(format!("Approval for `{tool_name}` -> {decision}"), false);
            } else {
                state.modal = Some(ActiveModal::Approval {
                    request_id,
                    tool_name,
                    reason,
                });
            }
        }
        ActiveModal::Question {
            request_id,
            questions,
            mut q_idx,
            mut opt_idx,
            mut answers,
            mut custom_input,
            mut typing_custom,
        } => {
            if key.code == KeyCode::Esc {
                if let Some(ref b) = state.bridge {
                    let _ = b.reply(&request_id, json!({ "cancelled": true }));
                }
                state.agent_status = "THINKING".to_string();
                return;
            }
            let current = &questions[q_idx];
            if typing_custom {
                match key.code {
                    KeyCode::Enter => {
                        answers.push(json!({
                            "id": current.id,
                            "selected": [],
                            "custom": custom_input.trim(),
                        }));
                        custom_input.clear();
                        typing_custom = false;
                        q_idx += 1;
                        opt_idx = 0;
                    }
                    KeyCode::Backspace => {
                        custom_input.pop();
                    }
                    KeyCode::Char(c) => {
                        custom_input.push(c);
                    }
                    _ => {}
                }
            } else {
                let total_choices = current.options.len() + 1;
                match key.code {
                    KeyCode::Up => opt_idx = opt_idx.saturating_sub(1),
                    KeyCode::Down => {
                        if opt_idx + 1 < total_choices {
                            opt_idx += 1;
                        }
                    }
                    KeyCode::Enter => {
                        if opt_idx < current.options.len() {
                            answers.push(json!({
                                "id": current.id,
                                "selected": [current.options[opt_idx]],
                            }));
                            q_idx += 1;
                            opt_idx = 0;
                        } else {
                            typing_custom = true;
                        }
                    }
                    _ => {}
                }
            }

            if q_idx >= questions.len() {
                if let Some(ref b) = state.bridge {
                    let _ = b.reply(&request_id, json!({ "answers": answers }));
                }
                state.agent_status = "THINKING".to_string();
            } else {
                state.modal = Some(ActiveModal::Question {
                    request_id,
                    questions,
                    q_idx,
                    opt_idx,
                    answers,
                    custom_input,
                    typing_custom,
                });
            }
        }
        ActiveModal::ModelPicker {
            items,
            mut selected,
            mut effort_idx,
        } => match key.code {
            KeyCode::Esc => {}
            KeyCode::Up => {
                selected = selected.saturating_sub(1);
                effort_idx = 0;
                state.modal = Some(ActiveModal::ModelPicker {
                    items,
                    selected,
                    effort_idx,
                });
            }
            KeyCode::Down => {
                if selected + 1 < items.len() {
                    selected += 1;
                }
                effort_idx = 0;
                state.modal = Some(ActiveModal::ModelPicker {
                    items,
                    selected,
                    effort_idx,
                });
            }
            KeyCode::Left => {
                effort_idx = effort_idx.saturating_sub(1);
                state.modal = Some(ActiveModal::ModelPicker {
                    items,
                    selected,
                    effort_idx,
                });
            }
            KeyCode::Right => {
                if let Some(item) = items.get(selected) {
                    if effort_idx + 1 < item.efforts.len() {
                        effort_idx += 1;
                    }
                }
                state.modal = Some(ActiveModal::ModelPicker {
                    items,
                    selected,
                    effort_idx,
                });
            }
            KeyCode::Enter => {
                if let Some(item) = items.get(selected) {
                    let eff = item.efforts.get(effort_idx).cloned();
                    if let (Some(ref b), Some(ref sid)) = (&state.bridge, &state.session_id) {
                        let mut params = json!({
                            "sessionId": sid,
                            "provider": item.provider,
                            "model": item.id,
                        });
                        if let Some(ref e) = eff {
                            params["reasoningEffort"] = json!(e);
                        }
                        match b.call("session/selectModel", params).await {
                            Ok(_) => {
                                state.model = item.id.clone();
                                state.effort = eff.unwrap_or_else(|| "default".to_string());
                                state.push_system(
                                    format!("Switched model to {} ({})", state.model, state.effort),
                                    false,
                                );
                            }
                            Err(err) => state.push_system(format!("Model switch failed: {err}"), true),
                        }
                    }
                }
            }
            _ => {
                state.modal = Some(ActiveModal::ModelPicker {
                    items,
                    selected,
                    effort_idx,
                });
            }
        },
        ActiveModal::SessionPicker { items, mut selected } => match key.code {
            KeyCode::Esc => {}
            KeyCode::Up => {
                selected = selected.saturating_sub(1);
                state.modal = Some(ActiveModal::SessionPicker { items, selected });
            }
            KeyCode::Down => {
                if selected + 1 < items.len() {
                    selected += 1;
                }
                state.modal = Some(ActiveModal::SessionPicker { items, selected });
            }
            KeyCode::Enter => {
                if let Some(item) = items.get(selected) {
                    if let Some(ref b) = state.bridge {
                        match b
                            .call(
                                "session/resume",
                                json!({ "sessionId": item.id, "maxMessages": 80 }),
                            )
                            .await
                        {
                            Ok(val) => {
                                state.session_id = Some(item.id.clone());
                                state.session_title = val
                                    .get("title")
                                    .and_then(Value::as_str)
                                    .and_then(|s| clean_title_preview(s, 80))
                                    .or_else(|| {
                                        if item.blank {
                                            None
                                        } else {
                                            Some(item.title.clone())
                                        }
                                    });
                                state.end_turn("IDLE");
                                state.entries.clear();
                                if let Some(h) = val.get("history").and_then(Value::as_array) {
                                    hydrate_history(state, h);
                                }
                                if state.session_title.is_none() {
                                    state.session_title = first_user_title(&state.entries);
                                }
                                let label = state
                                    .session_title
                                    .as_deref()
                                    .unwrap_or(item.id.as_str());
                                state.push_system(format!("Resumed session: {label}"), false);
                            }
                            Err(err) => {
                                state.push_system(format!("Failed resuming session: {err}"), true);
                            }
                        }
                    }
                }
            }
            _ => {
                state.modal = Some(ActiveModal::SessionPicker { items, selected });
            }
        },
        ActiveModal::PermissionPicker {
            options,
            current,
            mut selected,
        } => match key.code {
            KeyCode::Esc => {}
            KeyCode::Up => {
                selected = selected.saturating_sub(1);
                state.modal = Some(ActiveModal::PermissionPicker {
                    options,
                    current,
                    selected,
                });
            }
            KeyCode::Down => {
                if selected + 1 < options.len() {
                    selected += 1;
                }
                state.modal = Some(ActiveModal::PermissionPicker {
                    options,
                    current,
                    selected,
                });
            }
            KeyCode::Enter => {
                if let Some(opt) = options.get(selected) {
                    apply_permission_preset(state, &opt.name).await;
                }
            }
            _ => {
                state.modal = Some(ActiveModal::PermissionPicker {
                    options,
                    current,
                    selected,
                });
            }
        },
        ActiveModal::PlanPicker {
            mut selected,
            mut typing_msg,
            mut message,
        } => {
            if typing_msg {
                match key.code {
                    KeyCode::Esc => {
                        typing_msg = false;
                        state.modal = Some(ActiveModal::PlanPicker {
                            selected,
                            typing_msg,
                            message,
                        });
                    }
                    KeyCode::Backspace => {
                        message.pop();
                        state.modal = Some(ActiveModal::PlanPicker {
                            selected,
                            typing_msg,
                            message,
                        });
                    }
                    KeyCode::Enter => {
                        let trimmed = message.trim().to_string();
                        if trimmed.is_empty() {
                            state.modal = Some(ActiveModal::PlanPicker {
                                selected,
                                typing_msg,
                                message,
                            });
                        } else {
                            execute_slash_command(state, &format!("/plan {trimmed}")).await;
                        }
                    }
                    KeyCode::Char(c) if !key.modifiers.contains(KeyModifiers::CONTROL) => {
                        message.push(c);
                        state.modal = Some(ActiveModal::PlanPicker {
                            selected,
                            typing_msg,
                            message,
                        });
                    }
                    _ => {
                        state.modal = Some(ActiveModal::PlanPicker {
                            selected,
                            typing_msg,
                            message,
                        });
                    }
                }
            } else {
                match key.code {
                    KeyCode::Esc => {}
                    KeyCode::Up => {
                        selected = selected.saturating_sub(1);
                        state.modal = Some(ActiveModal::PlanPicker {
                            selected,
                            typing_msg,
                            message,
                        });
                    }
                    KeyCode::Down => {
                        if selected + 1 < PLAN_MODAL_ITEMS.len() {
                            selected += 1;
                        }
                        state.modal = Some(ActiveModal::PlanPicker {
                            selected,
                            typing_msg,
                            message,
                        });
                    }
                    KeyCode::Enter => match selected {
                        0 => execute_slash_command(state, "/plan").await,
                        1 => {
                            typing_msg = true;
                            state.modal = Some(ActiveModal::PlanPicker {
                                selected,
                                typing_msg,
                                message,
                            });
                        }
                        2 => execute_slash_command(state, "/plan off").await,
                        _ => {}
                    },
                    _ => {
                        state.modal = Some(ActiveModal::PlanPicker {
                            selected,
                            typing_msg,
                            message,
                        });
                    }
                }
            }
        }
        ActiveModal::CompactConfirm => match key.code {
            KeyCode::Enter | KeyCode::Char('y') | KeyCode::Char('Y') => {
                execute_slash_command(state, "/compact").await;
            }
            KeyCode::Esc | KeyCode::Char('n') | KeyCode::Char('N') => {}
            _ => {
                state.modal = Some(ActiveModal::CompactConfirm);
            }
        },
        ActiveModal::GoalModal {
            mut selected,
            mut input_mode,
            mut input_text,
        } => {
            if let Some(kind) = input_mode {
                match key.code {
                    KeyCode::Esc => {
                        input_mode = None;
                        state.modal = Some(ActiveModal::GoalModal {
                            selected,
                            input_mode,
                            input_text,
                        });
                    }
                    KeyCode::Backspace => {
                        input_text.pop();
                        state.modal = Some(ActiveModal::GoalModal {
                            selected,
                            input_mode,
                            input_text,
                        });
                    }
                    KeyCode::Enter => {
                        let trimmed = input_text.trim().to_string();
                        if trimmed.is_empty() {
                            state.modal = Some(ActiveModal::GoalModal {
                                selected,
                                input_mode,
                                input_text,
                            });
                        } else {
                            let cmd = match kind {
                                GoalInputKind::Create => format!("/goal {trimmed}"),
                                GoalInputKind::Edit => format!("/goal edit {trimmed}"),
                            };
                            execute_slash_command(state, &cmd).await;
                        }
                    }
                    KeyCode::Char(c) if !key.modifiers.contains(KeyModifiers::CONTROL) => {
                        input_text.push(c);
                        state.modal = Some(ActiveModal::GoalModal {
                            selected,
                            input_mode,
                            input_text,
                        });
                    }
                    _ => {
                        state.modal = Some(ActiveModal::GoalModal {
                            selected,
                            input_mode,
                            input_text,
                        });
                    }
                }
            } else {
                match key.code {
                    KeyCode::Esc => {}
                    KeyCode::Up => {
                        selected = selected.saturating_sub(1);
                        state.modal = Some(ActiveModal::GoalModal {
                            selected,
                            input_mode,
                            input_text,
                        });
                    }
                    KeyCode::Down => {
                        if selected + 1 < GOAL_MODAL_ITEMS.len() {
                            selected += 1;
                        }
                        state.modal = Some(ActiveModal::GoalModal {
                            selected,
                            input_mode,
                            input_text,
                        });
                    }
                    KeyCode::Enter => match selected {
                        0 => execute_slash_command(state, "/goal").await,
                        1 => {
                            input_mode = Some(GoalInputKind::Create);
                            input_text.clear();
                            state.modal = Some(ActiveModal::GoalModal {
                                selected,
                                input_mode,
                                input_text,
                            });
                        }
                        2 => {
                            input_mode = Some(GoalInputKind::Edit);
                            input_text.clear();
                            state.modal = Some(ActiveModal::GoalModal {
                                selected,
                                input_mode,
                                input_text,
                            });
                        }
                        3 => execute_slash_command(state, "/goal pause").await,
                        4 => execute_slash_command(state, "/goal resume").await,
                        5 => execute_slash_command(state, "/goal clear").await,
                        _ => {}
                    },
                    _ => {
                        state.modal = Some(ActiveModal::GoalModal {
                            selected,
                            input_mode,
                            input_text,
                        });
                    }
                }
            }
        }
    }
}

fn extract_command_summary(val: &Value, fallback_cmd: &str) -> (String, bool) {
    let is_err = val
        .pointer("/execution/result/kind")
        .and_then(Value::as_str)
        .or_else(|| val.pointer("/execution/kind").and_then(Value::as_str))
        == Some("error");
    let candidates = [
        "/execution/result/text",
        "/execution/result/message",
        "/execution/result/summary",
        "/execution/result/output",
        "/execution/text",
        "/execution/message",
        "/execution/summary",
        "/execution/output",
        "/text",
        "/message",
    ];
    for ptr in candidates {
        if let Some(s) = val.pointer(ptr).and_then(Value::as_str) {
            let trimmed = s.trim();
            if !trimmed.is_empty() {
                return (trimmed.to_string(), is_err);
            }
        }
    }
    if let Some(s) = val.get("execution").and_then(Value::as_str) {
        let trimmed = s.trim();
        if !trimmed.is_empty() {
            return (trimmed.to_string(), is_err);
        }
    }
    if let Some(status) = val
        .pointer("/execution/result/status")
        .and_then(Value::as_str)
        .or_else(|| val.pointer("/execution/status").and_then(Value::as_str))
    {
        return (format!("{fallback_cmd}: {status}"), is_err);
    }
    (format!("Executed {fallback_cmd}."), is_err)
}

async fn execute_slash_command(state: &mut AppState, line: &str) {
    let (Some(ref bridge), Some(ref session_id)) = (state.bridge.clone(), state.session_id.clone())
    else {
        state.push_system("Agent runtime is not ready yet.", true);
        return;
    };
    match bridge
        .call(
            "session/command",
            json!({
                "sessionId": session_id,
                "line": line,
            }),
        )
        .await
    {
        Ok(val) => {
            let (msg, is_err) = extract_command_summary(&val, line);
            state.push_system(msg, is_err);
        }
        Err(err) => {
            state.push_system(format!("Command `{line}` failed: {err}"), true);
        }
    }
}

async fn apply_permission_preset(state: &mut AppState, preset: &str) {
    let (Some(ref bridge), Some(ref session_id)) = (state.bridge.clone(), state.session_id.clone())
    else {
        state.push_system("Agent runtime is not ready yet.", true);
        return;
    };
    match bridge
        .call(
            "session/setPermission",
            json!({
                "sessionId": session_id,
                "preset": preset,
            }),
        )
        .await
    {
        Ok(val) => {
            let active = val
                .get("preset")
                .and_then(Value::as_str)
                .unwrap_or(preset)
                .to_string();
            state.permission = active.clone();
            let text = val
                .get("text")
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or_else(|| format!("Permission preset set to {active}"));
            state.push_system(text, false);
        }
        Err(err) => {
            state.push_system(format!("Failed setting permission preset `{preset}`: {err}"), true);
        }
    }
}

async fn handle_main_key(state: &mut AppState, key: KeyEvent) {
    let ctrl = key.modifiers.contains(KeyModifiers::CONTROL);
    let alt = key.modifiers.contains(KeyModifiers::ALT);
    let shift = key.modifiers.contains(KeyModifiers::SHIFT);

    if ctrl && key.code == KeyCode::Char('c') {
        if state.agent_status == "THINKING" || state.agent_status == "TOOL" {
            if state
                .last_interrupt_at
                .is_some_and(|t| t.elapsed() < Duration::from_secs(2))
            {
                state.should_quit = true;
                return;
            }
            if let (Some(ref b), Some(ref sid)) = (&state.bridge, &state.session_id) {
                let _ = b.call("session/cancel", json!({ "sessionId": sid })).await;
                state.push_system("Cancellation requested (press Ctrl+C again within 2s to quit).", false);
                state.last_interrupt_at = Some(std::time::Instant::now());
                return;
            }
        }
        state.should_quit = true;
        return;
    }

    if ctrl && key.code == KeyCode::Char('r') {
        state.show_reasoning = !state.show_reasoning;
        return;
    }
    if ctrl && key.code == KeyCode::Char('o') {
        state.show_tool_output = !state.show_tool_output;
        return;
    }
    if ctrl && key.code == KeyCode::Char('l') {
        state.entries.clear();
        return;
    }

    // Popup navigation
    match &mut state.popup {
        PopupMode::Slash { matches, selected } => match key.code {
            KeyCode::Up => {
                *selected = selected.saturating_sub(1);
                return;
            }
            KeyCode::Down => {
                if *selected + 1 < matches.len() {
                    *selected += 1;
                }
                return;
            }
            KeyCode::Tab => {
                state.apply_popup_selection();
                return;
            }
            KeyCode::Esc => {
                state.popup = PopupMode::None;
                return;
            }
            KeyCode::Enter if !shift && !alt => {
                let cmd = matches.get(*selected).map(|(c, _)| *c).unwrap_or("");
                if state.input.trim() != cmd && state.apply_popup_selection() {
                    return;
                }
            }
            _ => {}
        },
        PopupMode::FileAt {
            matches, selected, ..
        } => match key.code {
            KeyCode::Up => {
                *selected = selected.saturating_sub(1);
                return;
            }
            KeyCode::Down => {
                if *selected + 1 < matches.len() {
                    *selected += 1;
                }
                return;
            }
            KeyCode::Tab | KeyCode::Enter => {
                state.apply_popup_selection();
                return;
            }
            KeyCode::Esc => {
                state.popup = PopupMode::None;
                return;
            }
            _ => {}
        },
        PopupMode::None => {}
    }

    match key.code {
        KeyCode::Esc => {
            if state.agent_status == "THINKING" || state.agent_status == "TOOL" {
                if let (Some(ref b), Some(ref sid)) = (&state.bridge, &state.session_id) {
                    let _ = b.call("session/cancel", json!({ "sessionId": sid })).await;
                    state.push_system("Turn cancellation requested.", false);
                }
            }
        }
        KeyCode::PageUp => {
            state.auto_scroll = false;
            state.scroll_offset = state.scroll_offset.saturating_sub(10);
        }
        KeyCode::PageDown => {
            state.scroll_offset = state.scroll_offset.saturating_add(10);
        }
        KeyCode::End => {
            state.auto_scroll = true;
        }
        KeyCode::Left => {
            state.cursor_char = state.cursor_char.saturating_sub(1);
            state.update_popup();
        }
        KeyCode::Right => {
            let max = state.input.chars().count();
            if state.cursor_char < max {
                state.cursor_char += 1;
            }
            state.update_popup();
        }
        KeyCode::Up => {
            if !state.history.is_empty() && state.input.is_empty() {
                let idx = match state.history_idx {
                    None => state.history.len() - 1,
                    Some(i) => i.saturating_sub(1),
                };
                state.history_idx = Some(idx);
                state.input = state.history[idx].clone();
                state.cursor_char = state.input.chars().count();
                state.update_popup();
            }
        }
        KeyCode::Down => {
            if let Some(i) = state.history_idx {
                if i + 1 < state.history.len() {
                    let next = i + 1;
                    state.history_idx = Some(next);
                    state.input = state.history[next].clone();
                } else {
                    state.history_idx = None;
                    state.input.clear();
                }
                state.cursor_char = state.input.chars().count();
                state.update_popup();
            }
        }
        KeyCode::Backspace => state.backspace(),
        KeyCode::Enter if shift || alt => {
            state.insert_char('\n');
        }
        KeyCode::Enter => {
            let submitted = state.input.trim().to_string();
            if submitted.is_empty() {
                return;
            }
            state.history.push(submitted.clone());
            state.history_idx = None;
            state.input.clear();
            state.cursor_char = 0;
            state.popup = PopupMode::None;
            submit_input(state, submitted).await;
        }
        KeyCode::Char(c) if !ctrl => {
            state.insert_char(c);
        }
        _ => {}
    }
}

async fn submit_input(state: &mut AppState, text: String) {
    if text.starts_with('/') {
        let mut parts = text.splitn(2, char::is_whitespace);
        let cmd = parts.next().unwrap_or("");
        let rest = parts.next().unwrap_or("").trim();
        match cmd {
            "/exit" | "/quit" => {
                state.should_quit = true;
                return;
            }
            "/clear" => {
                state.entries.clear();
                return;
            }
            "/help" => {
                state.modal = Some(ActiveModal::Help);
                return;
            }
            "/new" => {
                if let Some(ref b) = state.bridge {
                    match b
                        .call(
                            "session/create",
                            json!({ "cwd": state.cwd.to_string_lossy() }),
                        )
                        .await
                    {
                        Ok(val) => {
                            if let Some(sid) = val.get("sessionId").and_then(Value::as_str) {
                                state.session_id = Some(sid.to_string());
                                state.session_title = None;
                                state.turn_started_at = None;
                                state.active_tool_name = None;
                                state.stream_chars = 0;
                                state.entries.clear();
                                state.push_system(format!("Started new session {sid}"), false);
                            }
                        }
                        Err(e) => state.push_system(format!("New session failed: {e}"), true),
                    }
                }
                return;
            }
            "/sessions" | "/resume" => {
                if !rest.is_empty() && cmd == "/resume" {
                    if let Some(ref b) = state.bridge {
                        match b
                            .call("session/resume", json!({ "sessionId": rest, "maxMessages": 80 }))
                            .await
                        {
                            Ok(val) => {
                                state.session_id = Some(rest.to_string());
                                state.session_title = val
                                    .get("title")
                                    .and_then(Value::as_str)
                                    .and_then(|s| clean_title_preview(s, 80));
                                state.end_turn("IDLE");
                                state.entries.clear();
                                if let Some(h) = val.get("history").and_then(Value::as_array) {
                                    hydrate_history(state, h);
                                }
                                if state.session_title.is_none() {
                                    state.session_title = first_user_title(&state.entries);
                                }
                                let label = state.session_title.as_deref().unwrap_or(rest);
                                state.push_system(format!("Resumed session: {label}"), false);
                            }
                            Err(e) => state.push_system(format!("Resume failed: {e}"), true),
                        }
                    }
                    return;
                }
                if let Some(ref b) = state.bridge {
                    match b.call("session/list", json!({ "limit": 30 })).await {
                        Ok(val) => {
                            let items = val
                                .get("items")
                                .and_then(Value::as_array)
                                .map(|arr| {
                                    arr.iter()
                                        .filter_map(|item| {
                                            let id = item
                                                .get("sessionId")
                                                .and_then(Value::as_str)?
                                                .to_string();
                                            let title = extract_session_title_from_value(item);
                                            let cwd = item
                                                .get("cwd")
                                                .and_then(Value::as_str)
                                                .unwrap_or("")
                                                .to_string();
                                            let updated_at = item
                                                .get("updatedAt")
                                                .or_else(|| item.get("createdAt"))
                                                .and_then(Value::as_u64);
                                            let blank = item
                                                .get("blank")
                                                .and_then(Value::as_bool)
                                                .unwrap_or(false);
                                            Some(SessionItem {
                                                id,
                                                title,
                                                cwd,
                                                updated_at,
                                                blank,
                                            })
                                        })
                                        .collect::<Vec<_>>()
                                })
                                .unwrap_or_default();
                            if items.is_empty() {
                                state.push_system("No persisted sessions found.", false);
                            } else {
                                state.modal = Some(ActiveModal::SessionPicker { items, selected: 0 });
                            }
                        }
                        Err(e) => state.push_system(format!("Failed listing sessions: {e}"), true),
                    }
                }
                return;
            }
            "/model" => {
                if let Some(ref b) = state.bridge {
                    match b.call("session/models", json!({})).await {
                        Ok(val) => {
                            let mut items = Vec::new();
                            if let Some(groups) = val.get("groups").and_then(Value::as_array) {
                                for g in groups {
                                    let pid = g.get("id").and_then(Value::as_str).unwrap_or("");
                                    if let Some(models) = g.get("models").and_then(Value::as_array) {
                                        for m in models {
                                            let mid = m.get("id").and_then(Value::as_str).unwrap_or("");
                                            let mname = m.get("name").and_then(Value::as_str).unwrap_or(mid);
                                            let efforts = m
                                                .pointer("/reasoning/efforts")
                                                .and_then(Value::as_array)
                                                .map(|arr| {
                                                    arr.iter()
                                                        .filter_map(|e| e.get("id").and_then(Value::as_str).map(str::to_string))
                                                        .collect::<Vec<_>>()
                                                })
                                                .unwrap_or_else(|| vec!["default".to_string()]);
                                            if !mid.is_empty() && !pid.is_empty() {
                                                items.push(ModelItem {
                                                    provider: pid.to_string(),
                                                    id: mid.to_string(),
                                                    name: mname.to_string(),
                                                    efforts,
                                                });
                                            }
                                        }
                                    }
                                }
                            }
                            if items.is_empty() {
                                state.push_system("No models currently loaded (sign in or check connection).", true);
                            } else {
                                state.modal = Some(ActiveModal::ModelPicker {
                                    items,
                                    selected: 0,
                                    effort_idx: 0,
                                });
                            }
                        }
                        Err(e) => state.push_system(format!("Failed loading models: {e}"), true),
                    }
                }
                return;
            }
            "/permission" => {
                if !rest.is_empty() {
                    apply_permission_preset(state, rest).await;
                    return;
                }
                let (Some(ref b), Some(ref sid)) = (state.bridge.clone(), state.session_id.clone())
                else {
                    state.push_system("Agent runtime is not ready yet.", true);
                    return;
                };
                match b
                    .call("session/permissions", json!({ "sessionId": sid }))
                    .await
                {
                    Ok(val) => {
                        let current = val
                            .get("current")
                            .and_then(Value::as_str)
                            .unwrap_or(&state.permission)
                            .to_string();
                        state.permission = current.clone();
                        let options: Vec<PermissionOption> = val
                            .get("options")
                            .and_then(Value::as_array)
                            .map(|arr| {
                                arr.iter()
                                    .filter_map(|item| {
                                        let name = item.get("name").and_then(Value::as_str)?.to_string();
                                        let label = item
                                            .get("label")
                                            .and_then(Value::as_str)
                                            .unwrap_or(&name)
                                            .to_string();
                                        let description = item
                                            .get("description")
                                            .and_then(Value::as_str)
                                            .unwrap_or("")
                                            .to_string();
                                        let sandbox = item
                                            .get("sandbox")
                                            .and_then(Value::as_str)
                                            .unwrap_or("")
                                            .to_string();
                                        let approval = item
                                            .get("approval")
                                            .and_then(Value::as_str)
                                            .unwrap_or("")
                                            .to_string();
                                        Some(PermissionOption {
                                            name,
                                            label,
                                            description,
                                            sandbox,
                                            approval,
                                        })
                                    })
                                    .collect()
                            })
                            .unwrap_or_default();
                        if options.is_empty() {
                            state.push_system("No permission presets available.", true);
                        } else {
                            let selected = options
                                .iter()
                                .position(|o| o.name == current)
                                .unwrap_or(0);
                            state.modal = Some(ActiveModal::PermissionPicker {
                                options,
                                current,
                                selected,
                            });
                        }
                    }
                    Err(e) => {
                        state.push_system(format!("Failed loading permission presets: {e}"), true);
                    }
                }
                return;
            }
            "/plan" => {
                if !rest.is_empty() {
                    execute_slash_command(state, &format!("/plan {rest}")).await;
                    return;
                }
                state.modal = Some(ActiveModal::PlanPicker {
                    selected: 0,
                    typing_msg: false,
                    message: String::new(),
                });
                return;
            }
            "/compact" => {
                state.modal = Some(ActiveModal::CompactConfirm);
                return;
            }
            "/goal" => {
                if !rest.is_empty() {
                    execute_slash_command(state, &format!("/goal {rest}")).await;
                    return;
                }
                state.modal = Some(ActiveModal::GoalModal {
                    selected: 0,
                    input_mode: None,
                    input_text: String::new(),
                });
                return;
            }
            "/status" => {
                if state.bridge.is_some() {
                    match fetch_status_snapshot(state).await {
                        Ok(snap) => state.modal = Some(ActiveModal::Status(snap)),
                        Err(e) => state.push_system(format!("Status check failed: {e}"), true),
                    }
                } else {
                    let local_auth = json!({
                        "status": "booting",
                        "hasKey": false,
                    });
                    state.modal = Some(ActiveModal::Status(build_status_snapshot(
                        state,
                        &local_auth,
                    )));
                }
                return;
            }
            "/logout" => {
                if let Some(ref b) = state.bridge {
                    match b.call("account/logout", json!({})).await {
                        Ok(_) => state.push_system("Signed out from GhostMetal.", false),
                        Err(e) => state.push_system(format!("Logout failed: {e}"), true),
                    }
                }
                return;
            }
            "/login" => {
                state.push_system(
                    "For browser or key sign-in, run `gm login` in your terminal shell (credentials sync instantly).",
                    false,
                );
                return;
            }
            _ => {}
        }
    }

    let (Some(ref bridge), Some(ref session_id)) = (state.bridge.clone(), state.session_id.clone())
    else {
        state.push_system("Agent runtime is not ready yet.", true);
        return;
    };

    if !text.starts_with('/') {
        if state.session_title.is_none() {
            state.session_title = clean_title_preview(&text, 56);
        }
        state.entries.push(TranscriptEntry::User { text: text.clone() });
        state.stream_chars = 0;
        state.begin_turn("Thinking");
        state.auto_scroll = true;
    }

    let delivery = if state.agent_status == "THINKING" || state.agent_status == "TOOL" {
        "steer"
    } else {
        "queue"
    };

    match bridge
        .call(
            "session/prompt",
            json!({
                "sessionId": session_id,
                "text": text,
                "delivery": delivery,
            }),
        )
        .await
    {
        Ok(val) => {
            if val.get("kind").and_then(Value::as_str) == Some("command") {
                let res_text = val
                    .pointer("/execution/result/text")
                    .and_then(Value::as_str)
                    .unwrap_or("Command executed.");
                let is_err = val
                    .pointer("/execution/result/kind")
                    .and_then(Value::as_str)
                    == Some("error");
                if text.starts_with("/permission ") && !is_err {
                    state.permission = text.trim_start_matches("/permission ").trim().to_string();
                }
                state.push_system(res_text, is_err);
            }
        }
        Err(err) => {
            if !text.starts_with('/') {
                state.end_turn("IDLE");
            }
            state.push_system(format!("Prompt error: {err}"), true);
        }
    }
}

fn clean_title_preview(raw: &str, max_chars: usize) -> Option<String> {
    let mut cleaned = String::with_capacity(raw.len());
    let mut prev_space = true;
    for ch in raw.chars() {
        let is_ws = ch.is_whitespace() || ch.is_control();
        if is_ws {
            if !prev_space {
                cleaned.push(' ');
                prev_space = true;
            }
        } else {
            cleaned.push(ch);
            prev_space = false;
        }
    }
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        return None;
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= max_chars {
        Some(trimmed.to_string())
    } else {
        let budget = max_chars.saturating_sub(3).max(1);
        let prefix: String = chars.into_iter().take(budget).collect();
        Some(format!("{}...", prefix.trim_end()))
    }
}

fn short_session_id(id: &str) -> String {
    let trimmed = id.trim();
    if trimmed.is_empty() {
        return "-".to_string();
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 10 {
        trimmed.to_string()
    } else {
        chars.into_iter().take(8).collect()
    }
}

fn short_session_label(id: &str) -> String {
    let short = short_session_id(id);
    if short == "-" {
        "Session".to_string()
    } else {
        format!("Session {short}")
    }
}

fn extract_session_title_from_value(item: &Value) -> String {
    if let Some(t) = item
        .get("title")
        .and_then(Value::as_str)
        .and_then(|s| clean_title_preview(s, 80))
    {
        return t;
    }
    if let Some(t) = item
        .pointer("/projections/values/title")
        .and_then(Value::as_str)
        .and_then(|s| clean_title_preview(s, 80))
    {
        return t;
    }
    if item.get("blank").and_then(Value::as_bool) == Some(true) {
        return "New session".to_string();
    }
    let id = item.get("sessionId").and_then(Value::as_str).unwrap_or("");
    short_session_label(id)
}

fn first_user_title(entries: &[TranscriptEntry]) -> Option<String> {
    for entry in entries {
        if let TranscriptEntry::User { text } = entry {
            if let Some(title) = clean_title_preview(text, 56) {
                return Some(title);
            }
        }
    }
    None
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn format_relative_age(ts_raw: u64, now_ms: u64) -> String {
    let ts_ms = if ts_raw < 10_000_000_000 {
        ts_raw.saturating_mul(1000)
    } else {
        ts_raw
    };
    if ts_ms == 0 || now_ms <= ts_ms {
        return "just now".to_string();
    }
    let secs = (now_ms - ts_ms) / 1000;
    if secs < 60 {
        "just now".to_string()
    } else if secs < 3600 {
        format!("{}m ago", secs / 60)
    } else if secs < 86_400 {
        format!("{}h ago", secs / 3600)
    } else {
        format!("{}d ago", secs / 86_400)
    }
}

fn format_compact_count(n: u64) -> String {
    if n >= 1_000_000 {
        format!("{:.1}M", n as f64 / 1_000_000.0)
    } else if n >= 1_000 {
        format!("{:.1}K", n as f64 / 1_000.0)
    } else {
        n.to_string()
    }
}

fn short_path_tail(path: &str, max_chars: usize) -> String {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return "-".to_string();
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= max_chars {
        trimmed.to_string()
    } else {
        let keep = max_chars.saturating_sub(3).max(1);
        let tail: String = chars[chars.len() - keep..].iter().collect();
        format!("...{tail}")
    }
}

fn build_status_snapshot(state: &AppState, auth_val: &Value) -> StatusSnapshot {
    let auth_status = auth_val
        .get("status")
        .and_then(Value::as_str)
        .unwrap_or("unknown")
        .to_string();
    let has_key = auth_val
        .get("hasKey")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let stale = auth_val
        .get("stale")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let auth_error = auth_val
        .get("error")
        .and_then(Value::as_str)
        .map(str::to_string);
    let checked_at = auth_val
        .get("checkedAt")
        .and_then(Value::as_str)
        .map(str::to_string);

    let acct = auth_val.get("account");
    let account_id = acct
        .and_then(|a| a.get("accountId").or_else(|| a.get("account_id")))
        .and_then(Value::as_str)
        .map(str::to_string);
    let plan = acct
        .and_then(|a| a.pointer("/subscription/plan"))
        .and_then(Value::as_str)
        .map(str::to_string);
    let sub_state = acct
        .and_then(|a| a.pointer("/subscription/state"))
        .and_then(Value::as_str)
        .map(str::to_string);
    let credits_available = acct
        .and_then(|a| a.pointer("/balance/available"))
        .and_then(Value::as_f64);
    let credits_reserved = acct
        .and_then(|a| a.pointer("/balance/reserved"))
        .and_then(Value::as_f64);
    let credits_unit = acct
        .and_then(|a| a.pointer("/balance/unit"))
        .and_then(Value::as_str)
        .unwrap_or("credits")
        .to_string();
    let usd_per_credit = acct
        .and_then(|a| a.pointer("/balance/usdPerCredit").or_else(|| a.pointer("/balance/usd_per_credit")))
        .and_then(Value::as_f64);
    let api_access = acct
        .and_then(|a| a.pointer("/access/apiAccess").or_else(|| a.pointer("/access/api_access")))
        .and_then(Value::as_bool);
    let can_start_request = acct
        .and_then(|a| a.pointer("/access/canStartRequest").or_else(|| a.pointer("/access/can_start_request")))
        .and_then(Value::as_bool);
    let access_reason = acct
        .and_then(|a| a.pointer("/access/reason"))
        .and_then(Value::as_str)
        .map(str::to_string);
    let requests_count = acct
        .and_then(|a| a.pointer("/usage/requests"))
        .and_then(Value::as_u64);
    let tokens_in = acct
        .and_then(|a| a.pointer("/usage/tokensIn").or_else(|| a.pointer("/usage/tokens_in")))
        .and_then(Value::as_u64);
    let tokens_out = acct
        .and_then(|a| a.pointer("/usage/tokensOut").or_else(|| a.pointer("/usage/tokens_out")))
        .and_then(Value::as_u64);
    let tokens_cached = acct
        .and_then(|a| a.pointer("/usage/tokensCached").or_else(|| a.pointer("/usage/tokens_cached")))
        .and_then(Value::as_u64);

    let mut user_turns = 0usize;
    let mut assistant_turns = 0usize;
    let mut tool_calls = 0usize;
    for entry in &state.entries {
        match entry {
            TranscriptEntry::User { .. } => user_turns += 1,
            TranscriptEntry::Assistant { .. } => assistant_turns += 1,
            TranscriptEntry::Tool { .. } => tool_calls += 1,
            TranscriptEntry::System { .. } => {}
        }
    }

    let db_path = state.home.join("memory").join("memory.sqlite");
    let memory_stats = if db_path.exists() {
        MemoryStore::open(&db_path)
            .ok()
            .and_then(|s| s.status().ok())
            .map(|st| (st.total as usize, st.global as usize, st.project as usize))
    } else {
        None
    };

    let session_id = state.session_id.clone().unwrap_or_else(|| "-".to_string());
    let session_title = state
        .session_title
        .clone()
        .unwrap_or_else(|| {
            if user_turns == 0 {
                "New session".to_string()
            } else {
                short_session_label(&session_id)
            }
        });

    StatusSnapshot {
        auth_status,
        has_key,
        account_id,
        plan,
        sub_state,
        credits_available,
        credits_reserved,
        credits_unit,
        usd_per_credit,
        api_access,
        can_start_request,
        access_reason,
        requests_count,
        tokens_in,
        tokens_out,
        tokens_cached,
        checked_at,
        stale,
        auth_error,
        session_id,
        session_title,
        cwd: state.cwd.to_string_lossy().into_owned(),
        agent_status: state.agent_status.clone(),
        user_turns,
        assistant_turns,
        tool_calls,
        model: state.model.clone(),
        effort: state.effort.clone(),
        permission: state.permission.clone(),
        home_dir: state.home.to_string_lossy().into_owned(),
        cli_version: env!("CARGO_PKG_VERSION").to_string(),
        memory_stats,
    }
}

async fn fetch_status_snapshot(state: &mut AppState) -> Result<StatusSnapshot, String> {
    let bridge = state
        .bridge
        .clone()
        .ok_or_else(|| "Agent runtime is not ready yet.".to_string())?;
    let mut auth_val = bridge.call("account/status", json!({})).await?;
    let needs_refresh = auth_val.get("status").and_then(Value::as_str) == Some("unverified")
        || (auth_val.get("hasKey").and_then(Value::as_bool) == Some(true)
            && auth_val.get("account").map(Value::is_null).unwrap_or(true));
    if needs_refresh {
        if let Ok(refreshed) = bridge.call("account/refresh", json!({})).await {
            auth_val = refreshed;
        }
    }
    if let Some(sid) = state.session_id.clone() {
        if let Ok(perms) = bridge
            .call("session/permissions", json!({ "sessionId": sid }))
            .await
        {
            if let Some(current) = perms.get("current").and_then(Value::as_str) {
                state.permission = current.to_string();
            }
        }
    }
    Ok(build_status_snapshot(state, &auth_val))
}

fn build_transcript_lines(state: &AppState, width: usize) -> Vec<Line<'static>> {
    let mut lines: Vec<Line<'static>> = Vec::new();
    let spinner = BRAILLE_SPINNER[state.spinner_tick % BRAILLE_SPINNER.len()];
    let wave = ACTIVITY_WAVE[(state.spinner_tick / 2) % ACTIVITY_WAVE.len()];

    for entry in &state.entries {
        match entry {
            TranscriptEntry::User { text } => {
                lines.push(Line::from(""));
                let prefix = Span::styled(
                    "▌ YOU  ",
                    Style::default()
                        .fg(ACCENT_BLUE)
                        .add_modifier(Modifier::BOLD),
                );
                let first_wrapped = wrap_spans(
                    vec![
                        prefix,
                        Span::styled(text.clone(), Style::default().fg(FG_PRIMARY)),
                    ],
                    width,
                );
                lines.extend(first_wrapped);
            }
            TranscriptEntry::Assistant {
                reasoning,
                text,
                streaming: _,
            } => {
                lines.push(Line::from(""));
                if !reasoning.is_empty() {
                    if state.show_reasoning {
                        lines.push(Line::from(Span::styled(
                            "  [reasoning - Ctrl+R to collapse]",
                            Style::default().fg(FG_DIM).add_modifier(Modifier::ITALIC),
                        )));
                        for l in reasoning.lines() {
                            lines.extend(wrap_spans(
                                vec![Span::styled(
                                    format!("  | {l}"),
                                    Style::default().fg(FG_DIM).add_modifier(Modifier::ITALIC),
                                )],
                                width,
                            ));
                        }
                    } else {
                        let chars = reasoning.chars().count();
                        lines.push(Line::from(Span::styled(
                            format!("  [reasoning: {chars} chars - Ctrl+R to expand]"),
                            Style::default().fg(FG_DIM),
                        )));
                    }
                }
                if !text.is_empty() {
                    lines.extend(render_markdown_lines(text, width));
                }
            }
            TranscriptEntry::Tool {
                name,
                args,
                output,
                status,
                ..
            } => {
                let (badge, badge_color) = match status {
                    ToolStatus::Running => (format!("{spinner} RUN "), ACCENT_BLUE),
                    ToolStatus::Success => ("  OK  ".to_string(), COLOR_OK),
                    ToolStatus::Error => ("  ERR ".to_string(), COLOR_ERR),
                };
                let compact_args: String = args
                    .replace(['\r', '\n'], " ")
                    .chars()
                    .take(80)
                    .collect();
                lines.extend(wrap_spans(
                    vec![
                        Span::styled("  [", Style::default().fg(BORDER_SUBTLE)),
                        Span::styled(badge, Style::default().fg(badge_color).add_modifier(Modifier::BOLD)),
                        Span::styled(format!("] {name} "), Style::default().fg(FG_PRIMARY)),
                        Span::styled(compact_args, Style::default().fg(FG_DIM)),
                    ],
                    width,
                ));
                if state.show_tool_output && !output.is_empty() {
                    let preview_lines: Vec<&str> = output.lines().take(12).collect();
                    for pl in preview_lines {
                        let st = style_diff_or_code_line(pl);
                        lines.extend(wrap_spans(
                            vec![
                                Span::styled("      ", Style::default()),
                                Span::styled(pl.to_string(), st),
                            ],
                            width,
                        ));
                    }
                    let total_lines = output.lines().count();
                    if total_lines > 12 {
                        lines.push(Line::from(Span::styled(
                            format!("      ... ({} more lines)", total_lines - 12),
                            Style::default().fg(FG_DIM),
                        )));
                    }
                }
            }
            TranscriptEntry::System { text, is_error } => {
                let color = if *is_error { COLOR_ERR } else { FG_MUTED };
                lines.extend(wrap_spans(
                    vec![Span::styled(format!("  * {text}"), Style::default().fg(color))],
                    width,
                ));
            }
        }
    }

    if state.agent_status == "BOOTING" || state.is_generating() {
        let elapsed = state.active_elapsed_secs();
        let label = if state.agent_status == "BOOTING" {
            "Starting GhostMetal runtime...".to_string()
        } else if state.agent_status == "TOOL" {
            let tool = state.active_tool_name.as_deref().unwrap_or("tool");
            format!("Running {tool}...")
        } else {
            let phase = match state.entries.last() {
                Some(TranscriptEntry::Assistant {
                    streaming: true,
                    text,
                    reasoning,
                }) => {
                    if !text.is_empty() {
                        "Generating response"
                    } else if !reasoning.is_empty() {
                        "Reasoning"
                    } else {
                        state.stream_phase
                    }
                }
                _ => state.stream_phase,
            };
            format!("{phase}...")
        };
        let mut spans = vec![
            Span::styled(
                format!("  {spinner} {wave}  "),
                Style::default()
                    .fg(ACCENT_BLUE)
                    .add_modifier(Modifier::BOLD),
            ),
            Span::styled(
                label,
                Style::default()
                    .fg(FG_PRIMARY)
                    .add_modifier(Modifier::BOLD),
            ),
            Span::styled(format!("  {elapsed:.1}s"), Style::default().fg(FG_MUTED)),
        ];
        if state.stream_chars > 0 && state.agent_status != "BOOTING" {
            spans.push(Span::styled(
                format!("  ·  {} chars", state.stream_chars),
                Style::default().fg(FG_DIM),
            ));
        }
        lines.push(Line::from(""));
        lines.push(Line::from(spans));
    }

    if lines.is_empty() {
        lines.push(Line::from(Span::styled(
            "  GhostMetal CLI ready.",
            Style::default().fg(FG_MUTED),
        )));
    }
    lines
}

fn draw_ui(f: &mut ratatui::Frame<'_>, state: &mut AppState) {
    let area = f.area();
    f.render_widget(Block::default().style(Style::default().bg(BG_BASE)), area);

    let input_lines = state.input.lines().count().clamp(1, 5) as u16;
    let composer_height = input_lines + 2;

    let chunks = Layout::default()
        .direction(Direction::Vertical)
        .constraints([
            Constraint::Length(3),
            Constraint::Min(4),
            Constraint::Length(composer_height),
            Constraint::Length(1),
        ])
        .split(area);

    // 1. Header bar
    let spinner = BRAILLE_SPINNER[state.spinner_tick % BRAILLE_SPINNER.len()];
    let is_active = matches!(state.agent_status.as_str(), "BOOTING" | "THINKING" | "TOOL");
    let status_color = match state.agent_status.as_str() {
        "IDLE" => COLOR_OK,
        "BOOTING" | "THINKING" | "TOOL" => ACCENT_BLUE,
        "APPROVAL" | "QUESTION" => COLOR_WARN,
        "ERROR" | "DISCONNECTED" => COLOR_ERR,
        _ => FG_MUTED,
    };
    let status_label = if is_active {
        format!("{spinner} {} {:.1}s", state.agent_status, state.active_elapsed_secs())
    } else {
        state.agent_status.clone()
    };
    let cwd_str = state.cwd.to_string_lossy();
    let header = Paragraph::new(Line::from(vec![
        Span::styled(
            " GHOSTMETAL ",
            Style::default()
                .bg(ACCENT_BLUE)
                .fg(BG_BASE)
                .add_modifier(Modifier::BOLD),
        ),
        Span::styled("  ", Style::default()),
        Span::styled(&state.model, Style::default().fg(FG_PRIMARY).add_modifier(Modifier::BOLD)),
        Span::styled(format!(" ({})  |  ", state.effort), Style::default().fg(FG_MUTED)),
        Span::styled(format!("perm:{}  |  ", state.permission), Style::default().fg(FG_MUTED)),
        Span::styled(status_label, Style::default().fg(status_color).add_modifier(Modifier::BOLD)),
        Span::styled(format!("  |  {cwd_str}"), Style::default().fg(FG_DIM)),
    ]))
    .block(
        Block::default()
            .borders(Borders::ALL)
            .border_style(Style::default().fg(BORDER_DEFAULT))
            .style(Style::default().bg(BG_PANEL)),
    );
    f.render_widget(header, chunks[0]);

    // 2. Transcript viewport
    let inner_w = chunks[1].width.saturating_sub(2).max(10) as usize;
    let lines = build_transcript_lines(state, inner_w);
    let view_h = chunks[1].height.saturating_sub(2) as usize;
    let max_scroll = lines.len().saturating_sub(view_h) as u16;
    if state.auto_scroll {
        state.scroll_offset = max_scroll;
    } else if state.scroll_offset >= max_scroll {
        state.scroll_offset = max_scroll;
        state.auto_scroll = true;
    }

    let transcript = Paragraph::new(lines)
        .scroll((state.scroll_offset, 0))
        .block(
            Block::default()
                .borders(Borders::ALL)
                .border_style(Style::default().fg(BORDER_DEFAULT))
                .style(Style::default().bg(BG_BASE)),
        );
    f.render_widget(transcript, chunks[1]);

    // 3. Composer box
    let composer_title = if state.is_generating() {
        " Prompt · Esc/Ctrl+C to stop "
    } else {
        " Prompt "
    };
    let composer = Paragraph::new(state.input.as_str())
        .wrap(Wrap { trim: false })
        .style(Style::default().fg(FG_PRIMARY).bg(BG_PANEL))
        .block(
            Block::default()
                .title(Span::styled(composer_title, Style::default().fg(FG_MUTED)))
                .borders(Borders::ALL)
                .border_style(Style::default().fg(ACCENT_BLUE))
                .style(Style::default().bg(BG_PANEL)),
        );
    f.render_widget(composer, chunks[2]);

    // Place cursor inside composer when no modal open
    if state.modal.is_none() {
        let before: String = state.input.chars().take(state.cursor_char).collect();
        let line_idx = before.matches('\n').count() as u16;
        let last_nl = before.rfind('\n').map(|i| i + 1).unwrap_or(0);
        let col_idx = before[last_nl..].chars().count() as u16;
        let cx = (chunks[2].x + 1 + col_idx).min(chunks[2].right().saturating_sub(2));
        let cy = (chunks[2].y + 1 + line_idx).min(chunks[2].bottom().saturating_sub(2));
        f.set_cursor_position((cx, cy));
    }

    // 4. Footer hints
    let footer = Paragraph::new(Line::from(vec![
        Span::styled(
            " Enter: send | Alt+Enter: newline | / cmds | @ files | Ctrl+R: reasoning | Ctrl+O: tool output | PgUp/Dn: scroll | Ctrl+C: stop/exit",
            Style::default().fg(FG_DIM),
        ),
    ]))
    .style(Style::default().bg(BG_BASE));
    f.render_widget(footer, chunks[3]);

    // 5. Autocomplete popup above composer
    draw_popup(f, state, chunks[2]);

    // 6. Active modal overlay
    if let Some(ref modal) = state.modal {
        draw_modal(f, modal, area);
    }
}

fn draw_popup(f: &mut ratatui::Frame<'_>, state: &AppState, composer_area: Rect) {
    let (title, items, selected): (&str, Vec<ListItem<'static>>, usize) = match &state.popup {
        PopupMode::None => return,
        PopupMode::Slash { matches, selected } => (
            " Commands ",
            matches
                .iter()
                .enumerate()
                .map(|(i, (cmd, desc))| {
                    let st = if i == *selected {
                        Style::default().fg(BG_BASE).bg(ACCENT_BLUE).add_modifier(Modifier::BOLD)
                    } else {
                        Style::default().fg(FG_PRIMARY)
                    };
                    ListItem::new(Line::from(vec![
                        Span::styled(format!(" {cmd:<14} "), st),
                        Span::styled(*desc, Style::default().fg(if i == *selected { BG_BASE } else { FG_MUTED }).bg(if i == *selected { ACCENT_BLUE } else { BG_MODAL })),
                    ]))
                })
                .collect(),
            *selected,
        ),
        PopupMode::FileAt { matches, selected, .. } => (
            " Workspace Files ",
            matches
                .iter()
                .enumerate()
                .map(|(i, path)| {
                    let st = if i == *selected {
                        Style::default().fg(BG_BASE).bg(ACCENT_BLUE).add_modifier(Modifier::BOLD)
                    } else {
                        Style::default().fg(FG_BODY)
                    };
                    ListItem::new(Line::from(Span::styled(format!(" {path} "), st)))
                })
                .collect(),
            *selected,
        ),
    };

    if items.is_empty() {
        return;
    }
    let h = (items.len() as u16 + 2).min(12);
    let w = composer_area.width.min(72);
    let y = composer_area.y.saturating_sub(h);
    let rect = Rect::new(composer_area.x, y, w, h);
    f.render_widget(Clear, rect);
    let list = List::new(items).block(
        Block::default()
            .title(Span::styled(
                format!("{title}(item {selected}) "),
                Style::default().fg(ACCENT_BLUE),
            ))
            .borders(Borders::ALL)
            .border_style(Style::default().fg(BORDER_SUBTLE))
            .style(Style::default().bg(BG_MODAL)),
    );
    f.render_widget(list, rect);
}

fn centered_rect(percent_x: u16, height: u16, area: Rect) -> Rect {
    let w = ((area.width as u32 * percent_x as u32) / 100)
        .max(40)
        .min(area.width as u32) as u16;
    let h = height.min(area.height.saturating_sub(2)).max(5);
    let x = area.x + (area.width.saturating_sub(w)) / 2;
    let y = area.y + (area.height.saturating_sub(h)) / 2;
    Rect::new(x, y, w, h)
}

fn draw_modal(f: &mut ratatui::Frame<'_>, modal: &ActiveModal, area: Rect) {
    match modal {
        ActiveModal::Approval {
            tool_name, reason, ..
        } => {
            let rect = centered_rect(65, 9, area);
            f.render_widget(Clear, rect);
            let lines = vec![
                Line::from(Span::styled(
                    format!(" Tool requested approval: {tool_name}"),
                    Style::default().fg(COLOR_WARN).add_modifier(Modifier::BOLD),
                )),
                Line::from(""),
                Line::from(Span::styled(
                    format!(" Reason: {}", reason.as_deref().unwrap_or("Execution requires confirmation.")),
                    Style::default().fg(FG_BODY),
                )),
                Line::from(""),
                Line::from(Span::styled(
                    " [Y / Enter] Allow once    [N] Reject    [Esc] Cancel",
                    Style::default().fg(ACCENT_BLUE).add_modifier(Modifier::BOLD),
                )),
            ];
            let p = Paragraph::new(lines).wrap(Wrap { trim: false }).block(
                Block::default()
                    .title(" Approval Required ")
                    .borders(Borders::ALL)
                    .border_style(Style::default().fg(COLOR_WARN))
                    .style(Style::default().bg(BG_MODAL)),
            );
            f.render_widget(p, rect);
        }
        ActiveModal::Question {
            questions,
            q_idx,
            opt_idx,
            custom_input,
            typing_custom,
            ..
        } => {
            let q = &questions[*q_idx];
            let rect = centered_rect(70, (q.options.len() as u16 + 8).min(18), area);
            f.render_widget(Clear, rect);
            let mut lines = vec![
                Line::from(Span::styled(
                    format!(" Question {}/{}: {}", q_idx + 1, questions.len(), q.prompt),
                    Style::default().fg(FG_PRIMARY).add_modifier(Modifier::BOLD),
                )),
                Line::from(""),
            ];
            for (i, opt) in q.options.iter().enumerate() {
                let st = if !*typing_custom && i == *opt_idx {
                    Style::default().fg(BG_BASE).bg(ACCENT_BLUE).add_modifier(Modifier::BOLD)
                } else {
                    Style::default().fg(FG_BODY)
                };
                lines.push(Line::from(Span::styled(format!("  > {opt} "), st)));
            }
            let custom_st = if *typing_custom || *opt_idx == q.options.len() {
                Style::default().fg(ACCENT_BLUE).add_modifier(Modifier::BOLD)
            } else {
                Style::default().fg(FG_MUTED)
            };
            lines.push(Line::from(Span::styled(
                if *typing_custom {
                    format!("  [Custom] {custom_input}_")
                } else {
                    "  > Enter custom answer...".to_string()
                },
                custom_st,
            )));
            let p = Paragraph::new(lines).wrap(Wrap { trim: false }).block(
                Block::default()
                    .title(" Agent Question (Esc to dismiss) ")
                    .borders(Borders::ALL)
                    .border_style(Style::default().fg(ACCENT_BLUE))
                    .style(Style::default().bg(BG_MODAL)),
            );
            f.render_widget(p, rect);
        }
        ActiveModal::ModelPicker {
            items,
            selected,
            effort_idx,
        } => {
            let rect = centered_rect(72, (items.len() as u16 + 5).clamp(8, 20), area);
            f.render_widget(Clear, rect);
            let rows: Vec<ListItem<'static>> = items
                .iter()
                .enumerate()
                .map(|(i, m)| {
                    let cur_eff = m.efforts.get(*effort_idx).map(String::as_str).unwrap_or("default");
                    let st = if i == *selected {
                        Style::default().fg(BG_BASE).bg(ACCENT_BLUE).add_modifier(Modifier::BOLD)
                    } else {
                        Style::default().fg(FG_BODY)
                    };
                    let txt = if i == *selected {
                        format!(" {}/{} [effort: {}] ", m.provider, m.name, cur_eff)
                    } else {
                        format!(" {}/{} ", m.provider, m.name)
                    };
                    ListItem::new(Line::from(Span::styled(txt, st)))
                })
                .collect();
            let list = List::new(rows).block(
                Block::default()
                    .title(" Select Model (Up/Down model, Left/Right effort, Enter confirm) ")
                    .borders(Borders::ALL)
                    .border_style(Style::default().fg(ACCENT_BLUE))
                    .style(Style::default().bg(BG_MODAL)),
            );
            f.render_widget(list, rect);
        }
        ActiveModal::SessionPicker { items, selected } => {
            let rect = centered_rect(78, (items.len() as u16 + 4).clamp(8, 20), area);
            f.render_widget(Clear, rect);
            let now_ms = now_epoch_ms();
            let rows: Vec<ListItem<'static>> = items
                .iter()
                .enumerate()
                .map(|(i, s)| {
                    let st = if i == *selected {
                        Style::default().fg(BG_BASE).bg(ACCENT_BLUE).add_modifier(Modifier::BOLD)
                    } else {
                        Style::default().fg(FG_BODY)
                    };
                    let age = s
                        .updated_at
                        .map(|ts| format_relative_age(ts, now_ms))
                        .unwrap_or_else(|| "-".to_string());
                    let short_id = short_session_id(&s.id);
                    let cwd_short = short_path_tail(&s.cwd, 28);
                    ListItem::new(Line::from(Span::styled(
                        format!(" {}  ·  {age}  ·  {short_id}  ({cwd_short}) ", s.title),
                        st,
                    )))
                })
                .collect();
            let list = List::new(rows).block(
                Block::default()
                    .title(" Resume Session (Enter to load, Esc to close) ")
                    .borders(Borders::ALL)
                    .border_style(Style::default().fg(ACCENT_BLUE))
                    .style(Style::default().bg(BG_MODAL)),
            );
            f.render_widget(list, rect);
        }
        ActiveModal::PermissionPicker {
            options,
            current,
            selected,
        } => {
            let rect = centered_rect(76, (options.len() as u16 * 2 + 5).clamp(9, 20), area);
            f.render_widget(Clear, rect);
            let mut rows: Vec<ListItem<'static>> = Vec::new();
            for (i, opt) in options.iter().enumerate() {
                let marker = if opt.name == *current { "*" } else { " " };
                let meta = if !opt.sandbox.is_empty() && !opt.approval.is_empty() {
                    format!(" ({}, {})", opt.sandbox, opt.approval)
                } else {
                    String::new()
                };
                let head_st = if i == *selected {
                    Style::default()
                        .fg(BG_BASE)
                        .bg(ACCENT_BLUE)
                        .add_modifier(Modifier::BOLD)
                } else if opt.name == *current {
                    Style::default().fg(FG_PRIMARY).add_modifier(Modifier::BOLD)
                } else {
                    Style::default().fg(FG_BODY)
                };
                let mut item_lines = vec![Line::from(Span::styled(
                    format!(" {marker} {}{meta} ", opt.label),
                    head_st,
                ))];
                if !opt.description.is_empty() {
                    item_lines.push(Line::from(Span::styled(
                        format!("     {}", opt.description),
                        Style::default().fg(FG_MUTED),
                    )));
                }
                rows.push(ListItem::new(item_lines));
            }
            let list = List::new(rows).block(
                Block::default()
                    .title(" Permission Preset (Up/Down select, Enter apply, Esc close) ")
                    .borders(Borders::ALL)
                    .border_style(Style::default().fg(ACCENT_BLUE))
                    .style(Style::default().bg(BG_MODAL)),
            );
            f.render_widget(list, rect);
        }
        ActiveModal::PlanPicker {
            selected,
            typing_msg,
            message,
        } => {
            if *typing_msg {
                let rect = centered_rect(72, 8, area);
                f.render_widget(Clear, rect);
                let lines = vec![
                    Line::from(Span::styled(
                        " Instructions for plan mode:",
                        Style::default().fg(FG_PRIMARY).add_modifier(Modifier::BOLD),
                    )),
                    Line::from(""),
                    Line::from(Span::styled(
                        format!(" > {message}_"),
                        Style::default().fg(ACCENT_BLUE),
                    )),
                    Line::from(""),
                    Line::from(Span::styled(
                        " [Enter] Start    [Esc] Back",
                        Style::default().fg(FG_MUTED),
                    )),
                ];
                let p = Paragraph::new(lines).wrap(Wrap { trim: false }).block(
                    Block::default()
                        .title(" Plan Mode Instructions ")
                        .borders(Borders::ALL)
                        .border_style(Style::default().fg(ACCENT_BLUE))
                        .style(Style::default().bg(BG_MODAL)),
                );
                f.render_widget(p, rect);
            } else {
                let rect = centered_rect(64, (PLAN_MODAL_ITEMS.len() as u16 + 4).max(7), area);
                f.render_widget(Clear, rect);
                let rows: Vec<ListItem<'static>> = PLAN_MODAL_ITEMS
                    .iter()
                    .enumerate()
                    .map(|(i, label)| {
                        let st = if i == *selected {
                            Style::default()
                                .fg(BG_BASE)
                                .bg(ACCENT_BLUE)
                                .add_modifier(Modifier::BOLD)
                        } else {
                            Style::default().fg(FG_BODY)
                        };
                        ListItem::new(Line::from(Span::styled(format!("  {label} "), st)))
                    })
                    .collect();
                let list = List::new(rows).block(
                    Block::default()
                        .title(" Plan Mode (Enter select, Esc close) ")
                        .borders(Borders::ALL)
                        .border_style(Style::default().fg(ACCENT_BLUE))
                        .style(Style::default().bg(BG_MODAL)),
                );
                f.render_widget(list, rect);
            }
        }
        ActiveModal::CompactConfirm => {
            let rect = centered_rect(62, 8, area);
            f.render_widget(Clear, rect);
            let lines = vec![
                Line::from(Span::styled(
                    " Compact conversation history for this session?",
                    Style::default().fg(FG_PRIMARY).add_modifier(Modifier::BOLD),
                )),
                Line::from(""),
                Line::from(Span::styled(
                    " [Enter / Y] Compact    [Esc / N] Cancel",
                    Style::default().fg(ACCENT_BLUE).add_modifier(Modifier::BOLD),
                )),
            ];
            let p = Paragraph::new(lines).wrap(Wrap { trim: false }).block(
                Block::default()
                    .title(" Compact Session ")
                    .borders(Borders::ALL)
                    .border_style(Style::default().fg(ACCENT_BLUE))
                    .style(Style::default().bg(BG_MODAL)),
            );
            f.render_widget(p, rect);
        }
        ActiveModal::GoalModal {
            selected,
            input_mode,
            input_text,
        } => {
            if let Some(kind) = input_mode {
                let title = match kind {
                    GoalInputKind::Create => " New Goal Objective ",
                    GoalInputKind::Edit => " Edit Goal Objective ",
                };
                let rect = centered_rect(72, 8, area);
                f.render_widget(Clear, rect);
                let lines = vec![
                    Line::from(Span::styled(
                        " Objective:",
                        Style::default().fg(FG_PRIMARY).add_modifier(Modifier::BOLD),
                    )),
                    Line::from(""),
                    Line::from(Span::styled(
                        format!(" > {input_text}_"),
                        Style::default().fg(ACCENT_BLUE),
                    )),
                    Line::from(""),
                    Line::from(Span::styled(
                        " [Enter] Submit    [Esc] Back",
                        Style::default().fg(FG_MUTED),
                    )),
                ];
                let p = Paragraph::new(lines).wrap(Wrap { trim: false }).block(
                    Block::default()
                        .title(title)
                        .borders(Borders::ALL)
                        .border_style(Style::default().fg(ACCENT_BLUE))
                        .style(Style::default().bg(BG_MODAL)),
                );
                f.render_widget(p, rect);
            } else {
                let rect = centered_rect(64, (GOAL_MODAL_ITEMS.len() as u16 + 4).max(10), area);
                f.render_widget(Clear, rect);
                let rows: Vec<ListItem<'static>> = GOAL_MODAL_ITEMS
                    .iter()
                    .enumerate()
                    .map(|(i, label)| {
                        let st = if i == *selected {
                            Style::default()
                                .fg(BG_BASE)
                                .bg(ACCENT_BLUE)
                                .add_modifier(Modifier::BOLD)
                        } else {
                            Style::default().fg(FG_BODY)
                        };
                        ListItem::new(Line::from(Span::styled(format!("  {label} "), st)))
                    })
                    .collect();
                let list = List::new(rows).block(
                    Block::default()
                        .title(" Goal Controls (Enter select, Esc close) ")
                        .borders(Borders::ALL)
                        .border_style(Style::default().fg(ACCENT_BLUE))
                        .style(Style::default().bg(BG_MODAL)),
                );
                f.render_widget(list, rect);
            }
        }
        ActiveModal::Status(snap) => {
            let rect = centered_rect(78, 23, area);
            f.render_widget(Clear, rect);

            let (badge_text, badge_color) = match snap.auth_status.as_str() {
                "ready" => {
                    if snap.stale {
                        ("● Authenticated (stale)", COLOR_WARN)
                    } else {
                        ("● Authenticated", COLOR_OK)
                    }
                }
                "signed-out" => ("○ Signed out", FG_MUTED),
                "invalid-key" => ("× Invalid key", COLOR_ERR),
                "unverified" => ("○ Unverified", COLOR_WARN),
                "booting" => ("● Booting", ACCENT_BLUE),
                "unavailable" => ("× Service unavailable", COLOR_ERR),
                _ => ("○ Unknown", FG_MUTED),
            };

            let kv = |label: &'static str, value: String, value_color| {
                Line::from(vec![
                    Span::styled(format!("   {label:<12}"), Style::default().fg(FG_MUTED)),
                    Span::styled(value, Style::default().fg(value_color)),
                ])
            };

            let mut lines = vec![
                Line::from(Span::styled(
                    " Account",
                    Style::default()
                        .fg(ACCENT_BLUE)
                        .add_modifier(Modifier::BOLD),
                )),
                kv("State", badge_text.to_string(), badge_color),
            ];
            if let Some(ref acct_id) = snap.account_id {
                lines.push(kv("Account ID", acct_id.clone(), FG_PRIMARY));
            } else if snap.auth_status == "signed-out" {
                lines.push(kv("Action", "Run `gm login` in your terminal shell".to_string(), FG_BODY));
            } else if snap.has_key && snap.auth_status == "unverified" {
                lines.push(kv("Key", "Stored in OS keyring (press R to refresh)".to_string(), FG_BODY));
            }
            if let Some(ref plan) = snap.plan {
                let plan_val = match snap.sub_state.as_deref() {
                    Some(st) if !st.is_empty() => format!("{plan} ({st})"),
                    _ => plan.clone(),
                };
                lines.push(kv("Plan", plan_val, FG_PRIMARY));
            }
            if let Some(avail) = snap.credits_available {
                let mut bal = format!("{avail:.4} {}", snap.credits_unit);
                if let Some(rate) = snap.usd_per_credit {
                    bal.push_str(&format!(" (~${:.2})", avail * rate));
                }
                if let Some(res) = snap.credits_reserved {
                    if res > 0.0 {
                        bal.push_str(&format!("  ·  reserved {res:.4}"));
                    }
                }
                lines.push(kv("Balance", bal, FG_PRIMARY));
            }
            if snap.requests_count.is_some() || snap.tokens_in.is_some() || snap.tokens_out.is_some() {
                let req = snap
                    .requests_count
                    .map(format_compact_count)
                    .unwrap_or_else(|| "-".to_string());
                let t_in = snap
                    .tokens_in
                    .map(format_compact_count)
                    .unwrap_or_else(|| "0".to_string());
                let t_out = snap
                    .tokens_out
                    .map(format_compact_count)
                    .unwrap_or_else(|| "0".to_string());
                let t_cached = snap
                    .tokens_cached
                    .map(|c| format!(", {} cached", format_compact_count(c)))
                    .unwrap_or_default();
                lines.push(kv(
                    "Usage",
                    format!("{req} req  ·  {t_in} in / {t_out} out{t_cached}"),
                    FG_BODY,
                ));
            }
            if let Some(api_ok) = snap.api_access {
                let (text, color) = if api_ok && snap.can_start_request != Some(false) {
                    ("API enabled".to_string(), COLOR_OK)
                } else {
                    let reason = snap.access_reason.as_deref().unwrap_or("restricted");
                    (format!("Blocked ({reason})"), COLOR_ERR)
                };
                lines.push(kv("Access", text, color));
            }
            if let Some(ref err) = snap.auth_error {
                lines.push(kv("Error", err.clone(), COLOR_ERR));
            }
            if let Some(ref checked) = snap.checked_at {
                lines.push(kv("Checked", checked.clone(), FG_DIM));
            }

            lines.push(Line::from(""));
            lines.push(Line::from(Span::styled(
                " Session",
                Style::default()
                    .fg(ACCENT_BLUE)
                    .add_modifier(Modifier::BOLD),
            )));
            lines.push(kv("Title", short_path_tail(&snap.session_title, 54), FG_PRIMARY));
            lines.push(kv("Session ID", snap.session_id.clone(), FG_BODY));
            lines.push(kv("Workspace", short_path_tail(&snap.cwd, 54), FG_BODY));
            lines.push(kv(
                "Activity",
                format!(
                    "{} prompts · {} replies · {} tools · {}",
                    snap.user_turns, snap.assistant_turns, snap.tool_calls, snap.agent_status
                ),
                FG_BODY,
            ));

            lines.push(Line::from(""));
            lines.push(Line::from(Span::styled(
                " Model & Policy",
                Style::default()
                    .fg(ACCENT_BLUE)
                    .add_modifier(Modifier::BOLD),
            )));
            lines.push(kv("Model", format!("{} ({})", snap.model, snap.effort), FG_PRIMARY));
            lines.push(kv("Permission", snap.permission.clone(), FG_BODY));

            lines.push(Line::from(""));
            lines.push(Line::from(Span::styled(
                " Runtime",
                Style::default()
                    .fg(ACCENT_BLUE)
                    .add_modifier(Modifier::BOLD),
            )));
            lines.push(kv("CLI", format!("gm v{}", snap.cli_version), FG_BODY));
            lines.push(kv("Home", short_path_tail(&snap.home_dir, 54), FG_DIM));
            let mem_text = match snap.memory_stats {
                Some((total, global, project)) => {
                    format!("{total} ({global} global, {project} project)")
                }
                None => "none".to_string(),
            };
            lines.push(kv("Memory", mem_text, FG_BODY));
            lines.push(Line::from(""));
            lines.push(Line::from(Span::styled(
                " [R] Refresh    [Esc / Enter / Q] Close",
                Style::default().fg(FG_MUTED),
            )));

            let p = Paragraph::new(lines).wrap(Wrap { trim: false }).block(
                Block::default()
                    .title(" GhostMetal Status ")
                    .borders(Borders::ALL)
                    .border_style(Style::default().fg(ACCENT_BLUE))
                    .style(Style::default().bg(BG_MODAL)),
            );
            f.render_widget(p, rect);
        }
        ActiveModal::Help => {
            let rect = centered_rect(72, 18, area);
            f.render_widget(Clear, rect);
            let lines = vec![
                Line::from(Span::styled(" Keybindings", Style::default().fg(ACCENT_BLUE).add_modifier(Modifier::BOLD))),
                Line::from(Span::styled("   Enter / Alt+Enter  Send prompt / insert newline", Style::default().fg(FG_BODY))),
                Line::from(Span::styled("   Ctrl+R / Ctrl+O    Toggle reasoning / tool output", Style::default().fg(FG_BODY))),
                Line::from(Span::styled("   Ctrl+C             Cancel running turn or exit when idle", Style::default().fg(FG_BODY))),
                Line::from(Span::styled("   PgUp / PgDn / End  Scroll history / jump to bottom", Style::default().fg(FG_BODY))),
                Line::from(""),
                Line::from(Span::styled(" Slash Commands (open interactive modals)", Style::default().fg(ACCENT_BLUE).add_modifier(Modifier::BOLD))),
                Line::from(Span::styled("   /model  /sessions  /permission  /plan  /compact  /goal", Style::default().fg(FG_BODY))),
                Line::from(Span::styled("   /new  /status  /login  /logout  /clear  /help  /exit", Style::default().fg(FG_BODY))),
                Line::from(""),
                Line::from(Span::styled(" Press Enter or Esc to close", Style::default().fg(FG_MUTED))),
            ];
            let p = Paragraph::new(lines).block(
                Block::default()
                    .title(" GhostMetal CLI Help ")
                    .borders(Borders::ALL)
                    .border_style(Style::default().fg(ACCENT_BLUE))
                    .style(Style::default().bg(BG_MODAL)),
            );
            f.render_widget(p, rect);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_state() -> AppState {
        use clap::Parser;
        let args = CliArgs::parse_from(["gm"]);
        AppState::new(PathBuf::from("."), PathBuf::from("."), &args)
    }

    fn key(code: KeyCode) -> KeyEvent {
        KeyEvent::new(code, KeyModifiers::NONE)
    }

    #[tokio::test]
    async fn permission_picker_navigates_and_cancels() {
        let mut state = test_state();
        state.modal = Some(ActiveModal::PermissionPicker {
            options: vec![
                PermissionOption {
                    name: "workspace-write".into(),
                    label: "workspace-write".into(),
                    description: "Workspace only".into(),
                    sandbox: "workspace-write".into(),
                    approval: "ask".into(),
                },
                PermissionOption {
                    name: "danger-full-access".into(),
                    label: "danger-full-access".into(),
                    description: "Unrestricted".into(),
                    sandbox: "danger-full-access".into(),
                    approval: "never".into(),
                },
            ],
            current: "workspace-write".into(),
            selected: 0,
        });

        handle_modal_key(&mut state, key(KeyCode::Down)).await;
        match state.modal.as_ref() {
            Some(ActiveModal::PermissionPicker { selected, .. }) => assert_eq!(*selected, 1),
            other => panic!("unexpected modal: {other:?}"),
        }

        // Unrelated key must keep modal open.
        handle_modal_key(&mut state, key(KeyCode::Char('x'))).await;
        assert!(matches!(state.modal, Some(ActiveModal::PermissionPicker { .. })));

        handle_modal_key(&mut state, key(KeyCode::Esc)).await;
        assert!(state.modal.is_none());
    }

    #[tokio::test]
    async fn plan_picker_switches_to_message_input_and_back() {
        let mut state = test_state();
        submit_input(&mut state, "/plan".to_string()).await;
        assert!(matches!(state.modal, Some(ActiveModal::PlanPicker { selected: 0, typing_msg: false, .. })));

        handle_modal_key(&mut state, key(KeyCode::Down)).await;
        handle_modal_key(&mut state, key(KeyCode::Enter)).await;
        assert!(matches!(state.modal, Some(ActiveModal::PlanPicker { selected: 1, typing_msg: true, .. })));

        handle_modal_key(&mut state, key(KeyCode::Char('h'))).await;
        handle_modal_key(&mut state, key(KeyCode::Char('i'))).await;
        match state.modal.as_ref() {
            Some(ActiveModal::PlanPicker { message, .. }) => assert_eq!(message, "hi"),
            other => panic!("unexpected modal: {other:?}"),
        }

        handle_modal_key(&mut state, key(KeyCode::Backspace)).await;
        match state.modal.as_ref() {
            Some(ActiveModal::PlanPicker { message, .. }) => assert_eq!(message, "h"),
            other => panic!("unexpected modal: {other:?}"),
        }

        handle_modal_key(&mut state, key(KeyCode::Esc)).await;
        assert!(matches!(state.modal, Some(ActiveModal::PlanPicker { typing_msg: false, .. })));

        handle_modal_key(&mut state, key(KeyCode::Esc)).await;
        assert!(state.modal.is_none());
    }

    #[tokio::test]
    async fn compact_confirm_opens_and_cancels() {
        let mut state = test_state();
        submit_input(&mut state, "/compact".to_string()).await;
        assert!(matches!(state.modal, Some(ActiveModal::CompactConfirm)));

        handle_modal_key(&mut state, key(KeyCode::Char('z'))).await;
        assert!(matches!(state.modal, Some(ActiveModal::CompactConfirm)));

        handle_modal_key(&mut state, key(KeyCode::Char('n'))).await;
        assert!(state.modal.is_none());

        submit_input(&mut state, "/compact".to_string()).await;
        handle_modal_key(&mut state, key(KeyCode::Esc)).await;
        assert!(state.modal.is_none());
    }

    #[tokio::test]
    async fn goal_modal_supports_create_and_edit_input_modes() {
        let mut state = test_state();
        submit_input(&mut state, "/goal".to_string()).await;
        assert!(matches!(state.modal, Some(ActiveModal::GoalModal { selected: 0, input_mode: None, .. })));

        handle_modal_key(&mut state, key(KeyCode::Down)).await;
        handle_modal_key(&mut state, key(KeyCode::Enter)).await;
        assert!(matches!(
            state.modal,
            Some(ActiveModal::GoalModal { input_mode: Some(GoalInputKind::Create), .. })
        ));
        handle_modal_key(&mut state, key(KeyCode::Char('g'))).await;
        handle_modal_key(&mut state, key(KeyCode::Esc)).await;
        assert!(matches!(state.modal, Some(ActiveModal::GoalModal { input_mode: None, .. })));

        handle_modal_key(&mut state, key(KeyCode::Down)).await;
        handle_modal_key(&mut state, key(KeyCode::Enter)).await;
        assert!(matches!(
            state.modal,
            Some(ActiveModal::GoalModal { input_mode: Some(GoalInputKind::Edit), .. })
        ));
        handle_modal_key(&mut state, key(KeyCode::Char('e'))).await;
        match state.modal.as_ref() {
            Some(ActiveModal::GoalModal { input_text, .. }) => assert_eq!(input_text, "e"),
            other => panic!("unexpected modal: {other:?}"),
        }
        handle_modal_key(&mut state, key(KeyCode::Esc)).await;
        handle_modal_key(&mut state, key(KeyCode::Esc)).await;
        assert!(state.modal.is_none());
    }

    #[test]
    fn extract_command_summary_handles_nested_shapes() {
        let nested = json!({
            "kind": "command",
            "execution": { "result": { "kind": "success", "text": "Compacted 12 messages." } }
        });
        assert_eq!(
            extract_command_summary(&nested, "/compact"),
            ("Compacted 12 messages.".to_string(), false)
        );

        let err_shape = json!({
            "execution": { "result": { "kind": "error", "message": "No active goal." } }
        });
        assert_eq!(
            extract_command_summary(&err_shape, "/goal"),
            ("No active goal.".to_string(), true)
        );

        let status_only = json!({
            "execution": { "status": "ok" }
        });
        assert_eq!(
            extract_command_summary(&status_only, "/plan"),
            ("/plan: ok".to_string(), false)
        );

        let fallback = json!({});
        assert_eq!(
            extract_command_summary(&fallback, "/compact"),
            ("Executed /compact.".to_string(), false)
        );
    }

    #[test]
    fn extract_session_title_reads_top_level_and_projection_title() {
        let top = json!({ "sessionId": "abc12345-6789", "title": "  Fix   login bug \n" });
        assert_eq!(extract_session_title_from_value(&top), "Fix login bug");

        let proj = json!({
            "sessionId": "def12345-6789",
            "projections": { "values": { "title": "Refactor TUI spinner" } }
        });
        assert_eq!(extract_session_title_from_value(&proj), "Refactor TUI spinner");

        let blank = json!({ "sessionId": "ghi12345-6789", "blank": true });
        assert_eq!(extract_session_title_from_value(&blank), "New session");

        let fallback = json!({ "sessionId": "jkl12345-6789", "blank": false });
        assert_eq!(extract_session_title_from_value(&fallback), "Session jkl12345");
    }

    #[test]
    fn activity_animation_renders_immediately_when_thinking_and_advances_frames() {
        let mut state = test_state();
        state.entries.clear();
        state.begin_turn("Thinking");

        let lines_f0 = build_transcript_lines(&state, 80);
        let text_f0: String = lines_f0
            .iter()
            .map(|l| l.spans.iter().map(|s| s.content.as_ref()).collect::<String>())
            .collect::<Vec<_>>()
            .join("\n");
        assert!(text_f0.contains(BRAILLE_SPINNER[0]));
        assert!(text_f0.contains("Thinking..."));

        state.spinner_tick = 1;
        let lines_f1 = build_transcript_lines(&state, 80);
        let text_f1: String = lines_f1
            .iter()
            .map(|l| l.spans.iter().map(|s| s.content.as_ref()).collect::<String>())
            .collect::<Vec<_>>()
            .join("\n");
        assert!(text_f1.contains(BRAILLE_SPINNER[1]));
        assert_ne!(text_f0, text_f1);

        state.end_turn("IDLE");
        let lines_idle = build_transcript_lines(&state, 80);
        let text_idle: String = lines_idle
            .iter()
            .map(|l| l.spans.iter().map(|s| s.content.as_ref()).collect::<String>())
            .collect::<Vec<_>>()
            .join("\n");
        assert!(!text_idle.contains("Thinking..."));
    }

    #[tokio::test]
    async fn status_modal_parses_account_snapshot_and_handles_close() {
        let mut state = test_state();
        state.session_id = Some("sess-42".to_string());
        state.session_title = Some("Polish CLI status".to_string());
        state.entries.push(TranscriptEntry::User { text: "hi".into() });
        let auth_val = json!({
            "status": "ready",
            "hasKey": true,
            "stale": false,
            "checkedAt": "2026-12-23T11:30:00Z",
            "account": {
                "accountId": "acct_123",
                "subscription": { "plan": "pro", "state": "active" },
                "balance": { "available": 12.5, "reserved": 0.25, "unit": "credits", "usdPerCredit": 1.0 },
                "access": { "apiAccess": true, "canStartRequest": true },
                "usage": { "requests": 42, "tokensIn": 12500, "tokensOut": 3400, "tokensCached": 8000 }
            }
        });
        let snap = build_status_snapshot(&state, &auth_val);
        assert_eq!(snap.auth_status, "ready");
        assert_eq!(snap.account_id.as_deref(), Some("acct_123"));
        assert_eq!(snap.plan.as_deref(), Some("pro"));
        assert_eq!(snap.credits_available, Some(12.5));
        assert_eq!(snap.requests_count, Some(42));
        assert_eq!(snap.tokens_in, Some(12500));
        assert_eq!(snap.session_title, "Polish CLI status");
        assert_eq!(snap.user_turns, 1);

        state.modal = Some(ActiveModal::Status(snap));
        handle_modal_key(&mut state, key(KeyCode::Char('x'))).await;
        assert!(matches!(state.modal, Some(ActiveModal::Status(_))));

        handle_modal_key(&mut state, key(KeyCode::Char('q'))).await;
        assert!(state.modal.is_none());
    }
}
