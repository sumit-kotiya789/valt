# Vault

An offline, zero-network encrypted vault for one developer's credentials, `.env` files, API
keys, notes and arbitrary files. Everything lives in **one `.vault` file** that you own,
copy and back up yourself. There is no account, no server, no sync, no telemetry and no
network code at all.

- **Platforms:** Windows/macOS/Linux desktop and Android (Tauri 2), plus a static web app
  (PWA). One React UI and one TypeScript core shared by all of them, plus a CLI.
- **Crypto:** libsodium only (Argon2id, XChaCha20-Poly1305, secretstream, BLAKE2b,
  HMAC-SHA-512-256). No home-made primitives. See [docs/FORMAT.md](docs/FORMAT.md).
- **Data safety:** crash-safe saves (tmp → fsync → verify → atomic rename, keeping `.bak`),
  automatic fallback to the last good copy, version history, 30-day trash, recovery key,
  verified backups, and re-keyed exports.

Start with the [user guide](docs/USER_GUIDE.md); its backup routine matters most. Then
read the [threat model](docs/THREAT_MODEL.md) to see what is and isn't protected.

## Repository

| Path | What |
|---|---|
| `packages/core` | Vault engine: format, crypto, crash-safe store, verify, export/import, TOTP, importers. No DOM or Node APIs. |
| `packages/cli` | Node CLI over the core (`pnpm vault …`). |
| `packages/ui` | Shared React UI and the `Platform` interface each shell implements. |
| `apps/web` | Static PWA (strict CSP, SRI, app-shell service worker). |
| `apps/desktop-mobile` | Tauri 2 shell for desktop and Android: narrow Rust file commands, Kotlin plugin for SAF and biometrics. |
| `scripts/` | `check-no-network.mjs` (bundle grep), `add-sri.mjs`. |
| `docs/` | [PLAN](docs/PLAN.md), [FORMAT](docs/FORMAT.md), [DECISIONS](docs/DECISIONS.md), [THREAT_MODEL](docs/THREAT_MODEL.md), [USER_GUIDE](docs/USER_GUIDE.md), [ANDROID](docs/ANDROID.md) |
| [SECURITY_REVIEW.md](SECURITY_REVIEW.md) | Checklist review and findings. |

## Requirements

- Node **22.18+** (TypeScript runs natively, so there is no build step for core/CLI) and
  pnpm 10 (`corepack enable`).
- Desktop: Rust (stable) and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/)
  for your OS. On Windows that is MSVC Build Tools **with the Windows SDK**, or the
  `x86_64-pc-windows-gnu` target plus MinGW-w64 (what this repo was built with; see
  DECISIONS.md).
- Android: see [docs/ANDROID.md](docs/ANDROID.md) (JDK 17/21, Android SDK, NDK r27+).

## Commands

```sh
pnpm install

pnpm test              # core + CLI unit, property, fuzz, crash and round-trip tests
pnpm test:rust         # Rust unit tests (path allowlist, name rules, navigation guard)
pnpm test:e2e          # web E2E in Chromium (desktop + mobile viewport)
pnpm lint              # eslint + prettier + TypeScript strict typecheck everywhere
pnpm audit             # dependency advisories (production deps)

pnpm build:web         # apps/web/dist + no-network check
pnpm build:desktop     # installer for the current OS + no-network check
pnpm build:android:debug
pnpm build:android     # release APK (see docs/ANDROID.md for signing)

pnpm vault             # CLI help
```

### Build outputs

- **Web:** `apps/web/dist/`, plain static files. Host them over HTTPS with the headers in
  `apps/web/public/_headers` (nginx/Caddy versions are in the user guide).
- **Desktop:** `<cargo target dir>/release/bundle/` holds `nsis/*.exe` on Windows,
  `dmg` on macOS, and `deb` / `appimage` on Linux. Each OS builds its own installer; there is
  no cross-compiling.
- **Windows portable:** `<cargo target dir>/release/vault-app.exe` runs without installing.
  Built with MSVC it is a single file; built with the gnu toolchain it needs the
  `WebView2Loader.dll` next to it. CI publishes the MSVC one as the `vault-windows-portable`
  artifact (`Vault.exe`). Needs the WebView2 runtime (built into Windows 11, on most Windows 10).
- **Android:** `apps/desktop-mobile/src-tauri/gen/android/app/build/outputs/apk/`.

### Desktop E2E (Windows)

Runs the real executable and drives its WebView2 over CDP. It checks the IPC allowlist, ACL,
CSP and navigation guard, and a real open → edit → crash-safe save → CLI verify:

```sh
pnpm --filter @vault/desktop-mobile tauri build --debug --no-bundle
VAULT_DESKTOP_EXE=<target dir>/debug/vault-app.exe pnpm --filter @vault/desktop-mobile test:e2e
```

## Rebranding

Everything visible comes from **`branding.config.ts`**:

```ts
export const branding = {
  appName: 'Vault',                 // window title, installer, PWA name, Android label
  shortName: 'Vault',
  description: '…',
  identifier: 'dev.local.vault',    // reverse DNS; set it BEFORE your first release
  logoSvg: '<svg …>…</svg>',        // any square, self-contained SVG
  colors: { primary, primaryHover, danger, warning, success },
};
```

1. Edit the file.
2. Rebuild. `apps/desktop-mobile/scripts/sync-branding.mjs` runs before every native build.
   It writes the name and identifier into `tauri.conf.json` and regenerates all icons from
   `logoSvg`. The web build reads the same file.
3. **Android only:** if you changed `identifier`, delete
   `apps/desktop-mobile/src-tauri/gen/android` and build again. The setup script regenerates
   and re-hardens it.

Changing `identifier` after release makes the OS treat the new app as a different app:
settings, recents and the Android biometric enrolment do not carry over. The `.vault` files
themselves are unaffected.

UI text lives in `packages/ui/src/i18n.ts` (English plus a Hindi starter). Add a language by
adding an overlay object there.

## Status and limits

The [final report](docs/REPORT.md) lists what is done, what is not, and known limitations.
In short: the web version is the lowest-trust platform, JavaScript strings (typed
passwords, revealed values) cannot be wiped from memory, and the wrong-password delay is
cosmetic. Your password and your backups are what keep the data safe.
