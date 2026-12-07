// JS side of the local GoogleSignIn module (android/.../GoogleSignInModule.kt),
// the Expo copy of the live Capacitor app's native Google sign-in
// (@capgo/capacitor-social-login). Android only; on any other platform, or a
// build made before this module existed, it is null and the button hides.
import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";

interface GoogleSignInModule {
  /** Opens Android's Google account picker. Rejects with code "E_CANCELLED" when the user closes it. */
  signIn(webClientId: string, hostedDomain: string | null): Promise<{ idToken: string; email: string }>;
}

const GoogleSignIn: GoogleSignInModule | null =
  Platform.OS === "android" ? requireOptionalNativeModule<GoogleSignInModule>("GoogleSignIn") : null;

export default GoogleSignIn;
