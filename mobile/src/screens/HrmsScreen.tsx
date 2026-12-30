// HRMS (Dastak) as a screen of the app: Taskezy's top bar and back arrow, with
// Dastak's own page below, signed in with a one-time pass from the server
// (Taskezy-Server modules/hrms, Dastak ADR 0039). Each opening starts clean:
// Dastak keeps its sign-in in the page's storage, which is wiped before HRMS
// loads, so someone else using this phone later is never let in as the last
// person, even if their own pass can't be made. Location (for check-in) and the camera (for
// a profile photo) are asked for by the phone the first time HRMS needs them.
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Linking, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import { apiGetHrmsPass } from "../api";
import { useBackHandler } from "../backStack";
import { hrmsAddress, staysInHrms } from "../hrmsAddress";
import { colors } from "../theme";

const FORGET_LAST_SESSION = "try { localStorage.clear(); sessionStorage.clear(); } catch (e) {} true;";

export default function HrmsScreen() {
  const [address, setAddress] = useState<string | null>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const page = useRef<WebView<object>>(null);

  useEffect(() => {
    let shown = true;
    apiGetHrmsPass()
      .then(r => r.pass)
      .catch(() => null)
      .then(pass => { if (shown) setAddress(hrmsAddress(pass)); });
    return () => { shown = false; };
  }, []);

  // Android back steps back inside HRMS first, then closes the screen.
  useBackHandler(canGoBack, () => page.current?.goBack());

  if (!address) return <Loading />;
  return (
    // <object>: the library's default props type (undefined) leaves no props under strict TypeScript.
    <WebView<object>
      ref={page}
      source={{ uri: address }}
      style={styles.root}
      incognito
      geolocationEnabled
      javaScriptEnabled
      domStorageEnabled
      injectedJavaScriptBeforeContentLoaded={FORGET_LAST_SESSION}
      startInLoadingState
      renderLoading={() => <Loading />}
      onNavigationStateChange={state => setCanGoBack(state.canGoBack)}
      onShouldStartLoadWithRequest={request => {
        if (staysInHrms(request.url)) return true;
        Linking.openURL(request.url).catch(() => {});
        return false;
      }}
    />
  );
}

function Loading() {
  return (
    <View style={styles.center}>
      <ActivityIndicator size="large" color={colors.primary} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.page },
  center: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", backgroundColor: colors.page }
});
