use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Component, Path, PathBuf};
use zeroize::{Zeroize, Zeroizing};

pub const KEYRING_SERVICE: &str = "io.ghostmetal.desktop";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VaultMigrationResult {
    pub migrated: bool,
    pub already_in_vault: bool,
    pub legacy_present: bool,
    pub marker_present: bool,
    pub value: Option<String>,
}

/// Resolves a path lexically (without Windows `\\?\` prefix) to match Node's `path.resolve()`.
pub fn resolve_identity_path(input: &Path) -> PathBuf {
    let base = if input.is_absolute() {
        input.to_path_buf()
    } else {
        std::env::current_dir()
            .unwrap_or_else(|_| PathBuf::from("."))
            .join(input)
    };

    let mut out = PathBuf::new();
    for comp in base.components() {
        match comp {
            Component::Prefix(p) => out.push(p.as_os_str()),
            Component::RootDir => out.push(comp.as_os_str()),
            Component::CurDir => {}
            Component::ParentDir => {
                let can_pop = matches!(
                    out.components().next_back(),
                    Some(Component::Normal(_))
                );
                if can_pop {
                    out.pop();
                }
            }
            Component::Normal(seg) => out.push(seg),
        }
    }
    out
}

/// Computes `sha256(path.resolve(filename))` lowercase hex, matching `secure-store.mjs`.
pub fn keyring_account_id(key_path: &Path) -> String {
    let resolved = resolve_identity_path(key_path);
    let mut hasher = Sha256::new();
    hasher.update(resolved.to_string_lossy().as_bytes());
    hex::encode(hasher.finalize())
}

pub fn default_key_path_for_home(home: &Path) -> PathBuf {
    resolve_identity_path(&home.join("credentials").join("ghostmetal.dpapi"))
}

pub fn default_key_path() -> Result<PathBuf, String> {
    if let Ok(dsh_home) = std::env::var("DSH_HOME") {
        let trimmed = dsh_home.trim();
        if !trimmed.is_empty() {
            return Ok(PathBuf::from(trimmed)
                .join("credentials")
                .join("ghostmetal.dpapi"));
        }
    }

    #[cfg(windows)]
    {
        if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
            if !local_app_data.trim().is_empty() {
                return Ok(PathBuf::from(local_app_data)
                    .join("GhostMetal")
                    .join("credentials")
                    .join("ghostmetal.dpapi"));
            }
        }
        if let Ok(user_profile) = std::env::var("USERPROFILE") {
            if !user_profile.trim().is_empty() {
                return Ok(PathBuf::from(user_profile)
                    .join("AppData")
                    .join("Local")
                    .join("GhostMetal")
                    .join("credentials")
                    .join("ghostmetal.dpapi"));
            }
        }
        Err("Unable to resolve LOCALAPPDATA or USERPROFILE for default key path".to_string())
    }

    #[cfg(target_os = "macos")]
    {
        let home = std::env::var("HOME")
            .ok()
            .filter(|h| !h.trim().is_empty())
            .ok_or_else(|| "Unable to resolve HOME for default key path".to_string())?;
        Ok(PathBuf::from(home)
            .join("Library")
            .join("Application Support")
            .join("GhostMetal")
            .join("credentials")
            .join("ghostmetal.dpapi"))
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let base = if let Ok(xdg) = std::env::var("XDG_DATA_HOME") {
            if !xdg.trim().is_empty() {
                PathBuf::from(xdg)
            } else {
                let home = std::env::var("HOME")
                    .ok()
                    .filter(|h| !h.trim().is_empty())
                    .ok_or_else(|| "Unable to resolve HOME for default key path".to_string())?;
                PathBuf::from(home).join(".local").join("share")
            }
        } else {
            let home = std::env::var("HOME")
                .ok()
                .filter(|h| !h.trim().is_empty())
                .ok_or_else(|| "Unable to resolve HOME for default key path".to_string())?;
            PathBuf::from(home).join(".local").join("share")
        };
        Ok(base
            .join("GhostMetal")
            .join("credentials")
            .join("ghostmetal.dpapi"))
    }
}

fn resolve_target_path(key_path: Option<String>) -> Result<PathBuf, String> {
    match key_path {
        Some(p) if !p.trim().is_empty() => Ok(resolve_identity_path(Path::new(p.trim()))),
        _ => Ok(resolve_identity_path(&default_key_path()?)),
    }
}

pub fn migrated_marker_path(legacy_path: &Path) -> PathBuf {
    let mut os = legacy_path.as_os_str().to_os_string();
    os.push(".migrated");
    PathBuf::from(os)
}

