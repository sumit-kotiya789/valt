//! Narrow file access for the web view.
//!
//! The UI never gets a general file-system API. It can only touch:
//! - paths the user picked in a native dialog (or opened via the OS / recent list), plus the
//!   fixed sibling names the crash-safe save protocol needs (.tmp, .bak, .corrupt-N,
//!   .pre-replace-YYYYMMDD-HHMM.vault[.tmp]);
//! - read-only picks (export files, backups to verify, keyfiles);
//! - staging / open-externally temp files this module created itself.
//!
//! Binary data crosses IPC as base64 inside JSON: the CSP keeps connect-src 'none', which
//! routes Tauri IPC over postMessage (the custom-protocol transport is a fetch()).
//!
//! Android: picked files are Storage Access Framework documents (content:// URIs with a
//! persisted grant). Only the document itself lives at the URI; the save protocol's siblings
//! (.tmp, .bak, ...) live in app-private storage, and "renaming" across the two is a copy that is
//! read back and compared before the source is removed.

use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime, State};

const MAX_READ: u64 = 64 << 20;
const MAX_RECENTS: usize = 10;

#[derive(Default)]
pub struct Files {
    /// Base paths the user granted read/write on (with allowed sibling suffixes).
    rw: Mutex<HashSet<String>>,
    /// Exact paths granted for reading only.
    ro: Mutex<HashSet<String>>,
    handles: Mutex<HashMap<u32, Arc<File>>>,
    /// Open-externally temp files by handle id.
    ext: Mutex<HashMap<u32, PathBuf>>,
    next: AtomicU32,
    /// Vault path passed by the OS (file association / second instance), not yet consumed.
    pending: Mutex<Option<Picked>>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Picked {
    pub path: String,
    pub name: String,
}

#[derive(Serialize)]
pub struct Opened {
    id: u32,
    size: u64,
}

pub(crate) type Res<T> = Result<T, String>;

pub(crate) fn io_err(e: io::Error) -> String {
    // kind only: never echo paths or data into errors
    format!("io: {:?}", e.kind())
}

/// Sibling names the save/backup protocol creates next to a granted path.
fn suffix_ok(s: &str) -> bool {
    let digits = |d: &str| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit());
    if s.is_empty() || s == ".tmp" || s == ".bak" {
        return true;
    }
    if let Some(d) = s.strip_prefix(".corrupt-") {
        return digits(d) && d.len() <= 16;
    }
    if let Some(r) = s.strip_prefix(".pre-replace-") {
        let r = r.strip_suffix(".tmp").unwrap_or(r);
        if let Some(stamp) = r.strip_suffix(".vault") {
            let (a, b) = stamp.split_at(stamp.len().min(8));
            return a.len() == 8
                && digits(a)
                && b.len() == 5
                && b.starts_with('-')
                && digits(&b[1..]);
        }
    }
    false
}

impl Files {
    pub fn grant_rw(&self, path: &str) {
        self.rw.lock().unwrap().insert(path.to_owned());
    }
    fn grant_ro(&self, path: &str) {
        self.ro.lock().unwrap().insert(path.to_owned());
    }
    fn check(&self, path: &str, write: bool) -> Res<()> {
        if !write && self.ro.lock().unwrap().contains(path) {
            return Ok(());
        }
        let rw = self.rw.lock().unwrap();
        if rw
            .iter()
            .any(|base| path.strip_prefix(base.as_str()).is_some_and(suffix_ok))
        {
            return Ok(());
        }
        Err("path not allowed".into())
    }
    fn handle(&self, id: u32) -> Res<Arc<File>> {
        self.handles
            .lock()
            .unwrap()
            .get(&id)
            .cloned()
            .ok_or_else(|| "bad handle".to_string())
    }
    fn add_handle(&self, f: File) -> u32 {
        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        self.handles.lock().unwrap().insert(id, Arc::new(f));
        id
    }
    pub fn set_pending(&self, p: Picked) {
        *self.pending.lock().unwrap() = Some(p);
    }
    /// Where a granted path really lives (checks the grant first).
    fn target<R: Runtime>(&self, app: &AppHandle<R>, path: &str, write: bool) -> Res<Target> {
        self.check(path, write)?;
        #[cfg(target_os = "android")]
        if path.starts_with("content://") {
            if self.ro.lock().unwrap().contains(path) {
                return Ok(Target::Doc(path.to_owned()));
            }
            let rw = self.rw.lock().unwrap();
            let (base, suffix) = rw
                .iter()
                .filter(|b| b.starts_with("content://"))
                .find_map(|b| {
                    path.strip_prefix(b.as_str())
                        .filter(|s| suffix_ok(s))
                        .map(|s| (b.clone(), s.to_owned()))
                })
                .ok_or("path not allowed")?;
            if suffix.is_empty() {
                return Ok(Target::Doc(base));
            }
            let dir = area(app, "saf")?;
            return Ok(Target::Real(
                dir.join(format!("{:016x}{suffix}", fnv1a(&base))),
            ));
        }
        let _ = app;
        Ok(Target::Real(PathBuf::from(path)))
    }
}

