// Email + password sign-in, then the 6-digit email code on a device that
// isn't trusted yet — same flow and wording as frontend/src/app/auth/login.
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Alert, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { apiChangePassword, apiGetMe, apiGoogleLogin, apiLogin, apiResendLoginOtp, apiVerifyLoginOtp, ApiRequestError, ApiUser } from "../api";
import AnimatedLogo from "../components/AnimatedLogo";
import GoogleSignInButton, { isGoogleSignInAvailable } from "../components/GoogleSignInButton";
import { colors } from "../theme";

export default function LoginScreen({ onSignedIn }: { onSignedIn: (user: ApiUser) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [otpChallenge, setOtpChallenge] = useState<{ challengeId: string; maskedEmail: string } | null>(null);
  const [otpCode, setOtpCode] = useState("");
  const [trustDevice, setTrustDevice] = useState(true); // website default (login/page.tsx)
  const [resendWait, setResendWait] = useState(0);
  // First-time login: the account still has its temporary password.
  const [mustReset, setMustReset] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  // Signed in — but a temporary password must be replaced first (same as the website).
  const finish = (u: ApiUser) => {
    if (u.must_reset_password) {
      setOtpChallenge(null);
      setError("");
      setMustReset(true);
      return;
    }
    onSignedIn(u);
  };

  const submitNewPassword = async () => {
    if (isSubmitting) return; // Enter pressed again while it is still working
    setError("");
    if (newPassword.length < 8) { setError("Password must be at least 8 characters long."); return; }
    if (newPassword !== confirmPassword) { setError("Passwords do not match."); return; }
    setIsSubmitting(true);
    try {
      await apiChangePassword(password, newPassword);
      onSignedIn(await apiGetMe());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update your password. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  useEffect(() => {
    if (resendWait <= 0) return;
    const t = setTimeout(() => setResendWait(w => w - 1), 1000);
    return () => clearTimeout(t);
  }, [resendWait]);

  const submitLogin = async () => {
    if (isSubmitting) return; // Enter pressed again while it is still working
    if (!email.trim() || !password) {
      setError("Enter your email and password.");
      return;
    }
    setError("");
    setIsSubmitting(true);
    try {
      const result = await apiLogin(email.trim(), password);
      if (result.otpRequired) {
        setOtpChallenge({ challengeId: result.challengeId, maskedEmail: result.maskedEmail });
        setOtpCode("");
        setNotice("");
        setResendWait(30);
      } else {
        finish(result.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Google already proved who they are: no email code and no temporary-password
  // step (the server returns must_reset_password = false). Same messages as the
  // website's loginWithGoogle (AppContext.tsx).
  const handleGoogleCredential = async (credential: string) => {
    setError("");
    setIsSubmitting(true);
    try {
      finish(await apiGoogleLogin(credential));
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 429) setError("Too many sign-in attempts. Please wait a few minutes and try again.");
      else if (err instanceof ApiRequestError && err.status >= 400 && err.status < 500 && err.status !== 408) setError(err.message);
      else setError("We couldn't reach the server. Please check your connection and try again in a moment.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const submitOtp = async () => {
    if (isSubmitting) return; // Enter pressed again while it is still working
    if (!otpChallenge) return;
    if (otpCode.length !== 6) {
      setError("Enter the 6-digit code.");
      return;
    }
    setError("");
    setIsSubmitting(true);
    try {
      finish(await apiVerifyLoginOtp(otpChallenge.challengeId, otpCode, trustDevice));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not verify the code.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const resendOtp = async () => {
    if (!otpChallenge || resendWait > 0) return;
    setError("");
    try {
      await apiResendLoginOtp(otpChallenge.challengeId);
      setNotice(`A new code was sent to ${otpChallenge.maskedEmail}`);
      setResendWait(30);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not resend the code.");
    }
  };

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled">
        <View style={styles.logo}><AnimatedLogo height={48} /></View>
        <View style={styles.card}>
          {mustReset ? (
            <>
              <View style={styles.infoBox}><Text style={styles.infoTitle}>First-time Login Detected</Text></View>
              <Text style={styles.title}>Configure Active Password</Text>
              {!!error && <Text style={styles.error}>{error}</Text>}
              <Text style={styles.label}>New Password <Text style={styles.required}>*</Text></Text>
              <TextInput style={styles.input} value={newPassword} onChangeText={setNewPassword} placeholder="At least 8 characters" placeholderTextColor={colors.textFaint} secureTextEntry autoCapitalize="none" />
              <Text style={styles.label}>Confirm Password <Text style={styles.required}>*</Text></Text>
              <TextInput style={styles.input} value={confirmPassword} onChangeText={setConfirmPassword} placeholder="Repeat new password" placeholderTextColor={colors.textFaint} secureTextEntry autoCapitalize="none" onSubmitEditing={submitNewPassword} />
              <Pressable style={[styles.button, isSubmitting && styles.disabled]} onPress={submitNewPassword} disabled={isSubmitting}>
                {isSubmitting ? <ActivityIndicator color={colors.white} /> : <Text style={styles.buttonText}>Secure and Login</Text>}
              </Pressable>
            </>
          ) : otpChallenge ? (
            <>
              <Text style={styles.title}>Enter verification code</Text>
              <Text style={styles.subtitle}>We sent a 6-digit code to {otpChallenge.maskedEmail}</Text>
              {!!error && <Text style={styles.error}>{error}</Text>}
              {!!notice && !error && <Text style={styles.subtitle}>{notice}</Text>}
              <Text style={styles.label}>Code <Text style={styles.required}>*</Text></Text>
              <TextInput
                style={styles.input}
                value={otpCode}
                onChangeText={v => setOtpCode(v.replace(/\D/g, "").slice(0, 6))}
                placeholder="6-digit code"
                placeholderTextColor={colors.textFaint}
                keyboardType="number-pad"
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
                maxLength={6}
              />
              <View style={styles.row}>
                <Switch value={trustDevice} onValueChange={setTrustDevice} />
                <Text style={styles.small}>Trust this device for 30 days</Text>
              </View>
              <Pressable style={[styles.button, isSubmitting && styles.disabled]} onPress={submitOtp} disabled={isSubmitting}>
                {isSubmitting ? <ActivityIndicator color={colors.white} /> : <Text style={styles.buttonText}>Continue</Text>}
              </Pressable>
              <View style={styles.rowBetween}>
                <Pressable onPress={() => { setOtpChallenge(null); setError(""); }} hitSlop={8}>
                  <Text style={styles.link}>Back to sign in</Text>
                </Pressable>
                {resendWait > 0 ? (
                  <Text style={styles.muted}>Resend code in {resendWait}s</Text>
                ) : (
                  <Pressable onPress={resendOtp} hitSlop={8}>
                    <Text style={styles.link}>Resend code</Text>
                  </Pressable>
                )}
              </View>
            </>
          ) : (
            <>
              <View>
                <Text style={styles.title}>Sign in to your account</Text>
                <Text style={styles.subtitle}>
                  Don&apos;t have an account?{" "}
                  <Text style={styles.link} onPress={() => Linking.openURL("https://taskezy.in/checkout")}>Sign Up</Text>
                </Text>
              </View>
              {!!error && <Text style={styles.error}>{error}</Text>}
              {isGoogleSignInAvailable() && (
                <>
                  <GoogleSignInButton onCredential={handleGoogleCredential} onError={setError} disabled={isSubmitting} />
                  <View style={styles.divider}>
                    <View style={styles.dividerLine} />
                    <Text style={styles.dividerText}>Or Use Email</Text>
                    <View style={styles.dividerLine} />
                  </View>
                </>
              )}
              <Text style={styles.label}>Email <Text style={styles.required}>*</Text></Text>
              <TextInput
                style={styles.input}
                value={email}
                onChangeText={setEmail}
                placeholder="abc@example.com"
                placeholderTextColor={colors.textFaint}
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
              />
              <Text style={styles.label}>Password <Text style={styles.required}>*</Text></Text>
              <View>
                <TextInput
                  style={[styles.input, styles.passwordInput]}
                  value={password}
                  onChangeText={setPassword}
                  placeholder="••••••••"
                  placeholderTextColor={colors.textFaint}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoComplete="password"
                  onSubmitEditing={submitLogin}
                />
                <Pressable style={styles.showButton} onPress={() => setShowPassword(s => !s)} hitSlop={8}>
                  <Text style={styles.link}>{showPassword ? "Hide" : "Show"}</Text>
                </Pressable>
              </View>
              <Pressable
                onPress={() => Alert.alert("Forgot Password?", "Please ask your admin to reset your password. They can do it from Settings › Manage Users.")}
                hitSlop={8}
                style={styles.forgot}
              >
                <Text style={styles.link}>Forgot Password?</Text>
              </Pressable>
              <Pressable style={[styles.button, isSubmitting && styles.disabled]} onPress={submitLogin} disabled={isSubmitting}>
                {isSubmitting ? <ActivityIndicator color={colors.white} /> : <Text style={styles.buttonText}>Continue</Text>}
              </Pressable>
            </>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.page },
  wrap: { flexGrow: 1, justifyContent: "center", padding: 16 },
  logo: { alignSelf: "center", marginBottom: 28 },
  forgot: { alignSelf: "flex-end", marginTop: -2 },
  infoBox: { backgroundColor: "#EFF6FF", borderWidth: 1, borderColor: "#BFDBFE", borderRadius: 8, padding: 10 },
  infoTitle: { fontSize: 12, fontWeight: "700", color: "#1E40AF" },
  card: { backgroundColor: colors.white, borderWidth: 1, borderColor: "#D1D5DB", borderRadius: 8, padding: 20, gap: 10 },
  title: { fontSize: 20, fontWeight: "700", color: "#111827" },
  subtitle: { fontSize: 13, color: "#6B7280" },
  label: { fontSize: 12, fontWeight: "600", color: "#374151", marginTop: 4 },
  required: { color: "#EF4444" },
  input: { borderWidth: 1, borderColor: "#D1D5DB", borderRadius: 8, paddingHorizontal: 12, height: 46, fontSize: 15, color: colors.text },
  passwordInput: { paddingRight: 60 },
  showButton: { position: "absolute", right: 12, top: 0, bottom: 0, justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 4 },
  small: { fontSize: 13, color: "#4B5563" },
  button: { backgroundColor: colors.primary, borderRadius: 6.5, height: 46, alignItems: "center", justifyContent: "center", marginTop: 8 },
  buttonText: { color: colors.white, fontSize: 15 },
  disabled: { opacity: 0.6 },
  error: { backgroundColor: "#FEF2F2", borderWidth: 1, borderColor: "#FECACA", color: colors.error, fontSize: 13, padding: 10, borderRadius: 8 },
  link: { color: "#3B82F6", fontSize: 13 },
  muted: { color: colors.textFaint, fontSize: 13 },
  divider: { flexDirection: "row", alignItems: "center", marginVertical: 2 },
  dividerLine: { flex: 1, height: 1, backgroundColor: "#E5E7EB" },
  dividerText: { marginHorizontal: 16, fontSize: 12, color: "#9CA3AF" }
});
