# Decisions

Each entry: what, why, consequence.

## Crypto & format

- **libsodium-wrappers-sumo 0.8.4 only, pinned exactly.** Argon2id, XChaCha20-Poly1305,
  secretstream, crypto_kdf, crypto_auth, BLAKE2b. No hand-written primitives.
- **Default KDF = Argon2id ops 2, mem 256 MiB** (`KDF_PRESETS.standard`). libsodium MODERATE
  (ops 3, 256 MiB) measured ~1.5 s in WASM on this machine; ops 2 measured ~0.94 s, inside
  the 0.5–1 s target, with the same memory hardness (the dimension that hurts GPU attackers).
  "Upgrade KDF strength" offers strong (3, 512 MiB) and maximum (4, 1 GiB). Params live in
  the header, so Android and older devices never hardcode them. Header KDF bounds (ops ≤ 64,
  mem ≤ 4 GiB) stop a crafted file from requesting absurd work.
- **Header MAC uses HMAC-SHA-512-256 (`crypto_auth`) under meta_key**, plus an unkeyed
  BLAKE2b checksum so accidental corruption is reported as "header corrupted" instead of
  "wrong password" before unlock. A deliberate header edit that recomputes the checksum
  still fails the AEAD AD (password) or the keyed MAC.
- **Index after the blob area** (spec sketch had it before): lets a save stream blobs and
  write the index, which records offsets, last. The footer points to it. See FORMAT.md.
- **Every save rewrites the whole file** (tmp → verify → rename). The spec forbids in-place
  overwrites, and copying ciphertext is IO-bound (no crypto), so it is simple and safe.
  Cost: save time grows with vault size (≈ seconds per GB on SSD). Orphaned blobs are
  still carried over until the user runs **Compact**, matching the "append-only + explicit
  compaction" requirement.
- **Save-verify decrypts only new blobs**; copied blobs are byte-identical ciphertext covered
  by the whole-file checksum that is re-read from disk. `verify --deep` decrypts everything.
- **Unlock does not hash the whole file** (would cost seconds on big vaults). Every blob read
  is AEAD-checked, so tampering still surfaces as `CORRUPT_BLOB`, never garbage. Fallback
  copies (`.bak`/`.tmp`), imports and the Verify screen do check the full checksum.
- **Recovery wrap AD excludes the KDF salt** so password changes don't need the recovery key
  (which we never keep). The recovery flag is masked out of the master-wrap AD so a recovery
  key can be added/regenerated without re-entering the password.
- **Recovery key = 32 random bytes + 2-byte BLAKE2b checksum, Base32 in 4-char groups.**
  No Argon2 needed (full entropy). Checksum catches typos early.
- **Keyfile mixing:** `KEK = BLAKE2b(key = BLAKE2b(keyfile), msg = Argon2id(...))`. Any file
  works as a keyfile; we generate 32 random bytes.
- **Passwords are NFC-normalised UTF-8** so the same password typed on Windows, macOS and an
  Android keyboard derives the same key.
- **TOTP uses WebCrypto HMAC** (SHA-1/256/512). libsodium has no HMAC-SHA1; WebCrypto is
  the platform's audited implementation, available in Node, browsers and the Tauri webview.
  Verified against RFC 6238 Appendix B vectors.
- **Locking with unsaved changes**: the index is kept encrypted in memory under a fresh nonce
  and index_key (then the key is wiped). Unlocking again restores the pending changes, so an
  auto-lock never destroys work. Staged file ciphertext stays where it is.
- **Search index is not persisted.** Searching 100k items in memory takes milliseconds;
  a per-item lowercase haystack is cached in a WeakMap while unlocked. Nothing derived from
  plaintext is ever written outside the encrypted index.

## Safety

