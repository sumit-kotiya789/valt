// Copied into the generated Android project by scripts/android-setup.mjs. Edit it here.
//
// Native half of the Android shell. Called only from Rust (src-tauri/src/android.rs);
// the web view has no permission to invoke it directly.
//  - Storage Access Framework: pick/create documents with persisted read+write grants, and hand
//    Rust a detached file descriptor so the normal Rust file code reads and writes it.
//  - Biometric unlock: the vault key is encrypted with an AES-256-GCM Android Keystore key that
//    requires a strong biometric for every use and is destroyed when biometrics change.
package app.vaultshell

import android.app.Activity
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PersistableBundle
import android.os.SystemClock
import android.provider.OpenableColumns
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import androidx.activity.result.ActivityResult
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricPrompt
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.fragment.app.FragmentActivity
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.security.KeyStore
import java.security.MessageDigest
import java.util.Arrays
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@InvokeArg
class PickArgs {
  /** When set, create a new document with this suggested name instead of opening one. */
  var create: String? = null
  /** Keep read+write access across restarts (vault files). */
  var persist: Boolean = false
}

@InvokeArg
class UriArgs {
  lateinit var uri: String
  var mode: String = "r"
}

@InvokeArg
class BioArgs {
  lateinit var id: String
  var data: String? = null
  var title: String = "Unlock"
  var cancel: String = "Use password"
}

@InvokeArg
class SystemUiArgs {
  var light: Boolean = false
}

@InvokeArg
class ClipArgs {
  var text: String = ""
  var clearAfterMs: Long = 30_000
  /** Notification text and channel name, in the UI language. */
  var note: String = ""
  var channel: String = "Clipboard"
}

@InvokeArg
class ShareArgs {
  var uri: String = ""
  /** Share sheet title, in the UI language. */
  var title: String = ""
}

/** Marks clips this app put on the clipboard. */
private const val OURS = "app.vaultshell.secret"

private fun clearIntent(ctx: Context): PendingIntent =
  PendingIntent.getBroadcast(
    ctx,
    0,
    Intent(ctx, ClipClearReceiver::class.java),
    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
  )

/** SHA-256 of the secret last copied (never the secret): recognises it after a paste re-set the
 *  clip without our marker, as some keyboards/devices do. */
@Volatile private var lastCopied: ByteArray? = null

private fun sha256(s: CharSequence): ByteArray =
  MessageDigest.getInstance("SHA-256").digest(s.toString().toByteArray(Charsets.UTF_8))

/**
 * Clears the clipboard if it still holds the secret we copied: our marker, or the same text.
 * When Android hides the clipboard from us (in the background) it cannot be checked, so it is
 * cleared to be safe. Something else the user copied since is left alone.
 */
private fun clearClip(ctx: Context) {
  val cm = ctx.getSystemService(ClipboardManager::class.java) ?: return
  val clip = runCatching { cm.primaryClip }.getOrNull()
  val text = clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text
  val marked = clip?.description?.extras?.getBoolean(OURS) == true
  val same = text != null && lastCopied?.let { MessageDigest.isEqual(sha256(text), it) } == true
  val clear = clip == null || marked || same
  Log.d("VaultClip", "clear: readable=${clip != null} marked=$marked same=$same -> $clear")
  if (!clear) return
  if (Build.VERSION.SDK_INT >= 28) cm.clearPrimaryClip()
  else cm.setPrimaryClip(ClipData.newPlainText("", ""))
  lastCopied = null
}

/** Fallback: fired by AlarmManager. Some devices drop a frozen app's alarms, hence the service. */
class ClipClearReceiver : BroadcastReceiver() {
  override fun onReceive(ctx: Context, intent: Intent) = clearClip(ctx)
}

/**
 * Keeps the app from being frozen while a copied secret is on the clipboard, then clears it.
 * Android freezes a backgrounded app within seconds (JS timers stop), and some devices also drop
 * a frozen app's alarms. A short foreground service runs at most ~3 minutes: a longer setting
 * clears early, never late.
 */