pub trait VaultBackend {
    fn get_secret(&self, service: &str, account: &str) -> Result<Option<Zeroizing<String>>, String>;
    fn set_secret(&self, service: &str, account: &str, secret: &str) -> Result<(), String>;
    fn delete_secret(&self, service: &str, account: &str) -> Result<(), String>;
}

pub struct KeyringBackend;

impl VaultBackend for KeyringBackend {
    fn get_secret(&self, service: &str, account: &str) -> Result<Option<Zeroizing<String>>, String> {
        let entry = keyring::Entry::new(service, account)
            .map_err(|e| format!("Failed to open keyring entry: {e}"))?;
        match entry.get_password() {
            Ok(val) => Ok(Some(Zeroizing::new(val))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(err) => Err(format!("Keyring read failed: {err}")),
        }
    }

    fn set_secret(&self, service: &str, account: &str, secret: &str) -> Result<(), String> {
        let entry = keyring::Entry::new(service, account)
            .map_err(|e| format!("Failed to open keyring entry: {e}"))?;
        entry
            .set_password(secret)
            .map_err(|e| format!("Keyring write failed: {e}"))
    }

    fn delete_secret(&self, service: &str, account: &str) -> Result<(), String> {
        let entry = keyring::Entry::new(service, account)
            .map_err(|e| format!("Failed to open keyring entry: {e}"))?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(err) => Err(format!("Keyring delete failed: {err}")),
        }
    }
}

#[cfg(windows)]
pub mod win_dpapi {
    use super::*;
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    /// Encrypts a string using Win32 DPAPI (`CryptProtectData`) matching `dpapi.ps1`:
    /// UTF-16LE plaintext bytes -> lowercase hex ciphertext.
    pub fn protect_dpapi_hex(plaintext: &str) -> Result<String, String> {
        let mut utf16_bytes: Vec<u8> = plaintext
            .encode_utf16()
            .flat_map(|unit| unit.to_le_bytes())
            .collect();

        let in_blob = CRYPT_INTEGER_BLOB {
            cbData: u32::try_from(utf16_bytes.len())
                .map_err(|_| "Plaintext too large for DPAPI".to_string())?,
            pbData: utf16_bytes.as_mut_ptr(),
        };
        let mut out_blob = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: std::ptr::null_mut(),
        };

        let ok = unsafe {
            CryptProtectData(
                &in_blob,
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null_mut(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            )
        };
        utf16_bytes.zeroize();

        if ok == 0 || out_blob.pbData.is_null() {
            return Err("Win32 CryptProtectData failed".to_string());
        }

        let cipher_slice =
            unsafe { std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize) };
        let encoded = hex::encode(cipher_slice);
        unsafe {
            LocalFree(out_blob.pbData as *mut _);
        }
        Ok(encoded)
    }

    /// Decrypts a hex-encoded DPAPI blob directly via Win32 `CryptUnprotectData` (no PowerShell).
    pub fn unprotect_dpapi_hex(hex_cipher: &str) -> Result<Zeroizing<String>, String> {
        let mut cipher = hex::decode(hex_cipher.trim())
            .map_err(|e| format!("Invalid DPAPI hex payload: {e}"))?;
        if cipher.is_empty() {
            return Err("Empty DPAPI ciphertext".to_string());
        }

        let in_blob = CRYPT_INTEGER_BLOB {
            cbData: u32::try_from(cipher.len())
                .map_err(|_| "Ciphertext too large for DPAPI".to_string())?,
            pbData: cipher.as_mut_ptr(),
        };
        let mut out_blob = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: std::ptr::null_mut(),
        };

        let ok = unsafe {
            CryptUnprotectData(
                &in_blob,
                std::ptr::null_mut(),
                std::ptr::null(),
                std::ptr::null_mut(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            )
        };
        cipher.zeroize();

        if ok == 0 || out_blob.pbData.is_null() {
            return Err("Win32 CryptUnprotectData failed".to_string());
        }

        let result = unsafe {
            let len = out_blob.cbData as usize;
            let bytes = std::slice::from_raw_parts_mut(out_blob.pbData, len);
            let decoded = if len % 2 == 0 {
                let units: Vec<u16> = bytes
                    .chunks_exact(2)
                    .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
                    .collect();
                String::from_utf16(&units)
                    .map(Zeroizing::new)
                    .map_err(|e| format!("Invalid UTF-16LE DPAPI plaintext: {e}"))
            } else {
                Err("Odd byte length in UTF-16LE DPAPI plaintext".to_string())
            };
            bytes.zeroize();
            LocalFree(out_blob.pbData as *mut _);
            decoded
        };
        result
    }
}

