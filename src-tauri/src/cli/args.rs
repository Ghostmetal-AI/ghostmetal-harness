use clap::{Args, Parser, Subcommand};
use std::path::PathBuf;

#[derive(Debug, Parser)]
#[command(
    name = "gm",
    version,
    about = "GhostMetal CLI & terminal coding shell",
    long_about = "GhostMetal native CLI and terminal agent shell sharing credentials, memory, and sessions with GhostMetal Desktop."
)]
pub struct CliArgs {
    /// Prompt text to run (enters interactive TUI if omitted on a TTY; reads stdin if piped).
    #[arg(value_name = "PROMPT")]
    pub prompt: Vec<String>,

    /// One-shot non-interactive mode (print final response and exit).
    #[arg(short = 'p', long = "print")]
    pub print: bool,

    /// Emit raw NDJSON/JSON output where supported.
    #[arg(long = "json", global = true)]
    pub json: bool,

    /// Resume a persisted session by ID.
    #[arg(short = 'r', long = "resume", value_name = "SESSION_ID")]
    pub resume: Option<String>,

    /// Continue the most recent session in the current profile.
    #[arg(short = 'c', long = "continue")]
    pub continue_latest: bool,

    /// Override model ID (e.g. glm-5.3-long or provider/model).
    #[arg(short = 'm', long = "model", value_name = "MODEL")]
    pub model: Option<String>,

    /// Override reasoning effort (e.g. low, medium, high).
    #[arg(long = "effort", value_name = "EFFORT")]
    pub effort: Option<String>,

    /// Permission preset for the session (e.g. ask, never, accept-edits).
    #[arg(long = "permission", value_name = "PRESET")]
    pub permission: Option<String>,

    /// Working directory override for agent tools and file autocomplete.
    #[arg(short = 'C', long = "cwd", value_name = "DIR", global = true)]
    pub cwd: Option<PathBuf>,

    /// Override DSH_HOME profile directory.
    #[arg(long = "home", value_name = "DSH_HOME", global = true)]
    pub home: Option<PathBuf>,

    /// Override bundled resources directory.
    #[arg(long = "resources", value_name = "DIR", global = true)]
    pub resources: Option<PathBuf>,

    #[command(subcommand)]
    pub command: Option<CliCommand>,
}

#[derive(Debug, Subcommand)]
pub enum CliCommand {
    /// Sign in to GhostMetal (browser device flow or API key).
    Login(LoginArgs),
    /// Sign out and remove the stored GhostMetal key from OS keyring.
    Logout,
    /// Show account authentication status, credits, and active profile.
    #[command(visible_alias = "whoami")]
    Status,
    /// List available GhostMetal models.
    Models,
    /// List persisted GhostMetal sessions.
    Sessions(SessionsArgs),
    /// Fast native workspace code/file search.
    Search(SearchArgs),
    /// Inspect or search persistent agent memory (SQLite + FTS5).
    #[command(subcommand)]
    Memory(MemoryCommand),
}

#[derive(Debug, Args)]
pub struct LoginArgs {
    /// Authenticate directly with a gm1_... API key.
    #[arg(long = "key", value_name = "API_KEY")]
    pub key: Option<String>,

    /// Use browser device-code login flow.
    #[arg(long = "browser")]
    pub browser: bool,
}

#[derive(Debug, Args)]
pub struct SessionsArgs {
    /// Maximum number of recent sessions to display.
    #[arg(long = "limit", default_value_t = 20)]
    pub limit: usize,
}

#[derive(Debug, Args)]
pub struct SearchArgs {
    /// Search query string.
    pub query: String,

    /// Maximum matches to return.
    #[arg(long = "max", default_value_t = 25)]
    pub max: usize,
}

#[derive(Debug, Subcommand)]
pub enum MemoryCommand {
    /// List saved memory records.
    List {
        /// Optional scope filter: global or project.
        #[arg(long = "scope")]
        scope: Option<String>,
        /// Maximum records to display.
        #[arg(long = "limit", default_value_t = 30)]
        limit: usize,
    },
    /// Full-text search across saved memories.
    Search {
        /// Search query string.
        query: String,
        /// Maximum records to display.
        #[arg(long = "limit", default_value_t = 12)]
        limit: usize,
    },
    /// Forget/delete a memory record by ID.
    Forget {
        /// Memory ID to delete.
        id: String,
        /// Scope (global or project).
        #[arg(long = "scope", default_value = "global")]
        scope: String,
    },
    /// Show SQLite memory database stats and integrity PRAGMAs.
    Stats,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_tui_headless_and_subcommands() {
        let tui = CliArgs::try_parse_from(["gm"]).unwrap();
        assert!(tui.command.is_none());
        assert!(!tui.print);

        let oneshot = CliArgs::try_parse_from(["gm", "-p", "--json", "fix bug"]).unwrap();
        assert!(oneshot.print);
        assert!(oneshot.json);
        assert_eq!(oneshot.prompt, vec!["fix bug"]);

        let status = CliArgs::try_parse_from(["gm", "whoami"]).unwrap();
        assert!(matches!(status.command, Some(CliCommand::Status)));

        let mem = CliArgs::try_parse_from(["gm", "memory", "stats"]).unwrap();
        assert!(matches!(mem.command, Some(CliCommand::Memory(MemoryCommand::Stats))));

        let sub_with_globals = CliArgs::try_parse_from([
            "gm", "--home", "h", "--cwd", "w", "--json", "memory", "stats",
        ])
        .unwrap();
        assert!(sub_with_globals.json);
        assert!(matches!(sub_with_globals.command, Some(CliCommand::Memory(MemoryCommand::Stats))));

        let search_with_globals = CliArgs::try_parse_from([
            "gm", "--cwd", "w", "--json", "search", "foo",
        ])
        .unwrap();
        assert!(search_with_globals.json);
        assert!(matches!(search_with_globals.command, Some(CliCommand::Search(_))));
    }
}
