package app.sumlife.health

import android.content.Context
import org.json.JSONObject

/**
 * Configuration the WebView hands to the native side (`SumlifeHealth.configure`) so the
 * background worker can write to PocketBase on its own, plus read bookkeeping.
 * Stored in app-private SharedPreferences (not readable by other apps).
 */
class HealthPrefs(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("sumlife_health", Context.MODE_PRIVATE)

    var serverUrl: String
        get() = prefs.getString("server_url", "") ?: ""
        set(v) = prefs.edit().putString("server_url", v).apply()

    var userId: String
        get() = prefs.getString("user_id", "") ?: ""
        set(v) = prefs.edit().putString("user_id", v).apply()

    var token: String
        get() = prefs.getString("token", "") ?: ""
        set(v) = prefs.edit().putString("token", v).apply()

    var sources: Sources?
        get() = prefs.getString("sources", null)?.let { HealthJson.parseSources(JSONObject(it)) }
        set(v) = prefs.edit().putString("sources", v?.let { HealthJson.toJson(it).toString() }).apply()

    /** Start of the last successful read (epoch ms), null before the first sync. */
    var lastReadAt: Long?
        get() = if (prefs.contains("last_read_at")) prefs.getLong("last_read_at", 0) else null
        set(v) = prefs.edit().apply { if (v == null) remove("last_read_at") else putLong("last_read_at", v) }.apply()

    /** When the last import finished (foreground or background). */
    var lastSyncAt: Long?
        get() = if (prefs.contains("last_sync_at")) prefs.getLong("last_sync_at", 0) else null
        set(v) = prefs.edit().apply { if (v == null) remove("last_sync_at") else putLong("last_sync_at", v) }.apply()

    var lastError: String
        get() = prefs.getString("last_error", "") ?: ""
        set(v) = prefs.edit().putString("last_error", v).apply()

    val isConfigured get() = serverUrl.isNotEmpty() && userId.isNotEmpty() && token.isNotEmpty()

    /** Sign-out: forget the account, keep nothing that could write for the wrong user. */
    fun clearAccount() {
        prefs.edit().remove("user_id").remove("token").remove("sources")
            .remove("last_read_at").remove("last_sync_at").remove("last_error").apply()
    }
}
