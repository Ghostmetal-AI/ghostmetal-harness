use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::AppHandle;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UpdaterStatus {
    pub configured: bool,
    pub mandatory_policy: Option<Value>,
    pub can_check_updates: bool,
    pub endpoint: Option<String>,
}

/// Evaluates updater status with parity to `scripts/desktop/update-source.mjs`
/// and `scripts/desktop/mandatory-status.mjs`: when no signed endpoint and
/// pubkey are configured, return absent policy (`null`) and `canCheckUpdates: false`.
pub fn resolve_updater_status(
    endpoint: Option<&str>,
    pubkey: Option<&str>,
    mandatory_policy: Option<Value>,
) -> UpdaterStatus {
    let clean_endpoint = endpoint
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let has_pubkey = pubkey.map(str::trim).is_some_and(|s| !s.is_empty());

    if let (Some(url), true) = (clean_endpoint, has_pubkey) {
        UpdaterStatus {
            configured: true,
            mandatory_policy,
            can_check_updates: true,
            endpoint: Some(url),
        }
    } else {
        UpdaterStatus {
            configured: false,
            mandatory_policy: None,
            can_check_updates: false,
            endpoint: None,
        }
    }
}

pub fn updater_status_from_config(app: &AppHandle) -> UpdaterStatus {
    let updater_cfg = app.config().plugins.0.get("updater");
    let endpoint = updater_cfg
        .and_then(|v| v.get("endpoints"))
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.first())
        .and_then(|v| v.as_str());
    let pubkey = updater_cfg
        .and_then(|v| v.get("pubkey"))
        .and_then(|v| v.as_str());
    resolve_updater_status(endpoint, pubkey, None)
}

#[tauri::command]
pub fn updater_status(app: AppHandle) -> UpdaterStatus {
    updater_status_from_config(&app)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn absent_feed_disables_checks_and_clears_policy() {
        let status = resolve_updater_status(None, None, Some(json!({ "minVersion": "1.0.0" })));
        assert_eq!(
            status,
            UpdaterStatus {
                configured: false,
                mandatory_policy: None,
                can_check_updates: false,
                endpoint: None,
            }
        );

        let missing_key = resolve_updater_status(Some("https://updates.example.com"), Some("  "), None);
        assert!(!missing_key.configured);
        assert!(!missing_key.can_check_updates);
    }

    #[test]
    fn configured_feed_enables_checks_and_preserves_policy() {
        let policy = json!({ "mandatory": true });
        let status = resolve_updater_status(
            Some("https://updates.ghostmetal.io/latest.json"),
            Some("dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk="),
            Some(policy.clone()),
        );
        assert_eq!(
            status,
            UpdaterStatus {
                configured: true,
                mandatory_policy: Some(policy),
                can_check_updates: true,
                endpoint: Some("https://updates.ghostmetal.io/latest.json".to_string()),
            }
        );
    }
}