pub fn migrate_dpapi_with_backend(
    backend: &dyn VaultBackend,
    service: &str,
    legacy_path: &Path,
) -> Result<VaultMigrationResult, String> {
    let resolved = resolve_identity_path(legacy_path);
    let account = keyring_account_id(&resolved);
    let marker_path = migrated_marker_path(&resolved);
    let legacy_present = resolved.is_file();
    let marker_present = marker_path.is_file();

    if let Some(existing) = backend.get_secret(service, &account)? {
        return Ok(VaultMigrationResult {
            migrated: false,
            already_in_vault: true,
            legacy_present,
            marker_present,
            value: Some(existing.as_str().to_string()),
        });
    }

    if marker_present || !legacy_present {
        return Ok(VaultMigrationResult {
            migrated: false,
            already_in_vault: false,
            legacy_present,
            marker_present,
            value: None,
        });
    }

    #[cfg(windows)]
    {
        let raw_hex = Zeroizing::new(
            std::fs::read_to_string(&resolved)
                .map_err(|e| format!("Failed reading legacy DPAPI file: {e}"))?,
        );
        let secret = win_dpapi::unprotect_dpapi_hex(raw_hex.as_str())?;
        backend.set_secret(service, &account, secret.as_str())?;
        if let Some(parent) = marker_path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        std::fs::write(&marker_path, b"migrated-to-os-vault\n")
            .map_err(|e| format!("Failed writing migration marker: {e}"))?;

        Ok(VaultMigrationResult {
            migrated: true,
            already_in_vault: false,
            legacy_present: true,
            marker_present: true,
            value: Some(secret.as_str().to_string()),
        })
    }

    #[cfg(not(windows))]
    {
        Ok(VaultMigrationResult {
            migrated: false,
            already_in_vault: false,
            legacy_present,
            marker_present,
            value: None,
        })
    }
}

pub fn vault_get_at(key_path: &Path) -> Result<Option<String>, String> {
    let resolved = resolve_identity_path(key_path);
    let migration = migrate_dpapi_with_backend(&KeyringBackend, KEYRING_SERVICE, &resolved)?;
    Ok(migration.value)
}

pub fn vault_set_at(key_path: &Path, value: &str) -> Result<(), String> {
    let resolved = resolve_identity_path(key_path);
    let account = keyring_account_id(&resolved);
    KeyringBackend.set_secret(KEYRING_SERVICE, &account, value)
}

pub fn vault_delete_at(key_path: &Path) -> Result<(), String> {
    let resolved = resolve_identity_path(key_path);
    let account = keyring_account_id(&resolved);
    KeyringBackend.delete_secret(KEYRING_SERVICE, &account)
}

pub fn vault_get_inner(key_path: Option<String>) -> Result<Option<String>, String> {
    let resolved = resolve_target_path(key_path)?;
    vault_get_at(&resolved)
}

pub fn vault_set_inner(value: String, key_path: Option<String>) -> Result<(), String> {
    let resolved = resolve_target_path(key_path)?;
    vault_set_at(&resolved, &value)
}

pub fn vault_delete_inner(key_path: Option<String>) -> Result<(), String> {
    let resolved = resolve_target_path(key_path)?;
    vault_delete_at(&resolved)
}

#[tauri::command]
pub fn vault_get(
    webview: tauri::Webview,
    sidecar: tauri::State<'_, crate::sidecar::SidecarState>,
    key_path: Option<String>,
) -> Result<Option<String>, String> {
    crate::security::assert_webview_ipc_origin(&webview, &sidecar, false)?;
    vault_get_inner(key_path)
}

#[tauri::command]
pub fn vault_set(
    webview: tauri::Webview,
    sidecar: tauri::State<'_, crate::sidecar::SidecarState>,
    value: String,
    key_path: Option<String>,
) -> Result<(), String> {
    crate::security::assert_webview_ipc_origin(&webview, &sidecar, false)?;
    vault_set_inner(value, key_path)
}

#[tauri::command]
pub fn vault_delete(
    webview: tauri::Webview,
    sidecar: tauri::State<'_, crate::sidecar::SidecarState>,
    key_path: Option<String>,
) -> Result<(), String> {
    crate::security::assert_webview_ipc_origin(&webview, &sidecar, false)?;
    vault_delete_inner(key_path)
}

