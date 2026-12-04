# Security review

Self-review by the implementer, 2026-12-03, at the end of the build. **This is not an
independent audit.** Treat it as a checklist with evidence, written so a reviewer can check
each claim quickly. Threat model: [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

## Method

- Read every crypto, storage and IPC path against the spec and FORMAT.md.
- Searched the code for `any`, TODO/FIXME, logging, `localStorage`, `Math.random`,
  `dangerouslySetInnerHTML`, network APIs and non-constant-time comparisons.
- Ran the tests listed under "Verification", including attacks from inside the real desktop
  web view.
- Ran `pnpm audit` (production and dev dependencies): **no known vulnerabilities**.
  `cargo audit` was not run (the tool is not installed here); it is a recommended follow-up.

## Checklist

| Requirement | Status | Evidence |
|---|---|---|
| No custom crypto primitives; libsodium only, pinned | ✅ | `packages/core/src/{sodium,keys,blob,format}.ts`; `libsodium-wrappers-sumo` 0.8.4 exact. WebCrypto HMAC only for TOTP (libsodium lacks HMAC-SHA1). |
| Argon2id with params in header; upgrade action | ✅ | `keys.ts` `KDF_PRESETS`; header bounds in `format.ts`; Settings → "Upgrade KDF strength". KDF snapshot test pins the derivation. |
| Random VK; master + recovery wraps; subkeys via `crypto_kdf` | ✅ | `vault.ts` `create`; `keys.ts` `deriveSubKeys` ("VaultKey" ids 1–3). |
| Per-file keys under blob_key; secretstream with AD = id ‖ chunk index | ✅ | `blob.ts`. Chunk reorder, chunk swap between files and blob swap all fail (`tamper.test.ts`). |
| Header MAC; clear tamper errors | ✅ | `format.ts` `headerMac` / `verifyHeaderMac`; fixed-string `VaultError` codes (`errors.ts`). |
| Nonces random and never reused | ✅ | 24-byte random nonces for XChaCha; secretstream manages its own. Uniqueness test in `crypto.test.ts`. |
| Constant-time comparisons for secrets/MACs | ✅ | `crypto_auth_verify`, `constantTimeEqual` (`sodium.memcmp`). |
| Memzero on lock | ✅ (keys) / ⚠️ (strings) | `Vault.lock` wipes VK, subkeys and plaintext index JSON. JS strings cannot be wiped (documented). |
| No secrets in logs, URLs, localStorage or errors | ✅ | No `console.log/info/warn/debug` in core/ui/apps. Production silences the console. `localStorage` only holds `{theme, autoSave}`, and an ESLint rule bans other uses. The only URL flag is `?nofsa`. Rust errors are fixed strings ("io: NotFound", "path not allowed"). |
| No `any`-typed secrets; no TODOs in crypto paths | ✅ | `grep` finds no `any` and no TODO/FIXME/XXX/HACK in packages, apps, Rust or Kotlin. `no-explicit-any` is an ESLint error. |
| zxcvbn meter; ≥ 12 chars; master override needs explicit confirm; export cannot be weak | ✅ | `password.ts` `checkPassword`; `exportVault` enforces it; UI `NewPasswordForm`. |
| Optional keyfile | ✅ | `deriveKek` keyed BLAKE2b mix; CLI `--keyfile`; UI create and unlock. |
| Cosmetic wrong-password delay, documented honestly | ✅ | `useThrottle` (unlock and import). THREAT_MODEL A9 says it does not slow offline attacks. |
| Crash-safe writes (tmp → fsync → verify → atomic rename, keep .bak) | ✅ | `store.ts`. Fault injection at every IO step (`store.test.ts`). Desktop E2E saves through the real Rust commands, then runs `verify --deep`. |
| No network: CSP `connect-src 'none'`, no network plugins, bundle grep | ✅ | Web `<meta>` and `_headers`; Tauri `csp` (served header verified in E2E: no `ipc:` added). `lockdownNetwork()` in the page and the KDF worker. `scripts/check-no-network.mjs` runs on web and desktop builds. Release APKs drop `INTERNET`. |
| Tauri: minimal capabilities, scoped file access, no shell/http/updater | ✅ | `capabilities/main.json` grants our commands plus event listen and is-minimized only. `files.rs` allowlist. E2E: unpicked paths and `plugin:*` calls are refused from inside the web view. |
| Navigation / new windows blocked | ✅ | `on_navigation` allowlist, `on_new_window` → Deny (unit and E2E tests). |
| Previews in memory; sanitised HTML; no `dangerouslySetInnerHTML` | ✅ | `Preview.tsx` (DOMPurify, remote `src`/`href` stripped, DOM fragment insert); ESLint bans the prop. |
| Clipboard auto-clear 30 s | ✅ (limited) | `copySecret` clears only if the clipboard still holds our value. OS clipboard history is out of our reach (documented). |
| Auto-lock: inactivity, blur (opt), background, sleep | ✅ | `state.tsx` effect: idle timer, 30 s tick-gap sleep detection, `visibilitychange`, desktop minimise, Android background. |
| Android: FLAG_SECURE, allowBackup=false, biometric via Keystore, SAF persisted | ✅ (built) / ⚠️ (device-tested) | `android-setup.mjs`, `VaultPlugin.kt`, `android.rs`. Compiled into the APK; **not exercised on a device or emulator in this session** (see Open items). |
| Web: no CDNs, SRI, COOP/COEP, crypto in a worker | ✅ | `add-sri.mjs`; `_headers`; `kdf-worker.ts`. SheetJS is fetched from its CDN at install time only, never at runtime. |
| Dependencies justified and pinned | ✅ | `.npmrc save-exact`, Cargo `=` pins, DECISIONS.md lists every dependency with a reason. |

## Findings fixed during this review

1. **Data loss after opening from `.tmp` (high).** If a save crashed after writing
   `NAME.tmp` and the live file was missing, open fell back to the tmp. The next save then
   opened `NAME.tmp` for writing (truncate) while the session was still reading blobs from it.
   On a real file system that destroys the newest copy. **Fix:** a successful open from `.tmp`
   now finishes the interrupted save first (`finishInterruptedSave`), and a damaged live file
   is kept as `.corrupt-N`. A complete tmp now also outranks `.bak` when the live file is
   damaged. Tests: `store.test.ts`.
2. **Tauri IPC broken by the network lockdown (medium, availability).** `lockdownNetwork()`
   made `fetch` throw synchronously. That broke Tauri's IPC, whose fetch-based transport
   must fail asynchronously to fall back to postMessage. **Fix:** `fetch` now returns a
   rejected promise. Desktop E2E covers it.
3. **Keyfile requirement silently removed on password change (low).** Settings → Change
   password re-wraps without the keyfile. This is by design (no keyfile picker there), but it
   was not visible. **Fix:** the form now says so when the vault has a keyfile.
4. **Windows device names in "open externally" temp files (low).** A file named `con.txt`
   would open the console device. **Fix:** `temp_name()` prefixes device names; unit-tested.
5. **Workers had no network lockdown (defence in depth).** A `<meta>` CSP does not apply to
   workers. **Fix:** the KDF worker calls `lockdownNetwork()`. The pdf.js worker is vendor
   code that we never ask to load URLs.

Findings 6–8 surfaced while running the app on the Android emulator. None of them damaged a
file on disk, but each broke a normal session:

6. **Unlock after save + lock failed for a new vault (high, availability).** A vault created
   in the session, or one whose password or recovery key changed, kept a header with no
   stored MAC in memory. After a save and a lock, unlock re-read the file with that header
   and reported "damaged or tampered" until the app was restarted. **Fix:** `writeTo` returns
   the header as written and `commit()` adopts it. Tests: `store.test.ts` ("session after a
   save"); the desktop E2E now locks and unlocks after saving.
7. **Edits made during a save could be lost (high, data loss).** `writeTo` read live session
   state across awaits, and `commit()` reset `dirty`, replaced the blob table and cleared
   staging. A file added while an autosave was running could vanish from the session or be
   written as a dangling reference. **Fix:** `writeTo` writes a snapshot taken when it starts.
   `commit()` keeps blobs, header changes and the dirty count from edits made during the
   save, and frees staging only when nothing is staged or still being added. Test:
   `store.test.ts` adds items and files mid-write and between write and commit, then checks
   both saves with `verifyVault --deep`.
8. **Adding a file after the first save failed on desktop and Android (high,
   availability).** The disk-backed staging (Tauri and CLI) closed and deleted its file on
   `dispose()`, but the session kept using it. **Fix:** staging opens its file on first use
   and starts a new one after `dispose()`; the `Staging` contract now says so. The desktop E2E
   adds a file after a save. It fails on the old build and passes on the new one.

## Open items and recommendations

- **Android not tested on a device.** The APK builds and the code type-checks, but SAF
  persistence, the copy-and-compare save, FLAG_SECURE and the biometric flow need a manual
  pass on a real phone before you trust them (steps in docs/ANDROID.md).
- **Rollback is undetectable** (an older genuine copy opens fine). A per-device "last seen
  generation" counter could warn about it; it is not implemented.
- **Run `cargo audit`** (and `cargo deny` for licences) in CI.
- **Binary IPC as base64 strings** means decrypted chunks of "Save decrypted" / "Open
  externally" pass through unwipeable JS strings. That is inherent to how the files are
  written; vault blobs crossing IPC are ciphertext.
- **macOS and Linux builds** are configured (CI matrix) but were not built here.
- **The Windows installer is unsigned.** SmartScreen will warn. Code signing needs a
  certificate you control.
- **Biometric unlock skips Argon2id.** That is inherent: it trades password entry for "whoever
  passes the phone's strong biometric". It is off by default.

## Verification run (this machine, Windows 10)

- `pnpm lint`: eslint, prettier and `tsc --strict` on all packages and apps.
- `pnpm test`: 75 core + 4 CLI tests. These cover RFC/draft vectors, KDF snapshot, tamper
  matrix, fuzz, crash at every IO step, golden v1 fixture, export/import round trips, and
  200 MB+ streaming with bounded memory.
- `pnpm test:rust`: allowlist suffix rules, temp names, navigation guard.
- `pnpm test:e2e`: web flows, verify pass/fail, runtime CSP block (Chromium desktop and mobile).
- Desktop E2E on the real executable: 6/6 (security guards, plus open → add → save → add
  again → save → lock/unlock → CLI `verify --deep`).
- `node scripts/check-no-network.mjs` on the web and desktop bundles: pass.
- `pnpm audit` (prod and dev): no known vulnerabilities.
