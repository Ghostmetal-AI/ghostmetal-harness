use crate::cli::args::LoginArgs;
use crate::memory::MemoryStore;
use crate::proxy::read_system_proxy;
use crate::vault::{default_key_path_for_home, vault_delete_at, vault_get_at, vault_set_at};
use regex::Regex;
use reqwest::redirect::Policy;
use serde::Deserialize;
use serde_json::Value;
use std::io::{self, BufRead, Write};
use std::path::Path;
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use zeroize::Zeroizing;

const ACCOUNT_URL: &str = "https://api.ghostmetal.io/v1/account";
const DEVICE_CODE_URL: &str = "https://api.ghostmetal.io/v1/device/code";
const DEVICE_TOKEN_URL: &str = "https://api.ghostmetal.io/v1/device/token";
const MODELS_URL: &str = "https://api.ghostmetal.io/v1/models";
const DEVICE_CLIENTS: [&str; 2] = ["desktop-harness", "chrome-agent"];

static KEY_PATTERN: OnceLock<Regex> = OnceLock::new();
static USER_CODE_PATTERN: OnceLock<Regex> = OnceLock::new();
static VERIFY_URL_PATTERN: OnceLock<Regex> = OnceLock::new();

fn key_pattern() -> &'static Regex {
    KEY_PATTERN.get_or_init(|| {
        Regex::new(r"^gm1_[A-Za-z0-9_-]{10,4092}$").expect("valid gm key regex")
    })
}

fn user_code_pattern() -> &'static Regex {
    USER_CODE_PATTERN.get_or_init(|| Regex::new(r"^[A-Z]{4}-[A-Z]{4}$").expect("valid user code regex"))
}

fn verify_url_pattern() -> &'static Regex {
    VERIFY_URL_PATTERN.get_or_init(|| {
        Regex::new(r"^https://ghostmetal\.io/link\?code=[A-Z]{4}-[A-Z]{4}$")
            .expect("valid verify url regex")
    })
}

fn build_http_client() -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(15));

    if let Ok(proxy) = read_system_proxy() {
        if proxy.enabled {
            if let Some(ref https_url) = proxy.https {
                if let Ok(p) = reqwest::Proxy::https(https_url) {
                    builder = builder.proxy(p);
                }
            } else if let Some(ref socks_url) = proxy.socks {
                if let Ok(p) = reqwest::Proxy::all(socks_url) {
                    builder = builder.proxy(p);
                }
            }
            if let Some(ref http_url) = proxy.http {
                if let Ok(p) = reqwest::Proxy::http(http_url) {
                    builder = builder.proxy(p);
                }
            }
        }
    }

    builder
        .build()
        .map_err(|e| format!("Failed to construct HTTP client: {e}"))
}

#[derive(Debug, Deserialize)]
struct DeviceCodeResponse {
    device_code: Option<String>,
    user_code: Option<String>,
    verification_uri_complete: Option<String>,
    expires_in: Option<u64>,
    interval: Option<u64>,
}

#[derive(Debug, Deserialize)]
struct DeviceTokenResponse {
    api_key: Option<String>,
    email: Option<String>,
    name: Option<String>,
    error: Option<String>,
    detail: Option<String>,
}

fn open_browser_url(url: &str) -> Result<(), String> {
    if !verify_url_pattern().is_match(url) {
        return Err("Refusing to open untrusted verification URL.".to_string());
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(url)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
        Ok(())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(url)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
        Ok(())
    }
}

async fn fetch_account(client: &reqwest::Client, key: &str) -> Result<Value, String> {
    let resp = client
        .get(ACCOUNT_URL)
        .header("Authorization", format!("Bearer {key}"))
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|e| format!("Network error contacting GhostMetal account service: {e}"))?;

    if resp.status() == reqwest::StatusCode::UNAUTHORIZED
        || resp.status() == reqwest::StatusCode::FORBIDDEN
    {
        return Err("Invalid or expired GhostMetal API key.".to_string());
    }
    if !resp.status().is_success() {
        return Err(format!("Account service unavailable (HTTP {}).", resp.status().as_u16()));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Failed reading account response: {e}"))?;
    if bytes.len() > 65536 {
        return Err("Account response exceeded size limit.".to_string());
    }
    let val: Value = serde_json::from_slice(&bytes)
        .map_err(|e| format!("Invalid account JSON response: {e}"))?;
    if val.get("object").and_then(Value::as_str) != Some("account")
        || val.get("state").and_then(Value::as_str) != Some("authenticated")
    {
        return Err("Unexpected account response payload.".to_string());
    }
    Ok(val)
}

