package ng.poscashout.terminal.data

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import ng.poscashout.terminal.BuildConfig

/**
 * Terminal provisioning (API URL, serial, device secret) and the session token,
 * encrypted at rest with a key held in the Android Keystore.
 */
class SecureStore(context: Context) {
    private val prefs: SharedPreferences = EncryptedSharedPreferences.create(
        context,
        "terminal_secure",
        MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
    )

    var apiUrl: String
        get() = prefs.getString("api_url", null) ?: BuildConfig.DEFAULT_API_URL
        set(v) = prefs.edit().putString("api_url", if (v.endsWith("/")) v else "$v/").apply()

    var serial: String?
        get() = prefs.getString("serial", null)
        set(v) = prefs.edit().putString("serial", v).apply()

    var deviceSecret: String?
        get() = prefs.getString("device_secret", null)
        set(v) = prefs.edit().putString("device_secret", v).apply()

    var token: String?
        get() = prefs.getString("token", null)
        set(v) = prefs.edit().putString("token", v).apply()

    var agentName: String?
        get() = prefs.getString("agent_name", null)
        set(v) = prefs.edit().putString("agent_name", v).apply()

    val isProvisioned: Boolean get() = !serial.isNullOrBlank() && !deviceSecret.isNullOrBlank()

    fun clearSession() {
        prefs.edit().remove("token").remove("agent_name").apply()
    }

    fun resetProvisioning() {
        prefs.edit().clear().apply()
    }
}