pub(crate) enum Target {
    Real(PathBuf),
    #[cfg(target_os = "android")]
    Doc(String),
}

/// Stable name for a document's private siblings (must not change between app versions).
#[cfg(target_os = "android")]
fn fnv1a(s: &str) -> u64 {
    s.bytes().fold(0xcbf29ce484222325, |h, b| {
        (h ^ b as u64).wrapping_mul(0x100000001b3)
    })
}

pub(crate) fn read_at(f: &File, buf: &mut [u8], mut off: u64) -> io::Result<()> {
    let mut done = 0;
    while done < buf.len() {
        #[cfg(windows)]
        let n = std::os::windows::fs::FileExt::seek_read(f, &mut buf[done..], off)?;
        #[cfg(unix)]
        let n = std::os::unix::fs::FileExt::read_at(f, &mut buf[done..], off)?;
        if n == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        done += n;
        off += n as u64;
    }
    Ok(())
}

pub(crate) fn write_at(f: &File, mut buf: &[u8], mut off: u64) -> io::Result<()> {
    while !buf.is_empty() {
        #[cfg(windows)]
        let n = std::os::windows::fs::FileExt::seek_write(f, buf, off)?;
        #[cfg(unix)]
        let n = std::os::unix::fs::FileExt::write_at(f, buf, off)?;
        if n == 0 {
            return Err(io::ErrorKind::WriteZero.into());
        }
        buf = &buf[n..];
        off += n as u64;
    }
    Ok(())
}

fn file_name(p: &Path) -> String {
    p.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

pub fn picked(p: &Path) -> Picked {
    Picked {
        path: p.to_string_lossy().into_owned(),
        name: file_name(p),
    }
}

// ------------------------------------------------------------------ recents

fn recents_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("recent.json"))
}

fn load_recents<R: Runtime>(app: &AppHandle<R>) -> Vec<Picked> {
    recents_path(app)
        .and_then(|p| fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn save_recents<R: Runtime>(app: &AppHandle<R>, list: &[Picked]) {
    if let Some(p) = recents_path(app) {
        if let Some(d) = p.parent() {
            let _ = fs::create_dir_all(d);
        }
        if let Ok(b) = serde_json::to_vec(list) {
            let tmp = p.with_extension("json.tmp");
            if fs::write(&tmp, b).is_ok() {
                let _ = fs::rename(tmp, p);
            }
        }
    }
}

pub fn remember<R: Runtime>(app: &AppHandle<R>, p: &Picked) {
    let mut list = load_recents(app);
    list.retain(|r| r.path != p.path);
    list.insert(0, p.clone());
    list.truncate(MAX_RECENTS);
    save_recents(app, &list);
}

// ------------------------------------------------------------------ dialogs

#[derive(Clone, Copy)]
enum Pick {
    /// existing vault: read+write, remembered
    Vault,
    /// new vault: read+write, remembered
    Create,
    /// any file, read only
    Read,
    /// save target, read+write
    Save,
}

#[cfg(desktop)]
fn native_pick<R: Runtime>(
    app: &AppHandle<R>,
    kind: Pick,
    name: &str,
    accept: &[String],
) -> Res<Option<Picked>> {
    use tauri_plugin_dialog::DialogExt;
    let d = app.dialog().file();
    let fp = match kind {
        Pick::Vault => d.add_filter("Vault", &["vault"]).blocking_pick_file(),
        Pick::Create => d
            .add_filter("Vault", &["vault"])
            .set_file_name(name)
            .blocking_save_file(),
        Pick::Save => d.set_file_name(name).blocking_save_file(),
        Pick::Read => {
            let exts: Vec<&str> = accept
                .iter()
                .map(|s| s.as_str())
                .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric()))
                .collect();
            if exts.is_empty() {
                d
            } else {
                d.add_filter("Files", &exts)
            }
            .blocking_pick_file()
        }
    };
    let Some(fp) = fp else { return Ok(None) };
    Ok(Some(picked(
        &fp.into_path().map_err(|_| "unsupported path")?,
    )))
}

