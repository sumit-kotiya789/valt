//! Biometric unlock (Android only). The vault key is sealed by an Android Keystore key that
//! needs a strong biometric for each use; see android/VaultPlugin.kt. On desktop every command
//! reports "not available" and the UI hides the option.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Runtime};

use crate::files::Res;

#[derive(Serialize, Deserialize, Default)]
pub struct Loaded {
    /// base64 vault key, absent when not enrolled or cancelled
    pub data: Option<String>,
    /// biometrics changed since enrolment: the stored key was destroyed
    #[serde(default)]
    pub invalidated: bool,
}

#[cfg(target_os = "android")]
mod imp {
    use super::*;
    use crate::android::run;
    use serde_json::json;

    #[derive(Deserialize)]
    struct Value {
        value: bool,
    }

    pub fn available<R: Runtime>(app: &AppHandle<R>) -> bool {
        run::<_, Value>(app, "bioAvailable", json!({}))
            .map(|v| v.value)
            .unwrap_or(false)
    }
    pub fn enabled<R: Runtime>(app: &AppHandle<R>, id: &str) -> bool {
        run::<_, Value>(app, "bioEnabled", json!({ "id": id }))
            .map(|v| v.value)
            .unwrap_or(false)
    }
    pub fn store<R: Runtime>(
        app: &AppHandle<R>,
        id: &str,
        key: &str,
        title: &str,
        cancel: &str,
    ) -> Res<()> {
        run::<_, serde_json::Value>(
            app,
            "bioStore",
            json!({ "id": id, "data": key, "title": title, "cancel": cancel }),
        )
        .map(|_| ())
    }
    pub fn load<R: Runtime>(
        app: &AppHandle<R>,
        id: &str,
        title: &str,
        cancel: &str,
    ) -> Res<Loaded> {
        run(
            app,
            "bioLoad",
            json!({ "id": id, "title": title, "cancel": cancel }),
        )
    }
    pub fn remove<R: Runtime>(app: &AppHandle<R>, id: &str) -> Res<()> {
        run::<_, serde_json::Value>(app, "bioRemove", json!({ "id": id })).map(|_| ())
    }
}

#[cfg(not(target_os = "android"))]
mod imp {
    use super::*;
    pub fn available<R: Runtime>(_: &AppHandle<R>) -> bool {
        false
    }
    pub fn enabled<R: Runtime>(_: &AppHandle<R>, _: &str) -> bool {
        false
    }
    pub fn store<R: Runtime>(_: &AppHandle<R>, _: &str, _: &str, _: &str, _: &str) -> Res<()> {
        Err("not available".into())
    }
    pub fn load<R: Runtime>(_: &AppHandle<R>, _: &str, _: &str, _: &str) -> Res<Loaded> {
        Ok(Loaded::default())
    }
    pub fn remove<R: Runtime>(_: &AppHandle<R>, _: &str) -> Res<()> {
        Ok(())
    }
}

#[tauri::command(async)]
pub fn bio_available<R: Runtime>(app: AppHandle<R>) -> bool {
    imp::available(&app)
}

#[tauri::command(async)]
pub fn bio_enabled<R: Runtime>(app: AppHandle<R>, id: String) -> bool {
    imp::enabled(&app, &id)
}

#[tauri::command(async)]
pub fn bio_store<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    key: String,
    title: String,
    cancel: String,
) -> Res<()> {
    imp::store(&app, &id, &key, &title, &cancel)
}

#[tauri::command(async)]
pub fn bio_load<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    title: String,
    cancel: String,
) -> Res<Loaded> {
    imp::load(&app, &id, &title, &cancel)
}

#[tauri::command(async)]
pub fn bio_remove<R: Runtime>(app: AppHandle<R>, id: String) -> Res<()> {
    imp::remove(&app, &id)
}
