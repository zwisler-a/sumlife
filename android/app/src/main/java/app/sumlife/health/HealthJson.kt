package app.sumlife.health

import org.json.JSONArray
import org.json.JSONObject

/** JSON (de)serialisation of the raw payload (same shape as `HealthRawPayload` in TypeScript). */
object HealthJson {
    private fun JSONObject.optNumber(key: String): Double? =
        if (!has(key) || isNull(key)) null else getDouble(key)

    private inline fun <T> JSONArray?.mapObjects(block: (JSONObject) -> T): List<T> {
        if (this == null) return emptyList()
        return (0 until length()).map { block(getJSONObject(it)) }
    }

    fun parsePayload(json: JSONObject): RawPayload = RawPayload(
        readAt = json.optLong("read_at"),
        days = json.optJSONArray("days").mapObjects {
            DayAggregate(it.getString("date"), it.optNumber("steps"), it.optNumber("active_kcal"), it.optNumber("total_kcal"))
        },
        weights = json.optJSONArray("weights").mapObjects {
            WeightSample(it.getString("id"), it.getLong("time"), it.getDouble("kg"), it.getString("origin"))
        },
        bodyFat = json.optJSONArray("body_fat").mapObjects {
            BodyFatSample(it.getString("id"), it.getLong("time"), it.getDouble("pct"), it.getString("origin"))
        },
        leanMass = json.optJSONArray("lean_mass").mapObjects {
            MassSample(it.getString("id"), it.getLong("time"), it.getDouble("kg"), it.getString("origin"))
        },
        boneMass = json.optJSONArray("bone_mass").mapObjects {
            MassSample(it.getString("id"), it.getLong("time"), it.getDouble("kg"), it.getString("origin"))
        },
        exercises = json.optJSONArray("exercises").mapObjects {
            ExerciseSample(
                it.getString("id"), it.getLong("start"), it.getLong("end"), it.getString("type"),
                it.optNumber("kcal"), it.optNumber("distance_m"), it.getString("origin"),
            )
        },
    )

    private fun nullable(value: Double?): Any = value ?: JSONObject.NULL

    fun toJson(payload: RawPayload): JSONObject = JSONObject().apply {
        put("read_at", payload.readAt)
        put("days", JSONArray(payload.days.map {
            JSONObject().put("date", it.date).put("steps", nullable(it.steps))
                .put("active_kcal", nullable(it.activeKcal)).put("total_kcal", nullable(it.totalKcal))
        }))
        put("weights", JSONArray(payload.weights.map {
            JSONObject().put("id", it.id).put("time", it.time).put("kg", it.kg).put("origin", it.origin)
        }))
        put("body_fat", JSONArray(payload.bodyFat.map {
            JSONObject().put("id", it.id).put("time", it.time).put("pct", it.pct).put("origin", it.origin)
        }))
        put("lean_mass", JSONArray(payload.leanMass.map {
            JSONObject().put("id", it.id).put("time", it.time).put("kg", it.kg).put("origin", it.origin)
        }))
        put("bone_mass", JSONArray(payload.boneMass.map {
            JSONObject().put("id", it.id).put("time", it.time).put("kg", it.kg).put("origin", it.origin)
        }))
        put("exercises", JSONArray(payload.exercises.map {
            JSONObject().put("id", it.id).put("start", it.start).put("end", it.end).put("type", it.type)
                .put("kcal", nullable(it.kcal)).put("distance_m", nullable(it.distanceM)).put("origin", it.origin)
        }))
    }

    fun parseSources(json: JSONObject?): Sources? {
        if (json == null) return null
        fun str(key: String): String? = if (json.has(key) && !json.isNull(key)) json.getString(key) else null
        return Sources(str("weight"), str("activity"), str("weight_app"), str("activity_app"))
    }

    fun toJson(sources: Sources): JSONObject = JSONObject().apply {
        sources.weight?.let { put("weight", it) }
        sources.activity?.let { put("activity", it) }
        sources.weightApp?.let { put("weight_app", it) }
        sources.activityApp?.let { put("activity_app", it) }
    }

    fun toJson(draft: RecordDraft): JSONObject = JSONObject().apply {
        for ((k, v) in draft.fields) put(k, v)
    }

    fun toMap(json: JSONObject): Map<String, Any?> =
        json.keys().asSequence().associateWith { key -> json.opt(key).takeUnless { it == JSONObject.NULL } }
}
