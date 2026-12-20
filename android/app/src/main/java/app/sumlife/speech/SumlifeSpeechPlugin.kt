package app.sumlife.speech

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.speech.RecognizerIntent
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Voice input in the Android shell (ADR-0085). The WebView has no working Web Speech API, so the
 * web app's voice button calls `recognize` here instead. Android's own speech dialog
 * ([RecognizerIntent.ACTION_RECOGNIZE_SPEECH], usually the Google app) records and recognises,
 * and the speech app handles the microphone permission itself, so the shell needs no RECORD_AUDIO.
 *
 * `recognize({ lang })` resolves `{ text }`. Rejects with code `cancelled` (dialog closed),
 * `no_match` (nothing understood) or `unavailable` (no speech app installed).
 */
@CapacitorPlugin(name = "SumlifeSpeech")
class SumlifeSpeechPlugin : Plugin() {
    @PluginMethod
    fun isAvailable(call: PluginCall) {
        val available = recognizeIntent("de-DE").resolveActivity(context.packageManager) != null
        call.resolve(JSObject().put("available", available))
    }

    @PluginMethod
    fun recognize(call: PluginCall) {
        val intent = recognizeIntent(SpeechResults.language(call.getString("lang")))
        try {
            startActivityForResult(call, intent, "onRecognized")
        } catch (e: ActivityNotFoundException) {
            call.reject("Spracheingabe ist auf diesem Gerät nicht verfügbar.", "unavailable")
        }
    }

    @ActivityCallback
    fun onRecognized(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val texts = result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
        when (val outcome = SpeechResults.outcome(result.resultCode == Activity.RESULT_OK, texts)) {
            is SpeechResults.Outcome.Text -> call.resolve(JSObject().put("text", outcome.text))
            is SpeechResults.Outcome.Failure -> call.reject(outcome.message, outcome.code)
        }
    }

    private fun recognizeIntent(lang: String) = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang)
        putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
        putExtra(RecognizerIntent.EXTRA_PROMPT, "Was hast du gegessen?")
    }
}

/** Pure result handling of [SumlifeSpeechPlugin] (unit-tested). */
object SpeechResults {
    sealed class Outcome {
        data class Text(val text: String) : Outcome()
        data class Failure(val code: String, val message: String) : Outcome()
    }

    private val LANG = Regex("^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$")

    /** BCP-47 tag from the web app, German when missing or malformed. */
    fun language(requested: String?): String {
        val lang = requested?.trim().orEmpty()
        return if (LANG.matches(lang)) lang else "de-DE"
    }

    fun outcome(ok: Boolean, texts: List<String>?): Outcome {
        if (!ok) return Outcome.Failure("cancelled", "Spracheingabe abgebrochen.")
        val text = texts?.firstOrNull { it.isNotBlank() }?.trim()
        return if (text == null) Outcome.Failure("no_match", "Nichts verstanden.") else Outcome.Text(text)
    }
}
