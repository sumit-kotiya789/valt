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

- **Fallback order on open:** live file → `.tmp` (only if the live file is missing, and only
  if its full checksum passes) → `.bak`. Wrong credentials are never treated as damage.
  When a session came from a fallback copy, the next save keeps the damaged live file as
  `NAME.corrupt-<ms>` instead of overwriting the good `.bak`.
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
  (memory on web, a hidden `.vault-staging-*` file next to the vault in the CLI/desktop).
  Only ciphertext is ever written there. This keeps 200 MB+ imports memory-bounded
  (tested: < 100 MiB growth for a 210 MB file).
- **Dependencies added** (each with a reason): libsodium-wrappers-sumo (crypto),
  fast-check (fuzz/property tests, dev only), vitest/eslint/prettier/typescript (tooling).
