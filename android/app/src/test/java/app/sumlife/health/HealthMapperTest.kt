package app.sumlife.health

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDateTime
import java.time.ZoneId

/** Runs the shared vectors (packages/shared/src/__fixtures__/health-connect-vectors.json). */
class HealthMapperTest {
    private val vectors: JSONObject by lazy {
        val path = System.getProperty("sumlife.healthVectors")
            ?: error("system property sumlife.healthVectors missing (see app/build.gradle)")
        JSONObject(File(path).readText())
    }

    private fun objects(array: JSONArray) = (0 until array.length()).map { array.getJSONObject(it) }

    /** Numbers compared by value (JSON 57.3 == Kotlin 57.3, 0 == 0.0). */
    private fun normalize(value: Any?): Any? = when (value) {
        is Number -> value.toDouble()
        else -> value
    }

    private fun assertJsonArrayEquals(message: String, expected: JSONArray, actual: List<RecordDraft>) {
        val expectedRows = objects(expected).map { o -> HealthJson.toMap(o).mapValues { normalize(it.value) } }
        val actualRows = actual.map { d -> d.fields.mapValues { normalize(it.value) } }
        assertEquals(message, expectedRows, actualRows)
    }

    @Test
    fun recordIdsMatchTheTypeScriptImplementation() {
        val ids = objects(vectors.getJSONArray("ids"))
        assertTrue(ids.isNotEmpty())
        for (v in ids) {
            assertEquals(
                v.getString("external_id"),
                v.getString("id"),
                HealthMapper.recordId(v.getString("owner"), v.getString("collection"), v.getString("external_id")),
            )
        }
    }

    @Test
    fun recordIdsAreValidPocketBaseIds() {
        val id = HealthMapper.recordId("aaaaaaaaaaaaaaa", "weight_entries", "hc:x")
        assertTrue(id, Regex("^[a-z0-9]{15}$").matches(id))
    }

    @Test
    fun mappingMatchesTheSharedVectors() {
        val cases = objects(vectors.getJSONArray("mapping"))
        assertTrue(cases.isNotEmpty())
        for (v in cases) {
            val name = v.getString("name")
            val sources = if (v.isNull("sources")) null else HealthJson.parseSources(v.getJSONObject("sources"))
            val payload = HealthJson.parsePayload(v.getJSONObject("payload"))
            val result = HealthMapper.map(payload, v.getString("owner"), sources)
            val expected = v.getJSONObject("expected")
            assertJsonArrayEquals("$name: weight_entries", expected.getJSONArray("weight_entries"), result.weightEntries)
            assertJsonArrayEquals("$name: activity_days", expected.getJSONArray("activity_days"), result.activityDays)
            assertJsonArrayEquals("$name: workouts", expected.getJSONArray("workouts"), result.workouts)
        }
    }

    @Test
    fun upsertPlanMatchesTheSharedVectors() {
        for (v in objects(vectors.getJSONArray("upserts"))) {
            val existing = if (v.isNull("existing")) null else HealthJson.toMap(v.getJSONObject("existing"))
            val draft = HealthJson.toMap(v.getJSONObject("draft"))
            val expected = UpsertAction.valueOf(v.getString("action").uppercase())
            assertEquals(v.getString("name"), expected, HealthMapper.planUpsert(existing, draft))
        }
    }

    @Test
    fun payloadSurvivesAJsonRoundTrip() {
        for (v in objects(vectors.getJSONArray("mapping"))) {
            val payload = HealthJson.parsePayload(v.getJSONObject("payload"))
            assertEquals(payload, HealthJson.parsePayload(HealthJson.toJson(payload)))
        }
    }

    @Test
    fun readWindowStartsThirtyDaysBackOnFirstSync() {
        val zone = ZoneId.of("Europe/Berlin")
        val now = LocalDateTime.of(2026, 12, 6, 15, 30).atZone(zone).toInstant().toEpochMilli()
        val expected = LocalDateTime.of(2026, 11, 6, 0, 0).atZone(zone).toInstant().toEpochMilli()
        assertEquals(expected, HealthMapper.readStart(null, now, zone))
    }

    @Test
    fun readWindowRereadsTheDayBeforeTheLastRead() {
        val zone = ZoneId.of("Europe/Berlin")
        val now = LocalDateTime.of(2026, 12, 6, 15, 30).atZone(zone).toInstant().toEpochMilli()
        val last = LocalDateTime.of(2026, 12, 6, 9, 0).atZone(zone).toInstant().toEpochMilli()
        val expected = LocalDateTime.of(2026, 12, 5, 0, 0).atZone(zone).toInstant().toEpochMilli()
        assertEquals(expected, HealthMapper.readStart(last, now, zone))
        val veryOld = LocalDateTime.of(2026, 1, 1, 0, 0).atZone(zone).toInstant().toEpochMilli()
        assertEquals(HealthMapper.readStart(null, now, zone), HealthMapper.readStart(veryOld, now, zone))
    }

    @Test
    fun weightIsSkippedWhenTheSourceIsManual() {
        val payload = RawPayload(
            readAt = 0,
            weights = listOf(WeightSample("w", 1000, 80.0, "x")),
            days = listOf(DayAggregate("2026-12-01", 100.0, 10.0, 2000.0)),
        )
        val result = HealthMapper.map(payload, "aaaaaaaaaaaaaaa", Sources(weight = "manual", activity = "health_connect"))
        assertEquals(0, result.weightEntries.size)
        assertEquals(1, result.activityDays.size)
    }
}
