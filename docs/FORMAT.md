# .vault file format v1

All integers are little-endian. Offsets are in bytes from the start of the file.
Primitives (all libsodium): Argon2id v1.3 (`crypto_pwhash`), XChaCha20-Poly1305 IETF AEAD,
`crypto_secretstream_xchacha20poly1305`, `crypto_kdf` (BLAKE2b), `crypto_auth`
(HMAC-SHA-512-256), `crypto_generichash` (BLAKE2b).

```
+-----------------------------+  0
| Header (272 B, plaintext)   |
+-----------------------------+  272
| Blob area (secretstreams)   |
+-----------------------------+  index_offset
| Encrypted index             |
+-----------------------------+  file_size - 104
| Footer (104 B)              |
+-----------------------------+  file_size
```

The spec sketch listed the index before the blob area. v1 puts it after so a save can stream
blobs first and write the index (which records blob offsets) last; the footer points to it.

## Header (272 bytes)

| Off | Size | Field | Notes |
|----:|-----:|-------|-------|
| 0 | 4 | magic | ASCII `VLT1` |
| 4 | 2 | format_version | `1` |
| 6 | 2 | header_length | `272` |
| 8 | 1 | kdf_alg | `1` = Argon2id v1.3 |
| 9 | 1 | flags | bit0 keyfile_required, bit1 has_recovery; other bits must be 0 |
| 10 | 2 | reserved | 0 |
| 12 | 4 | opslimit | u32, accepted range 1..64 |
| 16 | 8 | memlimit | u64 bytes, accepted range 8 KiB..4 GiB |
| 24 | 16 | salt | random per password set |
| 40 | 16 | vault_id | random, fixed for the vault's life |
| 56 | 8 | created_at | u64 Unix ms |
| 64 | 24 | master_nonce | |
| 88 | 48 | master_ct | AEAD(VK) under KEK_master |
| 136 | 24 | recovery_nonce | zero when has_recovery = 0 |
| 160 | 48 | recovery_ct | AEAD(VK) under KEK_recovery; zero when absent |
| 208 | 32 | header_checksum | BLAKE2b-256(bytes 0..208), unkeyed: detects accidental damage before unlock |
| 240 | 32 | header_mac | HMAC-SHA-512-256(meta_key, bytes 0..240) |

### Key derivation

```
pw        = UTF-8(NFC(password))
argon     = Argon2id(pw, salt, opslimit, memlimit) -> 32 B
KEK_master= argon                                        (no keyfile)
KEK_master= BLAKE2b-256(key = BLAKE2b-256(keyfile), msg = argon)   (keyfile)
VK        = random 32 B, generated once at creation
master_ct = XChaCha20-Poly1305(VK, nonce = master_nonce, key = KEK_master,
                               ad = bytes 0..64 with flags masked to bit0)
RK        = random 32 B (recovery key)
KEK_rec   = crypto_kdf_derive_from_key(32, id 1, ctx "Recovery", RK)
recovery_ct = XChaCha20-Poly1305(VK, nonce, KEK_rec, ad = "VLT1-recovery" || vault_id)
index_key = crypto_kdf_derive_from_key(32, 1, "VaultKey", VK)
blob_key  = crypto_kdf_derive_from_key(32, 2, "VaultKey", VK)
meta_key  = crypto_kdf_derive_from_key(32, 3, "VaultKey", VK)
```

The master-wrap AD covers magic, version, KDF params, salt, vault id, created_at and the
keyfile flag: changing any of them makes the password fail. The recovery flag is masked so
a recovery key can be added or removed without the password; it is covered by header_mac.

Recovery key display: Base32 (RFC 4648, no padding) of `RK || BLAKE2b-128(RK)[0..2]`
(34 bytes, 55 chars) in groups of 4 separated by `-`. Parsing ignores case, spaces and dashes
and maps `0→O 1→I 8→B`. The 2-byte checksum catches typos before any decryption is tried.

## Blob area

Concatenated blobs, each a secretstream:

