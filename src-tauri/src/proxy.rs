use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct SystemProxySettings {
    pub enabled: bool,
    pub mode: String,
    pub http: Option<String>,
    pub https: Option<String>,
    pub socks: Option<String>,
    pub bypass: Vec<String>,
    pub auto_config_url: Option<String>,
    pub raw_proxy_server: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ParsedProxyServers {
    pub http: Option<String>,
    pub https: Option<String>,
    pub socks: Option<String>,
}

fn normalize_proxy_url(raw: &str, default_scheme: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(pos) = trimmed.find("://") {
        let scheme = trimmed[..pos].to_ascii_lowercase();
        let rest = trimmed[pos + 3..].trim();
        if rest.is_empty() {
            return None;
        }
        if matches!(scheme.as_str(), "http" | "https" | "socks5" | "socks5h") {
            return Some(format!("{scheme}://{rest}"));
        }
        return None;
    }
    Some(format!("{default_scheme}://{trimmed}"))
}

/// Parses Windows `ProxyServer` strings such as:
/// - `http=127.0.0.1:8080;https=127.0.0.1:8443`
/// - `http=127.0.0.1:8080;https=127.0.0.1:8443;socks=127.0.0.1:1080`
/// - `127.0.0.1:8080`
pub fn parse_windows_proxy_server(raw: &str) -> ParsedProxyServers {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return ParsedProxyServers::default();
    }

    if trimmed.contains('=') {
        let mut parsed = ParsedProxyServers::default();
        for entry in trimmed.split(';') {
            let entry = entry.trim();
            if let Some((scheme_raw, addr_raw)) = entry.split_once('=') {
                let scheme = scheme_raw.trim().to_ascii_lowercase();
                let addr = addr_raw.trim();
                match scheme.as_str() {
                    "http" => parsed.http = normalize_proxy_url(addr, "http"),
                    "https" => parsed.https = normalize_proxy_url(addr, "http"),
                    "socks" => {
                        let stripped = addr
                            .strip_prefix("socks5h://")
                            .or_else(|| addr.strip_prefix("socks5://"))
                            .or_else(|| addr.strip_prefix("socks://"))
                            .unwrap_or(addr);
                        let url = normalize_proxy_url(stripped, "socks5");
                        parsed.socks = url.clone();
                        if parsed.http.is_none() {
                            parsed.http = url.clone();
                        }
                        if parsed.https.is_none() {
                            parsed.https = url;
                        }
                    }
                    _ => {}
                }
            }
        }
        parsed
    } else {
        let url = normalize_proxy_url(trimmed, "http");
        ParsedProxyServers {
            http: url.clone(),
            https: url,
            socks: None,
        }
    }
}

pub fn parse_bypass_list(raw: &str) -> Vec<String> {
    raw.split([';', ',', ' ', '\t', '\r', '\n'])
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .collect()
}

fn env_proxy_override() -> Option<SystemProxySettings> {
    let get = |k: &str| {
        std::env::var(k)
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
    };
    let all = get("all_proxy").or_else(|| get("ALL_PROXY"));
    let http_raw = get("http_proxy").or_else(|| get("HTTP_PROXY")).or_else(|| all.clone());
    let https_raw = get("https_proxy")
        .or_else(|| get("HTTPS_PROXY"))
        .or_else(|| all.clone())
        .or_else(|| http_raw.clone());

    if http_raw.is_none() && https_raw.is_none() {
        return None;
    }

    let bypass = get("no_proxy")
        .or_else(|| get("NO_PROXY"))
        .map(|v| parse_bypass_list(&v))
        .unwrap_or_default();

    Some(SystemProxySettings {
        enabled: true,
        mode: "explicit_environment".to_string(),
        http: http_raw.as_deref().and_then(|v| normalize_proxy_url(v, "http")),
        https: https_raw.as_deref().and_then(|v| normalize_proxy_url(v, "http")),
        socks: all
            .as_deref()
            .filter(|v| v.to_ascii_lowercase().starts_with("socks"))
            .and_then(|v| normalize_proxy_url(v, "socks5")),
        bypass,
        auto_config_url: None,
        raw_proxy_server: None,
    })
}