- **Fallback order on open:** live file → `.tmp` (only if its full checksum passes) →
  `.bak`. Wrong credentials are never treated as damage. A complete `.tmp` is never older than
  the live file (each save overwrites it), so it outranks `.bak`. Opening from `.tmp`
  **finishes the interrupted save** (damaged live → `NAME.corrupt-<ms>`, `.tmp` → live);
  otherwise the next save would truncate the `.tmp` the session is reading from. When a
  session came from `.bak`, the next save keeps the damaged live file as
  `NAME.corrupt-<ms>` instead of overwriting the good `.bak`.
- **Editing during a save is allowed.** Autosave runs while you keep working, so `writeTo`
  writes a snapshot taken when it starts (one extra JSON copy of the index per save).
  `commit()` keeps whatever changed meanwhile (new staged files, header changes, the dirty
  count) for the next save, instead of the simpler "save marks everything clean". Staging is
  emptied only when nothing is staged or still being added.
- **Trash retention purge runs on open** for items deleted more than 30 days ago. Their blobs
  remain (orphaned) until Compact, and the `.bak`/backups still contain them.
- **Replace import** writes a verified `NAME.pre-replace-<stamp>.vault` copy (including unsaved
  changes) before touching anything.
- **Merge conflict** = same item id, or same kind + title in the same folder path. Identical
  content is skipped silently (no duplicate). keep-newer records the replaced state as a
  history version with a note.

## Engineering

- **No build step for core/CLI.** Node ≥ 22.18 strips TypeScript types natively; Vite and
  Vitest consume `.ts` directly. `erasableSyntaxOnly` keeps the code compatible.
- **TypeScript 6.0.3**, not 7.x: typescript-eslint 8.74 supports `<6.1`.
- **Staging interface**: ciphertext of newly added files goes to a staging area until save
  (memory on web, a hidden `.vault-staging-*` file next to the vault in the CLI, a file in
  the app cache dir on desktop/Android, wiped at startup and exit).
  Only ciphertext is ever written there. This keeps 200 MB+ imports memory-bounded
  (tested: < 100 MiB growth for a 210 MB file). Disk-backed staging creates its file on
  first use and starts a new one after each save empties it.
- **Dependencies added** (each with a reason): libsodium-wrappers-sumo (crypto),
  fast-check (fuzz/property tests, dev only), vitest/eslint/prettier/typescript (tooling).

## UI (shared React package)

- **One UI package** (`packages/ui`) consumed by the web and Tauri shells through a small
  `Platform` interface (pick/open/save files, recents, background events, biometrics).
  Screens never call platform APIs directly.
- **UI dependencies** (all pinned, all bundled, no CDN at runtime):
  - react / react-dom: UI.
  - @tanstack/react-virtual: virtualised item list and table preview (100k items).
  - @zxcvbn-ts/core + language packs: password strength meter.
  - pdfjs-dist: PDF preview. Documents are passed as bytes; the network loader is never used.
  - xlsx (SheetJS 0.20.3 from the SheetJS CDN tarball at install time): spreadsheet preview.
    npm's `xlsx@0.18.5` has known CVEs and is unmaintained there.
  - mammoth: .docx preview (to HTML, then sanitised).
  - marked + dompurify: Markdown notes. All generated HTML goes through DOMPurify with remote
    `src`/`href` stripped, and is inserted as a DOM fragment (no `dangerouslySetInnerHTML`).
  - tailwindcss + @tailwindcss/vite, vite, @vitejs/plugin-react: build only.
- **Previews are in memory only.** Decrypted bytes are wiped (`fill(0)`) on unmount; files
  over 30 MB need a click to preview. Blob URLs used for images are revoked on unmount, but
  the browser's own copies cannot be wiped (documented limit).
- **Passwords are JS strings** while typed. Strings are immutable and cannot be wiped; the
  derived keys are. This is a platform limit for every web-tech UI.
- **Wrong-password delay is cosmetic.** Exponential UI delay after 3 failures (max 60 s).
  An attacker with the file runs Argon2id offline and is not slowed by it; the real
  protection is Argon2id cost and password strength.