fn read_masked_key_from_tty() -> Result<Zeroizing<String>, String> {
    eprint!("Paste GhostMetal API key (gm1_...): ");
    io::stderr().flush().ok();
    let mut line = Zeroizing::new(String::new());
    io::stdin()
        .lock()
        .read_line(&mut line)
        .map_err(|e| format!("Failed reading API key from stdin: {e}"))?;
    Ok(Zeroizing::new(line.trim().to_string()))
}

async fn login_with_key(
    client: &reqwest::Client,
    key_path: &Path,
    raw_key: Zeroizing<String>,
) -> Result<(), String> {
    let key = Zeroizing::new(raw_key.trim().to_string());
    if !key_pattern().is_match(&key) {
        return Err("Invalid key format (expected gm1_...).".to_string());
    }
    let acct = fetch_account(client, &key).await?;
    vault_set_at(key_path, &key)?;
    let account_id = acct.get("account_id").and_then(Value::as_str).unwrap_or("unknown");
    let plan = acct
        .pointer("/subscription/plan")
        .and_then(Value::as_str)
        .unwrap_or("standard");
    println!("Signed in to GhostMetal account {account_id} (plan: {plan}).");
    Ok(())
}

async fn login_browser(client: &reqwest::Client, key_path: &Path) -> Result<(), String> {
    let mut code_data: Option<(String, String, String, u64, u64)> = None;
    for (idx, client_id) in DEVICE_CLIENTS.iter().enumerate() {
        let resp = client
            .post(DEVICE_CODE_URL)
            .header("Accept", "application/json")
            .json(&serde_json::json!({ "client": client_id }))
            .send()
            .await
            .map_err(|e| format!("Network error requesting device code: {e}"))?;

        if resp.status() == reqwest::StatusCode::BAD_REQUEST && idx + 1 < DEVICE_CLIENTS.len() {
            let text = resp.text().await.unwrap_or_default();
            if text.to_ascii_lowercase().contains("unknown client") {
                continue;
            }
            return Err("Device code request rejected by server.".to_string());
        }
        if resp.status() == reqwest::StatusCode::TOO_MANY_REQUESTS {
            return Err("Rate limited by GhostMetal auth service. Try again shortly.".to_string());
        }
        if !resp.status().is_success() {
            return Err(format!("Device login service unavailable (HTTP {}).", resp.status().as_u16()));
        }

        let parsed: DeviceCodeResponse = resp
            .json()
            .await
            .map_err(|e| format!("Invalid device-code response: {e}"))?;
        let device_code = parsed.device_code.unwrap_or_default();
        let user_code = parsed.user_code.unwrap_or_default();
        let verify_url = parsed.verification_uri_complete.unwrap_or_default();
        let expires_in = parsed.expires_in.unwrap_or(600).clamp(30, 1800);
        let interval = parsed.interval.unwrap_or(5).clamp(3, 60);

        if device_code.len() < 16
            || !user_code_pattern().is_match(&user_code)
            || !verify_url_pattern().is_match(&verify_url)
        {
            return Err("Invalid device-code response fields.".to_string());
        }
        code_data = Some((device_code, user_code, verify_url, expires_in, interval));
        break;
    }

    let (device_code, user_code, verify_url, expires_in, mut interval_secs) =
        code_data.ok_or_else(|| "Device login unavailable.".to_string())?;

    println!("Verification code: {user_code}");
    println!("Open in browser:  {verify_url}");
    if let Err(err) = open_browser_url(&verify_url) {
        eprintln!("(Could not launch browser automatically: {err})");
    }
    println!("Waiting for approval...");

    let deadline = Instant::now() + Duration::from_secs(expires_in);
    loop {
        if Instant::now() >= deadline {
            return Err("Browser login timed out.".to_string());
        }
        tokio::time::sleep(Duration::from_secs(interval_secs)).await;

        let resp = client
            .post(DEVICE_TOKEN_URL)
            .header("Accept", "application/json")
            .json(&serde_json::json!({ "device_code": device_code }))
            .send()
            .await
            .map_err(|e| format!("Network error polling device token: {e}"))?;

        let status = resp.status();
        let body: DeviceTokenResponse = resp
            .json()
            .await
            .map_err(|e| format!("Invalid device token response: {e}"))?;

        if status.is_success() {
            let api_key = Zeroizing::new(body.api_key.unwrap_or_default().trim().to_string());
            if !key_pattern().is_match(&api_key) {
                return Err("Server returned malformed API key.".to_string());
            }
            vault_set_at(key_path, &api_key)?;
            let identity = body.email.or(body.name).unwrap_or_else(|| "GhostMetal user".to_string());
            println!("Signed in as {identity}.");
            return Ok(());
        }

        match body.error.as_deref().unwrap_or("") {
            "authorization_pending" => continue,
            "slow_down" => {
                interval_secs = (interval_secs + 3).min(60);
                continue;
            }
            "access_denied" => return Err("Login denied in browser.".to_string()),
            "expired_token" => return Err("Device login code expired.".to_string()),
            other => {
                let detail = body.detail.unwrap_or_else(|| other.to_string());
                return Err(format!("Device login failed: {detail}"));
            }
        }
    }
}

