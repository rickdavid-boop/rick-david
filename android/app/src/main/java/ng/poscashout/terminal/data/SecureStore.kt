package ng.poscashout.terminal.data

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import ng.poscashout.terminal.BuildConfig

/** Everything the app keeps on the phone, encrypted with a key held in the Android Keystore. */
class SecureStore(context: Context) : KeyValueStore {
    private val prefs: SharedPreferences = EncryptedSharedPreferences.create(
        context,
        "terminal_secure",
        MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
    )

    override fun get(key: String): String? = prefs.getString(key, null)
    override fun put(key: String, value: String?) {
        // commit() (not apply()) so a received payment is on disk before we show "Paid".
        prefs.edit().apply { if (value == null) remove(key) else putString(key, value) }.commit()
    }

    /** "agent" or "customer"; null until chosen on first launch. */
    var mode: String?
        get() = get("mode")
        set(v) = put("mode", v)

    var apiUrl: String
        get() = get("api_url")?.takeUnless { it in OLD_PLACEHOLDERS } ?: BuildConfig.DEFAULT_API_URL
        set(v) = put("api_url", if (v.endsWith("/")) v else "$v/")

    var serial: String?
        get() = get("serial")
        set(v) = put("serial", v)

    var deviceSecret: String?
        get() = get("device_secret")
        set(v) = put("device_secret", v)

    var token: String?
        get() = get("token")
        set(v) = put("token", v)

    var userName: String?
        get() = get("user_name")
        set(v) = put("user_name", v)

    val isProvisioned: Boolean get() = !serial.isNullOrBlank() && !deviceSecret.isNullOrBlank()

    fun clearSession() {
        put("token", null)
        put("user_name", null)
    }

    fun resetAll() {
        prefs.edit().clear().commit()
    }
}

/** Small interface so the offline ledger can be unit-tested without Android. */
interface KeyValueStore {
    fun get(key: String): String?
    fun put(key: String, value: String?)
}

/** Addresses older test builds saved before a real server existed; treated as "not set". */
private val OLD_PLACEHOLDERS = setOf("http://10.0.2.2:8080/api/v1/", "https://api.example.com/api/v1/")