#[cfg(windows)]
fn read_windows_registry_proxy() -> Result<SystemProxySettings, String> {
    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ, REG_DWORD,
        REG_EXPAND_SZ, REG_SZ,
    };

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    unsafe fn read_dword(hkey: HKEY, name: &str) -> Option<u32> {
        let name_w = wide(name);
        let mut kind: u32 = 0;
        let mut val: u32 = 0;
        let mut size: u32 = std::mem::size_of::<u32>() as u32;
        let status = RegQueryValueExW(
            hkey,
            name_w.as_ptr(),
            std::ptr::null_mut(),
            &mut kind,
            &mut val as *mut u32 as *mut u8,
            &mut size,
        );
        if status == ERROR_SUCCESS && kind == REG_DWORD {
            Some(val)
        } else {
            None
        }
    }

    unsafe fn read_string(hkey: HKEY, name: &str) -> Option<String> {
        let name_w = wide(name);
        let mut kind: u32 = 0;
        let mut size: u32 = 0;
        let status = RegQueryValueExW(
            hkey,
            name_w.as_ptr(),
            std::ptr::null_mut(),
            &mut kind,
            std::ptr::null_mut(),
            &mut size,
        );
        if status != ERROR_SUCCESS || size == 0 || (kind != REG_SZ && kind != REG_EXPAND_SZ) {
            return None;
        }
        let mut buf = vec![0u16; (size as usize).div_ceil(2)];
        let status = RegQueryValueExW(
            hkey,
            name_w.as_ptr(),
            std::ptr::null_mut(),
            &mut kind,
            buf.as_mut_ptr() as *mut u8,
            &mut size,
        );
        if status != ERROR_SUCCESS {
            return None;
        }
        let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        let s = String::from_utf16_lossy(&buf[..end]).trim().to_string();
        if s.is_empty() {
            None
        } else {
            Some(s)
        }
    }

    let subkey = wide("Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings");
    let mut hkey: HKEY = std::ptr::null_mut();
    let status = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_READ, &mut hkey) };
    if status != ERROR_SUCCESS || hkey.is_null() {
        return Ok(SystemProxySettings {
            enabled: false,
            mode: "direct".to_string(),
            ..Default::default()
        });
    }

    let proxy_enable = unsafe { read_dword(hkey, "ProxyEnable") }.unwrap_or(0) != 0;
    let proxy_server = unsafe { read_string(hkey, "ProxyServer") };
    let proxy_override = unsafe { read_string(hkey, "ProxyOverride") };
    let auto_config_url = unsafe { read_string(hkey, "AutoConfigURL") };
    unsafe {
        RegCloseKey(hkey);
    }

    if !proxy_enable {
        let mode = if auto_config_url.is_some() {
            "pac_not_supported"
        } else {
            "direct"
        };
        return Ok(SystemProxySettings {
            enabled: false,
            mode: mode.to_string(),
            auto_config_url,
            ..Default::default()
        });
    }

    let parsed = proxy_server
        .as_deref()
        .map(parse_windows_proxy_server)
        .unwrap_or_default();
    let has_any = parsed.http.is_some() || parsed.https.is_some() || parsed.socks.is_some();
    let bypass = proxy_override
        .as_deref()
        .map(parse_bypass_list)
        .unwrap_or_default();

    Ok(SystemProxySettings {
        enabled: has_any,
        mode: if has_any {
            "windows_proxy".to_string()
        } else {
            "invalid_windows_proxy".to_string()
        },
        http: parsed.http,
        https: parsed.https,
        socks: parsed.socks,
        bypass,
        auto_config_url,
        raw_proxy_server: proxy_server,
    })
}

pub fn read_system_proxy() -> Result<SystemProxySettings, String> {
    if let Some(env_cfg) = env_proxy_override() {
        return Ok(env_cfg);
    }

    #[cfg(windows)]
    {
        read_windows_registry_proxy()
    }

    #[cfg(not(windows))]
    {
        Ok(SystemProxySettings {
            enabled: false,
            mode: "direct".to_string(),
            ..Default::default()
        })
    }
}

#[tauri::command]
pub fn proxy_system_settings() -> Result<SystemProxySettings, String> {
    read_system_proxy()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_per_scheme_windows_proxy_server() {
        let parsed = parse_windows_proxy_server(
            "http=127.0.0.1:8080;https=127.0.0.1:8443;socks=127.0.0.1:1080",
        );
        assert_eq!(parsed.http.as_deref(), Some("http://127.0.0.1:8080"));
        assert_eq!(parsed.https.as_deref(), Some("http://127.0.0.1:8443"));
        assert_eq!(parsed.socks.as_deref(), Some("socks5://127.0.0.1:1080"));
    }

    #[test]
    fn parses_plain_host_port_proxy_server() {
        let parsed = parse_windows_proxy_server("127.0.0.1:7890");
        assert_eq!(parsed.http.as_deref(), Some("http://127.0.0.1:7890"));
        assert_eq!(parsed.https.as_deref(), Some("http://127.0.0.1:7890"));
        assert_eq!(parsed.socks, None);
    }

    #[test]
    fn parses_bypass_list() {
        let bypass = parse_bypass_list("localhost;127.0.0.1;*.internal;<local>");
        assert_eq!(
            bypass,
            vec!["localhost", "127.0.0.1", "*.internal", "<local>"]
        );
    }
}