class ClipClearService : Service() {
  private val handler = Handler(Looper.getMainLooper())
  private val done = Runnable { finish() }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val ms = intent?.getLongExtra(EXTRA_MS, 30_000L) ?: 30_000L
    if (Build.VERSION.SDK_INT >= 26)
      getSystemService(NotificationManager::class.java)
        .createNotificationChannel(
          NotificationChannel(
            CHANNEL,
            intent?.getStringExtra(EXTRA_CHANNEL) ?: "Clipboard",
            NotificationManager.IMPORTANCE_LOW,
          )
        )
    val note =
      NotificationCompat.Builder(this, CHANNEL)
        .setSmallIcon(applicationInfo.icon)
        .setContentTitle(intent?.getStringExtra(EXTRA_NOTE) ?: "")
        .setOngoing(true)
        .setSilent(true)
        .setTimeoutAfter(ms)
        .build()
    ServiceCompat.startForeground(
      this,
      NOTE_ID,
      note,
      if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE else 0,
    )
    handler.removeCallbacks(done)
    handler.postDelayed(done, ms)
    return START_NOT_STICKY
  }

  override fun onTimeout(startId: Int) = finish()

  override fun onTimeout(startId: Int, fgsType: Int) = finish()

  override fun onDestroy() {
    handler.removeCallbacks(done)
    super.onDestroy()
  }

  private fun finish() {
    handler.removeCallbacks(done)
    clearClip(this)
    stopSelf()
  }

  companion object {
    const val EXTRA_MS = "ms"
    const val EXTRA_NOTE = "note"
    const val EXTRA_CHANNEL = "channel"
    private const val CHANNEL = "clipboard"
    private const val NOTE_ID = 7
  }
}

private const val RW = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION

@TauriPlugin
class VaultPlugin(private val activity: Activity) : Plugin(activity) {
  private val resolver get() = activity.contentResolver

  // ---------------------------------------------------------------- storage access framework

