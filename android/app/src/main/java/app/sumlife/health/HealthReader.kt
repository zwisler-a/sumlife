package app.sumlife.health

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord
import androidx.health.connect.client.records.BodyFatRecord
import androidx.health.connect.client.records.BoneMassRecord
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.LeanBodyMassRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.TotalCaloriesBurnedRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.records.metadata.DataOrigin
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import java.time.Instant
import java.time.LocalDateTime
import java.time.Period
import java.time.ZoneId
import kotlin.reflect.KClass

/** Health Connect data types Sumlife reads, keyed as the web side names them. */
object HealthTypes {
    val RECORDS: Map<String, KClass<out Record>> = linkedMapOf(
        "weight" to WeightRecord::class,
        "body_fat" to BodyFatRecord::class,
        "lean_body_mass" to LeanBodyMassRecord::class,
        "bone_mass" to BoneMassRecord::class,
        "steps" to StepsRecord::class,
        "active_calories" to ActiveCaloriesBurnedRecord::class,
        "total_calories" to TotalCaloriesBurnedRecord::class,
        "exercise" to ExerciseSessionRecord::class,
        "distance" to DistanceRecord::class,
    )

    val READ_PERMISSIONS: Map<String, String> =
        RECORDS.mapValues { HealthPermission.getReadPermission(it.value) }

    const val BACKGROUND_PERMISSION = HealthPermission.PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND

    /** Permission keys granted, e.g. ["weight", "steps"]. */
    fun grantedKeys(granted: Set<String>): List<String> =
        READ_PERMISSIONS.filterValues { it in granted }.keys.toList()

    /** Health Connect exercise type → Sumlife workout key (see WORKOUT_TYPES in TypeScript). */
    fun workoutType(type: Int): String = when (type) {
        ExerciseSessionRecord.EXERCISE_TYPE_RUNNING,
        ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL -> "running"
        ExerciseSessionRecord.EXERCISE_TYPE_WALKING -> "walking"
        ExerciseSessionRecord.EXERCISE_TYPE_HIKING -> "hiking"
        ExerciseSessionRecord.EXERCISE_TYPE_BIKING,
        ExerciseSessionRecord.EXERCISE_TYPE_BIKING_STATIONARY -> "cycling"
        ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_OPEN_WATER,
        ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_POOL -> "swimming"
        ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING,
        ExerciseSessionRecord.EXERCISE_TYPE_WEIGHTLIFTING,
        ExerciseSessionRecord.EXERCISE_TYPE_CALISTHENICS -> "strength"
        ExerciseSessionRecord.EXERCISE_TYPE_HIGH_INTENSITY_INTERVAL_TRAINING,
        ExerciseSessionRecord.EXERCISE_TYPE_BOOT_CAMP -> "hiit"
        ExerciseSessionRecord.EXERCISE_TYPE_YOGA,
        ExerciseSessionRecord.EXERCISE_TYPE_PILATES,
        ExerciseSessionRecord.EXERCISE_TYPE_STRETCHING -> "yoga"
        ExerciseSessionRecord.EXERCISE_TYPE_ROWING,
        ExerciseSessionRecord.EXERCISE_TYPE_ROWING_MACHINE -> "rowing"
        ExerciseSessionRecord.EXERCISE_TYPE_ELLIPTICAL,
        ExerciseSessionRecord.EXERCISE_TYPE_STAIR_CLIMBING,
        ExerciseSessionRecord.EXERCISE_TYPE_STAIR_CLIMBING_MACHINE -> "elliptical"
        ExerciseSessionRecord.EXERCISE_TYPE_SOCCER,
        ExerciseSessionRecord.EXERCISE_TYPE_BASKETBALL,
        ExerciseSessionRecord.EXERCISE_TYPE_VOLLEYBALL,
        ExerciseSessionRecord.EXERCISE_TYPE_HANDBALL -> "team_sport"
        ExerciseSessionRecord.EXERCISE_TYPE_TENNIS,
        ExerciseSessionRecord.EXERCISE_TYPE_BADMINTON,
        ExerciseSessionRecord.EXERCISE_TYPE_SQUASH,
        ExerciseSessionRecord.EXERCISE_TYPE_TABLE_TENNIS -> "racket_sport"
        ExerciseSessionRecord.EXERCISE_TYPE_SKIING,
        ExerciseSessionRecord.EXERCISE_TYPE_SNOWBOARDING,
        ExerciseSessionRecord.EXERCISE_TYPE_ICE_SKATING -> "winter_sport"
        else -> "other"
    }
}

data class HealthOrigin(val packageName: String, val types: Set<String>)

/**
 * Reads Health Connect into a [RawPayload]. Only types whose read permission is granted are
 * read; daily aggregates are computed by Health Connect in the device's time zone and
 * restricted to the chosen activity app (INT-5), records are filtered by the mapper.
 */
