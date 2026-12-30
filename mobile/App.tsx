// TASKEZY native app. Separate from the website and the current Capacitor
// app: it only talks to the same backend through the same endpoints the
// website already uses.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, BackHandler, StyleSheet, Text, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { apiGetLeadStats, apiGetMe, apiGetPendingTasks, apiLogout, ApiFullUser, ApiRequestError, ApiUser, clearSession, LeadListFilters, loadAccessToken, refreshAccessToken, setSessionExpiredHandler } from "./src/api";
import { SessionUser, toSessionUser } from "./src/helpers";
import { refreshDirectory, resetDirectory } from "./src/directory";
import { clearLeadRowsCache } from "./src/apiDataCalling";
import LoginScreen from "./src/screens/LoginScreen";
import DashboardScreen, { AgentTasksParams } from "./src/screens/DashboardScreen";
import LeadListScreen from "./src/screens/LeadListScreen";
import AgentTasksScreen from "./src/screens/AgentTasksScreen";
import LeadsScreen from "./src/screens/LeadsScreen";
import LeadDetailScreen from "./src/screens/LeadDetailScreen";
import AddLeadScreen from "./src/screens/AddLeadScreen";
import LeadsAnalyticsScreen from "./src/screens/LeadsAnalyticsScreen";
import SettingsScreen from "./src/screens/SettingsScreen";
import UserFormScreen from "./src/screens/UserFormScreen";
import ComingSoonScreen from "./src/screens/ComingSoonScreen";
import OrganizationScreen from "./src/screens/OrganizationScreen";
import TeamActivityScreen from "./src/screens/TeamActivityScreen";
import DataCallingScreen from "./src/screens/DataCallingScreen";
import DataCallingAnalyticsScreen from "./src/screens/DataCallingAnalyticsScreen";
import CampaignsScreen, { CampaignLeadsParams } from "./src/screens/CampaignsScreen";
import CampaignLeadsScreen from "./src/screens/CampaignLeadsScreen";
import PropertiesScreen from "./src/screens/PropertiesScreen";
import PropertyDetailScreen from "./src/screens/PropertyDetailScreen";
import PropertyFormScreen from "./src/screens/PropertyFormScreen";
import type { PropertyKind } from "./src/apiProperties";
import CallLogScreen from "./src/screens/CallLogScreen";
import ReportsScreen, { ReportsTab } from "./src/screens/ReportsScreen";
import ReportDetailScreen from "./src/screens/ReportDetailScreen";
import type { ReportDetail } from "./src/reportDetail";
import { CallFeedbackHost, resetCallFeedbackForSignOut } from "./src/components/CallFeedbackSheet";
import { resetPropertyPlatformsForSignOut } from "./src/apiPropertyLinks";
import { clearExportFiles } from "./src/exportFiles";
import NotificationBanner from "./src/components/NotificationBanner";
import CantReach from "./src/components/CantReach";
import { startPush, stopPush, stopPushAfterExpiry } from "./src/push";
import { startPresence, stopPresence } from "./src/presence";
import { useUpdatePrompt } from "./src/useUpdatePrompt";
import AlertLeadsScreen from "./src/screens/AlertLeadsScreen";
import type { AlertLeadsDetail, NotificationTarget } from "./src/notificationTarget";
import { subscribeToStream } from "./src/notificationStream";
import { ALL_TOPICS, bumpTopics, createLiveBatcher, DataTopic, EMPTY_LIVE, liveKeyOf, LiveVersion, topicsOf } from "./src/liveUpdates";
import TopBar from "./src/components/TopBar";
import SideMenu from "./src/components/SideMenu";
import BottomBar from "./src/components/BottomBar";
import { crmMenuItems, hasCrmAccess, NavName } from "./src/nav";
import NoCrmAccessScreen from "./src/screens/NoCrmAccessScreen";
import HrmsScreen from "./src/screens/HrmsScreen";
import SalesTrackerScreen from "./src/screens/SalesTrackerScreen";
import SalesTrackerBookingDetail from "./src/screens/SalesTrackerBookingDetail";
import SalesTrackerPaymentDetail from "./src/screens/SalesTrackerPaymentDetail";
import SalesTrackerPaymentForm from "./src/screens/SalesTrackerPaymentForm";
import { SalesTrackerAddBooking, SalesTrackerEditBooking } from "./src/screens/SalesTrackerBookingForm";
import { apiStCancelBooking, StBookingDetail, StBrokerageRow } from "./src/apiSalesTracker";
import { resetSalesTrackerLookups } from "./src/salesTracker";
import { ConfirmDialog, ConfirmRequest } from "./src/components/SalesTrackerParts";
import { colors } from "./src/theme";
import { BackScope, runBackHandlers } from "./src/backStack";