```
[24 B secretstream header][chunk_0 ct]...[chunk_{n-1} ct]
chunk_i ct = plaintext_i (chunk bytes, last may be shorter or empty) + 17 B
n = max(1, ceil(size / chunk))
AD_i = blob_id (16 B) || u64(i)
tag  = TAG_MESSAGE for i < n-1, TAG_FINAL for the last chunk
```

Each blob has its own random 32-byte file key. The index stores
`key = base64(nonce || XChaCha20-Poly1305(file_key, blob_key, ad = "VLT1-blobkey" || blob_id))`.
Default chunk = 64 KiB (stored per blob). Ciphertext length is
`24 + size + 17·n` and is checked before decryption. The plaintext BLAKE2b-256 is stored in
the index and checked after the last chunk.

Blobs no longer referenced (purged items, trimmed versions) stay in the file with
`orphan: true` until **Compact vault** rewrites the file without them.

## Encrypted index

```
[24 B nonce][XChaCha20-Poly1305(JSON, index_key, ad = "VLT1-index" || vault_id || header_mac)]
```

The JSON is the `VaultIndex` type in `packages/core/src/model.ts` (`v: 1`): folders, items
(with version history), blob table, settings, backup metadata and, in exports, the export
manifest. Unknown higher `v` values are refused rather than guessed at.

## Footer (104 bytes, at file_size − 104)

| Off | Size | Field |
|----:|-----:|-------|
| 0 | 4 | magic `VLTF` |
| 4 | 2 | footer_version = 1 |
| 6 | 2 | footer_length = 104 |
| 8 | 8 | blob_area_offset (= 272) |
| 16 | 8 | blob_area_length |
| 24 | 8 | index_offset (= 272 + blob_area_length) |
| 32 | 8 | index_length (= footer start − index_offset) |
| 40 | 32 | file_checksum = BLAKE2b-256(bytes 0 .. footer start) |
| 72 | 32 | footer_mac = HMAC-SHA-512-256(meta_key, footer[0..72] ‖ header_mac) |

## Validation order

1. Magic, version, header length, header checksum, KDF bounds → `BAD_MAGIC` /
   `UNSUPPORTED_VERSION` / `CORRUPT_HEADER`.
2. Footer magic and extent arithmetic → `TRUNCATED` / `CORRUPT_FOOTER`.
3. Derive KEK, open master_ct → `WRONG_PASSWORD` (indistinguishable from a tampered header
   field in the AD, by design).
4. header_mac, footer_mac → `TAMPERED`.
5. Index AEAD → `CORRUPT_INDEX`; blob extents must lie inside the blob area.
6. On read / deep verify: blob length formula, per-chunk AEAD, tags, plaintext hash →
   `CORRUPT_BLOB`.
7. file_checksum is checked by save-verify, `verify`, fallback-open and import (it needs a
   full read, so normal unlock skips it; blob AEAD still guards every read).

## Writes

A save writes the whole file to `NAME.tmp`, fsyncs it, reopens it and checks size, file
checksum, both MACs, the index, and that every newly added blob decrypts. Then
`NAME → NAME.bak` and `NAME.tmp → NAME` (atomic renames).

Opening tries `NAME`, then `NAME.tmp`, then `NAME.bak`, moving on only when a copy is
damaged (never on wrong credentials). Fallback copies must pass the whole-file checksum
first. A `NAME.tmp` exists only when a save stopped after writing it; every save overwrites
it, so a complete one is never older than `NAME`. If the tmp opens, the interrupted save is
finished on the spot: a damaged `NAME` is kept as `NAME.corrupt-<ms>`, then
`NAME.tmp → NAME`. Without this step the next save would truncate the tmp while the session
still reads from it. If only `NAME.bak` opens, the next save keeps the damaged `NAME` as
`NAME.corrupt-<ms>` instead of overwriting the `.bak`.

## Versioning / migrations

`format_version` (header) and `v` (index JSON) are independent. A v2 reader must keep
opening `packages/core/test/fixtures/golden-v1.vault`; `golden.test.ts` is the harness.
