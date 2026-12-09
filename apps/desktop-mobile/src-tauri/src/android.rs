//! Android bridge to the Kotlin half (android/VaultPlugin.kt). Only Rust calls it: the plugin's
//! commands are not granted to the web view in any capability.

use std::fs::{self, File};
use std::os::fd::FromRawFd;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{AppHandle, Manager, Runtime};

use crate::files::{io_err, read_at, write_at, Picked, Res, Target};

pub struct Native<R: Runtime>(PluginHandle<R>);

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("vaultnative")
        .setup(|app, api| {
            let h = api.register_android_plugin("app.vaultshell", "VaultPlugin")?;
            app.manage(Native(h));
            Ok(())
        })
        .build()
}

pub fn run<R: Runtime, T: DeserializeOwned>(
    app: &AppHandle<R>,
    cmd: &str,
    args: impl Serialize,
) -> Res<T> {
    app.state::<Native<R>>()
        .0
        .run_mobile_plugin(cmd, args)
        .map_err(|e| match e {
            tauri::plugin::mobile::PluginInvokeError::InvokeRejected(r) => {
                r.message.unwrap_or_else(|| "native call failed".into())
            }
            _ => "native call failed".into(),
        })
}

#[derive(Deserialize)]
struct PickOut {
    uri: Option<String>,
    name: Option<String>,
}

pub fn pick<R: Runtime>(
    app: &AppHandle<R>,
    create: Option<String>,
    persist: bool,
) -> Res<Option<Picked>> {
    let o: PickOut = run(app, "pick", json!({ "create": create, "persist": persist }))?;
    Ok(o.uri.map(|path| Picked {
        path,
        name: o.name.unwrap_or_else(|| "vault".into()),
    }))
}

#[derive(Deserialize)]
struct Fd {
    fd: i32,
}

/// mode: "r", "rw" or "rwt" (truncate).
pub fn open_doc<R: Runtime>(app: &AppHandle<R>, uri: &str, mode: &str) -> Res<File> {
    let o: Fd = run(app, "openFd", json!({ "uri": uri, "mode": mode }))?;
    if o.fd < 0 {
        return Err("io: bad descriptor".into());
    }
    // SAFETY: the Kotlin side detached this descriptor from its ParcelFileDescriptor and
    // handed ownership to us; nothing else will close it.
    Ok(unsafe { File::from_raw_fd(o.fd) })
}

#[derive(Deserialize)]
struct Value {
    value: bool,
}

pub fn doc_exists<R: Runtime>(app: &AppHandle<R>, uri: &str) -> bool {
    run::<_, Value>(app, "exists", json!({ "uri": uri }))
        .map(|v| v.value)
        .unwrap_or(false)
}

pub fn forget<R: Runtime>(app: &AppHandle<R>, uri: &str) {
    let _ = run::<_, serde_json::Value>(app, "forget", json!({ "uri": uri }));
}

const CHUNK: usize = 1 << 20;

fn copy(src: &File, dst: &File) -> Res<u64> {
    let len = src.metadata().map_err(io_err)?.len();
    let mut buf = vec![0u8; CHUNK];
    let mut off = 0u64;
    while off < len {
        let n = (len - off).min(CHUNK as u64) as usize;
        read_at(src, &mut buf[..n], off).map_err(io_err)?;
        write_at(dst, &buf[..n], off).map_err(io_err)?;
        off += n as u64;
    }
    Ok(len)
}

fn same(a: &File, b: &File, len: u64) -> Res<bool> {
    if b.metadata().map_err(io_err)?.len() != len {
        return Ok(false);
    }
    let (mut x, mut y) = (vec![0u8; CHUNK], vec![0u8; CHUNK]);
    let mut off = 0u64;
    while off < len {
        let n = (len - off).min(CHUNK as u64) as usize;
        read_at(a, &mut x[..n], off).map_err(io_err)?;
        read_at(b, &mut y[..n], off).map_err(io_err)?;
        if x[..n] != y[..n] {
            return Ok(false);
        }
        off += n as u64;
    }
    Ok(true)
}

/// "Rename" between a SAF document and app-private storage (SAF has no sibling renames).
/// - document -> private (.bak / .corrupt-N): copy out; the document stays until it is
///   overwritten by the following tmp -> document step.
/// - private (.tmp) -> document: copy in, read the document back and compare, then delete the
///   tmp. If anything fails the tmp survives, and open() finishes the save from it.
pub fn move_across<R: Runtime>(app: &AppHandle<R>, from: Target, to: Target) -> Res<()> {
    match (from, to) {
        (Target::Doc(u), Target::Real(b)) => {
            let src = open_doc(app, &u, "r")?;
            let mut part = b.clone().into_os_string();
            part.push(".part");
            let dst = File::create(&part).map_err(io_err)?;
            copy(&src, &dst)?;
            dst.sync_all().map_err(io_err)?;
            fs::rename(&part, &b).map_err(io_err)
        }
        (Target::Real(a), Target::Doc(u)) => {
            let src = File::open(&a).map_err(io_err)?;
            let len = {
                let dst = open_doc(app, &u, "rwt")?;
                let len = copy(&src, &dst)?;
                // providers backed by a pipe (cloud) reject fsync; the read-back below is the check
                let _ = dst.sync_all();
                len
            };
            let back = open_doc(app, &u, "r")?;
            if !same(&src, &back, len)? {
                return Err("io: document did not keep the written data".into());
            }
            drop(src);
            fs::remove_file(&a).map_err(io_err)
        }
        (Target::Real(a), Target::Real(b)) => fs::rename(a, b).map_err(io_err),
        (Target::Doc(_), Target::Doc(_)) => Err("unsupported rename".into()),
    }
}

/// Bar icon colour for the in-app theme; returns whether OS animations are on.
pub fn system_ui<R: Runtime>(app: &AppHandle<R>, light: bool) -> Res<bool> {
    let v: Value = run(app, "systemUi", json!({ "light": light }))?;
    Ok(v.value)
}

/// Copies a secret natively (hidden from the clipboard preview) and clears it after
/// `clear_after_ms`, even if the app is frozen in the background.
pub fn clip_copy<R: Runtime>(
    app: &AppHandle<R>,
    text: &str,
    clear_after_ms: u64,
    note: &str,
    channel: &str,
) -> Res<()> {
    run::<_, serde_json::Value>(
        app,
        "clipCopy",
        json!({ "text": text, "clearAfterMs": clear_after_ms, "note": note, "channel": channel }),
    )
    .map(|_| ())
}

/// Opens the share sheet for a vault document the user picked (Quick Share, Bluetooth...).
pub fn share<R: Runtime>(app: &AppHandle<R>, uri: &str, title: &str) -> Res<()> {
    run::<_, serde_json::Value>(app, "share", json!({ "uri": uri, "title": title })).map(|_| ())
}

/// Clears the clipboard now if it still holds our clip, and cancels the pending clear.
pub fn clip_clear<R: Runtime>(app: &AppHandle<R>) -> Res<()> {
    run::<_, serde_json::Value>(app, "clipClear", json!({})).map(|_| ())
}
