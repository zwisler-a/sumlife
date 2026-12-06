package app.sumlife.health

import android.content.Intent
import android.net.Uri
import androidx.activity.result.ActivityResult
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * Health Connect bridge for the web app (contract: apps/web/src/features/health-connect/bridge.ts).
 *
 * Foreground import: the WebView calls `read()`, maps and writes the records through its sync
 * repositories, then `commit()`. Background import: [HealthSyncWorker] using the account the
 * WebView handed over with `configure()`.
 */
@CapacitorPlugin(name = "SumlifeHealth")
class SumlifeHealthPlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val prefs by lazy { HealthPrefs(context) }

    override fun handleOnDestroy() {
        scope.cancel()
        super.handleOnDestroy()
    }

    private fun launch(call: PluginCall, block: suspend () -> Unit) {
        scope.launch {
            try {
                block()
            } catch (e: SecurityException) {
                call.reject("Keine Berechtigung für Health Connect", "permission", e)
            } catch (e: Exception) {
                call.reject(e.message ?: "Health Connect Fehler", "error", e)
            }
        }
    }

    private suspend fun status(): JSObject {
        val availability = HealthReader.availability(context)
        val client = HealthReader.clientOrNull(context)
        val granted = client?.let { withContext(Dispatchers.IO) { HealthReader(it).granted() } } ?: emptySet()
        return JSObject().apply {
            put("availability", availability)
            put("permissions", JSArray(HealthTypes.grantedKeys(granted)))
            put("background", HealthTypes.BACKGROUND_PERMISSION in granted)
            put("lastSyncAt", prefs.lastSyncAt ?: JSONObject.NULL)
            put("lastError", prefs.lastError)
            put("configured", prefs.isConfigured)
        }
    }

    @PluginMethod
    fun getStatus(call: PluginCall) = launch(call) { call.resolve(status()) }

    @PluginMethod
    fun requestHealthPermissions(call: PluginCall) {
        if (HealthReader.availability(context) != "available") {
            launch(call) { call.resolve(status()) }
            return
        }
        val permissions = HealthTypes.READ_PERMISSIONS.values.toSet() + HealthTypes.BACKGROUND_PERMISSION
        val intent = PermissionController.createRequestPermissionResultContract().createIntent(context, permissions)
        startActivityForResult(call, intent, "onPermissionsResult")
    }

    @ActivityCallback
    fun onPermissionsResult(call: PluginCall?, @Suppress("UNUSED_PARAMETER") result: ActivityResult) {
        if (call == null) return
        launch(call) {
            if (prefs.isConfigured) HealthSyncWorker.schedule(context)
            call.resolve(status())
        }
    }

    /** Opens Health Connect (manage permissions) or its Play Store page when missing. */
    @PluginMethod
    fun openHealthConnect(call: PluginCall) {
        val intent = if (HealthReader.availability(context) == "available") {
            Intent(HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS)
        } else {
            Intent(
                Intent.ACTION_VIEW,
                Uri.parse("market://details?id=com.google.android.apps.healthdata&url=healthconnect%3A%2F%2Fonboarding"),
            ).setPackage("com.android.vending")
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            context.startActivity(intent)
            call.resolve()
        } catch (e: Exception) {
            call.reject("Health Connect kann nicht geöffnet werden", "error", e)
        }
    }

    /** Hands the account and source choice to the native side (background worker). */
    @PluginMethod
    fun configure(call: PluginCall) {
        val serverUrl = call.getString("serverUrl") ?: ""
        val userId = call.getString("userId") ?: ""
        val token = call.getString("token") ?: ""
        if (userId.isEmpty() || token.isEmpty()) {
            prefs.clearAccount()
            HealthSyncWorker.cancel(context)
            call.resolve()
            return
        }
        if (prefs.userId.isNotEmpty() && prefs.userId != userId) prefs.clearAccount()
        prefs.serverUrl = serverUrl
        prefs.userId = userId
        prefs.token = token
        val sources = HealthJson.parseSources(call.getObject("sources"))
        prefs.sources = sources
        if (sources?.importsWeight == true || sources?.importsActivity == true) {
            HealthSyncWorker.schedule(context)
        } else {
            HealthSyncWorker.cancel(context)
        }
        call.resolve()
    }

    /** Reads everything since the last import (raw payload, mapped by the web app). */
    @PluginMethod
    fun read(call: PluginCall) = launch(call) {
        val client = HealthReader.clientOrNull(context)
        val now = System.currentTimeMillis()
        if (client == null) {
            call.resolve(JSObject.fromJSONObject(HealthJson.toJson(RawPayload(now))))
            return@launch
        }
        val sources = HealthJson.parseSources(call.getObject("sources")) ?: prefs.sources
        val start = HealthMapper.readStart(prefs.lastReadAt, now)
        val payload = withContext(Dispatchers.IO) { HealthReader(client).read(start, now, sources) }
        call.resolve(JSObject.fromJSONObject(HealthJson.toJson(payload)))
    }

    /** Marks a read as imported (advances the read window, sets the last sync time). */
    @PluginMethod
    fun commit(call: PluginCall) {
        val readAt = call.getLong("readAt")
        if (readAt == null) {
            call.reject("readAt fehlt")
            return
        }
        prefs.lastReadAt = readAt
        prefs.lastSyncAt = System.currentTimeMillis()
        prefs.lastError = ""
        call.resolve()
    }

    /** Apps that wrote weight/activity data recently: [{ package, label, types }]. */
    @PluginMethod
    fun listOrigins(call: PluginCall) = launch(call) {
        val client = HealthReader.clientOrNull(context)
        val origins = if (client == null) emptyList() else withContext(Dispatchers.IO) {
            HealthReader(client).origins(System.currentTimeMillis())
        }
        val pm = context.packageManager
        val list = JSArray()
        for (o in origins) {
            val label = try {
                pm.getApplicationLabel(pm.getApplicationInfo(o.packageName, 0)).toString()
            } catch (e: Exception) {
                o.packageName
            }
            list.put(JSObject().put("package", o.packageName).put("label", label).put("types", JSArray(o.types.toList())))
        }
        call.resolve(JSObject().put("origins", list))
    }

    /** Starts a background import now (e.g. after changing sources). */
    @PluginMethod
    fun syncInBackground(call: PluginCall) {
        HealthSyncWorker.runOnce(context)
        call.resolve()
    }
}
