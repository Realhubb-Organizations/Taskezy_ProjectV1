// HRMS is Dastak (hrms.taskezy.in), a separate app; the website shows it at
// /hrms. The app has no HRMS screens, so it opens Dastak in the browser,
// already signed in with a one-time pass from the server (Taskezy-Server
// modules/hrms, Dastak ADR 0039): valid 60 seconds, accepted once, carried
// after the # so it never reaches a server log. Who may open it is the
// server's call (can_open_hrms on /auth/me), never a list in the app.
import { Linking } from "react-native";
import { apiGetHrmsPass } from "./api";
import { hrmsAddress } from "./hrmsAddress";

/** Opens Dastak in the browser; without a pass it shows Dastak's own sign-in. */
export async function openHrms(): Promise<void> {
  const pass = await apiGetHrmsPass().then(r => r.pass).catch(() => null);
  await Linking.openURL(hrmsAddress(pass)).catch(() => {});
}
