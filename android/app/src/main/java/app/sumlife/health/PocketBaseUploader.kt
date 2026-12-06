package app.sumlife.health

import org.json.JSONObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

data class HttpResponse(val code: Int, val body: String)

/** Minimal HTTP abstraction so the upload logic can be unit tested without a server. */
fun interface HttpTransport {
    @Throws(IOException::class)
    fun request(method: String, url: String, token: String?, body: String?): HttpResponse
}

/** OkHttp transport used on the device (HttpURLConnection cannot send PATCH). */
object OkHttpTransport : HttpTransport {
    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()
    private val JSON = "application/json; charset=utf-8".toMediaType()

    override fun request(method: String, url: String, token: String?, body: String?): HttpResponse {
        val builder = Request.Builder().url(url).header("Accept", "application/json")
        if (token != null) builder.header("Authorization", token)
        val requestBody = body?.toRequestBody(JSON) ?: if (method == "GET") null else ByteArray(0).toRequestBody(null)
        builder.method(method, requestBody)
        client.newCall(builder.build()).execute().use { res ->
            return HttpResponse(res.code, res.body?.string() ?: "")
        }
    }
}

class AuthExpiredException : IOException("Sitzung abgelaufen")

data class UploadResult(val created: Int, val updated: Int, val skipped: Int)

/**
 * Writes imported records straight to the PocketBase REST API (used by the background worker
 * while the WebView is not running). Same dedupe rules as the web import: deterministic ids,
 * `planUpsert` decides create / update / skip; `modified_at` is set so the server's
 * last-write-wins hook accepts the change.
 */
class PocketBaseUploader(
    private val serverUrl: String,
    private var token: String,
    private val transport: HttpTransport = OkHttpTransport,
    private val now: () -> Long = System::currentTimeMillis,
) {
    val currentToken get() = token

    private fun base() = serverUrl.trimEnd('/')
    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8")

    /** Refreshes the auth token (PocketBase `auth-refresh`); returns the new token. */
    fun refreshAuth(): String {
        val res = transport.request("POST", "${base()}/api/collections/users/auth-refresh", token, null)
        if (res.code == 401 || res.code == 403) throw AuthExpiredException()
        if (res.code !in 200..299) throw IOException("auth-refresh failed: ${res.code}")
        token = JSONObject(res.body).getString("token")
        return token
    }

    fun fetch(collection: String, id: String): Map<String, Any?>? {
        val res = transport.request("GET", "${base()}/api/collections/${enc(collection)}/records/${enc(id)}", token, null)
        return when {
            res.code == 404 -> null
            res.code == 401 || res.code == 403 -> throw AuthExpiredException()
            res.code in 200..299 -> HealthJson.toMap(JSONObject(res.body))
            else -> throw IOException("GET $collection/$id failed: ${res.code}")
        }
    }

    fun upsert(draft: RecordDraft): UpsertAction {
        val existing = fetch(draft.collection, draft.id)
        val action = HealthMapper.planUpsert(existing, draft.fields)
        val body = HealthJson.toJson(draft)
        when (action) {
            UpsertAction.CREATE -> {
                body.put("modified_at", now()).put("deleted", false)
                val res = transport.request("POST", "${base()}/api/collections/${enc(draft.collection)}/records", token, body.toString())
                check(res, "create")
            }
            UpsertAction.UPDATE -> {
                val previous = (existing?.get("modified_at") as? Number)?.toLong() ?: 0L
                body.remove("id")
                body.put("modified_at", maxOf(now(), previous + 1))
                val res = transport.request(
                    "PATCH",
                    "${base()}/api/collections/${enc(draft.collection)}/records/${enc(draft.id)}",
                    token,
                    body.toString(),
                )
                check(res, "update")
            }
            UpsertAction.SKIP -> Unit
        }
        return action
    }

    private fun check(res: HttpResponse, what: String) {
        if (res.code == 401 || res.code == 403) throw AuthExpiredException()
        // 409 = the server already has a newer version (LWW) — fine, nothing to do.
        if (res.code !in 200..299 && res.code != 409) throw IOException("$what failed: ${res.code} ${res.body}")
    }

    fun upsertAll(drafts: List<RecordDraft>): UploadResult {
        var created = 0
        var updated = 0
        var skipped = 0
        for (d in drafts) {
            when (upsert(d)) {
                UpsertAction.CREATE -> created++
                UpsertAction.UPDATE -> updated++
                UpsertAction.SKIP -> skipped++
            }
        }
        return UploadResult(created, updated, skipped)
    }
}
