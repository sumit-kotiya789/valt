# Final report

Status of the build against the original specification, as of 2026-12-03.

## Done

**Core and format** (`packages/core`)

- Single-file `.vault` format: header, blob area, index, footer (FORMAT.md; the index comes
  after the blobs, a documented deviation).
- libsodium only:
  - Argon2id with header-stored parameters, three presets and an upgrade action.
  - Random vault key wrapped by the master KEK, plus a second wrap under a 256-bit recovery
    key (grouped Base32 with a checksum).
  - `crypto_kdf` subkeys; per-file keys; secretstream chunks with AD = id ‖ index.
  - Header and footer MACs; optional keyfile.
  - Keys wiped on lock; unsaved changes survive a lock, encrypted.
- Crash-safe store:
  - tmp → fsync → verify → rename, keeping `.bak`.
  - Fallback open (live → complete tmp → bak); the interrupted save is finished from tmp.
  - Damaged copies are kept as `.corrupt-N`.
- Versions (20 per item) with line diff; trash (30 days); explicit compaction; quick and deep
  verify.
- Export re-keyed under its own password, with an optional keyfile and recovery key, and a
  manifest. Import as a new vault, merge (keep-both / keep-newer / skip, recorded as
  versions) or replace (with a verified safety copy).
- TOTP (RFC 4226/6238 vectors), password generator, `.env` parse/serialise with comments,
  KeePass/KeePassXC/generic CSV and Bitwarden JSON importers.

**CLI** (`packages/cli`): create, info, ls, add, add-env, get, rm/restore, passwd, recover,
backup, verify `--deep`, compact, export, import. Secrets come only from env vars or a hidden
prompt. Streams 200 MB+ with bounded memory.

**UI** (`packages/ui`)

- Layout and navigation:
  - Sidebar / list / preview layout; mobile bottom navigation.
  - Folders with drag-and-drop; projects view for env sets.
  - Tags, favourites, expiry; search that excludes values unless enabled.
  - Virtualised list for 100k items.
- Onboarding forces a password, then the recovery key (print / save / copy), then a first
  verified backup.
- Unlock by password, keyfile, recovery key (then forces a new password) or biometrics.
- Item views:
  - Masked values that re-mask after 10 s; TOTP codes; history diff and restore.
  - In-memory previews: text, Markdown, JSON, logs, CSV/xlsx table, docx, PDF, images.
  - "Save decrypted" and "Open in another app" sit behind warnings.
- Safety:
  - Clipboard clears after 30 s.
  - Auto-lock on idle, sleep, minimise, blur (optional) and Android background.
  - Backup status banner.
- Export, import and verify dialogs; Settings with general, security and data tabs.
- Theme (system/light/dark), keyboard shortcuts, focus-trapped dialogs and ARIA roles.
- Every string lives in `i18n.ts`, with an English base and a Hindi starter overlay.

**Web** (`apps/web`)

- Static PWA with a strict CSP (`<meta>` + `_headers`), SRI on every script and style, and
  COOP/COEP.
- The service worker caches only the app shell.
- Crypto runs in a worker. File System Access with atomic writes, with a fallback to
  download-on-save.
- Runtime network lockdown; bundle grep in the build.

**Desktop** (`apps/desktop-mobile`, Tauri 2.13)

- Instead of the fs plugin, 25 narrow commands behind a Rust path allowlist: native dialogs
  on the Rust side, and recents in the app config dir.
- CSP `connect-src 'none'` (IPC over postMessage). Navigation and new windows are denied.
  Capabilities hold only our commands.
- Single instance, window state, `.vault` file association, staging in the cache dir, and
  open-externally temp files wiped on lock, startup and exit.
- Windows NSIS installer built.

**Android** (same app)

- SAF pick/create with persisted read+write grants. Copy-and-compare saves keep
  `.tmp`/`.bak` in private storage.
- Biometric unlock with an AES-GCM Keystore key: strong biometric required, invalidated on
  enrolment change.
- FLAG_SECURE, `allowBackup=false` plus data-extraction rules, and no `INTERNET` permission
  in release builds.
- The Gradle project is regenerated and hardened by a script, so rebranding is safe.

**Quality**

- ESLint (no `any`, no `console`, no `dangerouslySetInnerHTML`, no `localStorage`),
  Prettier, and TypeScript strict across the repo.
- Vitest: 75 core and 4 CLI tests, including tamper, fuzz, crash-at-every-step, golden
  fixture and round trips.
- Rust unit tests.
- Playwright web E2E (desktop and mobile viewports) and a desktop E2E against the real
  executable.
- CI workflow (lint, tests, audit, no-network check, E2E, desktop matrix, Android).

**Docs:** README (with rebranding), PLAN, FORMAT, DECISIONS, THREAT_MODEL, USER_GUIDE (with
the backup routine and web host configs), ANDROID, SECURITY_REVIEW, and this report.

## Not done / partial

- **Android was not run on a device or emulator.** The APKs build, but SAF, biometrics and
  FLAG_SECURE need a manual test pass.
- **macOS and Linux installers were not built here.** They are configured, and CI builds them
  on their own OS.
- **Web: optional IndexedDB persistence is not implemented.** It was judged not worth the
  extra risk while File System Access covers the need (DECISIONS.md).
- **Android has no file association**, and "open in another app" is desktop only.
- **Rollback detection** (an older genuine copy substituted for the current one) is not
  implemented.
- **Installers are not code-signed**, and the release APK is unsigned unless you add
  `keystore.properties`.
- **`cargo audit` has not been run.**

## Build each platform

See README.md for details. In short:

| Platform | Command | Output |
|---|---|---|
| Web | `pnpm build:web` | `apps/web/dist/` |
| Desktop (current OS) | `pnpm build:desktop` | `<target>/release/bundle/…` (NSIS `.exe` on Windows) |
| Android debug | `pnpm build:android:debug` | `…/gen/android/app/build/outputs/apk/universal/debug/` |
| Android release | `pnpm build:android` (+ `keystore.properties` to sign) | `…/apk/universal/release/` |
| CLI | `pnpm vault <command>` | runs from source |

Artifacts produced in this session (on this machine, outside the repo):

- `H:\cargo-target\vault\release\bundle\nsis\Vault_1.0.0_x64-setup.exe`
- Android APKs: see the build section in the hand-off message.

## Limitations to keep in mind

- The **web build is the lowest-trust** platform: the hosting origin and browser extensions
  are inside the trust boundary.
- **JavaScript strings cannot be wiped:** typed passwords, revealed values, and base64 across
  the Tauri bridge.
- The **wrong-password delay is cosmetic**; offline attacks are limited only by Argon2id and
  password strength.
- **Clipboard history** tools keep their own copies of anything copied.
- **Every save rewrites the whole file.** That is simple and safe, but saves of multi-GB vaults
  take seconds (IO-bound).
- **On Windows the installer was built with the gnu toolchain + MinGW**, because this machine
  has no Windows SDK. MSVC works too and needs no special flags.