// Screens opened on top of a section's main page (back returns to it).
type Inner =
  | { name: "leadList"; title: string; filters: LeadListFilters; rangeLabel: string }
  | { name: "agentTasks"; params: AgentTasksParams }
  | { name: "leadDetail"; id: string }
  | { name: "leadsAnalytics" }
  | { name: "addLead" }
  | { name: "userForm"; editing: ApiFullUser | null }
  | { name: "dataCallingAnalytics" }
  | { name: "campaignLeads"; params: CampaignLeadsParams }
  | { name: "propertyDetail"; id: string }
  | { name: "propertyForm"; editingId: string | null; kind: PropertyKind }
  | { name: "reportDetail"; detail: ReportDetail }
  | { name: "alertLeads"; detail: AlertLeadsDetail }
  // Sales PNL pages
  | { name: "stBooking"; id: string }
  | { name: "stPayment"; paymentId: string; bookingId: string }
  | { name: "stAddBooking" }
  | { name: "stEditBooking"; booking: StBookingDetail }
  | { name: "stAddPayment"; preset?: StBrokerageRow }
  // HRMS (Dastak) inside the app
  | { name: "hrms" };

// Sections built so far; the rest show "coming soon".
const BUILT: NavName[] = ["Dashboard", "Leads", "Settings", "Data Calling", "Campaigns", "Properties", "Call Log", "Reports", "Organization", "Team Activity", "Sales PNL"];

// Live refresh (website useLiveRefresh): each page reloads only for the areas
// it shows, the same areas as its website page (src/liveUpdates.ts).
const DASHBOARD_TOPICS: DataTopic[] = ["leads", "tasks", "followups"];
const SECTION_TOPICS: Partial<Record<NavName, DataTopic[]>> = {
  Leads: ["leads"],
  "Data Calling": ["leads"],
  Campaigns: ["leads", "adspend"],
  "Call Log": ["calllog"],
  Reports: ["leads", "followups"]
};
// Back in the app after this long: reload, so "today" and the numbers are current.
const FOREGROUND_REFRESH_MS = 30_000;
const DIRECTORY_REFRESH_MS = 60_000;
const REPORT_TABS: ReportsTab[] = ["agent", "manager", "marketing"];

// App-wide after-call form: a call left without feedback (even across an app
// restart) shows its form on any page, like the website's CallFeedbackGate.
// This is the only place the form is drawn; screens just use the hook.
const GlobalCallFeedback = CallFeedbackHost;

// Sign-out / session ended: drop what the old user left in memory and the
// files exported for them, so the next person on this phone sees none of it.
function clearUserLeftovers() {
  resetDirectory();
  clearLeadRowsCache();
  resetCallFeedbackForSignOut();
  resetPropertyPlatformsForSignOut();
  clearExportFiles();
  resetSalesTrackerLookups();
}

// Live refresh for pages kept mounted underneath: a hidden page keeps the
// last key it saw (so it doesn't reload unseen); once shown again it gets the
// current key and reloads then, if anything changed meanwhile.
function useShownKey(key: number, shown: boolean): number {
  const [seen, setSeen] = useState(key);
  if (shown && seen !== key) setSeen(key);
  return shown ? key : seen;
}

// A main page: stays mounted (hidden) under inner screens; its in-page back
// handlers only count while it is on screen.
function Page({ hidden, children }: { hidden: boolean; children: React.ReactNode }) {
  return (
    <View style={[styles.root, hidden && styles.hidden]}>
      <BackScope.Provider value={!hidden}>{children}</BackScope.Provider>
    </View>
  );
}

