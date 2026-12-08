//! Tauri shell. All vault logic and crypto live in the shared TypeScript core; this crate only
//! provides windowing, native dialogs and the narrow file commands in files.rs.
//! No network-capable plugin is linked (no http, shell, updater, fs).

#[cfg(target_os = "android")]
mod android;
mod bio;
mod files;

use std::path::{Path, PathBuf};

use files::{picked, remember, Files};

use tauri::{AppHandle, Emitter, Manager, RunEvent, Runtime, Url, WebviewWindowBuilder};

/// Only the bundled UI may be shown. Everything else (links, redirects) is refused.
fn nav_allowed(url: &Url) -> bool {
    match url.scheme() {
        "tauri" => url.host_str() == Some("localhost"),
        "http" | "https" => {
            url.host_str() == Some("tauri.localhost")
                || (cfg!(debug_assertions)
                    && url.host_str() == Some("127.0.0.1")
                    && url.port() == Some(1420))
        }
        _ => false,
    }
}

/// Android: copy a secret with a native clear timer (see android::clip_copy).
#[tauri::command(async)]
fn clip_copy<R: Runtime>(
    app: AppHandle<R>,
    text: String,
    clear_after_ms: u64,
    note: String,
    channel: String,
) -> files::Res<()> {
    #[cfg(target_os = "android")]
    return android::clip_copy(&app, &text, clear_after_ms, &note, &channel);
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, text, clear_after_ms, note, channel);
        Err("not available".into())
    }
}

/// Android: clear our clip now and cancel its timer.
#[tauri::command(async)]
fn clip_clear<R: Runtime>(app: AppHandle<R>) -> files::Res<()> {
    #[cfg(target_os = "android")]
    return android::clip_clear(&app);
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(())
    }
}

/// Android: match the status/navigation bar icons to the in-app theme. Returns whether OS
/// animations are on (false under "Remove animations"); always true elsewhere.
#[tauri::command(async)]
fn system_ui<R: Runtime>(app: AppHandle<R>, light: bool) -> bool {
    #[cfg(target_os = "android")]
    return android::system_ui(&app, light).unwrap_or(true);
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, light);
        true
    }
}

fn is_vault(p: &Path) -> bool {
    p.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("vault"))
        && p.is_file()
}

/// A vault handed to us by the OS (double-click / "Open with"): grant it and tell the UI.
fn request_open<R: Runtime>(app: &AppHandle<R>, path: &Path) {
    let p = picked(path);
    let files = app.state::<Files>();
    files.grant_rw(&p.path);
    remember(app, &p);
    files.set_pending(p);
    let _ = app.emit_to("main", "open-request", ());
}

fn vault_arg(args: &[String], cwd: &Path) -> Option<PathBuf> {
    args.iter()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .map(|a| cwd.join(a))
        .find(|p| is_vault(p))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        // must be the first plugin registered
        builder = builder
            .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.unminimize();
                    let _ = w.set_focus();
                }
                if let Some(p) = vault_arg(&args, Path::new(&cwd)) {
                    request_open(app, &p);
                }
            }))
            .plugin(tauri_plugin_window_state::Builder::new().build())
            .plugin(tauri_plugin_opener::init())
            .plugin(tauri_plugin_dialog::init());
    }
    #[cfg(target_os = "android")]
    {
        builder = builder.plugin(android::init());
    }

    let app = builder
        .manage(Files::default())
        .invoke_handler(tauri::generate_handler![
            files::pick_vault,
            files::pick_create,
            files::pick_file,
            files::pick_save,
            files::recent_list,
            files::recent_open,
            files::recent_forget,
            files::take_open_request,
            files::fs_exists,
            files::fs_open,
            files::fs_read,
            files::fs_write,
            files::fs_sync,
            files::fs_close,
            files::fs_rename,
            files::fs_remove,
            files::staging_create,
            files::ext_create,
            files::ext_launch,
            files::ext_wipe,
            files::vault_share,
            bio::bio_available,
            bio::bio_enabled,
            bio::bio_store,
            bio::bio_load,
            bio::bio_remove,
            system_ui,
            clip_copy,
            clip_clear,
        ])
        .setup(|app| {
            files::clean_temp(app.handle());
            let cfg = app
                .config()
                .app
                .windows
                .iter()
                .find(|w| w.label == "main")
                .cloned()
                .expect("main window config");
            let b =
                WebviewWindowBuilder::from_config(app.handle(), &cfg)?.on_navigation(nav_allowed);
            #[cfg(desktop)]
            let b = b.on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
            b.build()?;

            let args: Vec<String> = std::env::args().collect();
            let cwd = std::env::current_dir().unwrap_or_default();
            if let Some(p) = vault_arg(&args, &cwd) {
                request_open(app.handle(), &p);
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the app");

    app.run(|handle, event| match event {
        RunEvent::Exit => files::clean_temp(handle),
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        RunEvent::Opened { urls } => {
            if let Some(p) = urls
                .iter()
                .filter_map(|u| u.to_file_path().ok())
                .find(|p| is_vault(p))
            {
                request_open(handle, &p);
            }
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn navigation() {
        assert!(nav_allowed(
            &Url::parse("tauri://localhost/index.html").unwrap()
        ));
        assert!(nav_allowed(&Url::parse("http://tauri.localhost/").unwrap()));
        assert!(!nav_allowed(&Url::parse("https://example.com/").unwrap()));
        assert!(!nav_allowed(
            &Url::parse("http://tauri.localhost.evil.com/").unwrap()
        ));
        assert!(!nav_allowed(&Url::parse("file:///C:/x.html").unwrap()));
        assert!(!nav_allowed(&Url::parse("javascript:alert(1)").unwrap()));
    }
}