class HealthReader(
    private val client: HealthConnectClient,
    private val zone: ZoneId = ZoneId.systemDefault(),
) {
    companion object {
        fun availability(context: Context): String = when (HealthConnectClient.getSdkStatus(context)) {
            HealthConnectClient.SDK_AVAILABLE -> "available"
            HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "update_required"
            else -> "not_installed"
        }

        fun clientOrNull(context: Context): HealthConnectClient? =
            if (HealthConnectClient.getSdkStatus(context) == HealthConnectClient.SDK_AVAILABLE) {
                HealthConnectClient.getOrCreate(context)
            } else {
                null
            }
    }

    suspend fun granted(): Set<String> = client.permissionController.getGrantedPermissions()

    private suspend fun <T : Record> readAll(type: KClass<T>, start: Instant, end: Instant): List<T> {
        val out = mutableListOf<T>()
        var pageToken: String? = null
        do {
            val response = client.readRecords(
                ReadRecordsRequest(
                    recordType = type,
                    timeRangeFilter = TimeRangeFilter.between(start, end),
                    pageToken = pageToken,
                ),
            )
            out += response.records
            pageToken = response.pageToken
        } while (!pageToken.isNullOrEmpty())
        return out
    }

    suspend fun read(startMs: Long, nowMs: Long, sources: Sources?): RawPayload {
        val granted = granted()
        fun has(key: String) = HealthTypes.READ_PERMISSIONS[key] in granted
        val start = Instant.ofEpochMilli(startMs)
        val end = Instant.ofEpochMilli(nowMs)
        val wantWeight = sources?.importsWeight == true
        val wantActivity = sources?.importsActivity == true

        val weights = if (wantWeight && has("weight")) {
            readAll(WeightRecord::class, start, end).map {
                WeightSample(it.metadata.id, it.time.toEpochMilli(), it.weight.inKilograms, it.metadata.dataOrigin.packageName)
            }
        } else emptyList()
        val bodyFat = if (wantWeight && has("body_fat")) {
            readAll(BodyFatRecord::class, start, end).map {
                BodyFatSample(it.metadata.id, it.time.toEpochMilli(), it.percentage.value, it.metadata.dataOrigin.packageName)
            }
        } else emptyList()
        val lean = if (wantWeight && has("lean_body_mass")) {
            readAll(LeanBodyMassRecord::class, start, end).map {
                MassSample(it.metadata.id, it.time.toEpochMilli(), it.mass.inKilograms, it.metadata.dataOrigin.packageName)
            }
        } else emptyList()
        val bone = if (wantWeight && has("bone_mass")) {
            readAll(BoneMassRecord::class, start, end).map {
                MassSample(it.metadata.id, it.time.toEpochMilli(), it.mass.inKilograms, it.metadata.dataOrigin.packageName)
            }
        } else emptyList()

        val originFilter: Set<DataOrigin> =
            sources?.activityApp?.takeIf { it.isNotEmpty() }?.let { setOf(DataOrigin(it)) } ?: emptySet()

        val days = if (wantActivity) readDays(startMs, nowMs, originFilter, ::has) else emptyList()
        val exercises = if (wantActivity && has("exercise")) {
            readAll(ExerciseSessionRecord::class, start, end).map { s ->
                val origin = s.metadata.dataOrigin.packageName
                val metrics = buildSet {
                    if (has("active_calories")) add(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL)
                    if (has("distance")) add(DistanceRecord.DISTANCE_TOTAL)
                }
                val agg = if (metrics.isEmpty()) null else client.aggregate(
                    AggregateRequest(
                        metrics = metrics,
                        timeRangeFilter = TimeRangeFilter.between(s.startTime, s.endTime),
                        dataOriginFilter = setOf(DataOrigin(origin)),
                    ),
                )
                ExerciseSample(
                    id = s.metadata.id,
                    start = s.startTime.toEpochMilli(),
                    end = s.endTime.toEpochMilli(),
                    type = HealthTypes.workoutType(s.exerciseType),
                    kcal = agg?.get(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL)?.inKilocalories,
                    distanceM = agg?.get(DistanceRecord.DISTANCE_TOTAL)?.inMeters,
                    origin = origin,
                )
            }
        } else emptyList()

        return RawPayload(nowMs, days, weights, bodyFat, lean, bone, exercises)
    }

    private suspend fun readDays(
        startMs: Long,
        nowMs: Long,
        origins: Set<DataOrigin>,
        has: (String) -> Boolean,
    ): List<DayAggregate> {
        val metrics = buildSet {
            if (has("steps")) add(StepsRecord.COUNT_TOTAL)
            if (has("active_calories")) add(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL)
            if (has("total_calories")) add(TotalCaloriesBurnedRecord.ENERGY_TOTAL)
        }
        if (metrics.isEmpty()) return emptyList()
        val from = LocalDateTime.ofInstant(Instant.ofEpochMilli(startMs), zone).toLocalDate().atStartOfDay()
        val to = LocalDateTime.ofInstant(Instant.ofEpochMilli(nowMs), zone).toLocalDate().plusDays(1).atStartOfDay()
        val groups = client.aggregateGroupByPeriod(
            AggregateGroupByPeriodRequest(
                metrics = metrics,
                timeRangeFilter = TimeRangeFilter.between(from, to),
                timeRangeSlicer = Period.ofDays(1),
                dataOriginFilter = origins,
            ),
        )
        return groups.map { g ->
            DayAggregate(
                date = g.startTime.toLocalDate().toString(),
                steps = g.result[StepsRecord.COUNT_TOTAL]?.toDouble(),
                activeKcal = g.result[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]?.inKilocalories,
                totalKcal = g.result[TotalCaloriesBurnedRecord.ENERGY_TOTAL]?.inKilocalories,
            )
        }
    }

    /** Apps that wrote weight or activity data in the last 30 days (for the source choice). */
    suspend fun origins(nowMs: Long): List<HealthOrigin> {
        val granted = granted()
        val start = Instant.ofEpochMilli(nowMs).minusSeconds(30L * 86_400)
        val end = Instant.ofEpochMilli(nowMs)
        val found = linkedMapOf<String, MutableSet<String>>()
        suspend fun collect(key: String, group: String) {
            val type = HealthTypes.RECORDS[key] ?: return
            if (HealthTypes.READ_PERMISSIONS[key] !in granted) return
            for (r in readAll(type, start, end)) {
                found.getOrPut(r.metadata.dataOrigin.packageName) { mutableSetOf() } += group
            }
        }
        collect("weight", "weight")
        collect("steps", "activity")
        collect("exercise", "activity")
        return found.map { HealthOrigin(it.key, it.value) }
    }
}