- **Clipboard** is cleared after 30 s only if it still holds the value we put there (or if
  reading it is not permitted). Clipboard history tools (Windows Win+V, Android keyboards)
  may keep their own copy; documented in the user guide.
- **Runtime network lockdown** (`lockdownNetwork`): fetch rejects, XHR/WebSocket/
  EventSource/WebTransport/RTCPeerConnection throw, sendBeacon returns false. fetch rejects
  rather than throws so that callers with a fallback (Tauri IPC) keep working.

## Web

- **Lowest-trust platform.** A browser tab shares a process model, extensions and the page
  origin with whoever serves the files. Docs say so.
- **File System Access API** where available (Chromium): save = serialise in memory, verify,
  write through `createWritable()` (browser swap file, atomic on close), reopen and verify
  again. Elsewhere: open via `<input type=file>`, save = download a new copy.
- **No `.bak` on web**: the FSA API cannot rename siblings. Backups are explicit downloads.
- **No browser storage.** Vaults are never put in IndexedDB/localStorage. Only UI
  preferences (theme, language) live in localStorage. Optional IndexedDB persistence from
  the spec is **not implemented** (lower risk, and FSA covers the use case).
- **CSP** is injected at build time as a `<meta>` (`connect-src 'none'`), plus `_headers`
  for hosts that support it. SRI (sha384) is added to every script/style tag. The service
  worker caches only the build's own file list and is excluded from the CSP header so it can
  fetch the shell.

## Desktop (Tauri 2)

- **No fs plugin.** The web view gets 25 narrow commands (`src-tauri/src/files.rs`). The
  Rust side keeps an allowlist: a path becomes usable only when the user picks it in a native
  dialog, opens it from the OS (file association), or it is in the recent list. Writes are
  limited to that path plus the fixed sibling names of the save protocol (`.tmp`, `.bak`,
  `.corrupt-N`, `.pre-replace-YYYYMMDD-HHMM.vault[.tmp]`). Read-only picks (exports,
  keyfiles) cannot be written. Unit tests cover the suffix rules.
- **Dialogs run on the Rust side**, so the JS dialog API is not exposed at all.
- **Capabilities**: our commands (each an explicit `allow-*` permission via the app
  manifest), `core:event:allow-listen/unlisten`, `core:window:allow-is-minimized`. Nothing
  else. No http, shell, updater, fs, clipboard or opener JS permissions.
- **CSP `connect-src 'none'` on desktop too.** Tauri's default IPC transport is a `fetch()`
  to a custom protocol; with connect-src 'none' it falls back to its postMessage transport
  (the one Android always uses). Binary data therefore crosses IPC as base64 in JSON, in
  4 MiB batches. Slower than raw bytes, but it keeps the CSP literal.
- **Navigation is locked** to the bundled UI (`on_navigation`), and `window.open` is denied
  (`on_new_window`).
- **Open in another app** decrypts into `<app cache>/open/<unique>/<name>`, opened with the OS
  default app via the opener plugin's Rust API. On lock, startup and exit those files are
  overwritten with zeros and deleted. Best effort only: the other app may have copied the
  data, SSD wear levelling may keep old blocks, and Windows cannot delete a file another
  app holds open (it is retried at the next wipe). The UI warns before opening.
- **Plugins**: dialog, single-instance (second launch focuses the window and passes the
  file), window-state (size/position only), opener (Rust-side only, desktop only).
- **Windows build toolchain**: this machine has no Windows SDK, so the installer is built with
  the `x86_64-pc-windows-gnu` Rust target and a portable MinGW-w64 (WinLibs, GCC 16,
  MSVCRT). A gnu-only linker flag (`--exclude-all-symbols`, `src-tauri/.cargo/config.toml`)
  keeps the cdylib (required for Android) from overflowing the PE export table. MSVC builds
  need no flag.
- **Identifier/name/icons** come from `branding.config.ts` via
  `apps/desktop-mobile/scripts/sync-branding.mjs`, which runs before every native build.
