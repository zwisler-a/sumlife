package app.sumlife.health

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/*
 * Pure Health Connect → Sumlife mapping for the background worker. Kotlin twin of
 * packages/shared/src/healthConnect.ts; both are tested against
 * packages/shared/src/__fixtures__/health-connect-vectors.json. Change both together.
 */

data class WeightSample(val id: String, val time: Long, val kg: Double, val origin: String)
data class BodyFatSample(val id: String, val time: Long, val pct: Double, val origin: String)
data class MassSample(val id: String, val time: Long, val kg: Double, val origin: String)
data class DayAggregate(
    val date: String,
    val steps: Double?,
    val activeKcal: Double?,
    val totalKcal: Double?,
)
data class ExerciseSample(
    val id: String,
    val start: Long,
    val end: Long,
    val type: String,
    val kcal: Double?,
    val distanceM: Double?,
    val origin: String,
)

data class RawPayload(
    val readAt: Long,
    val days: List<DayAggregate> = emptyList(),
    val weights: List<WeightSample> = emptyList(),
    val bodyFat: List<BodyFatSample> = emptyList(),
    val leanMass: List<MassSample> = emptyList(),
    val boneMass: List<MassSample> = emptyList(),
    val exercises: List<ExerciseSample> = emptyList(),
)

/** `profiles.sources` (INT-5). */
data class Sources(
    val weight: String? = null,
    val activity: String? = null,
    val weightApp: String? = null,
    val activityApp: String? = null,
) {
    val importsWeight get() = weight == "health_connect"
    val importsActivity get() = activity == "health_connect"
}

/** A record to upsert: collection name + its fields (id, owner and data, no sync fields). */
data class RecordDraft(val collection: String, val id: String, val fields: Map<String, Any>)

data class HealthImport(
    val weightEntries: List<RecordDraft>,
    val activityDays: List<RecordDraft>,
    val workouts: List<RecordDraft>,
) {
    val all get() = weightEntries + activityDays + workouts
}

enum class UpsertAction { CREATE, UPDATE, SKIP }

object HealthMapper {
    const val BODY_COMPOSITION_WINDOW_MS = 10 * 60_000L
    const val FIRST_SYNC_DAYS = 30L
    const val LOOKBACK_DAYS = 1L

    val WORKOUT_TYPES = setOf(
        "running", "walking", "hiking", "cycling", "swimming", "strength", "hiit", "yoga",
        "rowing", "elliptical", "team_sport", "racket_sport", "winter_sport", "other",
    )

    private const val FNV_OFFSET = 0xcbf29ce484222325UL
    private const val FNV_PRIME = 0x100000001b3UL
    private val DATE = Regex("^\\d{4}-\\d{2}-\\d{2}$")

    fun fnv1a64(text: String): ULong {
        var hash = FNV_OFFSET
        for (byte in text.toByteArray(Charsets.UTF_8)) {
            hash = hash xor (byte.toInt() and 0xff).toULong()
            hash *= FNV_PRIME
        }
        return hash
    }

    /** Deterministic 15-char PocketBase id, identical to `healthRecordId` in TypeScript. */
    fun recordId(owner: String, collection: String, externalId: String): String {
        val key = "$owner|$collection|$externalId"
        val a = fnv1a64("a|$key").toString(36).padStart(13, '0')
        val b = fnv1a64("b|$key").toString(36).padStart(13, '0')
        return a.takeLast(8) + b.takeLast(7)
    }

    /** JavaScript `Math.round` (half up towards +∞). */
    private fun jsRound(value: Double): Long = Math.floor(value + 0.5).toLong()

    private fun round(value: Double, decimals: Int): Double {
        val f = Math.pow(10.0, decimals.toDouble())
        return jsRound(value * f) / f
    }

    private fun <T> nearest(samples: List<T>, time: Long, origin: String, timeOf: (T) -> Long, originOf: (T) -> String): T? {
        var best: T? = null
        var bestDelta = Long.MAX_VALUE
        for (s in samples) {
            if (originOf(s) != origin) continue
            val delta = Math.abs(timeOf(s) - time)
            if (delta <= BODY_COMPOSITION_WINDOW_MS && delta < bestDelta) {
                best = s
                bestDelta = delta
            }
        }
        return best
    }

    private fun matchesApp(app: String?, origin: String) = app.isNullOrEmpty() || app == origin

