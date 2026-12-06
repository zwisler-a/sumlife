package app.sumlife.health

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** In-memory PocketBase for the uploader: records by "collection/id". */
private class FakePocketBase(var validToken: String = "t1") : HttpTransport {
    val records = mutableMapOf<String, JSONObject>()
    val calls = mutableListOf<String>()

    override fun request(method: String, url: String, token: String?, body: String?): HttpResponse {
        calls += "$method ${url.substringAfter("/api/")}"
        if (token != validToken) return HttpResponse(401, "{}")
        val path = url.substringAfter("/api/collections/")
        if (path == "users/auth-refresh") {
            validToken = "t2"
            return HttpResponse(200, JSONObject().put("token", "t2").toString())
        }
        val parts = path.split("/")
        val collection = parts[0]
        val id = parts.getOrNull(2)
        return when (method) {
            "GET" -> records["$collection/$id"]?.let { HttpResponse(200, it.toString()) } ?: HttpResponse(404, "{}")
            "POST" -> {
                val json = JSONObject(body!!)
                val key = "$collection/${json.getString("id")}"
                if (records.containsKey(key)) HttpResponse(400, "{}") else {
                    records[key] = json
                    HttpResponse(200, json.toString())
                }
            }
            "PATCH" -> {
                val existing = records["$collection/$id"] ?: return HttpResponse(404, "{}")
                val patch = JSONObject(body!!)
                if (patch.getLong("modified_at") < existing.getLong("modified_at")) return HttpResponse(409, "{}")
                for (k in patch.keys()) existing.put(k, patch.get(k))
                HttpResponse(200, existing.toString())
            }
            else -> HttpResponse(405, "{}")
        }
    }
}

class PocketBaseUploaderTest {
    private val owner = "user00000000001"

    private fun drafts(steps: Double, weightKg: Double = 80.0) = HealthMapper.map(
        RawPayload(
            readAt = 0,
            days = listOf(DayAggregate("2026-12-05", steps, 300.0, 2300.0)),
            weights = listOf(WeightSample("w1", 1_000_000, weightKg, "com.starfit")),
        ),
        owner,
        Sources(weight = "health_connect", activity = "health_connect"),
    ).all

    @Test
    fun createsThenSkipsUnchangedRecords() {
        val pb = FakePocketBase()
        val uploader = PocketBaseUploader("https://pb.test/", "t1", pb) { 1000L }
        assertEquals(UploadResult(2, 0, 0), uploader.upsertAll(drafts(5000.0)))
        assertEquals(2, pb.records.size)
        val stored = pb.records.values.first { it.has("steps") }
        assertEquals(1000L, stored.getLong("modified_at"))
        assertEquals(false, stored.getBoolean("deleted"))
        assertEquals(owner, stored.getString("owner"))
        // Second run with the same data: dedupe by deterministic id, nothing written.
        assertEquals(UploadResult(0, 0, 2), uploader.upsertAll(drafts(5000.0)))
        assertEquals(2, pb.records.size)
    }

    @Test
    fun updatesChangedRecordsWithANewerModifiedAt() {
        val pb = FakePocketBase()
        var clock = 1000L
        val uploader = PocketBaseUploader("https://pb.test", "t1", pb) { clock }
        uploader.upsertAll(drafts(5000.0))
        clock = 500L // device clock behind the stored version: still strictly increasing
        assertEquals(UploadResult(0, 1, 1), uploader.upsertAll(drafts(8000.0)))
        val stored = pb.records.values.first { it.has("steps") }
        assertEquals(8000L, stored.getLong("steps"))
        assertEquals(1001L, stored.getLong("modified_at"))
    }

    @Test
    fun neverResurrectsRecordsTheUserDeleted() {
        val pb = FakePocketBase()
        val uploader = PocketBaseUploader("https://pb.test", "t1", pb) { 1000L }
        uploader.upsertAll(drafts(5000.0))
        pb.records.values.first { it.has("weight_kg") }.put("deleted", true)
        assertEquals(UploadResult(0, 0, 2), uploader.upsertAll(drafts(5000.0, weightKg = 81.0)))
        assertTrue(pb.records.values.first { it.has("weight_kg") }.getBoolean("deleted"))
    }

    @Test
    fun refreshesTheTokenAndReportsExpiredSessions() {
        val pb = FakePocketBase()
        val uploader = PocketBaseUploader("https://pb.test", "t1", pb) { 1000L }
        assertEquals("t2", uploader.refreshAuth())
        assertEquals("t2", uploader.currentToken)
        uploader.upsertAll(drafts(1.0))

        val expired = PocketBaseUploader("https://pb.test", "old", FakePocketBase()) { 1000L }
        try {
            expired.refreshAuth()
            throw AssertionError("expected AuthExpiredException")
        } catch (e: AuthExpiredException) {
            // expected
        }
    }
}