pub async fn run_login(home: &Path, args: LoginArgs) -> Result<(), String> {
    let client = build_http_client()?;
    let key_path = default_key_path_for_home(home);

    if let Some(raw_key) = args.key {
        return login_with_key(&client, &key_path, Zeroizing::new(raw_key)).await;
    }

    if args.browser || std::io::IsTerminal::is_terminal(&io::stdin()) && !args.browser {
        if args.browser {
            return login_browser(&client, &key_path).await;
        }
        eprintln!("Choose login method:");
        eprintln!("  [1] Browser device sign-in (recommended)");
        eprintln!("  [2] Paste API key (gm1_...)");
        eprint!("Select [1/2]: ");
        io::stderr().flush().ok();
        let mut choice = String::new();
        io::stdin()
            .lock()
            .read_line(&mut choice)
            .map_err(|e| format!("Failed reading selection: {e}"))?;
        if choice.trim() == "2" {
            let key = read_masked_key_from_tty()?;
            return login_with_key(&client, &key_path, key).await;
        }
        return login_browser(&client, &key_path).await;
    }

    let key = read_masked_key_from_tty()?;
    login_with_key(&client, &key_path, key).await
}

pub async fn run_logout(home: &Path) -> Result<(), String> {
    let key_path = default_key_path_for_home(home);
    vault_delete_at(&key_path)?;
    println!("Signed out (OS keyring credential removed).");
    Ok(())
}