  @Command
  fun pick(invoke: Invoke) {
    val a = invoke.parseArgs(PickArgs::class.java)
    val intent =
      if (a.create != null)
        Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
          addCategory(Intent.CATEGORY_OPENABLE)
          type = "application/octet-stream"
          putExtra(Intent.EXTRA_TITLE, a.create)
        }
      else
        Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
          addCategory(Intent.CATEGORY_OPENABLE)
          type = "*/*"
        }
    intent.addFlags(RW or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
    startActivityForResult(invoke, intent, "pickResult")
  }

  @ActivityCallback
  fun pickResult(invoke: Invoke, result: ActivityResult) {
    val uri = result.data?.data
    if (result.resultCode != Activity.RESULT_OK || uri == null) {
      invoke.resolve(JSObject()) // cancelled
      return
    }
    val a = invoke.parseArgs(PickArgs::class.java)
    if (a.persist) {
      try {
        resolver.takePersistableUriPermission(uri, RW)
      } catch (e: SecurityException) {
        invoke.reject("this location does not allow lasting write access")
        return
      }
    }
    val o = JSObject()
    o.put("uri", uri.toString())
    o.put("name", displayName(uri))
    invoke.resolve(o)
  }

  private fun displayName(uri: Uri): String =
    try {
      resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
        if (c.moveToFirst()) c.getString(0) else null
      }
    } catch (e: Exception) {
      null
    } ?: "vault"

  /**
   * Opens the document and gives Rust its own duplicate of the descriptor. The resolver's
   * descriptor is closed right away: detaching it instead would leak its stable reference to
   * the provider, and Android kills an app holding one when the provider's process dies (seen
   * with the Downloads provider while the system file picker was open: the vault was lost).
   */
  @Command
  fun openFd(invoke: Invoke) {
    val a = invoke.parseArgs(UriArgs::class.java)
    if (a.mode != "r" && a.mode != "rw" && a.mode != "rwt") {
      invoke.reject("bad mode")
      return
    }
    try {
      val fd =
        (resolver.openFileDescriptor(Uri.parse(a.uri), a.mode) ?: throw Exception()).use {
          it.dup().detachFd()
        }
      val o = JSObject()
      o.put("fd", fd)
      invoke.resolve(o)
    } catch (e: Exception) {
      invoke.reject("io: cannot open document")
    }
  }

  @Command
  fun exists(invoke: Invoke) {
    val a = invoke.parseArgs(UriArgs::class.java)
    val ok =
      try {
        resolver.openFileDescriptor(Uri.parse(a.uri), "r")?.close()
        true
      } catch (e: Exception) {
        false
      }
    val o = JSObject()
    o.put("value", ok)
    invoke.resolve(o)
  }

  @Command
  fun forget(invoke: Invoke) {
    val a = invoke.parseArgs(UriArgs::class.java)
    try {
      resolver.releasePersistableUriPermission(Uri.parse(a.uri), RW)
    } catch (e: Exception) {
      // not persisted: nothing to release
    }
    invoke.resolve()
  }

  // ---------------------------------------------------------------- system UI
  /**
   * Bar icons follow the in-app theme (it can differ from the OS one). Also reports whether
   * the OS "Remove animations" setting is off, which the web view does not always expose.
   */
  @Command
  fun systemUi(invoke: Invoke) {
    val a = invoke.parseArgs(SystemUiArgs::class.java)
    activity.runOnUiThread {
      WindowCompat.getInsetsController(activity.window, activity.window.decorView).apply {
        isAppearanceLightStatusBars = a.light
        isAppearanceLightNavigationBars = a.light
      }
      val scale = Settings.Global.getFloat(resolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f)
      invoke.resolve(JSObject().apply { put("value", scale != 0f) })
    }
  }

  // ---------------------------------------------------------------- clipboard
  /**
   * Copies a secret. Android 13+ keeps it out of the clipboard preview. ClipClearService clears
   * it after clearAfterMs (a JS timer cannot: Android freezes a backgrounded app); an alarm is
   * the fallback if the service cannot start.
   */
  @Command
  fun clipCopy(invoke: Invoke) {
    val a = invoke.parseArgs(ClipArgs::class.java)
    activity.runOnUiThread {
      val clip = ClipData.newPlainText("", a.text)
      clip.description.extras =
        PersistableBundle().apply {
          putBoolean("android.content.extra.IS_SENSITIVE", true)
          putBoolean(OURS, true)
        }
      activity.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
      lastCopied = sha256(a.text)
      try {
        ContextCompat.startForegroundService(
          activity,
          Intent(activity, ClipClearService::class.java)
            .putExtra(ClipClearService.EXTRA_MS, a.clearAfterMs)
            .putExtra(ClipClearService.EXTRA_NOTE, a.note)
            .putExtra(ClipClearService.EXTRA_CHANNEL, a.channel),
        )
      } catch (_: Exception) {
        // not allowed right now (e.g. background start): the alarm below still runs
      }
      activity
        .getSystemService(AlarmManager::class.java)
        .set(
          AlarmManager.ELAPSED_REALTIME,
          SystemClock.elapsedRealtime() + a.clearAfterMs,
          clearIntent(activity),
        )
      invoke.resolve()
    }
  }

  @Command
  fun clipClear(invoke: Invoke) {
    activity.runOnUiThread {
      activity.getSystemService(AlarmManager::class.java).cancel(clearIntent(activity))
      activity.stopService(Intent(activity, ClipClearService::class.java))
      clearClip(activity)
      invoke.resolve()
    }
  }

  // ---------------------------------------------------------------- share
  /**
   * Share sheet for the vault document, so it can go to another device for an offline sync
   * (Quick Share, Bluetooth, a cable). The file is encrypted; read access is passed on for
   * this one document only.
   */
  @Command
  fun share(invoke: Invoke) {
    val a = invoke.parseArgs(ShareArgs::class.java)
    activity.runOnUiThread {
      try {
        val uri = Uri.parse(a.uri)
        val send =
          Intent(Intent.ACTION_SEND).apply {
            type = "application/octet-stream"
            putExtra(Intent.EXTRA_STREAM, uri)
            clipData = ClipData.newRawUri("", uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          }
        activity.startActivity(
          Intent.createChooser(send, a.title).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        )
        invoke.resolve()
      } catch (_: Exception) {
        invoke.reject("could not share")
      }
    }
  }

  // ---------------------------------------------------------------- biometric unlock

  private fun safeId(id: String) = id.filter { it.isLetterOrDigit() }.take(64)
  private fun bioFile(id: String) = File(activity.noBackupFilesDir, "bio/${safeId(id)}.bin")
  private fun alias(id: String) = "vault-bio-${safeId(id)}"

  private fun keyStore(): KeyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

  private fun newKey(alias: String): SecretKey {
    keyStore().deleteEntry(alias)
    val spec =
      KeyGenParameterSpec.Builder(
          alias,
          KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .setUserAuthenticationRequired(true)
        .setInvalidatedByBiometricEnrollment(true)
    if (Build.VERSION.SDK_INT >= 30)
      spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
      .apply { init(spec.build()) }
      .generateKey()
  }

  private fun removeBio(id: String) {
    bioFile(id).delete()
    try {
      keyStore().deleteEntry(alias(id))
    } catch (e: Exception) {
      // already gone
    }
  }

  private fun value(invoke: Invoke, v: Boolean) {
    val o = JSObject()
    o.put("value", v)
    invoke.resolve(o)
  }

  @Command
  fun bioAvailable(invoke: Invoke) {
    value(
      invoke,
      BiometricManager.from(activity).canAuthenticate(BIOMETRIC_STRONG) ==
        BiometricManager.BIOMETRIC_SUCCESS,
    )
  }

  @Command
  fun bioEnabled(invoke: Invoke) {
    value(invoke, bioFile(invoke.parseArgs(BioArgs::class.java).id).exists())
  }

  @Command
  fun bioRemove(invoke: Invoke) {
    removeBio(invoke.parseArgs(BioArgs::class.java).id)
    invoke.resolve()
  }

  @Command
  fun bioStore(invoke: Invoke) {
    val a = invoke.parseArgs(BioArgs::class.java)
    val data = Base64.decode(a.data ?: "", Base64.NO_WRAP)
    try {
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.ENCRYPT_MODE, newKey(alias(a.id)))
      prompt(invoke, a, cipher) { c ->
        val ct = c.doFinal(data)
        Arrays.fill(data, 0)
        val f = bioFile(a.id)
        f.parentFile?.mkdirs()
        f.writeBytes(byteArrayOf(c.iv.size.toByte()) + c.iv + ct)
        invoke.resolve()
      }
    } catch (e: Exception) {
      Arrays.fill(data, 0)
      invoke.reject("biometric unavailable")
    }
  }

  @Command
  fun bioLoad(invoke: Invoke) {
    val a = invoke.parseArgs(BioArgs::class.java)
    val f = bioFile(a.id)
    if (!f.exists()) {
      invoke.resolve(JSObject())
      return
    }
    val b = f.readBytes()
    val ivLen = b[0].toInt()
    val iv = b.copyOfRange(1, 1 + ivLen)
    val ct = b.copyOfRange(1 + ivLen, b.size)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    try {
      val key = keyStore().getKey(alias(a.id), null) as SecretKey?
      if (key == null) {
        removeBio(a.id)
        invoke.resolve(JSObject())
        return
      }
      cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
    } catch (e: KeyPermanentlyInvalidatedException) {
      // biometrics changed since enrolment: the key is gone for good, password required
      removeBio(a.id)
      val o = JSObject()
      o.put("invalidated", true)
      invoke.resolve(o)
      return
    } catch (e: Exception) {
      invoke.reject("biometric unavailable")
      return
    }
    prompt(invoke, a, cipher) { c ->
      val pt = c.doFinal(ct)
      val o = JSObject()
      o.put("data", Base64.encodeToString(pt, Base64.NO_WRAP))
      Arrays.fill(pt, 0)
      invoke.resolve(o)
    }
  }

  private fun prompt(invoke: Invoke, a: BioArgs, cipher: Cipher, done: (Cipher) -> Unit) {
    val fa = activity as? FragmentActivity
    if (fa == null) {
      invoke.reject("biometric unavailable")
      return
    }
    fa.runOnUiThread {
      val cb =
        object : BiometricPrompt.AuthenticationCallback() {
          override fun onAuthenticationSucceeded(r: BiometricPrompt.AuthenticationResult) {
            try {
              done(r.cryptoObject!!.cipher!!)
            } catch (e: Exception) {
              invoke.reject("biometric failed")
            }
          }

          override fun onAuthenticationError(code: Int, msg: CharSequence) {
            invoke.reject("cancelled")
          }
        }
      val info =
        BiometricPrompt.PromptInfo.Builder()
          .setTitle(a.title)
          .setNegativeButtonText(a.cancel)
          .setAllowedAuthenticators(BIOMETRIC_STRONG)
          .build()
      BiometricPrompt(fa, ContextCompat.getMainExecutor(fa), cb)
        .authenticate(info, BiometricPrompt.CryptoObject(cipher))
    }
  }
}