export default function App() {
  useUpdatePrompt();
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [blockedReason, setBlockedReason] = useState("");
  const [section, setSection] = useState<NavName>("Dashboard");
  const [inner, setInner] = useState<Inner[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  // One counter per area; bumped when that area changes, so the pages that
  // show it reload. GETs already on their way are forgotten first, so the
  // reload reads fresh data.
  const [live, setLive] = useState<LiveVersion>(EMPTY_LIVE);
  const bumpLive = useCallback((topics: readonly DataTopic[]) => { clearLeadRowsCache(); setLive(v => bumpTopics(v, topics)); }, []);
  // A save made on this phone: the page on screen reloads at once, as before.
  const bumpLeadsVersion = useCallback(() => bumpLive(ALL_TOPICS), [bumpLive]);
  const [usersVersion, setUsersVersion] = useState(0);
  const [settingsMessage, setSettingsMessage] = useState("");
  const [propertiesVersion, setPropertiesVersion] = useState(0);
  const [propertiesMessage, setPropertiesMessage] = useState("");
  // A notification's /dashboard/reports?agentId=…&tab=… — Reports opens with
  // that salesperson / tab picked (remounted through `key`).
  // Sales PNL: bumped after any save / delete so its lists and pages reload;
  // a note to show on the page underneath after a form closes.
  const [stVersion, setStVersion] = useState(0);
  const [stMessage, setStMessage] = useState<{ id: number; text: string } | null>(null);
  const [stConfirm, setStConfirm] = useState<ConfirmRequest | null>(null);
  const bumpSt = useCallback(() => setStVersion(v => v + 1), []);
  const [reportsInit, setReportsInit] = useState<{ key: number; agentId?: string; tab?: ReportsTab }>({ key: 0 });

  const signIn = useCallback((apiUser: ApiUser) => {
    // A temporary password must be replaced first — the login screen asks for
    // it right after sign-in, so a restored session like this signs in again.
    if (apiUser.must_reset_password) {
      setBlockedReason("Please sign in again to set your own password.");
      resetDirectory();
      clearSession();
      return;
    }
    setBlockedReason("");
    setInner([]);
    setSection("Dashboard");
    setUser(toSessionUser(apiUser));
    // Sign-in answers don't say whether HRMS is open to this person; /auth/me does.
    if (apiUser.can_open_hrms === undefined) {
      apiGetMe().then(me => setUser(prev => (prev && prev.id === me.id ? toSessionUser(me) : prev))).catch(() => {});
    }
  }, []);

  // Restore the session on launch: a saved token, or the refresh cookie.
  // Only a real "not signed in" answer (401/403) clears it; no signal or a
  // timeout keeps the token and shows "Can't reach Taskezy" with Retry.
  const [unreachable, setUnreachable] = useState(false);
  const restoreSession = useCallback(async () => {
    setUnreachable(false);
    setBooting(true);
    try {
      const token = await loadAccessToken();
      // Speed: with a saved sign-in, start the Dashboard's first reads (same
      // calls it makes) while "who am I" answers; the Dashboard then joins
      // them instead of starting again. Nothing is shown from these early.
      if (token) {
        refreshDirectory();
        apiGetLeadStats({}).catch(() => {});
        apiGetPendingTasks().catch(() => {});
      }
      if (token || (await refreshAccessToken())) signIn(await apiGetMe());
    } catch (err) {
      if (err instanceof ApiRequestError && (err.status === 401 || err.status === 403)) { resetDirectory(); await clearSession(); }
      else setUnreachable(true);
    } finally {
      setBooting(false);
    }
  }, [signIn]);
  useEffect(() => { restoreSession(); }, [restoreSession]);
  // Exported CSV / PDF / Excel files from an earlier run aren't needed any more.
  useEffect(() => { clearExportFiles(); }, []);

  // Session ended on the server (refresh refused — expired, signed out
  // elsewhere or deactivated): back to Login with a short message. Local
  // only — no logout call, which would just get another 401.
  const userRef = useRef(user);
  useEffect(() => { userRef.current = user; }, [user]);
  useEffect(() => {
    setSessionExpiredHandler(() => {
      if (!userRef.current) return;
      userRef.current = null;
      clearSession();
      // The server already refuses this sign-in, so it can't be asked to
      // forget the phone — drop the push token on the phone instead.
      stopPushAfterExpiry();
      stopPresence();
      clearUserLeftovers();
      setMenuOpen(false);
      setUser(null);
      setInner([]);
      setSection("Dashboard");
      setBlockedReason("Your session has ended. Please sign in again.");
    });
    return () => setSessionExpiredHandler(null);
  }, []);

  const push = (s: Inner) => setInner(prev => [...prev, s]);

  const goBack = useCallback(() => {
    if (inner.length > 0) {
      setInner(prev => prev.slice(0, -1));
      return true;
    }
    if (section !== "Dashboard") {
      setSection("Dashboard");
      return true;
    }
    return false;
  }, [inner.length, section]);

  const selectSection = (name: NavName) => {
    setMenuOpen(false);
    setSection(name);
    setInner([]);
    // Opened from the menu: plain Reports, no notification pick.
    if (name === "Reports") setReportsInit(prev => (prev.agentId || prev.tab ? { key: prev.key + 1 } : prev));
  };

  // Android back button: one listener for the whole app. An in-page sub-view
  // (drill-down list, select mode, details view) registered in backStack goes
  // first; otherwise close the inner screen instead of the app.
  const goBackRef = useRef(goBack);
  useEffect(() => { goBackRef.current = goBack; }, [goBack]);
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => runBackHandlers() || goBackRef.current());
    return () => sub.remove();
  }, []);

  const logout = async () => {
    // Signing out on purpose: a 401 from the logout call isn't "session ended".
    userRef.current = null;
    setMenuOpen(false);
    stopPresence();
    // While still signed in: the server stops pushes to this phone for this
    // user (waits a few seconds at most), then the sign-out call.
    await stopPush();
    try { await apiLogout(); } catch { /* signed out locally either way */ }
    clearUserLeftovers();
    setUser(null);
    setInner([]);
    setSection("Dashboard");
  };

  const top = inner[inner.length - 1];
  const title = !top ? section
    : top.name === "leadList" ? top.title
    : top.name === "agentTasks" ? top.params.agent
    : top.name === "leadsAnalytics" ? "Leads Analytics"
    : top.name === "addLead" ? "Upload New Lead"
    : top.name === "userForm" ? (top.editing ? "Edit User" : "Add User")
    : top.name === "dataCallingAnalytics" ? "Data Calling Analytics"
    : top.name === "campaignLeads" ? top.params.title
    : top.name === "propertyDetail" ? "Property"
    : top.name === "propertyForm" ? (top.editingId ? "Edit Property" : "Add Property")
    : top.name === "reportDetail" ? top.detail.title
    : top.name === "alertLeads" ? top.detail.title
    : top.name === "stBooking" ? "Booking Details"
    : top.name === "stPayment" ? "Payment Details"
    : top.name === "stAddBooking" ? "Add Booking"
    : top.name === "stEditBooking" ? "Edit Booking Details"
    : top.name === "stAddPayment" ? "Create Payment"
    : top.name === "hrms" ? "HRMS"
    : "Lead";
  const bumpLeads = bumpLeadsVersion;
  // Only the page on screen reloads at once on a live change; hidden ones on return.
  const dashboardKey = useShownKey(liveKeyOf(live, DASHBOARD_TOPICS), section === "Dashboard" && !top);
  const sectionKey = useShownKey(liveKeyOf(live, SECTION_TOPICS[section] ?? []), !top);
  const openLead = (id: string) => push({ name: "leadDetail", id });
  // One HRMS screen at a time, on top of whatever page is open.
  const openHrmsScreen = () => {
    setMenuOpen(false);
    setInner(prev => (prev[prev.length - 1]?.name === "hrms" ? prev : [...prev, { name: "hrms" }]));
  };
  // Website: a notification's lead / alert list opens over the CRM Dashboard,
  // so Back returns to the Dashboard (its ?from=notifications rule).
  const openNotification = (t: NotificationTarget) => {
    setMenuOpen(false);
    if (t.kind === "hrms") { openHrmsScreen(); return; }
    if (user && !hasCrmAccess(user)) return;
    if (t.kind === "lead") { setSection("Dashboard"); setInner([{ name: "leadDetail", id: t.leadId }]); }
    else if (t.kind === "alertLeads") { setSection("Dashboard"); setInner([{ name: "alertLeads", detail: t.detail }]); }
    else if (t.kind === "section" && user && crmMenuItems(user).includes(t.section)) {
      selectSection(t.section);
      if (t.section === "Reports" && t.params) {
        const tab = REPORT_TABS.find(x => x === t.params?.tab);
        setReportsInit(prev => ({ key: prev.key + 1, agentId: t.params?.agentId, tab }));
      }
    }
  };
  const openNotificationRef = useRef(openNotification);
  openNotificationRef.current = openNotification;
  // Live refresh: the areas named by the server's data-changed events (every
  // area after a reconnect, which may have missed some) reach the pages on
  // the 0.5 s / 3 s timing, so open pages refetch quietly. Coming back to the
  // app after 30s reloads at once, so date-based pages work out "today" again.
  const signedInId = user?.id;
  useEffect(() => {
    if (!signedInId) return;
    const batcher = createLiveBatcher(bumpLive);
    let opened = false;
    // leads-changed and call-attempt-resolved always come with a data-changed
    // naming their areas (leads.realtime.ts), so that one event is enough.
    const unsubscribe = subscribeToStream((event, data) => {
      if (event === "data-changed") batcher.add(topicsOf(data));
      else if (event === "open") { if (opened) batcher.add(ALL_TOPICS); opened = true; }
    });
    let leftAt: number | null = AppState.currentState === "active" ? null : Date.now();
    const appState = AppState.addEventListener("change", state => {
      if (state === "active") {
        if (leftAt !== null && Date.now() - leftAt > FOREGROUND_REFRESH_MS) bumpLeadsVersion();
        // Team / property lists too, after a longer break.
        if (leftAt !== null && Date.now() - leftAt > DIRECTORY_REFRESH_MS) refreshDirectory();
        leftAt = null;
      } else if (leftAt === null) {
        leftAt = Date.now();
      }
    });
    return () => {
      unsubscribe();
      appState.remove();
      batcher.cancel();
    };
  }, [signedInId, bumpLeadsVersion, bumpLive]);

  // "Active" in Team Activity while signed in and the app is open (website usePresenceHeartbeat).
  useEffect(() => {
    if (!signedInId) return;
    return startPresence();
  }, [signedInId]);

  // Push notifications for the signed-in user (same as the live app).
  useEffect(() => {
    if (!user) return;
    return startPush(t => openNotificationRef.current(t));
  }, [user?.id]);

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <SafeAreaView style={styles.root} edges={["top", "bottom"]}>
        {booting ? (
          <View style={styles.center}><ActivityIndicator size="large" color={colors.primary} /></View>
        ) : unreachable ? (
          <CantReach onRetry={restoreSession} />
        ) : !user ? (
          <View style={styles.root}>
            {!!blockedReason && <Text style={styles.notice}>{blockedReason}</Text>}
            <LoginScreen onSignedIn={signIn} />
          </View>
        ) : (
          <View style={styles.root}>
            <TopBar title={title} user={user} onMenu={() => setMenuOpen(true)} onBack={top ? goBack : undefined} onLogout={logout} onOpenLead={id => push({ name: "leadDetail", id })} onNotificationNavigate={openNotification} />
            <SideMenu open={menuOpen} user={user} active={section} onClose={() => setMenuOpen(false)} onSelect={selectSection} onOpenHrms={openHrmsScreen} onLogout={logout} />

            {/* Main pages stay mounted underneath so going back keeps their filters and scroll. */}
            <View style={[styles.root, (section !== "Dashboard" || top) && styles.hidden]}>
              <BackScope.Provider value={section === "Dashboard" && !top}>
              {!hasCrmAccess(user) ? <NoCrmAccessScreen user={user} /> : <DashboardScreen
                user={user}
                onOpenCategory={(label, filters, rangeLabel) => push({ name: "leadList", title: label, filters, rangeLabel })}
                onOpenAgent={params => push({ name: "agentTasks", params })}
                onOpenLead={id => push({ name: "leadDetail", id })}
                onOpenAnalytics={() => { setMenuOpen(false); setSection("Leads"); setInner([{ name: "leadsAnalytics" }]); }}
                onAddLead={() => push({ name: "addLead" })}
                onLeadsChanged={bumpLeads}
                refreshKey={dashboardKey}
              />}
              </BackScope.Provider>
            </View>
            {section === "Leads" && (
              <Page hidden={!!top}>
                <LeadsScreen
                  user={user}
                  refreshKey={sectionKey}
                  onOpenLead={id => push({ name: "leadDetail", id })}
                  onOpenAnalytics={() => push({ name: "leadsAnalytics" })}
                  onAddLead={() => push({ name: "addLead" })}
                  onOpenLeads={(t, f, r) => push({ name: "leadList", title: t, filters: f, rangeLabel: r })}
                />
              </Page>
            )}
            {section === "Settings" && (
              <Page hidden={!!top}>
                <SettingsScreen
                  user={user}
                  refreshKey={usersVersion}
                  message={settingsMessage}
                  onAddUser={() => { setSettingsMessage(""); push({ name: "userForm", editing: null }); }}
                  onEditUser={u => { setSettingsMessage(""); push({ name: "userForm", editing: u }); }}
                  onLogout={logout}
                />
              </Page>
            )}
            {section === "Data Calling" && (
              <Page hidden={!!top}>
                <DataCallingScreen user={user} refreshKey={sectionKey} onOpenLead={openLead} onOpenAnalytics={() => push({ name: "dataCallingAnalytics" })} />
              </Page>
            )}
            {section === "Campaigns" && (
              <Page hidden={!!top}>
                <CampaignsScreen user={user} refreshKey={sectionKey} onOpenLeads={params => push({ name: "campaignLeads", params })} />
              </Page>
            )}
            {section === "Properties" && (
              <Page hidden={!!top}>
                <PropertiesScreen
                  user={user}
                  refreshKey={propertiesVersion}
                  message={propertiesMessage}
                  onOpenProperty={id => push({ name: "propertyDetail", id })}
                  onAddProperty={kind => { setPropertiesMessage(""); push({ name: "propertyForm", editingId: null, kind }); }}
                  onEditProperty={id => { setPropertiesMessage(""); push({ name: "propertyForm", editingId: id, kind: "LEADS" }); }}
                />
              </Page>
            )}
            {section === "Call Log" && <Page hidden={!!top}><CallLogScreen user={user} refreshKey={sectionKey} onOpenLead={openLead} /></Page>}
            {section === "Reports" && (
              <Page hidden={!!top}>
                <ReportsScreen
                  key={reportsInit.key}
                  user={user}
                  refreshKey={sectionKey}
                  initialAgentId={reportsInit.agentId}
                  initialTab={reportsInit.tab}
                  onOpenLead={openLead}
                  onOpenDetail={d => push({ name: "reportDetail", detail: d })}
                  onLeadsChanged={bumpLeads}
                />
              </Page>
            )}
            {section === "Organization" && <Page hidden={!!top}><OrganizationScreen /></Page>}
            {section === "Team Activity" && <Page hidden={!!top}><TeamActivityScreen /></Page>}
            {section === "Sales PNL" && (
              <Page hidden={!!top}>
                <SalesTrackerScreen
                  refreshSignal={stVersion}
                  message={stMessage}
                  onDataChanged={bumpSt}
                  onOpenBooking={id => push({ name: "stBooking", id })}
                  onOpenPayment={p => push({ name: "stPayment", paymentId: p.payment_id, bookingId: p.booking_id })}
                  onAddBooking={() => push({ name: "stAddBooking" })}
                  onAddPayment={() => push({ name: "stAddPayment" })}
                />
              </Page>
            )}
            {!BUILT.includes(section) && !top && <ComingSoonScreen name={section} />}

            {/* Sales PNL pages; a lower one stays mounted so Back keeps its place. */}
            {inner.map((s, i) => s.name === "stBooking" && (
              <View key={`stb-${s.id}-${i}`} style={[styles.root, s !== top && styles.hidden]}>
                <SalesTrackerBookingDetail
                  bookingId={s.id}
                  refreshSignal={stVersion}
                  onDataChanged={bumpSt}
                  onEdit={b => push({ name: "stEditBooking", booking: b })}
                  onAddPayment={preset => push({ name: "stAddPayment", preset })}
                />
              </View>
            ))}
            {top?.name === "stPayment" && <SalesTrackerPaymentDetail key={top.paymentId} paymentId={top.paymentId} bookingId={top.bookingId} refreshSignal={stVersion} onDataChanged={bumpSt} />}
            {top?.name === "stAddBooking" && (
              <SalesTrackerAddBooking
                onClose={goBack}
                // Show the new booking, with Back returning to the tracker.
                onSaved={saved => { bumpSt(); setInner(prev => [...prev.slice(0, -1), { name: "stBooking", id: saved.booking_id }]); }}
              />
            )}
            {top?.name === "stEditBooking" && (
              <SalesTrackerEditBooking
                key={top.booking.booking_id}
                booking={top.booking}
                onClose={goBack}
                onSaved={() => { bumpSt(); setStMessage({ id: Date.now(), text: "Booking updated." }); goBack(); }}
                onCancelBooking={() => {
                  const b = top.booking;
                  setStConfirm({
                    title: "Cancel this booking?",
                    message: "It stays in the tracker marked Cancelled and stops counting in the totals. This can't be undone.",
                    confirmLabel: "Cancel Booking",
                    cancelLabel: "Keep Booking",
                    danger: true,
                    onConfirm: async () => {
                      try {
                        await apiStCancelBooking(b.booking_id);
                        bumpSt();
                        setStMessage({ id: Date.now(), text: "Booking cancelled." });
                        setInner(prev => prev.filter(x => x.name !== "stEditBooking"));
                      } catch (err) {
                        setStMessage({ id: Date.now(), text: err instanceof Error ? err.message : "Could not cancel the booking." });
                      }
                    }
                  });
                }}
              />
            )}
            {top?.name === "stAddPayment" && (
              <SalesTrackerPaymentForm
                preset={top.preset}
                onClose={goBack}
                onSaved={() => { bumpSt(); setStMessage({ id: Date.now(), text: "Payment created." }); goBack(); }}
              />
            )}
            <ConfirmDialog request={stConfirm} onClose={() => setStConfirm(null)} />

            {top?.name === "dataCallingAnalytics" && <DataCallingAnalyticsScreen user={user} onOpenLead={openLead} onBackToDataCalling={goBack} />}
            {top?.name === "campaignLeads" && <CampaignLeadsScreen params={top.params} user={user} onOpenLead={openLead} onClose={goBack} />}
            {top?.name === "propertyDetail" && (
              <PropertyDetailScreen key={top.id} propertyId={top.id} user={user} refreshKey={propertiesVersion} onEdit={id => push({ name: "propertyForm", editingId: id, kind: "LEADS" })} onLeadAdded={bumpLeads} />
            )}
            {top?.name === "propertyForm" && (
              <PropertyFormScreen
                editingId={top.editingId}
                kind={top.kind}
                onDone={msg => { setPropertiesMessage(msg); setPropertiesVersion(v => v + 1); refreshDirectory(); goBack(); }}
                onDeleted={msg => { setPropertiesMessage(msg); setPropertiesVersion(v => v + 1); refreshDirectory(); setInner(prev => prev.filter(s => s.name !== "propertyForm" && s.name !== "propertyDetail")); }}
              />
            )}
            {top?.name === "alertLeads" && <AlertLeadsScreen key={JSON.stringify(top.detail)} detail={top.detail} user={user} onOpenLead={openLead} onClose={() => selectSection("Dashboard")} />}
            {top?.name === "reportDetail" && <ReportDetailScreen key={JSON.stringify(top.detail)} detail={top.detail} user={user} onOpenLead={openLead} onBack={goBack} onLeadsChanged={bumpLeads} />}

            {top?.name === "leadList" && <LeadListScreen title={top.title} onClose={goBack} filters={top.filters} user={user} rangeLabel={top.rangeLabel} onOpenLead={id => push({ name: "leadDetail", id })} onLeadsChanged={bumpLeads} />}
            {top?.name === "agentTasks" && <AgentTasksScreen params={top.params} user={user} onOpenLead={id => push({ name: "leadDetail", id })} onLeadsChanged={bumpLeads} />}
            {top?.name === "leadDetail" && <LeadDetailScreen key={top.id} leadId={top.id} user={user} onChanged={bumpLeads} />}
            {top?.name === "leadsAnalytics" && (
              <LeadsAnalyticsScreen
                user={user}
                onBackToLeads={goBack}
                onOpenLeads={(t, filters, rangeLabel) => push({ name: "leadList", title: t, filters, rangeLabel })}
              />
            )}
            {top?.name === "userForm" && (
              <UserFormScreen
                editing={top.editing}
                onDone={msg => { setSettingsMessage(msg); setUsersVersion(v => v + 1); refreshDirectory(); goBack(); }}
              />
            )}
            {top?.name === "addLead" && (
              <AddLeadScreen
                user={user}
                onBulkClose={() => { bumpLeads(); goBack(); }}
                // Show the new lead, with back returning to the Leads list.
                onDone={id => { bumpLeads(); setInner(prev => [...prev.slice(0, -1), { name: "leadDetail", id }]); }}
              />
            )}

            {top?.name === "hrms" && <HrmsScreen />}

            <GlobalCallFeedback key={user.id} user={user} />
            {/* HRMS has its own tabs at the bottom. */}
            {top?.name !== "hrms" && <BottomBar user={user} active={section} onSelect={selectSection} />}
            <NotificationBanner onNavigate={openNotification} />
          </View>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.page },
  hidden: { display: "none" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  notice: { backgroundColor: colors.amberBg, color: colors.amberText, padding: 12, fontSize: 13 }
});
