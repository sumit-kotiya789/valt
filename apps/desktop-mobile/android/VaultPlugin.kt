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
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.activity.result.ActivityResult
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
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

  /** Opens the document and gives up ownership of the descriptor to Rust. */
  @Command
  fun openFd(invoke: Invoke) {
    val a = invoke.parseArgs(UriArgs::class.java)
    if (a.mode != "r" && a.mode != "rw" && a.mode != "rwt") {
      invoke.reject("bad mode")
      return
    }
    try {
      val pfd = resolver.openFileDescriptor(Uri.parse(a.uri), a.mode) ?: throw Exception()
      val o = JSObject()
      o.put("fd", pfd.detachFd())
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
