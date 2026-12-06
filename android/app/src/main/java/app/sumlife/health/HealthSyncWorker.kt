package app.sumlife.health

import android.content.Context
import android.util.Log
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * Background import (INT-1): every ~1 h WorkManager reads Health Connect and writes the mapped
 * records directly to PocketBase, because the WebView (and with it the sync engine) is not
 * running. Requires network; retries with WorkManager's backoff on network errors.
 */
class HealthSyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    companion object {
        private const val TAG = "SumlifeHealth"
        const val PERIODIC = "sumlife-health-periodic"
        const val ONCE = "sumlife-health-once"

        private val constraints = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

        fun schedule(context: Context) {
            val request = PeriodicWorkRequestBuilder<HealthSyncWorker>(1, TimeUnit.HOURS, 15, TimeUnit.MINUTES)
                .setConstraints(constraints)
                .build()
            WorkManager.getInstance(context)
                .enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP, request)
        }

        fun runOnce(context: Context) {
            val request = OneTimeWorkRequestBuilder<HealthSyncWorker>().setConstraints(constraints).build()
            WorkManager.getInstance(context).enqueueUniqueWork(ONCE, ExistingWorkPolicy.REPLACE, request)
        }

        fun cancel(context: Context) {
            WorkManager.getInstance(context).cancelUniqueWork(PERIODIC)
            WorkManager.getInstance(context).cancelUniqueWork(ONCE)
        }
    }

    override suspend fun doWork(): Result {
        val prefs = HealthPrefs(applicationContext)
        if (!prefs.isConfigured) return Result.success()
        val sources = prefs.sources
        if (sources?.importsWeight != true && sources?.importsActivity != true) return Result.success()
        val client = HealthReader.clientOrNull(applicationContext) ?: return Result.success()
        val reader = HealthReader(client)

        // Without the background permission Health Connect refuses reads while the app is not
        // in the foreground; the foreground import on app open still works.
        val granted = try { reader.granted() } catch (e: Exception) { return Result.retry() }
        if (HealthTypes.BACKGROUND_PERMISSION !in granted) return Result.success()

        return try {
            val now = System.currentTimeMillis()
            val payload = reader.read(HealthMapper.readStart(prefs.lastReadAt, now), now, sources)
            val drafts = HealthMapper.map(payload, prefs.userId, sources).all
            val uploader = PocketBaseUploader(prefs.serverUrl, prefs.token)
            prefs.token = uploader.refreshAuth()
            val result = uploader.upsertAll(drafts)
            prefs.lastReadAt = payload.readAt
            prefs.lastSyncAt = System.currentTimeMillis()
            prefs.lastError = ""
            Log.i(TAG, "background import: $result")
            Result.success()
        } catch (e: AuthExpiredException) {
            // The session ended (sign-out on another device, password reset). Wait for the
            // WebView to hand over a fresh token on the next app open.
            prefs.lastError = "auth"
            Result.success()
        } catch (e: IOException) {
            prefs.lastError = "network"
            Result.retry()
        } catch (e: SecurityException) {
            prefs.lastError = "permission"
            Result.success()
        }
    }
}
