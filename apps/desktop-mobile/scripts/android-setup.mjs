// Generates (if needed) and hardens the Tauri Android project. Idempotent; runs before every
// Android build. The generated project (src-tauri/gen/android) is not committed: everything we
// change in it lives here and in ../android/, so a rebrand (new identifier) just regenerates it.
//
// Hardening applied:
//  - FLAG_SECURE on the activity (no screenshots, screen recording or recent-apps preview)
//  - allowBackup=false + data extraction rules that exclude everything (cloud backup and
//    device-to-device transfer)
//  - network permissions removed from release builds (only `tauri android dev` needs them)
//  - native plugin (SAF + biometric Keystore) copied in, kept from R8 shrinking
//  - optional release signing from keystore.properties
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const appDir = join(here, '..');
const gen = join(appDir, 'src-tauri', 'gen', 'android');
const app = join(gen, 'app');
const main = join(app, 'src', 'main');

function need(name, hint) {
  if (!process.env[name]) {
    console.error(`${name} is not set. ${hint} (see docs/ANDROID.md)`);
    process.exit(1);
  }
}

if (!existsSync(join(gen, 'app', 'build.gradle.kts'))) {
  need('ANDROID_HOME', 'Point it at your Android SDK.');
  need('NDK_HOME', 'Point it at an installed NDK (r27 or newer).');
  need('JAVA_HOME', 'Point it at a JDK 17 or 21.');
  const cli = join(
    dirname(createRequire(import.meta.url).resolve('@tauri-apps/cli/package.json')),
    'tauri.js',
  );
  execFileSync(process.execPath, [cli, 'android', 'init', '--ci'], {
    cwd: appDir,
    stdio: 'inherit',
  });
}

let changed = 0;
function patch(file, fn) {
  const before = readFileSync(file, 'utf8');
  const after = fn(before);
  if (after !== before) {
    writeFileSync(file, after);
    changed++;
    console.log(`patched ${file.slice(gen.length + 1)}`);
  }
}
function write(file, content) {
  if (existsSync(file) && readFileSync(file, 'utf8') === content) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  changed++;
  console.log(`wrote ${file.slice(gen.length + 1)}`);
}

// 1. manifest: no backups
patch(join(main, 'AndroidManifest.xml'), (s) =>
  s.includes('android:allowBackup')
    ? s
    : s.replace(
        '<application',
        '<application\n        android:allowBackup="false"\n        android:fullBackupContent="false"\n        android:dataExtractionRules="@xml/data_extraction_rules"',
      ),
);
// haptics (navigator.vibrate): a normal permission, granted at install without a prompt
patch(join(main, 'AndroidManifest.xml'), (s) =>
  s.includes('android.permission.VIBRATE')
    ? s
    : s.replace(
        '<application',
        '<uses-permission android:name="android.permission.VIBRATE" />\n\n    <application',
      ),
);
// clears a copied secret on time although Android freezes a backgrounded app (VaultPlugin.kt):
// a short foreground service while a secret is on the clipboard, an alarm as the fallback
patch(join(main, 'AndroidManifest.xml'), (s) =>
  s.includes('ClipClearReceiver')
    ? s
    : s.replace(
        '</application>',
        '    <receiver android:name="app.vaultshell.ClipClearReceiver" android:exported="false" />\n    </application>',
      ),
);
patch(join(main, 'AndroidManifest.xml'), (s) =>
  s.includes('ClipClearService')
    ? s
    : s
        .replace(
          '<application',
          '<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />\n\n    <application',
        )
        .replace(
          '</application>',
          '    <service android:name="app.vaultshell.ClipClearService" android:exported="false" android:foregroundServiceType="shortService" />\n    </application>',
        ),
);
write(
  join(main, 'res', 'xml', 'data_extraction_rules.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<!-- Nothing leaves the device through Android backup or device-to-device transfer. -->
<data-extraction-rules>
  <cloud-backup>
    <exclude domain="root" path="." />
    <exclude domain="file" path="." />
    <exclude domain="database" path="." />
    <exclude domain="sharedpref" path="." />
    <exclude domain="external" path="." />
  </cloud-backup>
  <device-transfer>
    <exclude domain="root" path="." />
    <exclude domain="file" path="." />
    <exclude domain="database" path="." />
    <exclude domain="sharedpref" path="." />
    <exclude domain="external" path="." />
  </device-transfer>
</data-extraction-rules>
`,
);

// 2. release builds cannot use the network at the OS level
write(
  join(app, 'src', 'release', 'AndroidManifest.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:tools="http://schemas.android.com/tools">
    <!-- Only the dev server (tauri android dev) needs this. Release APKs have no network. -->
    <uses-permission android:name="android.permission.INTERNET" tools:node="remove" />
    <uses-permission android:name="android.permission.ACCESS_LOCAL_NETWORK" tools:node="remove" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" tools:node="remove" />
</manifest>
`,
);

// 3. FLAG_SECURE
function findMainActivity(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      const r = findMainActivity(p);
      if (r) return r;
    } else if (e.name === 'MainActivity.kt') return p;
  }
  return null;
}
const activity = findMainActivity(join(main, 'java'));
if (!activity) throw new Error('MainActivity.kt not found');
patch(activity, (s) =>
  s.includes('FLAG_SECURE')
    ? s
    : s
        .replace(
          'import android.os.Bundle',
          'import android.os.Bundle\nimport android.view.WindowManager',
        )
        .replace(
          'super.onCreate(savedInstanceState)',
          'super.onCreate(savedInstanceState)\n    // no screenshots, screen recording or recent-apps thumbnails of vault contents\n    window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)',
        ),
);

// 4. native plugin + its dependency + keep rules
write(
  join(main, 'java', 'app', 'vaultshell', 'VaultPlugin.kt'),
  readFileSync(join(appDir, 'android', 'VaultPlugin.kt'), 'utf8'),
);
write(
  join(app, 'proguard-vault.pro'),
  '# Loaded by name from Rust (register_android_plugin) and parsed by reflection.\n-keep class app.vaultshell.** { *; }\n',
);
const gradle = join(app, 'build.gradle.kts');
patch(gradle, (s) =>
  s.includes('androidx.biometric:biometric')
    ? s
    : s.replace(
        'dependencies {',
        'dependencies {\n    implementation("androidx.biometric:biometric:1.4.0")',
      ),
);

// 5. release signing, only when keystore.properties exists (never committed)
patch(gradle, (s) => {
  if (s.includes('keystore.properties')) return s;
  return s
    .replace(
      'android {',
      `val keystoreProperties = Properties().apply {
    val f = rootProject.file("keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

android {
    signingConfigs {
        if (keystoreProperties.getProperty("storeFile") != null) {
            create("release") {
                keyAlias = keystoreProperties.getProperty("keyAlias")
                keyPassword = keystoreProperties.getProperty("keyPassword")
                storeFile = file(keystoreProperties.getProperty("storeFile"))
                storePassword = keystoreProperties.getProperty("storePassword")
            }
        }
    }`,
    )
    .replace(
      'getByName("release") {',
      'getByName("release") {\n            signingConfigs.findByName("release")?.let { signingConfig = it }',
    );
});

console.log(
  changed ? `android project hardened (${changed} change(s))` : 'android project up to date',
);
