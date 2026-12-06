package app.sumlife.shell

import android.content.Context
import app.sumlife.health.HealthPrefs
import app.sumlife.health.HealthSyncWorker
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit

/** Stores the Sumlife server address chosen at first start. */
class ShellPrefs(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("sumlife_shell", Context.MODE_PRIVATE)

    var serverUrl: String
        get() = prefs.getString("server_url", "") ?: ""
        set(v) = prefs.edit().putString("server_url", v).apply()
}

/**
 * Server address handling for the shell: the bundled setup page (android/www) calls
 * `setServerUrl`, the app restarts its WebView on that server; the web app's Health Connect
 * settings offer `resetServer` ("Server wechseln").
 */
@CapacitorPlugin(name = "SumlifeShell")
class SumlifeShellPlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val http = OkHttpClient.Builder().connectTimeout(10, TimeUnit.SECONDS).readTimeout(10, TimeUnit.SECONDS).build()

    override fun handleOnDestroy() {
        scope.cancel()
        super.handleOnDestroy()
    }

    @PluginMethod
    fun getServerUrl(call: PluginCall) {
        call.resolve(JSObject().put("url", ShellPrefs(context).serverUrl))
    }

    @PluginMethod
    fun setServerUrl(call: PluginCall) {
        val url = ServerUrl.normalize(call.getString("url") ?: "")
        if (url == null) {
            call.reject("Bitte eine gültige Adresse eingeben, z. B. https://sumlife.example.de", "invalid_url")
            return
        }
        scope.launch {
            val ok = withContext(Dispatchers.IO) {
                try {
                    http.newCall(Request.Builder().url("$url/api/health").build()).execute().use { it.isSuccessful }
                } catch (e: Exception) {
                    false
                }
            }
            if (!ok) {
                call.reject("Unter dieser Adresse antwortet kein Sumlife-Server.", "unreachable")
                return@launch
            }
            ShellPrefs(context).serverUrl = url
            call.resolve(JSObject().put("url", url))
            activity.runOnUiThread { activity.recreate() }
        }
    }

    @PluginMethod
    fun resetServer(call: PluginCall) {
        ShellPrefs(context).serverUrl = ""
        HealthPrefs(context).clearAccount()
        HealthSyncWorker.cancel(context)
        call.resolve()
        activity.runOnUiThread { activity.recreate() }
    }
}
