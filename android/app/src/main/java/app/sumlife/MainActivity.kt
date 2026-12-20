package app.sumlife

import android.os.Bundle
import app.sumlife.health.SumlifeHealthPlugin
import app.sumlife.shell.ShellPrefs
import app.sumlife.shell.SumlifeShellPlugin
import app.sumlife.speech.SumlifeSpeechPlugin
import com.getcapacitor.BridgeActivity
import com.getcapacitor.CapConfig
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI

/**
 * Loads the Sumlife server chosen at first start (the same server that serves the PWA, so
 * the web app and its service worker offline cache are shared). Without a server address the
 * bundled setup page (android/www) asks for one.
 */
class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(SumlifeHealthPlugin::class.java)
        registerPlugin(SumlifeShellPlugin::class.java)
        registerPlugin(SumlifeSpeechPlugin::class.java)
        val serverUrl = ShellPrefs(this).serverUrl
        if (serverUrl.isNotEmpty()) config = remoteConfig(serverUrl)
        super.onCreate(savedInstanceState)
    }

    private fun remoteConfig(serverUrl: String): CapConfig {
        val json = assets.open("capacitor.config.json").bufferedReader().use { JSONObject(it.readText()) }
        val server = json.optJSONObject("server") ?: JSONObject()
        server.put("url", serverUrl)
        server.put("cleartext", serverUrl.startsWith("http://"))
        server.put("allowNavigation", JSONArray().put(URI(serverUrl).host))
        json.put("server", server)
        @Suppress("DEPRECATION")
        return CapConfig(assets, json)
    }
}
