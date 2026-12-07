package expo.modules.appupdate

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// Expo copy of what the live Capacitor app uses from
// @capawesome/capacitor-app-update (frontend/src/components/UpdatePrompt.tsx):
// getAppUpdateInfo() — ask Google Play whether a newer build is live — and
// openAppStore() — open the app's Play Store page. Installs not from Play,
// or phones without Play services, reject; the JS side ignores that.
class AppUpdateModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PlayAppUpdate")

    AsyncFunction("getAppUpdateInfo") { promise: Promise ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      if (GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context) != ConnectionResult.SUCCESS) {
        promise.reject("E_NO_PLAY_SERVICES", "Google Play Services are not available.", null)
      } else {
        AppUpdateManagerFactory.create(context).appUpdateInfo
          .addOnSuccessListener { info ->
            promise.resolve(
              mapOf(
                "updateAvailability" to info.updateAvailability(),
                "availableVersionCode" to info.availableVersionCode().toString(),
                "installStatus" to info.installStatus()
              )
            )
          }
          .addOnFailureListener { err ->
            promise.reject("E_UPDATE_INFO", err.message ?: "Could not get update info.", err)
          }
      }
    }

    AsyncFunction("openAppStore") {
      val activity = appContext.throwingActivity
      val packageName = activity.packageName
      try {
        activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$packageName")))
      } catch (e: ActivityNotFoundException) {
        activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=$packageName")))
      }
      true
    }
  }
}
