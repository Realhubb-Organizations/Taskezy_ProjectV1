// "Sign in with Google" — copy of the live app's native button
// (frontend/src/components/auth/GoogleSignInButton.tsx → NativeGoogleButton):
// Android's account picker (Credential Manager), limited to the company
// domain, gives a Google ID token for the website's Web client ID, which the
// server checks at POST /api/v1/auth/google. Hidden when the build doesn't
// have the native module (or the client ID is blanked out).
import React, { useState } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import Svg, { Path } from "react-native-svg";
import GoogleSignIn from "../../modules/google-sign-in";

// The website's NEXT_PUBLIC_GOOGLE_CLIENT_ID (Web OAuth client, not a secret).
export const GOOGLE_CLIENT_ID =
  process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID ?? "828484659719-t6icfml8ufb3spviv1uag2ojb8aftj9q.apps.googleusercontent.com";
const ALLOWED_DOMAIN = "realhubb.in";

export function isGoogleSignInAvailable(): boolean {
  return !!GOOGLE_CLIENT_ID && !!GoogleSignIn;
}

const GoogleLogo = () => (
  <Svg width={16} height={16} viewBox="0 0 24 24">
    <Path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
    <Path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
    <Path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
    <Path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
  </Svg>
);

export default function GoogleSignInButton({ onCredential, onError, disabled }: {
  onCredential: (credential: string) => void;
  onError: (message: string) => void;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  if (!isGoogleSignInAvailable() || !GoogleSignIn) return null;
  const module = GoogleSignIn;

  const signIn = async () => {
    if (busy || disabled) return;
    setBusy(true);
    try {
      const res = await module.signIn(GOOGLE_CLIENT_ID, ALLOWED_DOMAIN);
      if (!res.idToken) throw new Error("Google didn't return a sign-in token. Please try again.");
      onCredential(res.idToken);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      const msg = err instanceof Error ? err.message : String(err);
      // Closing the account picker isn't an error worth shouting about.
      if (code !== "E_CANCELLED" && !/cancel/i.test(msg)) onError("Google sign-in failed. Please try again.");
      console.warn("Native Google sign-in failed:", msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Pressable
      onPress={signIn}
      disabled={busy || disabled}
      style={({ pressed }) => [styles.button, pressed && styles.pressed, (busy || disabled) && styles.disabled]}
      accessibilityRole="button"
    >
      <GoogleLogo />
      <Text style={styles.text}>{busy ? "Signing in…" : "Sign in with Google"}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { height: 46, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, borderWidth: 1, borderColor: "#DADCE0", borderRadius: 4, backgroundColor: "#FFFFFF" },
  pressed: { backgroundColor: "#EEF3FD" },
  disabled: { opacity: 0.6 },
  text: { fontSize: 14, fontWeight: "500", color: "#3C4043" }
});
