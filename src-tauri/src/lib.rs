pub mod cli;
pub mod memory;
pub mod proxy;
pub mod pty;
pub mod rpc_bridge;
pub mod security;
pub mod sidecar;
pub mod transport;
pub mod updater;
pub mod vault;
pub mod window_resize;
pub mod workspace;

use pty::PtyManager;
use sidecar::SidecarState;
use tauri::Manager;
use transport::TransportManager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(
            tauri::plugin::Builder::<tauri::Wry, ()>::new("gm-navigation-guard")
                .on_navigation(|webview, url| {
                    let port = webview
                        .app_handle()
                        .try_state::<SidecarState>()
                        .and_then(|s| s.active_port());
                    security::is_allowed_navigation_url(url, port)
                })
                .build(),
        )
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                window_resize::install_resize_hold(&window);
            }
            if updater::updater_status_from_config(app.handle()).configured {
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            Ok(())
        })
        .manage(SidecarState::new())
        .manage(PtyManager::new())
        .manage(TransportManager::new())
        .invoke_handler(tauri::generate_handler![
            sidecar::sidecar_bootstrap,
            sidecar::sidecar_status,
            vault::vault_get,
            vault::vault_set,
            vault::vault_delete,
            vault::vault_migrate_dpapi,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            proxy::proxy_system_settings,
            updater::updater_status,
            memory::memory_put,
            memory::memory_search,
            memory::memory_list,
            memory::memory_delete,
            memory::memory_status,
            workspace::workspace_search,
            workspace::workspace_index_stats,
            transport::transport_chat_stream,
            transport::transport_cancel,
            transport::transport_telemetry_snapshot,
        ])
        .build(tauri::generate_context!())
        .expect("error while building GhostMetal Tauri application");

    let shutdown_all = |app_handle: &tauri::AppHandle| {
        if let Some(transport_mgr) = app_handle.try_state::<TransportManager>() {
            transport_mgr.cancel_all();
        }
        if let Some(pty_mgr) = app_handle.try_state::<PtyManager>() {
            pty_mgr.kill_all();
        }
        if let Some(sidecar) = app_handle.try_state::<SidecarState>() {
            sidecar.shutdown();
        }
    };

    app.run(move |app_handle, event| match event {
        tauri::RunEvent::WindowEvent {
            event: tauri::WindowEvent::Destroyed,
            ..
        } => {
            if app_handle.webview_windows().is_empty() {
                shutdown_all(app_handle);
            }
        }
        tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit => {
            shutdown_all(app_handle);
        }
        _ => {}
    });
}
