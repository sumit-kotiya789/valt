# Build plan

Offline, single-file, zero-network encrypted vault. One TypeScript core, one React UI, three shells
(Tauri desktop, Tauri Android, static PWA).

## File tree

```
valt/
  branding.config.ts            app name, logo, colors (single rebrand point)
  package.json                  root scripts: build:*, test, test:e2e, lint, check:network
  pnpm-workspace.yaml
  tsconfig.base.json  eslint.config.js  .prettierrc
  scripts/
    check-no-network.mjs        greps built bundles for fetch/XHR/WebSocket/sendBeacon
    add-sri.mjs                 adds integrity= to the web build's index.html
  docs/  PLAN FORMAT DECISIONS THREAT_MODEL USER_GUIDE ANDROID REPORT
  README.md  SECURITY_REVIEW.md
  .github/workflows/ci.yml      lint, tests, audit, no-network, E2E, desktop + Android builds
  packages/core/                pure TS vault engine (no DOM, no Node APIs)
    src/sodium.ts               libsodium init + small helpers
    src/errors.ts               VaultError with stable codes, never secret-bearing
    src/bytes.ts                byte sources/sinks, concat, LE ints, base64, canonical JSON
    src/format.ts               header/footer encode/decode (byte layout = docs/FORMAT.md)
    src/keys.ts                 Argon2id KEK, keyfile mix, VK wrap/unwrap, subkeys, recovery key
    src/blob.ts                 secretstream chunked blob encrypt/decrypt (AD = blobId||chunkIndex)
    src/model.ts                index types (folders, items, versions, trash, settings)
    src/vault.ts                Vault session: create/open/unlock/edit/save/lock
    src/store.ts                VaultFs interface, atomic save, open-with-fallback, memory fs
    src/verify.ts               quick + deep verification reports
    src/transfer.ts             export (re-keyed) / import (new, merge, replace)
    src/env.ts search.ts totp.ts password.ts diff.ts importers.ts
    test/                       vitest: crypto, tamper, fuzz, crash-safety, export/import, golden
    test/fixtures/golden-v1.vault
  packages/cli/                 node CLI over core (create/ls/add/get/rm/export/import/verify)
  packages/ui/                  React + Tailwind screens shared by all shells
    src/platform.ts             Platform interface (file access, clipboard, recents, biometrics)
    src/kdf-worker.ts           Argon2id in a Web Worker
    src/i18n.ts                 all user-facing strings (English + Hindi overlay)
  apps/web/                     Vite static PWA (CSP, SW shell cache, _headers)
  apps/desktop-mobile/          Tauri 2 (desktop + Android), narrow Rust commands, Kotlin plugin
```

## Phases

1. Core + CLI: scaffold, format spec, crypto, create/open/add/get/ls/delete, tamper tests, golden fixture.
2. Safety: versions, trash, recovery key, password change, crash-safe save, verify, compaction.
3. Export/import in core + CLI, round-trip tests.
4. Desktop UI (Tauri).
5. Web PWA (same UI), CSP/headers, worker KDF, no-network check.
6. Android: Tauri mobile, SAF, biometrics, FLAG_SECURE, APK docs.
7. Extras: TOTP, generator, notes, CSV/Bitwarden/KeePass import, theme, a11y.
8. Hardening: threat model, audit, docs, security review.

Each phase: `pnpm test` green, then commit.
