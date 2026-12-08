# User guide

Vault keeps passwords, API keys, `.env` files, notes and any other files in **one encrypted
`.vault` file** that never leaves your devices unless you copy it somewhere yourself. There is
no account, no server and no automatic sync (two devices are kept in step by hand: see
"Two devices"). That also means **nobody can recover your data except you.**
Read "Backups" and "If something goes wrong" before you store anything important.

## First run

1. **Create new vault.** Pick where the `.vault` file lives. Choose a master password of at
   least 12 characters; the meter shows how hard it is to guess. A long sentence works well.
   (Advanced: you can also require a *keyfile*. Then you need both the password and that
   file to unlock. Lose either and only the recovery key gets you in. Changing the password
   later in Settings drops the keyfile requirement; the form says so.)
2. **Recovery key.** Shown once, as 14 groups of letters and digits. Print it or write it
   down and keep it offline (a drawer, a safe). It opens the vault if you forget the
   password. It is **not** stored anywhere, and nobody can show it to you again. You can
   create a new one later in Settings → Security. That invalidates the old one.
3. **First backup.** The app makes you save a verified copy before you start.

## Everyday use

- **Items:** Login (username, password, URL, TOTP code, custom fields), Note (Markdown),
  Env set (one project + environment, e.g. `api / prod`), and File (any file, any size).
- **Folders:** drag items or folders onto a folder in the sidebar to move them.
- **Projects:** env sets are grouped by project in the sidebar. Values are masked. "Reveal"
  shows one for 10 seconds; "Copy as .env" copies the whole set.
- **Copying secrets:** the clipboard is cleared 30 seconds later (configurable), but only if
  it still holds what we copied. **Clipboard history** (Windows Win+V, some phone keyboards,
  clipboard managers) can keep its own copy. Turn that history off if this matters.
- **Search** (Ctrl+K) looks at names, tags, notes and env keys. Values are not searched
  unless you enable it in Settings.
- **Tags, favourites, expiry:** set in an item's details. "Expiring soon" lists items whose
  expiry date is near (e.g. API keys you must rotate). A word like `@Office` in a name is a
  tag too: it shows as a coloured pill and in the sidebar's Tags list.
- **Heera** is the sea turtle who lives in the app. He watches you type the password,
  laps around while it is checked, roasts a wrong one and greets a right one. Shake the phone
  and he gets dizzy. Settings → General: **Ocean motion** (off = a still picture),
  **Heera talks** (speech bubbles), **Heera swims over panels** (off = open water only). He
  also stays still when your system's "reduce motion" / Android "remove animations" is on.
- **Custom items** hold anything the other types don't fit (VPS, database, bank account):
  name the type yourself or pick a template, then add, rename or hide fields as you like.
- **Previews** happen in memory: text, Markdown, JSON, CSV/logs, images, PDF, .xlsx, .docx.
  Large files (over 30 MB) need a click.
- **Save decrypted / Open in another app** write plaintext to disk, and the app warns you
  first. "Open in another app" (desktop) uses a temporary file that is overwritten and
  deleted when you lock. The other app may still keep its own copies.
- **History:** every change keeps the previous version (20 per item). Open History to diff
  or restore.
- **Trash:** deleted items stay 30 days, then they are purged on the next open. **Compact**
  (Settings → Data) then removes their bytes from the file. Older backups still contain them.
- **Locking:** Ctrl+L, or automatically after 5 minutes idle (configurable), when the computer
  sleeps, when the window is minimised, optionally on focus loss, and on Android as soon as
  the app leaves the screen. Unsaved changes survive a lock (kept encrypted in memory).

### Keyboard shortcuts

| Keys | Action |
|---|---|
| Ctrl+K | Search |
| Ctrl+S | Save now |
| Ctrl+L | Lock |
| N | New item |
| Delete | Move selected item to trash |
| Esc | Close dialog |

## Saving and the files next to your vault

Desktop saves automatically a moment after each change (and on Ctrl+S). Every save writes
`NAME.vault.tmp`, checks it, then swaps it in. The previous version stays as
`NAME.vault.bak`. You may also see:

- `NAME.vault.corrupt-<number>`: a damaged copy kept aside after the app recovered from
  `.bak` or `.tmp`. Keep it until you have checked your data, then delete it.
- `NAME.vault.pre-replace-<date>.vault`: the safety copy made before a "Replace" import.

**Do not edit or "repair" these files by hand.** Leave them; the app uses them to recover.

On the **web** version there is no `.bak`. In Chrome/Edge the file is updated in place (the
browser writes a hidden swap file first). In other browsers every save downloads a new copy,
so pick the newest download next time.

## Backups: the routine

A vault you cannot open is worse than none. Hardware dies, files get deleted, and ransomware
encrypts everything it can reach. You are the only backup service.

1. **Back up after every important change, and at least weekly.** The status bar shows
   "Last backup: …" and warns after 7 days. Use **Create backup**. It writes
   `vault-YYYYMMDD-HHMM.vault` and verifies it by reading it back.
2. **Keep at least two copies on different devices**, for example a USB stick and a second
   computer or an encrypted cloud folder. Keep **one offline** (unplugged). A backup file is
   just as encrypted as the vault, so a cloud copy is fine. Its safety rests on your password.
3. **Keep a few generations** (e.g. the last 4 weekly ones), not just the latest. A mistake
   you notice in a month is still recoverable.
4. **Test a restore every few months:** Start screen → **Verify a backup** → pick the backup →
   enter the password. It checks every byte. Better still, open the backup once to see your
   items, then close it without changes.
5. **Store the recovery key separately from the backups.** Anyone with both a backup and the
   recovery key can open it.

The CLI can do the same from scripts:

```sh
pnpm vault backup ~/vaults/main.vault /mnt/usb/      # writes + verifies a copy
pnpm vault verify /mnt/usb/vault-20261203-1200.vault --deep
```

(It asks for the password, or reads `VAULT_PASSWORD` from the environment.)

## Export and import (sharing a subset, moving data)

- **Export** writes `export-YYYYMMDD-HHMM.vault` containing the whole vault, a folder, a
  project or selected items. It is **encrypted with its own export password**. Never reuse
  your master password for it. It can optionally have its own keyfile and recovery key, and
  it includes a manifest (counts, sizes, content hash) that import shows before you commit.
- **Import:**
  - *New vault from export file* (Start screen) turns an export into a new vault.
  - *Merge* adds items. On conflicts the default **keeps both**; you can also keep the newer
    one or skip. Replaced items keep their old content in History.
  - *Replace* swaps the whole content. You must type the vault name, and a verified safety
    copy is written first.
- **From other password managers** (Settings → Data): KeePass/KeePassXC CSV, Bitwarden JSON
  (unencrypted export) or a generic CSV with headers. Delete the plaintext export file
  afterwards.

## Two devices (sync by hand, offline)

Keep a copy of the vault on each device (PCs, phones, any mix) and bring them in step by
carrying the file over yourself. Nothing goes over the internet, and the app itself never
touches the network: the phone or PC does the carrying.

Getting the file across:

- **Phone:** sidebar → Tools → **Share vault file** opens Android's share sheet: Quick Share,
  Bluetooth, or any app.
- **PC:** sidebar → Tools → **Show vault file** opens its folder with the file selected.
  Right-click → Share (Windows Nearby sharing), or copy it to a pen drive.

| Devices | Easiest way, no internet needed |
|---|---|
| Phone ↔ phone | Quick Share or Bluetooth |
| PC ↔ PC | Windows Nearby sharing, or a pen drive |
| Phone ↔ PC | Quick Share for Windows, Bluetooth, or a USB cable |

Received files land in Downloads (phone and PC). The vault file is encrypted the whole way.

1. Copy the vault file from the phone to the PC.
2. On the PC: **Sync with another copy** (sidebar, or Settings → Data) and pick that file. A
   copy of the same vault opens without a password. A vault made from an export asks for its
   own password.
3. Items that are new or changed on **one** device only are taken over by themselves. Tags,
   favourites, folders and trash follow the newer side. An item changed on **both** devices
   is listed: keep this device's version, the other copy's, or both. The version you do not
   keep stays in the item's History.
4. Copy the PC's vault file back to the phone (or sync there from it). That second sync never
   asks anything.

**Three or more devices:** pick one as the hub (say your main PC) and sync every other device
with it, one at a time. Each device then ends up with everything.

Items deleted for good (emptied from the trash) on one device come back from the other copy,
because there is no record of the deletion. Delete them on both, or sync before emptying the
trash.

## If something goes wrong

| Situation | What to do |
|---|---|
| Forgot the password | Unlock screen → "Use recovery key". You then set a new password. |
| Lost password **and** recovery key | The data cannot be recovered by anyone. Restore a backup if you remember its password. |
| Lost the keyfile | Use the recovery key. The new password you then set no longer needs a keyfile. |
| "Wrong password" but you are sure | Check keyboard layout and Caps Lock. A keyfile vault also needs the same keyfile, byte for byte. |
| "The vault file was damaged. Opened the previous copy" | The app opened `.bak` (or finished an interrupted save from `.tmp`). Check your recent changes, then **make a backup**. The damaged file is kept as `.corrupt-…`. |
| "Header corrupted", "File was modified" | The file was damaged or tampered with. Restore from a backup. Run `pnpm vault verify FILE --deep` on candidates. |
| Disk full during save | The save fails cleanly and the old file is untouched. Free space, then save again. |

## Biometric unlock (Android)

Settings → Security → "Unlock with biometrics on this device". Your password keeps working;
biometrics are a shortcut on that phone only. If you add or remove a fingerprint or face, the
phone discards the shortcut and you use the password once to set it up again. Anyone who can
pass your phone's biometric check can then open the vault. Leave it off if that worries you.

## Hosting the web version yourself

The web build (`pnpm build:web`, output `apps/web/dist`) is plain static files. Serve it over
**HTTPS** (needed for the service worker and the File System Access API) with these headers.
The build also embeds the CSP as a `<meta>` tag, so it is protected even where you cannot set
headers. Keep the CSP header off `sw.js`, so the service worker can fetch the app shell.

**Netlify / Cloudflare Pages:** `apps/web/public/_headers` is already included.

**nginx:**

```nginx
location / {
  add_header Cross-Origin-Opener-Policy same-origin always;
  add_header Cross-Origin-Embedder-Policy require-corp always;
  add_header X-Content-Type-Options nosniff always;
  add_header Referrer-Policy no-referrer always;
  try_files $uri /index.html;
}
location = /index.html {
  add_header Content-Security-Policy "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'none'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
  add_header Cross-Origin-Opener-Policy same-origin always;
  add_header Cross-Origin-Embedder-Policy require-corp always;
  add_header X-Content-Type-Options nosniff always;
  add_header Referrer-Policy no-referrer always;
}
```

**Caddy:**

```caddyfile
example.com {
  root * /srv/vault
  file_server
  header {
    Cross-Origin-Opener-Policy same-origin
    Cross-Origin-Embedder-Policy require-corp
    X-Content-Type-Options nosniff
    Referrer-Policy no-referrer
  }
  @html path / /index.html
  header @html Content-Security-Policy "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'none'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
}
```

Whoever controls the server controls the code you run. The web version is the least
trustworthy way to use this app; prefer the desktop or Android app for real secrets.