#[cfg(target_os = "android")]
fn native_pick<R: Runtime>(
    app: &AppHandle<R>,
    kind: Pick,
    name: &str,
    _accept: &[String],
) -> Res<Option<Picked>> {
    let create = matches!(kind, Pick::Create | Pick::Save).then(|| name.to_owned());
    crate::android::pick(app, create, matches!(kind, Pick::Vault | Pick::Create))
}

fn pick<R: Runtime>(
    app: &AppHandle<R>,
    files: &Files,
    kind: Pick,
    name: &str,
    accept: &[String],
) -> Res<Option<Picked>> {
    let Some(p) = native_pick(app, kind, name, accept)? else {
        return Ok(None);
    };
    match kind {
        Pick::Read => files.grant_ro(&p.path),
        _ => files.grant_rw(&p.path),
    }
    if matches!(kind, Pick::Vault | Pick::Create) {
        remember(app, &p);
    }
    Ok(Some(p))
}

#[tauri::command]
pub async fn pick_vault<R: Runtime>(
    app: AppHandle<R>,
    files: State<'_, Files>,
) -> Res<Option<Picked>> {
    pick(&app, &files, Pick::Vault, "", &[])
}

#[tauri::command]
pub async fn pick_create<R: Runtime>(
    app: AppHandle<R>,
    files: State<'_, Files>,
    name: String,
) -> Res<Option<Picked>> {
    pick(&app, &files, Pick::Create, &name, &[])
}

#[tauri::command]
pub async fn pick_file<R: Runtime>(
    app: AppHandle<R>,
    files: State<'_, Files>,
    accept: Vec<String>,
) -> Res<Option<Picked>> {
    pick(&app, &files, Pick::Read, "", &accept)
}

#[tauri::command]
pub async fn pick_save<R: Runtime>(
    app: AppHandle<R>,
    files: State<'_, Files>,
    name: String,
) -> Res<Option<Picked>> {
    pick(&app, &files, Pick::Save, &name, &[])
}

fn still_there<R: Runtime>(app: &AppHandle<R>, path: &str) -> bool {
    #[cfg(target_os = "android")]
    if path.starts_with("content://") {
        return crate::android::doc_exists(app, path);
    }
    let _ = app;
    Path::new(path).exists()
}

#[tauri::command(async)]
pub fn recent_list<R: Runtime>(app: AppHandle<R>) -> Vec<Picked> {
    load_recents(&app)
        .into_iter()
        .filter(|r| still_there(&app, &r.path))
        .collect()
}

#[tauri::command]
pub fn recent_open<R: Runtime>(
    app: AppHandle<R>,
    files: State<'_, Files>,
    path: String,
) -> Option<Picked> {
    let p = load_recents(&app).into_iter().find(|r| r.path == path)?;
    files.grant_rw(&p.path);
    remember(&app, &p);
    Some(p)
}

#[tauri::command(async)]
pub fn recent_forget<R: Runtime>(app: AppHandle<R>, path: String) {
    let mut list = load_recents(&app);
    if !list.iter().any(|r| r.path == path) {
        return;
    }
    list.retain(|r| r.path != path);
    save_recents(&app, &list);
    #[cfg(target_os = "android")]
    if path.starts_with("content://") {
        crate::android::forget(&app, &path);
    }
}

