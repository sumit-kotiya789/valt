# Android

The Android app is the same Tauri shell as desktop (`apps/desktop-mobile`) with a small
Kotlin plugin (`apps/desktop-mobile/android/VaultPlugin.kt`). The generated Gradle project
(`src-tauri/gen/android`) is **not committed**. `scripts/android-setup.mjs` creates it and
applies every change we need, so a rebrand (new identifier) only needs a regenerate.

- **Minimum Android version:** 7.0 (API 24). Target and compile SDK: 37 (Tauri 2.13 default).
- **ABIs:** arm64-v8a, armeabi-v7a, x86_64, x86 (universal APK). Pass `--target aarch64` to
  build only for modern phones.

## One-time setup

1. **JDK 17 or 21.** Set `JAVA_HOME` to it.
2. **Android SDK** (Android Studio, or the command-line tools). Set `ANDROID_HOME`. Gradle
   downloads the missing platform (API 37) on first build if the SDK licences were accepted.
3. **NDK r27 or newer.** Install it with the SDK manager, or unzip it from
   <https://developer.android.com/ndk/downloads> anywhere. Set `NDK_HOME` to it.
4. **Rust targets:**
   `rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android i686-linux-android`
5. `pnpm install` at the repo root.

On Windows (PowerShell), for example:

```powershell
$env:JAVA_HOME = 'C:\Program Files\Eclipse Adoptium\jdk-21.0.5.11-hotspot'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:NDK_HOME = 'H:\Android\ndk\30.0.16248370'
```

## Build

```sh
pnpm build:android:debug   # debug APK, signed with the Android debug key
pnpm build:android         # release APK (unsigned unless keystore.properties exists)
```

Both run `sync-branding.mjs` and `android-setup.mjs` first. Output:
`apps/desktop-mobile/src-tauri/gen/android/app/build/outputs/apk/universal/{debug,release}/`.

Install a debug APK on a device with USB debugging: `adb install -r app-universal-debug.apk`.

### Live reload on a phone (dev mode)

```sh
pnpm --filter @vault/desktop-mobile android:dev
```

Starts Vite on `127.0.0.1:1420`, forwards the phone's port 1420 to it over USB (`adb reverse`)
and installs a debug build that loads the UI from there. UI edits reach the phone in a second or
two; edits under `src-tauri/` rebuild the app. Needs `adb` on `PATH`. The dev server is never
exposed on the network (the CLI would otherwise use the PC's LAN address on Windows). Release
builds embed the UI, ignore `devUrl` and have no `INTERNET` permission.

### Release signing

1. Create a keystore once, and keep it and its passwords safe. Losing it means users cannot
   upgrade.
   `keytool -genkey -v -keystore vault-release.jks -keyalg RSA -keysize 4096 -validity 10000 -alias vault`
2. Create `apps/desktop-mobile/src-tauri/gen/android/keystore.properties`. It is git-ignored,
   and so are `*.jks` and `*.keystore`.

   ```properties
   storeFile=C:/path/to/vault-release.jks
   storePassword=...
   keyAlias=vault
   keyPassword=...
   ```

3. `pnpm build:android`. The setup script wires `keystore.properties` into the release build
   type when the file exists. Without it you get `app-universal-release-unsigned.apk`. Sign
   that with `apksigner` if you prefer.

Regenerating the Gradle project (deleting `gen/android`) also deletes `keystore.properties`.
Keep a copy elsewhere.

## What is different from desktop

| Topic | Android behaviour |
|---|---|
| Opening/creating vaults | Storage Access Framework (`ACTION_OPEN_DOCUMENT` / `ACTION_CREATE_DOCUMENT`) with a **persisted** read+write grant, so recent vaults reopen after a restart. |
| Crash-safe save | A SAF document has no siblings. `.tmp`, `.bak` and `.corrupt-N` live in app-private storage, keyed by a hash of the document URI. A save writes and verifies the private `.tmp`, copies the current document to the private `.bak`, then copies the `.tmp` into the document, **reads it back and compares** it, and only then deletes the `.tmp`. If any step fails, the next open finishes the save from the `.tmp` (see FORMAT.md). |
| Safety copy before "replace" import | Goes through "Save as" (you choose where), since a document cannot get a sibling. |
| Screenshots | `FLAG_SECURE`: no screenshots, no screen recording, blank recent-apps thumbnail. |
| Backgrounding | The vault locks as soon as the app goes to the background. The clipboard is left alone then (you may be pasting a copied password into another app); its timer clears it. |
| Clipboard | Secrets are copied natively and marked sensitive, so Android 13+ hides them in its clipboard preview. Android freezes a backgrounded app within seconds, which stops JS timers, and some devices (tested: vivo, Android 16) also drop a frozen app's alarms. So while a copied secret is on the clipboard a short foreground service (`ClipClearService`, type `shortService`, with a silent notification) keeps the app unfrozen and clears the clip after "Clear clipboard after" seconds. A short service runs at most about 3 minutes, so a longer setting clears early, never late. An `AlarmManager` alarm is the fallback. In the foreground only a clip Valt put there is cleared; in the background Android hides the clipboard, so it is cleared unconditionally. |
| Back gesture | Closes the open sheet, menu or item first (each holds a history entry); only with nothing open does it leave the app. |
| Android backup | `allowBackup=false`, and data-extraction rules exclude every domain from cloud backup and device-to-device transfer. |
| Network | Release builds remove the `INTERNET` permission (debug keeps it for `tauri android dev`). |
| Biometric unlock | Optional, per vault, per device. See below. |
| Open in another app | Not offered (no safe way to wipe a plaintext temp file another app received). |
| File association | Not registered. Open vaults from inside the app. |

## Biometric unlock

When you turn it on (Settings → Security), the vault key is encrypted with an AES-256-GCM key
that lives in the Android Keystore:

- The key is usable only after a **strong** (Class 3) biometric check for each use
  (`setUserAuthenticationRequired`, `AUTH_BIOMETRIC_STRONG`).
- It is **destroyed when biometrics change** (`setInvalidatedByBiometricEnrollment`). The app
  then asks for the password and drops the enrolment.
- The encrypted blob is stored in `noBackupFilesDir`. It never leaves the device.
- The master password always keeps working. Biometrics are a shortcut, not a replacement.

Limits, stated plainly:

- Biometric unlock skips Argon2id: anyone who can pass your biometric check on your unlocked
  phone can open the vault. Turn it off if that matters to you.
- The decrypted vault key crosses the Kotlin → Rust → JS bridge as a base64 string, which
  cannot be wiped from memory. This is the same limit as passwords typed into the web view.

## Tauri limits we worked around

- **No IPC custom protocol on Android.** Tauri always uses its postMessage transport there,
  so binary data crosses as base64 (the desktop build does the same; see DECISIONS.md).
- **The dialog plugin uses `ACTION_GET_CONTENT`**, which gives neither persisted nor write
  access. That is why we ship our own picker in `VaultPlugin.kt`.
- **No rename for SAF documents.** Handled by the copy-and-verify scheme above.
- **The Gradle project is regenerated, not committed.** `tauri android init` writes the
  identifier into package paths. Keeping our changes in a patch script makes rebranding safe.
