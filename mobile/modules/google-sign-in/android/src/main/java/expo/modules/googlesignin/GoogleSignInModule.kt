package expo.modules.googlesignin

import androidx.credentials.CredentialManager
import androidx.credentials.CredentialManagerCallback
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetCredentialResponse
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Executors

// "Sign in with Google" through Android's own account picker (Credential
// Manager) — the same request the live Capacitor app makes through
// @capgo/capacitor-social-login (frontend/src/components/auth/
// GoogleSignInButton.tsx: webClientId, mode "online", hostedDomain, standard
// "Sign in with Google" UI, default scopes). Resolves with Google's ID token
// for the Web client ID; the server checks it at POST /api/v1/auth/google.
class GoogleSignInModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("GoogleSignIn")

    AsyncFunction("signIn") { webClientId: String, hostedDomain: String?, promise: Promise ->
      val activity = appContext.throwingActivity
      val option = GetSignInWithGoogleOption.Builder(webClientId).apply {
        if (!hostedDomain.isNullOrEmpty()) setHostedDomainFilter(hostedDomain)
      }.build()
      val request = GetCredentialRequest.Builder().addCredentialOption(option).build()

      CredentialManager.create(activity).getCredentialAsync(
        activity,
        request,
        null,
        Executors.newSingleThreadExecutor(),
        object : CredentialManagerCallback<GetCredentialResponse, GetCredentialException> {
          override fun onResult(result: GetCredentialResponse) {
            val credential = result.credential
            if (credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
              try {
                val google = GoogleIdTokenCredential.createFrom(credential.data)
                promise.resolve(mapOf("idToken" to google.idToken, "email" to google.id))
              } catch (e: Exception) {
                promise.reject("E_GOOGLE_SIGN_IN", e.message ?: "Could not read the Google sign-in token.", e)
              }
            } else {
              promise.reject("E_GOOGLE_SIGN_IN", "Unexpected credential type.", null)
            }
          }

          override fun onError(e: GetCredentialException) {
            if (e is GetCredentialCancellationException) {
              promise.reject("E_CANCELLED", "Sign-in cancelled.", e)
            } else {
              promise.reject("E_GOOGLE_SIGN_IN", e.message ?: e.type, e)
            }
          }
        }
      )
    }
  }
}