#[tauri::command]
pub fn take_open_request(files: State<'_, Files>) -> Option<Picked> {
    files.pending.lock().unwrap().take()
}

// ------------------------------------------------------------------ file handles

#[tauri::command(async)]
pub fn fs_exists<R: Runtime>(
    app: AppHandle<R>,
    files: State<'_, Files>,
    path: String,
) -> Res<bool> {
    Ok(match files.target(&app, &path, false)? {
        Target::Real(p) => p.is_file(),
        #[cfg(target_os = "android")]
        Target::Doc(u) => crate::android::doc_exists(&app, &u),
    })
}

fn open_real(p: &Path, mode: &str) -> io::Result<File> {
    match mode {
        "r" => File::open(p),
        "w" => File::create(p),
        _ => OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(true)
            .open(p),
    }
}

/// mode: "r" read, "w" create/truncate for writing, "rw" create/truncate read+write.
#[tauri::command(async)]
pub fn fs_open<R: Runtime>(
    app: AppHandle<R>,
    files: State<'_, Files>,
    path: String,
    mode: String,
) -> Res<Opened> {
    if !matches!(mode.as_str(), "r" | "w" | "rw") {
        return Err("bad mode".into());
    }
    let f = match files.target(&app, &path, mode != "r")? {
        Target::Real(p) => open_real(&p, &mode).map_err(io_err)?,
        #[cfg(target_os = "android")]
        Target::Doc(u) => {
            crate::android::open_doc(&app, &u, if mode == "w" { "rwt" } else { &mode })?
        }
    };
    let size = f.metadata().map_err(io_err)?.len();
    Ok(Opened {
        id: files.add_handle(f),
        size,
    })
}

#[tauri::command(async)]
pub fn fs_read(files: State<'_, Files>, id: u32, offset: u64, len: u64) -> Res<String> {
    if len > MAX_READ {
        return Err("read too large".into());
    }
    let f = files.handle(id)?;
    let mut buf = vec![0u8; len as usize];
    read_at(&f, &mut buf, offset).map_err(io_err)?;
    Ok(B64.encode(&buf))
}

#[tauri::command(async)]
pub fn fs_write(files: State<'_, Files>, id: u32, offset: u64, data: String) -> Res<()> {
    let f = files.handle(id)?;
    let buf = B64.decode(data.as_bytes()).map_err(|_| "bad data")?;
    write_at(&f, &buf, offset).map_err(io_err)
}

#[tauri::command(async)]
pub fn fs_sync(files: State<'_, Files>, id: u32) -> Res<()> {
    files.handle(id)?.sync_all().map_err(io_err)
}

#[tauri::command]
pub fn fs_close(files: State<'_, Files>, id: u32) {
    files.handles.lock().unwrap().remove(&id);
}

/// Make a rename durable: fsync the directory (POSIX). Windows has no directory fsync.
pub(crate) fn sync_dir(p: &Path) {
    #[cfg(unix)]
    if let Some(d) = p.parent() {
        if let Ok(f) = File::open(d) {
            let _ = f.sync_all();
        }
    }
    #[cfg(not(unix))]
    let _ = p;
}

#[tauri::command(async)]
pub fn fs_rename<R: Runtime>(
    app: AppHandle<R>,
    files: State<'_, Files>,
    from: String,
    to: String,
) -> Res<()> {
    let a = files.target(&app, &from, true)?;
    let b = files.target(&app, &to, true)?;
    match (a, b) {
        (Target::Real(a), Target::Real(b)) => {
            fs::rename(&a, &b).map_err(io_err)?;
            sync_dir(&b);
            Ok(())
        }
        #[cfg(target_os = "android")]
        (a, b) => crate::android::move_across(&app, a, b),
    }
}

#[tauri::command(async)]
pub fn fs_remove<R: Runtime>(app: AppHandle<R>, files: State<'_, Files>, path: String) -> Res<()> {
    match files.target(&app, &path, true)? {
        Target::Real(p) => match fs::remove_file(&p) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(io_err(e)),
            _ => Ok(()),
        },
        #[cfg(target_os = "android")]
        Target::Doc(_) => Err("cannot delete a document".into()),
    }
}

