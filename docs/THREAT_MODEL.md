# Threat model

What this app protects, against whom, and where protection stops. When this document and the
code disagree, the code is wrong. File a fix.

## Assets

1. **Vault contents:** credentials, notes, env sets, files, item titles, folder names, tags,
   history and trash.
2. **Vault metadata:** item count, sizes and timestamps (inside the encrypted index).
3. **Availability:** the user's ability to open their data after crashes, disk errors or
   their own mistakes.

## What an attacker can see without unlocking

Only the 272-byte header and 104-byte footer (FORMAT.md):

- format version and flags (keyfile required, recovery key present);
- KDF parameters and salt;
- a random vault id and the creation time;
- the total file size, and therefore an upper bound on how much is stored;
- the sizes of the blob area and the encrypted index (the footer stores their offsets).

Everything else is XChaCha20-Poly1305 / secretstream ciphertext under keys derived from a
random vault key (VK).

## Adversaries and outcomes

| # | Adversary | Outcome |
|---|---|---|
| A1 | **Gets a copy of the .vault file** (stolen laptop, backup drive, cloud folder, a leaked export) | Must brute-force the master password through Argon2id (default ops 2 / 256 MiB, up to 4 / 1 GiB). A strong password (the app requires 12+ characters and shows a zxcvbn strength meter) makes this infeasible. A keyfile, if used, adds 256 bits the attacker must also have. The recovery key is 256 random bits and cannot be brute-forced. |
| A2 | **Modifies the file** (bit flips, truncation, swapping chunks or blobs between vaults, reverting the header) | Detected. Header: keyed MAC plus checksum. Index: AEAD with AD = vault id ‖ header MAC. Blobs: per-chunk AEAD with AD = file id ‖ chunk index, plus a per-blob key wrapped with AD = blob id. Footer: MAC. The user gets a clear error, never silently wrong data. **Rollback is not detected:** an attacker who swaps in an older, genuine copy of the same vault (e.g. an old backup) succeeds. |
| A3 | **Malicious file handed to the app** (crafted header, huge KDF parameters, broken lengths) | Bounds checks before any work: KDF ops ≤ 64 and memory ≤ 4 GiB, and every offset and length is checked against the file size. Fuzz tests feed random and mutated files and only accept `VaultError` failures. |
| A4 | **Network observer / remote server** | Nothing to see. No network code paths. CSP `connect-src 'none'` on web and desktop, a runtime lockdown of fetch/XHR/WebSocket/EventSource/WebTransport/RTCPeerConnection/sendBeacon, no network plugins in Tauri, and no `INTERNET` permission in release APKs. A CI check greps the built bundles. |
| A5 | **Malicious content inside the vault** (a crafted Markdown note, .docx, .xlsx or PDF in an imported vault) | Previews render from memory with sanitised HTML (DOMPurify, remote `src`/`href` stripped), no `dangerouslySetInnerHTML`, and a CSP that forbids inline script, remote images, frames and objects. pdf.js runs in its own worker, and the CSP forbids `eval`. Parser bugs in pdf.js, SheetJS or mammoth are the residual risk. |
| A6 | **Compromised web view** (an XSS that gets past the above) | It can read whatever the unlocked UI can read. That is the whole vault while it is unlocked. On desktop it **cannot** read or write files the user did not pick, call any plugin, open windows or navigate away (Rust allowlist plus ACL, tested end to end). On web it cannot reach the network. |
| A7 | **Shoulder surfer / screen capture** | Values are masked by default and re-mask after 10 s. On Android, FLAG_SECURE blocks screenshots, recording and recent-apps previews. Desktop has no equivalent OS control. |
| A8 | **Someone at the unlocked device later** | Auto-lock on inactivity (default 5 min), on system sleep (timer gap), on minimise, on blur (optional) and on Android background. Locking wipes keys and cleanup is best effort (see limits). |
| A9 | **Online guessing at the unlock screen** | A cosmetic exponential delay after 3 failures. **It does not slow offline attacks** (A1), which is where real attacks happen. Export files are rate-limited the same way. |
| A10 | **Clipboard snoopers** (other apps, clipboard history) | Copied secrets are cleared after 30 s if the clipboard still holds them. OS clipboard history (Windows Win+V, some Android keyboards, clipboard managers) may keep its own copy. We cannot clear that. |
| A11 | **Accidents:** crash or power loss mid-save, full disk, deleting the wrong item, a bad import, forgetting the password | Saves write `.tmp`, fsync, verify, then rename, so one complete generation always survives. `.bak` and `.corrupt-N` are kept, and open falls back to them automatically. History holds 20 versions per item and the trash keeps items 30 days. "Replace" import takes a verified safety copy first. The recovery key unlocks without the password. Backups are prompted and can be verified. |

## Out of scope (not protected)

- **Malware on the device while the vault is unlocked**, a keylogger, or a malicious
  browser extension (web). They see what you see and what you type.
- **A compromised OS, firmware, or hardware memory attacks** (cold boot, DMA).
- **Coercion.** No plausible deniability or hidden volumes.
- **Rollback to an older genuine copy** (A2).
- **Weak passwords** chosen with the explicit "use anyway" override (master password only;
  export passwords cannot be weak).
- **Supply-chain compromise** of pinned dependencies (libsodium-wrappers-sumo, React,
  pdf.js, SheetJS, mammoth, marked, DOMPurify, Tauri crates). Mitigated by exact pins, a
  lockfile, `pnpm audit` in CI and no runtime CDNs. Not eliminated.
- **The web host** (web build only): whoever serves the static files can serve different
  JavaScript. SRI protects against a tampered CDN, not a tampered origin. The web build is the
  lowest-trust option; prefer desktop or Android for real secrets.

## Memory: what we can and cannot wipe

- **Wiped on lock:** the VK and subkeys, the per-file keys we hold, decrypted preview bytes
  (`Uint8Array.fill(0)`), and the plaintext index (dropped, and kept only as ciphertext if
  there are unsaved changes).
- **Cannot be wiped:** JavaScript strings. These include passwords while typed, revealed
  values, note text, search queries, and base64 crossing the Tauri bridge (file chunks,
  the biometric vault key). They also include React's copies of rendered text and the
  browser's copies of Blob URLs. They live until garbage collection reuses the memory.
  Swap or hibernation files may capture any of it. This is a platform limit of every
  web-technology UI.

## Platform trust ranking

1. **Desktop (Tauri):** narrow native file access, native dialogs, strict CSP, no network
   plugins, full crash-safe save with `.bak` beside the vault.
2. **Android (Tauri):** the same, plus FLAG_SECURE, lock on background, no backup or
   transfer, and no network permission in release. Saves go through SAF with private
   `.tmp`/`.bak`.
3. **Web (PWA):** same crypto and UI, but browser extensions and the hosting origin are
   inside the trust boundary, there is no `.bak`, and saves go through the browser's File
   System Access or download.

## Things that look like protection but are not

- The wrong-password delay (A9).
- "Open in another app" temp-file wiping. After the other app has the file, it can copy it,
  SSDs remap blocks, and Windows may hold the file open. We overwrite and delete it on lock,
  startup and exit; treat that as cleanup, not secure erase.
- Decrypted export and "Save decrypted". These write plaintext where you choose. The UI warns.
- Trash and history. They live inside the vault and in every backup made since, until
  emptied **and** compacted, and old backups still hold them.