fn read_memory_stats(home: &Path) -> Option<(usize, usize, usize)> {
    let db_path = home.join("memory").join("memory.sqlite");
    if !db_path.exists() {
        return None;
    }
    let store = MemoryStore::open(&db_path).ok()?;
    let st = store.status().ok()?;
    Some((st.total as usize, st.global as usize, st.project as usize))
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

pub async fn run_status(home: &Path, json_out: bool) -> Result<(), String> {
    let key_path = default_key_path_for_home(home);
    let stored = vault_get_at(&key_path)?;
    let memory = read_memory_stats(home);
    let memory_json = memory.map(|(total, global, project)| {
        serde_json::json!({
            "total": total,
            "global": global,
            "project": project,
        })
    });
    let version = env!("CARGO_PKG_VERSION");

    let Some(key) = stored else {
        if json_out {
            println!(
                "{}",
                serde_json::to_string_pretty(&serde_json::json!({
                    "version": version,
                    "home": home.to_string_lossy(),
                    "signedIn": false,
                    "account": Value::Null,
                    "memory": memory_json,
                    "error": Value::Null,
                }))
                .unwrap_or_default()
            );
            return Ok(());
        }
        println!("GhostMetal CLI v{version}");
        println!();
        println!("Account");
        println!("  State:      signed out");
        println!("  Action:     run `gm login` to authenticate");
        println!();
        println!("Runtime");
        println!("  Home:       {}", home.display());
        match memory {
            Some((total, global, project)) => {
                println!("  Memory:     {total} entries ({global} global, {project} project)");
            }
            None => println!("  Memory:     none"),
        }
        return Ok(());
    };

    let key = Zeroizing::new(key);
    let client = build_http_client()?;
    match fetch_account(&client, &key).await {
        Ok(acct) => {
            if json_out {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&serde_json::json!({
                        "version": version,
                        "home": home.to_string_lossy(),
                        "signedIn": true,
                        "account": acct,
                        "memory": memory_json,
                        "error": Value::Null,
                    }))
                    .unwrap_or_default()
                );
                return Ok(());
            }
            let id = acct.get("account_id").and_then(Value::as_str).unwrap_or("-");
            let plan = acct
                .pointer("/subscription/plan")
                .and_then(Value::as_str)
                .unwrap_or("standard");
            let sub_state = acct
                .pointer("/subscription/state")
                .and_then(Value::as_str);
            let available = acct
                .pointer("/balance/available")
                .and_then(Value::as_f64);
            let reserved = acct
                .pointer("/balance/reserved")
                .and_then(Value::as_f64);
            let compute_allowance = acct
                .pointer("/balance/compute_allowance")
                .and_then(Value::as_f64);
            let usd_per_credit = acct
                .pointer("/balance/usd_per_credit")
                .and_then(Value::as_f64);
            let unit = acct
                .pointer("/balance/unit")
                .and_then(Value::as_str)
                .unwrap_or("credits");
            let api_access = acct
                .pointer("/access/api_access")
                .and_then(Value::as_bool);
            let access_reason = acct
                .pointer("/access/reason")
                .and_then(Value::as_str);
            let requests = acct.pointer("/usage/requests").and_then(Value::as_u64);
            let tokens_in = acct.pointer("/usage/tokens_in").and_then(Value::as_u64);
            let tokens_out = acct.pointer("/usage/tokens_out").and_then(Value::as_u64);
            let tokens_cached = acct.pointer("/usage/tokens_cached").and_then(Value::as_u64);

            println!("GhostMetal CLI v{version}");
            println!();
            println!("Account");
            println!("  State:      authenticated");
            println!("  Account ID: {id}");
            match sub_state {
                Some(st) if !st.is_empty() => println!("  Plan:       {plan} ({st})"),
                _ => println!("  Plan:       {plan}"),
            }
            if let Some(avail) = available {
                let mut bal = format!("{avail:.4} {unit}");
                if let Some(rate) = usd_per_credit {
                    bal.push_str(&format!(" (~${:.2})", avail * rate));
                }
                if let Some(res) = reserved {
                    if res > 0.0 {
                        bal.push_str(&format!(" | reserved {res:.4}"));
                    }
                }
                println!("  Balance:    {bal}");
            }
            if let Some(comp) = compute_allowance {
                if comp > 0.0 {
                    println!("  Compute:    {comp:.4} {unit}");
                }
            }
            match (api_access, access_reason) {
                (Some(true), _) => println!("  Access:     API enabled"),
                (Some(false), Some(reason)) if !reason.is_empty() => {
                    println!("  Access:     blocked ({reason})");
                }
                (Some(false), _) => println!("  Access:     blocked"),
                _ => {}
            }
            if requests.is_some() || tokens_in.is_some() || tokens_out.is_some() {
                let req_str = requests.map(format_compact_count).unwrap_or_else(|| "-".into());
                let in_str = tokens_in.map(format_compact_count).unwrap_or_else(|| "0".into());
                let out_str = tokens_out.map(format_compact_count).unwrap_or_else(|| "0".into());
                let cached_str = tokens_cached
                    .map(|c| format!(", {} cached", format_compact_count(c)))
                    .unwrap_or_default();
                println!("  Usage:      {req_str} req | {in_str} in / {out_str} out{cached_str}");
            }
            println!();
            println!("Runtime");
            println!("  Home:       {}", home.display());
            match memory {
                Some((total, global, project)) => {
                    println!("  Memory:     {total} entries ({global} global, {project} project)");
                }
                None => println!("  Memory:     none"),
            }
            Ok(())
        }
        Err(err) => {
            if json_out {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&serde_json::json!({
                        "version": version,
                        "home": home.to_string_lossy(),
                        "signedIn": false,
                        "account": Value::Null,
                        "memory": memory_json,
                        "error": err,
                    }))
                    .unwrap_or_default()
                );
                return Ok(());
            }
            println!("GhostMetal CLI v{version}");
            println!();
            println!("Account");
            println!("  State:      validation error");
            println!("  Error:      {err}");
            println!();
            println!("Runtime");
            println!("  Home:       {}", home.display());
            match memory {
                Some((total, global, project)) => {
                    println!("  Memory:     {total} entries ({global} global, {project} project)");
                }
                None => println!("  Memory:     none"),
            }
            Ok(())
        }
    }
}

pub async fn run_models(home: &Path) -> Result<(), String> {
    let key_path = default_key_path_for_home(home);
    let Some(key) = vault_get_at(&key_path)? else {
        return Err("Not signed in. Run `gm login` first.".to_string());
    };
    let key = Zeroizing::new(key);
    let client = build_http_client()?;
    let resp = client
        .get(MODELS_URL)
        .header("Authorization", format!("Bearer {}", key.as_str()))
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|e| format!("Failed fetching models: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Model catalog request failed (HTTP {}).", resp.status().as_u16()));
    }
    let val: Value = resp
        .json()
        .await
        .map_err(|e| format!("Invalid model catalog JSON: {e}"))?;
    let rows = val
        .get("data")
        .and_then(Value::as_array)
        .ok_or_else(|| "Model catalog missing `data` array.".to_string())?;
    if rows.is_empty() {
        println!("No models returned.");
        return Ok(());
    }
    for row in rows {
        let id = row.get("id").and_then(Value::as_str).unwrap_or("unknown");
        let kind = row.get("kind").and_then(Value::as_str).unwrap_or("chat");
        let ctx = row
            .get("context_window")
            .or_else(|| row.pointer("/context/contextWindow"))
            .and_then(Value::as_u64);
        match ctx {
            Some(c) => println!("{id:<32}  {kind:<18}  ctx={c}"),
            None => println!("{id:<32}  {kind:<18}"),
        }
    }
    Ok(())
}
