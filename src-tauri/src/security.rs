use crate::sidecar::SidecarState;
use tauri::{Runtime, Webview};
use url::Url;

pub const SCRUBBED_PTY_ENV_KEYS: &[&str] = &[
    "GM_SIDECAR_TOKEN",
    "GM_RUST_RPC_TOKEN",
    "GM_CLI_BRIDGE_TOKEN",
    "GHOSTMETAL_API_KEY",
];

pub fn is_tauri_boot_origin(url: &Url) -> bool {
    let scheme = url.scheme();
    let host = url.host_str();
    (scheme == "tauri" && host == Some("localhost"))
        || ((scheme == "http" || scheme == "https")
            && host == Some("tauri.localhost")
            && url.port().is_none())
}

pub fn is_active_sidecar_origin(url: &Url, active_port: Option<u16>) -> bool {
    let Some(port) = active_port else {
        return false;
    };
    if port == 0 {
        return false;
    }
    url.scheme() == "http"
        && url.host_str() == Some("127.0.0.1")
        && url.port() == Some(port)
        && url.username().is_empty()
        && url.password().is_none()
}

pub fn is_allowed_navigation_url(url: &Url, active_port: Option<u16>) -> bool {
    is_tauri_boot_origin(url)
        || is_active_sidecar_origin(url, active_port)
        || url.as_str() == "about:blank"
}

pub fn validate_ipc_origin(
    url: &Url,
    active_port: Option<u16>,
    allow_boot_origin: bool,
) -> Result<(), String> {
    if is_active_sidecar_origin(url, active_port)
        || (allow_boot_origin && is_tauri_boot_origin(url))
    {
        return Ok(());
    }
    Err("Untrusted webview origin for privileged IPC command".to_string())
}

pub fn assert_webview_ipc_origin<R: Runtime>(
    webview: &Webview<R>,
    sidecar: &SidecarState,
    allow_boot_origin: bool,
) -> Result<(), String> {
    let url = webview
        .url()
        .map_err(|e| format!("Failed to read webview origin: {e}"))?;
    validate_ipc_origin(&url, sidecar.active_port(), allow_boot_origin)
}

pub fn is_forbidden_pty_env_key(key: &str) -> bool {
    if key.is_empty() || key.contains('\0') || key.contains('=') {
        return true;
    }
    let upper = key.to_ascii_uppercase();
    if upper.starts_with("LD_") || upper.starts_with("DYLD_") {
        return true;
    }
    matches!(
        upper.as_str(),
        "NODE_OPTIONS"
            | "NODE_EXTRA_CA_CERTS"
            | "NODE_PATH"
            | "NODE_TLS_REJECT_UNAUTHORIZED"
            | "ELECTRON_RUN_AS_NODE"
            | "PYTHONSTARTUP"
            | "PYTHONPATH"
            | "PYTHONHOME"
            | "PYTHONUSERBASE"
            | "PERL5OPT"
            | "RUBYOPT"
            | "JAVA_TOOL_OPTIONS"
            | "BASH_ENV"
            | "ENV"
            | "ZDOTDIR"
            | "IFS"
            | "PROMPT_COMMAND"
            | "PSMODULEPATH"
            | "GIT_SSH_COMMAND"
            | "GIT_EXEC_PATH"
            | "GIT_CONFIG_GLOBAL"
            | "GIT_CONFIG_SYSTEM"
            | "GIT_CONFIG_NOSYSTEM"
            | "GIT_CONFIG_COUNT"
            | "GIT_CONFIG_PARAMETERS"
            | "GM_SIDECAR_TOKEN"
            | "GM_RUST_RPC_TOKEN"
            | "GM_CLI_BRIDGE_TOKEN"
            | "GHOSTMETAL_API_KEY"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_tauri_boot_origins_only() {
        for raw in [
            "tauri://localhost/index.html",
            "http://tauri.localhost/",
            "https://tauri.localhost/boot",
        ] {
            let url = Url::parse(raw).unwrap();
            assert!(is_tauri_boot_origin(&url), "expected boot origin: {raw}");
        }
        for raw in [
            "http://tauri.localhost:8080/",
            "http://evil.example/",
            "http://127.0.0.1:4000/",
            "https://tauri.localhost.evil.example/",
        ] {
            let url = Url::parse(raw).unwrap();
            assert!(!is_tauri_boot_origin(&url), "expected rejection: {raw}");
        }
    }

    #[test]
    fn sidecar_origin_requires_exact_active_port_and_clean_authority() {
        let ok = Url::parse("http://127.0.0.1:49152/").unwrap();
        assert!(is_active_sidecar_origin(&ok, Some(49152)));
        assert!(!is_active_sidecar_origin(&ok, Some(49153)));
        assert!(!is_active_sidecar_origin(&ok, Some(0)));
        assert!(!is_active_sidecar_origin(&ok, None));

        for raw in [
            "https://127.0.0.1:49152/",
            "http://localhost:49152/",
            "http://[::1]:49152/",
            "http://user:pass@127.0.0.1:49152/",
            "http://evil.example:49152/",
        ] {
            let url = Url::parse(raw).unwrap();
            assert!(
                !is_active_sidecar_origin(&url, Some(49152)),
                "expected rejection: {raw}"
            );
        }
    }

    #[test]
    fn navigation_and_ipc_guards_enforce_boundaries() {
        let boot = Url::parse("http://tauri.localhost/").unwrap();
        let active = Url::parse("http://127.0.0.1:51234/session").unwrap();
        let other_local = Url::parse("http://127.0.0.1:8000/").unwrap();
        let external = Url::parse("https://evil.example/").unwrap();
        let blank = Url::parse("about:blank").unwrap();

        assert!(is_allowed_navigation_url(&boot, Some(51234)));
        assert!(is_allowed_navigation_url(&active, Some(51234)));
        assert!(is_allowed_navigation_url(&blank, Some(51234)));
        assert!(!is_allowed_navigation_url(&other_local, Some(51234)));
        assert!(!is_allowed_navigation_url(&external, Some(51234)));

        assert!(validate_ipc_origin(&active, Some(51234), false).is_ok());
        assert!(validate_ipc_origin(&boot, Some(51234), false).is_err());
        assert!(validate_ipc_origin(&boot, Some(51234), true).is_ok());
        assert!(validate_ipc_origin(&other_local, Some(51234), true).is_err());
        assert!(validate_ipc_origin(&external, Some(51234), true).is_err());
    }

    #[test]
    fn blocks_dangerous_and_internal_pty_env_keys() {
        for key in [
            "",
            "BAD=KEY",
            "BAD\0KEY",
            "LD_PRELOAD",
            "ld_library_path",
            "DYLD_INSERT_LIBRARIES",
            "NODE_OPTIONS",
            "node_extra_ca_certs",
            "ELECTRON_RUN_AS_NODE",
            "PYTHONSTARTUP",
            "PYTHONPATH",
            "BASH_ENV",
            "ZDOTDIR",
            "IFS",
            "GIT_SSH_COMMAND",
            "GIT_CONFIG_GLOBAL",
            "GM_SIDECAR_TOKEN",
            "GM_RUST_RPC_TOKEN",
            "GM_CLI_BRIDGE_TOKEN",
            "GHOSTMETAL_API_KEY",
        ] {
            assert!(
                is_forbidden_pty_env_key(key),
                "expected forbidden PTY env key: {key:?}"
            );
        }
        for key in ["TERM", "COLORTERM", "LANG", "LC_ALL", "EDITOR"] {
            assert!(
                !is_forbidden_pty_env_key(key),
                "expected allowed PTY env key: {key:?}"
            );
        }
    }
}
