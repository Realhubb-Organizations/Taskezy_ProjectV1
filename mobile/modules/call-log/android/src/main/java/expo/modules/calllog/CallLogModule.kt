package expo.modules.calllog

import android.Manifest
import android.content.pm.PackageManager
import android.provider.CallLog
import expo.modules.interfaces.permissions.Permissions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

// Expo copy of the live Capacitor app's CallLogPlugin.java
// (frontend/android/app/src/main/java/com/realcrm/taskezy/app/CallLogPlugin.java):
// a one-shot read of android.provider.CallLog.Calls — no listener — with the
// same columns, filter (DATE > sinceMillis), order (DATE DESC), 1000-row cap,
// call-type names and UTC ISO date format, so the server gets identical rows.
class CallLogModule : Module() {
  private val context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("CallLogReader")

    AsyncFunction("getPermissionsAsync") { promise: Promise ->
      Permissions.getPermissionsWithPermissionsManager(appContext.permissions, promise, Manifest.permission.READ_CALL_LOG)
    }

    AsyncFunction("requestPermissionsAsync") { promise: Promise ->
      Permissions.askForPermissionsWithPermissionsManager(appContext.permissions, promise, Manifest.permission.READ_CALL_LOG)
    }

    AsyncFunction("readEntries") { sinceMillis: Double? ->
      if (context.checkSelfPermission(Manifest.permission.READ_CALL_LOG) != PackageManager.PERMISSION_GRANTED) {
        throw CodedException("E_NO_PERMISSION", "READ_CALL_LOG permission not granted", null)
      }
      readEntries((sinceMillis ?: 0.0).toLong())
    }
  }

  private fun readEntries(sinceMillis: Long): Map<String, Any> {
    val projection = arrayOf(CallLog.Calls.NUMBER, CallLog.Calls.TYPE, CallLog.Calls.DATE, CallLog.Calls.DURATION)
    val selection = if (sinceMillis > 0) "${CallLog.Calls.DATE} > ?" else null
    val selectionArgs = if (sinceMillis > 0) arrayOf(sinceMillis.toString()) else null
    val entries = ArrayList<Map<String, Any>>()
    var truncated = false

    try {
      context.contentResolver
        .query(CallLog.Calls.CONTENT_URI, projection, selection, selectionArgs, "${CallLog.Calls.DATE} DESC")
        ?.use { cursor ->
          val numberIdx = cursor.getColumnIndex(CallLog.Calls.NUMBER)
          val typeIdx = cursor.getColumnIndex(CallLog.Calls.TYPE)
          val dateIdx = cursor.getColumnIndex(CallLog.Calls.DATE)
          val durationIdx = cursor.getColumnIndex(CallLog.Calls.DURATION)
          var rowCount = 0
          while (rowCount < MAX_ROWS && cursor.moveToNext()) {
            val phoneNumber = if (numberIdx >= 0) cursor.getString(numberIdx) else null
            // Private / unknown caller (no number): skip it. The server needs a
            // number and would refuse the whole sync batch over one blank row.
            // Not counted toward the cap; JS still moves its "synced up to" mark past it.
            if (phoneNumber.isNullOrBlank()) continue
            val callType = if (typeIdx >= 0) cursor.getInt(typeIdx) else -1
            val dateMillis = if (dateIdx >= 0) cursor.getLong(dateIdx) else 0L
            val durationSeconds = if (durationIdx >= 0) cursor.getInt(durationIdx) else 0
            entries.add(
              mapOf(
                "phoneNumber" to phoneNumber,
                "callType" to mapCallType(callType),
                "callDate" to toIso8601(dateMillis),
                "durationSeconds" to durationSeconds
              )
            )
            rowCount++
          }
          // Cap hit: peek one more row so JS knows older rows remain and does
          // not move its "synced up to" mark forward (same as the Capacitor app).
          // Rows with no number would be skipped anyway, so only a real one counts.
          if (rowCount == MAX_ROWS) {
            while (cursor.moveToNext()) {
              val nextNumber = if (numberIdx >= 0) cursor.getString(numberIdx) else null
              if (!nextNumber.isNullOrBlank()) {
                truncated = true
                break
              }
            }
          }
        }
    } catch (e: RuntimeException) {
      throw CodedException("E_READ_FAILED", "Failed to read call log: ${e.message}", e)
    }

    return mapOf("entries" to entries, "truncated" to truncated)
  }

  companion object {
    private const val MAX_ROWS = 1000

    private fun toIso8601(epochMillis: Long): String {
      val sdf = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
      sdf.timeZone = TimeZone.getTimeZone("UTC")
      return sdf.format(Date(epochMillis))
    }

    private fun mapCallType(type: Int): String = when (type) {
      CallLog.Calls.INCOMING_TYPE -> "INCOMING"
      CallLog.Calls.OUTGOING_TYPE -> "OUTGOING"
      CallLog.Calls.MISSED_TYPE -> "MISSED"
      CallLog.Calls.REJECTED_TYPE -> "REJECTED"
      CallLog.Calls.BLOCKED_TYPE -> "BLOCKED"
      else -> "UNKNOWN"
    }
  }
}
