#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn configure_linux_dmabuf_fallback() {
    #[cfg(target_os = "linux")]
    {
        let disable_flag = std::env::args().any(|arg| arg == "--disable-dmabuf")
            || std::env::var("GM_DISABLE_DMABUF").as_deref() == Ok("1");

        if disable_flag && std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
            // Preserve DISPLAY, XAUTHORITY, and DBUS_SESSION_BUS_ADDRESS for Secret Service.
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }
    }
}

fn main() {
    configure_linux_dmabuf_fallback();
    ghostmetal_desktop_lib::run();
}