// ------------------------------------------------------------------ temp areas

fn unique() -> String {
    static N: AtomicU64 = AtomicU64::new(0);
    let t = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!(
        "{t:x}-{}-{}",
        std::process::id(),
        N.fetch_add(1, Ordering::Relaxed)
    )
}

pub(crate) fn area<R: Runtime>(app: &AppHandle<R>, name: &str) -> Res<PathBuf> {
    let d = app
        .path()
        .app_cache_dir()
        .map_err(|_| "no cache dir")?
        .join(name);
    fs::create_dir_all(&d).map_err(io_err)?;
    Ok(d)
}

/// Ciphertext-only scratch file for blobs added before the next save.
#[tauri::command(async)]
pub fn staging_create<R: Runtime>(app: AppHandle<R>, files: State<'_, Files>) -> Res<String> {
    let p = area(&app, "staging")?.join(format!("{}.stage", unique()));
    let s = p.to_string_lossy().into_owned();
    files.grant_rw(&s);
    Ok(s)
}

/// File name for a decrypted temp copy: no separators, no leading dots, no Windows device names.
fn temp_name(name: &str) -> String {
    let safe: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || "._- ".contains(c) {
                c
            } else {
                '_'
            }
        })
        .collect();
    let safe = safe.trim_start_matches('.').trim_end_matches(['.', ' ']);
    // CON, NUL, COM1... would open a device instead of a file on Windows
    let stem = safe
        .split('.')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_uppercase();
    let device = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit());
    if safe.is_empty() {
        "file".into()
    } else if device {
        format!("_{safe}")
    } else {
        safe.into()
    }
}

/// Creates a temp file for "open in another app" and returns a write handle to it.
#[tauri::command(async)]
pub fn ext_create<R: Runtime>(
    app: AppHandle<R>,
    files: State<'_, Files>,
    name: String,
) -> Res<Opened> {
    let safe = temp_name(&name);
    let dir = area(&app, "open")?.join(unique());
    fs::create_dir_all(&dir).map_err(io_err)?;
    let p = dir.join(safe);
    let f = File::create(&p).map_err(io_err)?;
    let id = files.add_handle(f);
    files.ext.lock().unwrap().insert(id, p);
    Ok(Opened { id, size: 0 })
}

#[tauri::command(async)]
pub fn ext_launch<R: Runtime>(app: AppHandle<R>, files: State<'_, Files>, id: u32) -> Res<()> {
    let p = files
        .ext
        .lock()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or("bad handle")?;
    if let Some(f) = files.handles.lock().unwrap().remove(&id) {
        f.sync_all().map_err(io_err)?;
    }
    open_with_os(&app, &p)
}

/// Hands the open vault file to the OS so the user can carry it to another device (offline
/// sync): Android opens the share sheet (Quick Share, Bluetooth...), desktop shows the file
/// selected in its folder. Only an exact path the user granted: never a sibling or anything
/// else. The file is already encrypted.
#[tauri::command(async)]
pub fn vault_share<R: Runtime>(
    app: AppHandle<R>,
    files: State<'_, Files>,
    path: String,
    title: String,
) -> Res<()> {
    if !files.rw.lock().unwrap().contains(&path) {
        return Err("path not allowed".into());
    }
    share_with_os(&app, &path, &title)
}

#[cfg(desktop)]
fn share_with_os<R: Runtime>(app: &AppHandle<R>, path: &str, _title: &str) -> Res<()> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .reveal_item_in_dir(path)
        .map_err(|_| "could not open".to_string())
}

#[cfg(target_os = "android")]
fn share_with_os<R: Runtime>(app: &AppHandle<R>, path: &str, title: &str) -> Res<()> {
    crate::android::share(app, path, title)
}

#[cfg(all(mobile, not(target_os = "android")))]
fn share_with_os<R: Runtime>(_app: &AppHandle<R>, _path: &str, _title: &str) -> Res<()> {
    Err("not supported".into())
}