#[tauri::command]
pub fn vault_migrate_dpapi(
    webview: tauri::Webview,
    sidecar: tauri::State<'_, crate::sidecar::SidecarState>,
    key_path: Option<String>,
) -> Result<VaultMigrationResult, String> {
    crate::security::assert_webview_ipc_origin(&webview, &sidecar, false)?;
    let resolved = resolve_target_path(key_path)?;
    migrate_dpapi_with_backend(&KeyringBackend, KEYRING_SERVICE, &resolved)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Mutex;

    struct MemoryVault {
        data: Mutex<HashMap<(String, String), String>>,
    }

    impl MemoryVault {
        fn new() -> Self {
            Self {
                data: Mutex::new(HashMap::new()),
            }
        }
    }

    impl VaultBackend for MemoryVault {
        fn get_secret(
            &self,
            service: &str,
            account: &str,
        ) -> Result<Option<Zeroizing<String>>, String> {
            let guard = self.data.lock().unwrap();
            Ok(guard
                .get(&(service.to_string(), account.to_string()))
                .cloned()
                .map(Zeroizing::new))
        }

        fn set_secret(&self, service: &str, account: &str, secret: &str) -> Result<(), String> {
            let mut guard = self.data.lock().unwrap();
            guard.insert(
                (service.to_string(), account.to_string()),
                secret.to_string(),
            );
            Ok(())
        }

        fn delete_secret(&self, service: &str, account: &str) -> Result<(), String> {
            let mut guard = self.data.lock().unwrap();
            guard.remove(&(service.to_string(), account.to_string()));
            Ok(())
        }
    }

    #[test]
    fn account_id_matches_node_sha256_parity() {
        // Matches Node: createHash('sha256').update(path.resolve(p)).digest('hex')
        #[cfg(windows)]
        let raw = r"C:\Users\synthetic-user\AppData\Local\GhostMetal\credentials\ghostmetal.dpapi";
        #[cfg(not(windows))]
        let raw = "/home/synthetic-user/.local/share/GhostMetal/credentials/ghostmetal.dpapi";
        let p = Path::new(raw);
        let expected = hex::encode(Sha256::digest(raw.as_bytes()));
        assert_eq!(keyring_account_id(p), expected);
    }

    #[cfg(windows)]
    #[test]
    fn dpapi_round_trip_and_read_once_migration_preserves_legacy_file() {
        let synthetic_key = ["gm1", "synthetic", "AAAAAAAAAAA"].join("_");
        let cipher_hex =
            win_dpapi::protect_dpapi_hex(&synthetic_key).expect("CryptProtectData should succeed");
        let decrypted =
            win_dpapi::unprotect_dpapi_hex(&cipher_hex).expect("CryptUnprotectData should succeed");
        assert_eq!(decrypted.as_str(), synthetic_key);

        let unique = format!(
            "gm-vault-test-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let dir = std::env::temp_dir().join(unique);
        std::fs::create_dir_all(&dir).unwrap();
        let legacy_file = dir.join("ghostmetal.dpapi");
        std::fs::write(&legacy_file, &cipher_hex).unwrap();

        let vault = MemoryVault::new();
        let test_service = "io.ghostmetal.desktop.test";

        // First migration imports into vault and writes .migrated marker without deleting legacy file.
        let first = migrate_dpapi_with_backend(&vault, test_service, &legacy_file)
            .expect("first migration should succeed");
        assert!(first.migrated);
        assert!(!first.already_in_vault);
        assert!(first.legacy_present);
        assert!(first.marker_present);
        assert_eq!(first.value.as_deref(), Some(synthetic_key.as_str()));
        assert!(legacy_file.is_file(), "legacy dpapi file must be preserved");
        assert!(migrated_marker_path(&legacy_file).is_file());

        // Second migration reads directly from vault without re-importing.
        let second = migrate_dpapi_with_backend(&vault, test_service, &legacy_file)
            .expect("second check should succeed");
        assert!(!second.migrated);
        assert!(second.already_in_vault);
        assert_eq!(second.value.as_deref(), Some(synthetic_key.as_str()));

        // If user deletes entry from vault later, marker prevents re-migration (read-once).
        let account = keyring_account_id(&legacy_file);
        vault.delete_secret(test_service, &account).unwrap();
        let third = migrate_dpapi_with_backend(&vault, test_service, &legacy_file)
            .expect("post-delete migration check should succeed");
        assert!(!third.migrated);
        assert!(!third.already_in_vault);
        assert!(third.marker_present);
        assert_eq!(third.value, None);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