    fun map(payload: RawPayload, owner: String, sources: Sources?): HealthImport {
        val weights = mutableListOf<Pair<Long, RecordDraft>>()
        val days = mutableListOf<Pair<String, RecordDraft>>()
        val workouts = mutableListOf<Pair<Long, RecordDraft>>()

        if (sources?.importsWeight == true) {
            val bodyFat = payload.bodyFat.filter { it.pct >= 1 && it.pct <= 75 }
            val lean = payload.leanMass.filter { it.kg > 0 }
            val bone = payload.boneMass.filter { it.kg > 0 }
            for (w in payload.weights) {
                if (!matchesApp(sources.weightApp, w.origin) || !(w.kg >= 20 && w.kg <= 400) || w.time < 0) continue
                val fat = nearest(bodyFat, w.time, w.origin, { it.time }, { it.origin })
                val leanKg = nearest(lean, w.time, w.origin, { it.time }, { it.origin })?.kg ?: 0.0
                val boneKg = nearest(bone, w.time, w.origin, { it.time }, { it.origin })?.kg ?: 0.0
                val muscle = if (leanKg > 0 && boneKg > 0 && leanKg > boneKg) leanKg - boneKg else leanKg
                val externalId = "hc:${w.id}"
                val id = recordId(owner, "weight_entries", externalId)
                weights += w.time to RecordDraft(
                    "weight_entries", id,
                    linkedMapOf(
                        "id" to id,
                        "owner" to owner,
                        "measured_at" to w.time,
                        "weight_kg" to round(w.kg, 2),
                        "body_fat_pct" to (fat?.let { round(it.pct, 1) } ?: 0.0),
                        "muscle_mass_kg" to round(muscle, 2),
                        "source" to "health_connect",
                        "external_id" to externalId,
                    ),
                )
            }
        }

        if (sources?.importsActivity == true) {
            for (d in payload.days) {
                if (!DATE.matches(d.date)) continue
                val steps = maxOf(0L, jsRound(d.steps ?: 0.0))
                val active = maxOf(0L, jsRound(d.activeKcal ?: 0.0))
                val total = maxOf(0L, jsRound(d.totalKcal ?: 0.0))
                if (steps == 0L && active == 0L && total == 0L) continue
                val externalId = "hc:day:${d.date}"
                val id = recordId(owner, "activity_days", externalId)
                days += d.date to RecordDraft(
                    "activity_days", id,
                    linkedMapOf(
                        "id" to id,
                        "owner" to owner,
                        "date" to d.date,
                        "active_kcal" to active,
                        "total_kcal" to total,
                        "steps" to steps,
                        "source" to "health_connect",
                        "external_id" to externalId,
                    ),
                )
            }
            for (e in payload.exercises) {
                if (!matchesApp(sources.activityApp, e.origin) || e.start < 0 || e.end < e.start) continue
                val externalId = "hc:${e.id}"
                val id = recordId(owner, "workouts", externalId)
                workouts += e.start to RecordDraft(
                    "workouts", id,
                    linkedMapOf(
                        "id" to id,
                        "owner" to owner,
                        "start" to e.start,
                        "end" to e.end,
                        "type" to (if (e.type in WORKOUT_TYPES) e.type else "other"),
                        "kcal" to maxOf(0L, jsRound(e.kcal ?: 0.0)),
                        "distance_m" to maxOf(0L, jsRound(e.distanceM ?: 0.0)),
                        "source" to "health_connect",
                        "external_id" to externalId,
                    ),
                )
            }
        }

        return HealthImport(
            weightEntries = weights.sortedBy { it.first }.map { it.second },
            activityDays = days.sortedBy { it.first }.map { it.second },
            workouts = workouts.sortedBy { it.first }.map { it.second },
        )
    }

    private fun sameValue(a: Any?, b: Any?): Boolean {
        if (a is Number && b is Number) return a.toDouble() == b.toDouble()
        return a == b
    }

    /** Same rules as `planHealthUpsert` in TypeScript. */
    fun planUpsert(existing: Map<String, Any?>?, draft: Map<String, Any?>): UpsertAction {
        if (existing == null) return UpsertAction.CREATE
        if (existing["deleted"] == true) return UpsertAction.SKIP
        for ((key, value) in draft) {
            if (key == "id" || key == "owner") continue
            if (!sameValue(existing[key], value)) return UpsertAction.UPDATE
        }
        return UpsertAction.SKIP
    }

    /** Start of the time range to read (see `healthReadStart` in TypeScript). */
    fun readStart(lastReadAt: Long?, now: Long, zone: ZoneId = ZoneId.systemDefault()): Long {
        fun midnight(ms: Long): LocalDate = Instant.ofEpochMilli(ms).atZone(zone).toLocalDate()
        val earliest = midnight(now).minusDays(FIRST_SYNC_DAYS).atStartOfDay(zone).toInstant().toEpochMilli()
        if (lastReadAt == null) return earliest
        val start = midnight(lastReadAt).minusDays(LOOKBACK_DAYS).atStartOfDay(zone).toInstant().toEpochMilli()
        return maxOf(start, earliest)
    }
}