#[cfg(desktop)]
fn open_with_os<R: Runtime>(app: &AppHandle<R>, p: &Path) -> Res<()> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_path(p.to_string_lossy(), None::<&str>)
        .map_err(|_| "could not open".to_string())
}

#[cfg(mobile)]
fn open_with_os<R: Runtime>(_app: &AppHandle<R>, _p: &Path) -> Res<()> {
    Err("not supported".into())
}

/// Best effort: overwrite every temp plaintext with zeros, then delete it. Files still held
/// open by another app (Windows) may survive until the next wipe.
pub fn wipe_dir(d: &Path) {
    let Ok(entries) = fs::read_dir(d) else { return };
    for e in entries.flatten() {
        let p = e.path();
        if p.is_dir() {
            wipe_dir(&p);
            let _ = fs::remove_dir(&p);
        } else {
            if let (Ok(f), Ok(m)) = (OpenOptions::new().write(true).open(&p), e.metadata()) {
                let zeros = vec![0u8; 1 << 16];
                let mut off = 0u64;
                while off < m.len() {
                    let n = (m.len() - off).min(zeros.len() as u64) as usize;
                    if write_at(&f, &zeros[..n], off).is_err() {
                        break;
                    }
                    off += n as u64;
                }
                let _ = f.sync_all();
            }
            let _ = fs::remove_file(&p);
        }
    }
}

#[tauri::command(async)]
pub fn ext_wipe<R: Runtime>(app: AppHandle<R>, files: State<'_, Files>) {
    let ids: Vec<u32> = files
        .ext
        .lock()
        .unwrap()
        .drain()
        .map(|(id, _)| id)
        .collect();
    let mut h = files.handles.lock().unwrap();
    for id in ids {
        h.remove(&id);
    }
    drop(h);
    if let Ok(d) = area(&app, "open") {
        wipe_dir(&d);
    }
}

/// Startup / exit cleanup of both temp areas (staging holds ciphertext only).
pub fn clean_temp<R: Runtime>(app: &AppHandle<R>) {
    for name in ["open", "staging"] {
        if let Ok(d) = area(app, name) {
            wipe_dir(&d);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn suffixes() {
        for ok in [
            "",
            ".tmp",
            ".bak",
            ".corrupt-1733220000000",
            ".pre-replace-20261203-1215.vault",
            ".pre-replace-20261203-1215.vault.tmp",
        ] {
            assert!(suffix_ok(ok), "{ok}");
        }
        for bad in [
            "/x",
            "\\..\\x",
            ".tmp/../x",
            ".corrupt-",
            ".corrupt-12a",
            ".pre-replace-2026120-1215.vault",
            ".pre-replace-20261203-1215.exe",
            ".bak.exe",
            "x",
        ] {
            assert!(!suffix_ok(bad), "{bad}");
        }
    }

    #[test]
    fn temp_names() {
        assert_eq!(temp_name("report.pdf"), "report.pdf");
        assert_eq!(temp_name("../../etc/passwd"), "_.._etc_passwd");
        assert_eq!(temp_name(r"..\x.txt"), "_x.txt");
        assert_eq!(temp_name("con.txt"), "_con.txt");
        assert_eq!(temp_name("NUL"), "_NUL");
        assert_eq!(temp_name("com7.log"), "_com7.log");
        assert_eq!(temp_name("compact.log"), "compact.log");
        assert_eq!(temp_name("..."), "file");
        assert_eq!(temp_name("a.txt. "), "a.txt");
    }

    #[test]
    fn allowlist() {
        let f = Files::default();
        f.grant_rw("C:\\v\\a.vault");
        f.grant_ro("C:\\v\\key.keyfile");
        assert!(f.check("C:\\v\\a.vault", true).is_ok());
        assert!(f.check("C:\\v\\a.vault.bak", true).is_ok());
        assert!(f.check("C:\\v\\a.vault2", true).is_err());
        assert!(f.check("C:\\v\\a.vault\\..\\b", true).is_err());
        assert!(f.check("C:\\v\\key.keyfile", false).is_ok());
        assert!(f.check("C:\\v\\key.keyfile", true).is_err());
        assert!(f.check("C:\\v\\key.keyfile.tmp", false).is_err());
    }
}
