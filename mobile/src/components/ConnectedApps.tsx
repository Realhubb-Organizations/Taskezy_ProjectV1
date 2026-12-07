// Settings → Connected Apps — the website's Connected Apps tab (settings
// page.tsx) plus the parts of its "View Details" page (settings/integrations)
// that connect, disconnect and reconnect. Same endpoints, same wording.
//
// Connecting Meta: like the website, the server gives us the Facebook sign-in
// address and we open it in the phone's browser. When Facebook is done it
// sends the browser to the website's Settings page (the server saves the
// connection before that), so when the person comes back to the app we
// reload the list.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, AppState, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { AlertTriangle, ChevronLeft, Info, MoreHorizontal, Plus, Search, X } from "lucide-react-native";
import { apiListGoogleAdsAccounts, apiListMetaConnections, ApiGoogleAdsAccount, ApiMetaConnection, ApiRequestError } from "../api";
import {
  apiDisconnectMeta, apiGetMetaConnectUrl, apiGetMetaPageStatuses, apiSyncMetaPages, ApiMetaPageStatuses,
  describeSyncResult, loginErrorsText
} from "../apiIntegrations";
import MultiSelect from "./MultiSelect";
import { SearchSelect } from "./SearchSelect";
import Pager, { usePagination } from "./Pager";
import {
  GoogleAccountInfo, GoogleHeaderNumbers, GoogleSpend, MetaAccountInfo, MetaHeaderNumbers, MetaLeadMapping, MetaLeadStats,
  MetaOverviewNumbers, MetaSyncHistory, MetaWebhook, rupees, useGoogleSpend, useMetaLeadStats
} from "./IntegrationDetailParts";
import { colors } from "../theme";
import { useBackHandler } from "../backStack";

type Banner = { kind: "success" | "error" | "info"; text: string } | null;
type Placeholder = { name: string; status: "Active" | "Inactive"; description: string };
type Detail = { kind: "meta" } | { kind: "google" } | { kind: "placeholder"; name: string } | null;
type Sort = "popular" | "name" | "status";

// Every entry other than Meta Ads and Google Ads is still a placeholder on
// the website too — no backend integration exists for them yet.
const PLACEHOLDERS: Placeholder[] = [
  { name: "99acres", status: "Inactive", description: "Capture leads from 99acres property listings" },
  { name: "LinkedIn", status: "Inactive", description: "Capture B2B leads from LinkedIn Lead Gen Forms" },
  { name: "Housing.com", status: "Inactive", description: "Capture leads from Housing.com property listings" },
  { name: "MagicBricks", status: "Inactive", description: "Capture leads from MagicBricks property listings" },
  { name: "NoBroker", status: "Inactive", description: "Capture leads from NoBroker property listings" }
];
const PLACEHOLDER_DESCRIPTIONS: Record<string, string> = {
  "99acres": "Capture leads from 99acres property listings automatically.",
  LinkedIn: "Capture B2B leads from LinkedIn Lead Gen Forms.",
  "Housing.com": "Capture leads from Housing.com property listings.",
  MagicBricks: "Capture leads from MagicBricks property listings.",
  NoBroker: "Capture leads from NoBroker property listings."
};
const SORT_OPTIONS = [
  { value: "popular", label: "Most Popular" },
  { value: "name", label: "Name (A–Z)" },
  { value: "status", label: "Active First" }
];
const REQUEST_TEXT = "Thanks — we don't have a request form wired up yet. Reach out to support with which platform you need and we'll take it from there.";

const formatDate = (iso: string | undefined | null) => {
  const d = iso ? new Date(iso) : null;
  return d && !isNaN(d.getTime()) ? d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
};
const formatDateTime = (iso: string | undefined | null) => {
  const d = iso ? new Date(iso) : null;
  return d && !isNaN(d.getTime()) ? d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
};
const latest = (ts: (string | null | undefined)[]) =>
  ts.filter((t): t is string => !!t).sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0];

function confirm(title: string, message: string, onYes: () => void) {
  Alert.alert(title, message, [{ text: "Cancel", style: "cancel" }, { text: "Disconnect", style: "destructive", onPress: onYes }]);
}

export default function ConnectedApps() {
  const [meta, setMeta] = useState<ApiMetaConnection[]>([]);
  const [metaLoaded, setMetaLoaded] = useState(false);
  const [metaCheckError, setMetaCheckError] = useState(false);
  const [google, setGoogle] = useState<ApiGoogleAdsAccount[]>([]);
  const [googleLoaded, setGoogleLoaded] = useState(false);
  const [googleCheckError, setGoogleCheckError] = useState(false);
  const [metaLoading, setMetaLoading] = useState(false); // "Redirecting…"
  const [banner, setBanner] = useState<Banner>(null);
  const [placeholders, setPlaceholders] = useState<Placeholder[]>(PLACEHOLDERS);
  const [search, setSearch] = useState("");
  const [statuses, setStatuses] = useState<string[]>([]);
  const [sort, setSort] = useState<Sort>("popular");
  const [detail, setDetail] = useState<Detail>(null);

  // Meta Page states (detail view only — slow, a few seconds).
  const [pageStatuses, setPageStatuses] = useState<ApiMetaPageStatuses | null>(null);
  const [pagesLoading, setPagesLoading] = useState(false);
  const [pagesFailed, setPagesFailed] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const loadMeta = useCallback(async () => {
    try {
      const rows = await apiListMetaConnections();
      setMeta(rows);
      setMetaCheckError(false);
      return rows;
    } catch {
      setMetaCheckError(true);
      return null;
    } finally {
      setMetaLoaded(true);
    }
  }, []);
  const loadGoogle = useCallback(async () => {
    try { setGoogle(await apiListGoogleAdsAccounts()); setGoogleCheckError(false); } catch { setGoogleCheckError(true); } finally { setGoogleLoaded(true); }
  }, []);
  const loadPages = useCallback(async () => {
    setPagesLoading(true);
    try { setPageStatuses(await apiGetMetaPageStatuses()); setPagesFailed(false); } catch { setPagesFailed(true); } finally { setPagesLoading(false); }
  }, []);

  useEffect(() => { loadMeta(); loadGoogle(); }, [loadMeta, loadGoogle]);
  useEffect(() => { if (detail?.kind === "meta") loadPages(); }, [detail?.kind, loadPages]);

  // Back button closes the detail view first.
  useBackHandler(!!detail, () => setDetail(null));

  const activeMeta = meta.filter(c => c.status === "ACTIVE");
  const activeGoogle = google.filter(a => a.status === "ACTIVE");

  // Lead / spend numbers on the details views — loaded only while one is open.
  const metaStats = useMetaLeadStats(detail?.kind === "meta", activeMeta);
  const googleSpend = useGoogleSpend(detail?.kind === "google");
  const notConnected = (pageStatuses?.pages ?? []).filter(p => p.state === "ready" || p.state === "disconnected");
  const notConnectedPg = usePagination(notConnected);

  // Coming back from the Facebook sign-in in the browser: reload and say what changed.
  const connectStart = useRef<{ ids: Set<string> } | null>(null);
  const detailRef = useRef(detail);
  useEffect(() => { detailRef.current = detail; }, [detail]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", state => {
      if (state !== "active" || !connectStart.current) return;
      const before = connectStart.current.ids;
      connectStart.current = null;
      setMetaLoading(false);
      loadMeta().then(rows => {
        if (!rows) return;
        const added = rows.filter(c => c.status === "ACTIVE" && !before.has(c.page_id)).length;
        if (added > 0) setBanner({ kind: "success", text: `Connected ${added} Meta Page${added === 1 ? "" : "s"} — new leads will start arriving in real time.` });
      });
      if (detailRef.current?.kind === "meta") loadPages();
    });
    return () => sub.remove();
  }, [loadMeta, loadPages]);

  const connectMeta = async () => {
    setMetaLoading(true);
    try {
      const { url } = await apiGetMetaConnectUrl();
      connectStart.current = { ids: new Set(activeMeta.map(c => c.page_id)) };
      await Linking.openURL(url);
      // If the browser never took over, don't stay on "Redirecting…".
      setTimeout(() => { if (AppState.currentState === "active") setMetaLoading(false); }, 20_000);
    } catch {
      connectStart.current = null;
      setBanner({ kind: "error", text: "Could not start the Meta connection — please try again." });
      setMetaLoading(false);
    }
  };

  const disconnectMeta = (c: ApiMetaConnection) => confirm(
    `Disconnect "${c.page_name}"?`,
    "New leads from this Page will stop arriving until you reconnect it.",
    () => {
      apiDisconnectMeta(c.id)
        .then(() => Promise.all([loadMeta(), detail?.kind === "meta" ? loadPages() : null]))
        .catch(() => setBanner({ kind: "error", text: "Could not disconnect this Page. Please try again." }));
    }
  );

  const disconnectAllMeta = () => {
    const single = activeMeta.length === 1;
    confirm(
      single ? `Disconnect "${activeMeta[0].page_name}"?` : `Disconnect all ${activeMeta.length} connected Pages?`,
      single ? "New leads from this Page will stop arriving until you reconnect it." : "New leads will stop arriving from every one of them until you reconnect.",
      () => {
        Promise.all(activeMeta.map(c => apiDisconnectMeta(c.id)))
          .catch(() => setBanner({ kind: "error", text: "Could not disconnect this Page. Please try again." }))
          .then(() => Promise.all([loadMeta(), loadPages()]));
      }
    );
  };

  const syncMeta = async (pageIds?: string[]) => {
    setSyncing(true);
    try {
      setBanner(describeSyncResult(await apiSyncMetaPages(pageIds)));
      await Promise.all([loadMeta(), loadPages()]);
    } catch (err) {
      // 409 = a sync is already running; its own message says so
      setBanner({ kind: "error", text: err instanceof ApiRequestError && err.status === 409 ? err.message : "Sync didn't finish — please try again." });
    } finally {
      setSyncing(false);
    }
  };

  const togglePlaceholder = (name: string) =>
    setPlaceholders(prev => prev.map(p => (p.name === name ? { ...p, status: p.status === "Active" ? "Inactive" : "Active" } : p)));

  const requestIntegration = () => setBanner({ kind: "info", text: REQUEST_TEXT });

  // One summary per card so search / status / sort work across all of them.
  type Summary = { key: string; name: string; active: boolean; kind: "meta" | "google" | "placeholder" };
  const summaries: Summary[] = [
    { key: "meta", name: "Meta Ads", active: activeMeta.length > 0, kind: "meta" },
    { key: "google", name: "Google Ads", active: activeGoogle.length > 0, kind: "google" },
    ...placeholders.map((p): Summary => ({ key: p.name, name: p.name, active: p.status === "Active", kind: "placeholder" }))
  ];
  const activeCount = summaries.filter(s => s.active).length;
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = summaries.filter(s => !q || s.name.toLowerCase().includes(q));
    if (statuses.length) list = list.filter(s => statuses.includes(s.active ? "active" : "inactive"));
    if (sort === "name") list = [...list].sort((a, b) => a.name.localeCompare(b.name));
    if (sort === "status") list = [...list].sort((a, b) => Number(b.active) - Number(a.active));
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, statuses, sort, placeholders, activeMeta.length, activeGoogle.length]);

  // ---------- small pieces ----------
  const pill = (state: "Active" | "Inactive" | "Checking…" | "Couldn't verify" | "Connection lost") => {
    const s = state === "Active" ? { fg: "#047857", bg: "#D1FAE5" }
      : state === "Couldn't verify" ? { fg: "#B45309", bg: "#FEF3C7" }
      : state === "Connection lost" ? { fg: "#B91C1C", bg: "#FEE2E2" }
      : { fg: "#475569", bg: "#F1F5F9" };
    return <View style={[styles.pill, { backgroundColor: s.bg }]}><Text style={[styles.pillText, { color: s.fg }]}>{state}</Text></View>;
  };
  const errorBox = (onRetry: () => void) => (
    <View style={styles.warnBox}>
      <AlertTriangle size={14} color="#D97706" />
      <View style={styles.flex1}>
        <Text style={styles.warnTitle}>Couldn&apos;t verify connection status</Text>
        <Text style={styles.warnText}>This may be a temporary network issue, not a broken integration.</Text>
      </View>
      <Pressable onPress={onRetry} hitSlop={8}><Text style={styles.warnAction}>Retry</Text></Pressable>
    </View>
  );
  const infoBox = (title: string, text: string) => (
    <View style={styles.infoBox}>
      <Info size={14} color={colors.textFaint} />
      <View style={styles.flex1}>
        {!!title && <Text style={styles.infoTitle}>{title}</Text>}
        <Text style={styles.infoText}>{text}</Text>
      </View>
    </View>
  );
  const names = (list: string[]) => list.length <= 3 ? list.join(", ") : `${list.slice(0, 3).join(", ")} +${list.length - 3}`;
  const menu = (title: string, onDetails: () => void, onDisconnect?: () => void) => (
    <Pressable
      hitSlop={10}
      accessibilityLabel={`${title} options`}
      onPress={() => Alert.alert(title, undefined, [
        { text: "View Details", onPress: onDetails },
        ...(onDisconnect ? [{ text: "Disconnect", style: "destructive" as const, onPress: onDisconnect }] : []),
        { text: "Cancel", style: "cancel" as const }
      ])}
      style={styles.menuBtn}
    >
      <MoreHorizontal size={18} color={colors.textFaint} />
    </Pressable>
  );
  const bannerView = banner && (
    <View style={[styles.banner, banner.kind === "success" ? styles.bannerOk : banner.kind === "error" ? styles.bannerErr : styles.bannerInfo]}>
      <Text style={[styles.bannerText, { color: banner.kind === "success" ? "#047857" : banner.kind === "error" ? "#B91C1C" : colors.textMid }]}>{banner.text}</Text>
      <Pressable onPress={() => setBanner(null)} hitSlop={8} accessibilityLabel="Dismiss"><X size={15} color={colors.textSoft} /></Pressable>
    </View>
  );

  // ---------- cards ----------
  const metaCard = () => (
    <View key="meta" style={styles.card}>
      <View style={styles.cardHead}>
        <View style={styles.titleWrap}>
          <Text style={styles.cardTitle}>Meta Ads</Text>
          {!metaLoaded ? pill("Checking…") : metaCheckError ? pill("Couldn't verify") : pill(activeMeta.length ? "Active" : "Inactive")}
        </View>
        {menu("Meta Ads", () => setDetail({ kind: "meta" }), activeMeta.length === 1 ? () => disconnectMeta(activeMeta[0]) : undefined)}
      </View>
      <Text style={styles.desc}>Capture leads from Facebook &amp; Instagram Lead Ads in real time via a webhook.</Text>
      {!metaLoaded ? <ActivityIndicator style={styles.loader} />
        : metaCheckError ? errorBox(loadMeta)
        : activeMeta.length ? (
          <View style={styles.infoBox}>
            <View style={styles.flex1}>
              <Text style={styles.infoTitle}>{activeMeta.length} Page{activeMeta.length === 1 ? "" : "s"} Connected</Text>
              <Text style={styles.infoText}>{names(activeMeta.map(c => c.page_name))}</Text>
            </View>
          </View>
        ) : infoBox("Not connected yet", "Connect your Meta account to start capturing leads.")}
      {activeMeta.length > 0 && (
        <Text style={styles.foot}>{activeMeta.some(c => c.last_synced_at) ? `Last synced ${formatDate(latest(activeMeta.map(c => c.last_synced_at)))}` : "Not synced yet"}</Text>
      )}
      <View style={styles.cardFoot}>
        <Pressable onPress={() => setDetail({ kind: "meta" })} hitSlop={6}><Text style={styles.link}>View Details</Text></Pressable>
        <Pressable onPress={connectMeta} disabled={metaLoading} style={[styles.primaryBtn, metaLoading && styles.disabled]}>
          <Text style={styles.primaryBtnText}>{metaLoading ? "Redirecting…" : activeMeta.length ? "Connect Another Page" : "Connect"}</Text>
        </Pressable>
      </View>
    </View>
  );

  const googleCard = () => (
    <View key="google" style={styles.card}>
      <View style={styles.cardHead}>
        <View style={styles.titleWrap}>
          <Text style={styles.cardTitle}>Google Ads</Text>
          {!googleLoaded ? pill("Checking…") : googleCheckError ? pill("Couldn't verify") : pill(activeGoogle.length ? "Active" : "Inactive")}
        </View>
        {menu("Google Ads", () => setDetail({ kind: "google" }))}
      </View>
      <Text style={styles.desc}>Sync campaign spend and leads from your Google Ads account (MCC supported).</Text>
      {!googleLoaded ? <ActivityIndicator style={styles.loader} />
        : googleCheckError ? errorBox(loadGoogle)
        : activeGoogle.length ? (
          <View style={styles.infoBox}>
            <View style={styles.flex1}>
              <Text style={styles.infoTitle}>{activeGoogle.length} Account{activeGoogle.length === 1 ? "" : "s"} Connected</Text>
              {activeGoogle.map(a => <Text key={a.id} style={styles.infoText} numberOfLines={1}>{a.name}</Text>)}
            </View>
          </View>
        ) : infoBox("Not connected yet", "Connect your Google Ads account to start capturing leads.")}
      {activeGoogle.length > 0 && <Text style={styles.foot}>Last synced {formatDate(latest(activeGoogle.map(a => a.created_at)))}</Text>}
      <View style={styles.cardFoot}>
        <Pressable onPress={() => setDetail({ kind: "google" })} hitSlop={6}><Text style={styles.link}>View Details</Text></Pressable>
        <Pressable onPress={() => setDetail({ kind: "google" })} style={styles.secondaryBtn}><Text style={styles.secondaryBtnText}>Manage</Text></Pressable>
      </View>
    </View>
  );

  const placeholderCard = (p: Placeholder) => {
    const active = p.status === "Active";
    return (
      <View key={p.name} style={styles.card}>
        <View style={styles.cardHead}>
          <View style={styles.titleWrap}><Text style={styles.cardTitle}>{p.name}</Text>{pill(active ? "Active" : "Inactive")}</View>
          {menu(p.name, () => setDetail({ kind: "placeholder", name: p.name }))}
        </View>
        <Text style={styles.desc}>{p.description}</Text>
        {infoBox(active ? `Connected to ${p.name}` : "Not connected yet", active ? "Leads from this platform are being captured." : `Connect your ${p.name} account to start capturing leads.`)}
        <View style={styles.cardFoot}>
          <Pressable onPress={() => setDetail({ kind: "placeholder", name: p.name })} hitSlop={6}><Text style={styles.link}>View Details</Text></Pressable>
          <Pressable onPress={() => togglePlaceholder(p.name)} style={active ? styles.dangerBtn : styles.secondaryBtn}>
            <Text style={active ? styles.dangerBtnText : styles.secondaryBtnText}>{active ? "Disconnect" : "Connect"}</Text>
          </Pressable>
        </View>
      </View>
    );
  };

  // ---------- detail views ----------
  const back = (title: string) => (
    <Pressable onPress={() => setDetail(null)} style={styles.back} hitSlop={6}>
      <ChevronLeft size={18} color={colors.link} />
      <Text style={styles.link}>Connected Apps</Text>
      <Text style={styles.crumb}> / {title}</Text>
    </Pressable>
  );

  if (detail?.kind === "placeholder") {
    return (
      <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
        {back(detail.name)}
        <View style={styles.card}>
          <View style={styles.titleWrap}><Text style={styles.cardTitle}>{detail.name}</Text>{pill("Inactive")}</View>
          <Text style={styles.desc}>{PLACEHOLDER_DESCRIPTIONS[detail.name] || `Capture leads from ${detail.name}.`}</Text>
          {infoBox("", "This integration isn't connected to a real backend yet — there's nothing to show here beyond what's on the Connected Apps card.")}
        </View>
      </ScrollView>
    );
  }

  if (detail?.kind === "google") {
    return <GoogleDetail back={back("Google Ads")} accounts={activeGoogle} loaded={googleLoaded} checkError={googleCheckError} onRetry={loadGoogle} pill={pill} spend={googleSpend} />;
  }

  if (detail?.kind === "meta") {
    const stateOf = new Map((pageStatuses?.pages ?? []).map(p => [p.pageId, p]));
    const active = activeMeta.length > 0;
    const lastSynced = latest(activeMeta.map(c => c.last_synced_at));
    const firstConnected = activeMeta.map(c => c.created_at).filter((t): t is string => !!t).sort((a, b) => new Date(a).getTime() - new Date(b).getTime())[0];
    const busy = syncing || metaLoading;
    return (
      <ScrollView style={styles.flex} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {back("Meta Ads")}
        {bannerView}
        <View style={styles.card}>
          <View style={styles.titleWrap}>
            <Text style={styles.cardTitle}>Meta Ads</Text>
            {!metaLoaded ? pill("Checking…") : metaCheckError ? pill("Couldn't verify") : pill(active ? "Active" : "Inactive")}
          </View>
          <Text style={styles.desc}>Capture leads from Facebook &amp; Instagram Lead Ads in real time via a webhook. Sync leads directly into your CRM and never miss an opportunity.</Text>
          {active && (
            <View style={styles.syncRow}>
              <Text style={styles.foot}>{lastSynced ? `Last synced ${formatDateTime(lastSynced)}` : "Not synced yet"}</Text>
              <Pressable onPress={() => syncMeta()} disabled={syncing} style={[styles.secondaryBtn, syncing && styles.disabled]}>
                <Text style={styles.secondaryBtnText}>{syncing ? "Syncing…" : "Sync now"}</Text>
              </Pressable>
            </View>
          )}
          <MetaHeaderNumbers pagesConnected={activeMeta.length} stats={metaStats} />
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Integration Status</Text>
          {metaCheckError ? (
            <View style={styles.warnBox}>
              <AlertTriangle size={14} color="#D97706" />
              <View style={styles.flex1}>
                <Text style={styles.warnTitle}>Couldn&apos;t verify connection status</Text>
                <Text style={styles.warnText}>This may be a temporary network issue, not a broken integration — try again.</Text>
                <Pressable onPress={loadMeta} hitSlop={8}><Text style={[styles.warnAction, styles.mt6]}>Retry check</Text></Pressable>
              </View>
            </View>
          ) : (
            <View style={[styles.infoBox, active && styles.okBox]}>
              <View style={styles.flex1}>
                <Text style={[styles.infoTitle, active && { color: "#047857" }]}>{active ? "Connected" : "Not Connected"}</Text>
                <Text style={styles.infoText}>{active ? "Your Meta Ads account is connected and capturing leads." : "Connect your Meta Ads account to start capturing leads."}</Text>
              </View>
            </View>
          )}
          {active ? (
            <>
              <Pressable onPress={disconnectAllMeta} style={styles.dangerWide}><Text style={styles.dangerBtnText}>Disconnect</Text></Pressable>
              <View style={styles.kv}><Text style={styles.kLabel}>Connected Since</Text><Text style={styles.kValue}>{formatDate(firstConnected)}</Text></View>
              <View style={styles.kv}><Text style={styles.kLabel}>Last Synced</Text><Text style={styles.kValue}>{lastSynced ? formatDateTime(lastSynced) : "Not synced yet"}</Text></View>
              <View style={styles.kv}><Text style={styles.kLabel}>Next Sync</Text><Text style={styles.kValue}>Real-time — no wait</Text></View>
              <Pressable onPress={connectMeta} disabled={metaLoading} style={[styles.secondaryWide, metaLoading && styles.disabled]}>
                <Text style={styles.secondaryBtnText}>{metaLoading ? "Redirecting…" : "Edit Connection"}</Text>
              </Pressable>
            </>
          ) : (
            <Pressable onPress={connectMeta} disabled={metaLoading} style={[styles.secondaryWide, metaLoading && styles.disabled]}>
              <Text style={styles.secondaryBtnText}>{metaLoading ? "Redirecting…" : "Connect Meta Ads"}</Text>
            </Pressable>
          )}
        </View>

        <MetaAccountInfo activePages={activeMeta} />

        <MetaPagesList
          pages={activeMeta}
          lostIds={new Set([...stateOf.values()].filter(p => p.state === "connection_lost").map(p => p.pageId))}
          lostCanSync={id => !!stateOf.get(id)?.canSync}
          connecting={metaLoading}
          onConnect={connectMeta}
          onDisconnect={disconnectMeta}
          pill={pill}
          stats={metaStats}
        />

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Not Connected</Text>
          <Text style={styles.desc}>Facebook Pages that don&apos;t send leads to Taskezy. Pages someone disconnected on purpose stay off until you reconnect them.</Text>
          {pagesFailed ? (
            <View style={styles.rowWrap}>
              <Text style={styles.warnTitle}>Couldn&apos;t check your Pages with Meta right now.</Text>
              <Pressable onPress={loadPages} hitSlop={8}><Text style={styles.warnAction}>Try again</Text></Pressable>
            </View>
          ) : pagesLoading && notConnected.length === 0 ? (
            <Text style={styles.empty}>Checking your Facebook Pages with Meta…</Text>
          ) : notConnected.length === 0 ? (
            <Text style={styles.empty}>Every Page the saved Facebook logins manage is connected.</Text>
          ) : notConnectedPg.pageRows.map(p => (
            <View key={p.pageId} style={styles.pageRow}>
              <View style={styles.flex1}>
                <Text style={styles.pageName}>{p.name}</Text>
                <Text style={styles.mono}>{p.pageId}</Text>
                <View style={[styles.pill, styles.mt6, { alignSelf: "flex-start", backgroundColor: p.state === "ready" ? "#FEF3C7" : "#F1F5F9" }]}>
                  <Text style={[styles.pillText, { color: p.state === "ready" ? "#B45309" : "#64748B" }]}>{p.state === "ready" ? "Ready to connect" : "Disconnected by an admin"}</Text>
                </View>
                <Text style={[styles.infoText, styles.mt6]}>Managed By: {p.managedBy.length ? p.managedBy.join(", ") : "No saved Facebook login"}</Text>
              </View>
              {p.canSync ? (
                <Pressable onPress={() => syncMeta([p.pageId])} disabled={busy} style={[styles.secondaryBtn, busy && styles.disabled]}>
                  <Text style={styles.secondaryBtnText}>{p.state === "ready" ? "Connect" : "Reconnect"}</Text>
                </Pressable>
              ) : (
                <Pressable onPress={connectMeta} disabled={busy} hitSlop={6}><Text style={[styles.link, busy && styles.disabled]}>Connect with Facebook</Text></Pressable>
              )}
            </View>
          ))}
          {!pagesFailed && <Pager {...notConnectedPg.pagerProps} rowLabel="Page" />}
          {!!pageStatuses?.loginErrors && !pagesFailed && <Text style={styles.warnText}>{loginErrorsText(pageStatuses.loginErrors)}</Text>}
        </View>

        <MetaOverviewNumbers stats={metaStats} activePages={activeMeta} />
        <MetaLeadMapping />
        <MetaWebhook />
        <MetaSyncHistory />
      </ScrollView>
    );
  }

  // ---------- main list ----------
  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {bannerView}
      <View style={styles.head}>
        <Text style={styles.title}>Connected Apps</Text>
        <Text style={styles.desc}>Integrate with your favorite platforms to capture leads automatically and keep your CRM updated in real time.</Text>
      </View>
      <View style={styles.searchRow}>
        <View style={styles.search}>
          <Search size={16} color={colors.textSoft} />
          <TextInput value={search} onChangeText={setSearch} placeholder="Search integrations..." placeholderTextColor={colors.textFaint} style={styles.searchInput} />
          {!!search && <Pressable onPress={() => setSearch("")} hitSlop={8}><X size={15} color={colors.textFaint} /></Pressable>}
        </View>
        <Pressable onPress={requestIntegration} style={styles.addBtn}>
          <Plus size={15} color={colors.white} />
          <Text style={styles.primaryBtnText}>Add Integration</Text>
        </Pressable>
      </View>
      <View style={styles.filterRow}>
        <MultiSelect
          label="Status"
          allLabel={`All (${summaries.length})`}
          options={[{ value: "active", label: `Active (${activeCount})` }, { value: "inactive", label: `Inactive (${summaries.length - activeCount})` }]}
          selected={statuses}
          onChange={setStatuses}
        />
        <View style={styles.sortWrap}>
          <Text style={styles.sortLabel}>Sort by</Text>
          <SearchSelect label="Sort by" options={SORT_OPTIONS} value={sort} onChange={v => { if (v) setSort(v as Sort); }} clearable={false} searchable={false} />
        </View>
      </View>
      {visible.length === 0 ? (
        <Text style={styles.empty}>No integrations match your search.</Text>
      ) : visible.map(s => {
        if (s.kind === "meta") return metaCard();
        if (s.kind === "google") return googleCard();
        const p = placeholders.find(x => x.name === s.key);
        return p ? placeholderCard(p) : null;
      })}
      <View style={styles.needCard}>
        <Text style={styles.needTitle}>Need another integration?</Text>
        <Text style={styles.needText}>Tell us what you need. We&apos;re continuously adding new integrations based on your feedback.</Text>
        <Pressable onPress={requestIntegration} hitSlop={6}><Text style={styles.link}>Request Integration</Text></Pressable>
      </View>
    </ScrollView>
  );
}

type PillFn = (state: "Active" | "Inactive" | "Checking…" | "Couldn't verify" | "Connection lost") => React.ReactElement;

function MetaPagesList({ pages, lostIds, lostCanSync, connecting, onConnect, onDisconnect, pill, stats }: {
  pages: ApiMetaConnection[];
  lostIds: Set<string>;
  lostCanSync: (pageId: string) => boolean;
  connecting: boolean;
  onConnect: () => void;
  onDisconnect: (c: ApiMetaConnection) => void;
  pill: PillFn;
  stats: MetaLeadStats;
}) {
  const [q, setQ] = useState("");
  const shown = pages.filter(c => !q.trim() || c.page_name.toLowerCase().includes(q.trim().toLowerCase()));
  const pg = usePagination(shown, undefined, q);
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Connected Pages</Text>
      <View style={styles.search}>
        <Search size={16} color={colors.textSoft} />
        <TextInput value={q} onChangeText={setQ} placeholder="Search pages..." placeholderTextColor={colors.textFaint} style={styles.searchInput} />
      </View>
      <Pressable onPress={onConnect} disabled={connecting} style={[styles.primaryWide, connecting && styles.disabled]}>
        <Text style={styles.primaryBtnText}>{connecting ? "Redirecting…" : "Connect Another Page"}</Text>
      </Pressable>
      {shown.length === 0 ? (
        <Text style={styles.empty}>No connected Pages{q ? " match your search" : " yet"}.</Text>
      ) : pg.pageRows.map(c => (
        <View key={c.id} style={styles.pageRow}>
          <View style={styles.flex1}>
            <Text style={styles.pageName}>{c.page_name}</Text>
            <Text style={styles.mono}>{c.page_id}</Text>
            <View style={styles.mt6}>{pill(lostIds.has(c.page_id) ? "Connection lost" : "Active")}</View>
            {lostIds.has(c.page_id) && (
              <Text style={[styles.infoText, styles.mt6]}>
                {lostCanSync(c.page_id)
                  ? "Meta no longer accepts this Page's saved connection. Sync now repairs it."
                  : "Meta no longer accepts this Page's saved connection, and no saved Facebook login can see it. Reconnect with a Facebook account that manages this Page."}
              </Text>
            )}
            <View style={[styles.kv, styles.mt6]}>
              <Text style={styles.kLabel}>Leads (Last 30 Days)</Text>
              {stats.loading ? <ActivityIndicator size="small" color={colors.textFaint} /> : <Text style={styles.kValue}>{stats.failed ? "—" : stats.forPage(c.page_name).last30}</Text>}
            </View>
            <View style={styles.kv}>
              <Text style={styles.kLabel}>Last Lead</Text>
              {stats.loading ? <ActivityIndicator size="small" color={colors.textFaint} /> : (
                <Text style={styles.kValue}>{stats.failed ? "—" : stats.forPage(c.page_name).lastLead ? formatDateTime(stats.forPage(c.page_name).lastLead) : "No leads yet"}</Text>
              )}
            </View>
          </View>
          <Pressable onPress={() => onDisconnect(c)} hitSlop={6}><Text style={styles.dangerLink}>Disconnect</Text></Pressable>
        </View>
      ))}
      <Pager {...pg.pagerProps} rowLabel="Page" />
    </View>
  );
}

function GoogleDetail({ back, accounts, loaded, checkError, onRetry, pill, spend }: {
  back: React.ReactNode;
  accounts: ApiGoogleAdsAccount[];
  loaded: boolean;
  checkError: boolean;
  onRetry: () => void;
  pill: PillFn;
  spend: GoogleSpend;
}) {
  const [q, setQ] = useState("");
  const active = accounts.length > 0;
  const shown = accounts.filter(a => !q.trim() || a.name.toLowerCase().includes(q.trim().toLowerCase()));
  const pg = usePagination(shown, undefined, q);
  const lastSynced = latest(accounts.map(a => a.created_at));
  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {back}
      <View style={styles.card}>
        <View style={styles.titleWrap}>
          <Text style={styles.cardTitle}>Google Ads</Text>
          {!loaded ? pill("Checking…") : checkError ? pill("Couldn't verify") : pill(active ? "Active" : "Inactive")}
        </View>
        <Text style={styles.desc}>Sync campaign spend and leads from your Google Ads account (MCC supported).</Text>
        {active && !!lastSynced && <Text style={styles.foot}>Last synced {formatDateTime(lastSynced)}</Text>}
        <GoogleHeaderNumbers accountsConnected={accounts.length} spend={spend} />
      </View>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Integration Status</Text>
        {checkError ? (
          <View style={styles.warnBox}>
            <AlertTriangle size={14} color="#D97706" />
            <View style={styles.flex1}>
              <Text style={styles.warnTitle}>Couldn&apos;t verify connection status</Text>
              <Text style={styles.warnText}>This may be a temporary network issue, not a broken integration — try again.</Text>
              <Pressable onPress={onRetry} hitSlop={8}><Text style={[styles.warnAction, styles.mt6]}>Retry check</Text></Pressable>
            </View>
          </View>
        ) : (
          <View style={[styles.infoBox, active && styles.okBox]}>
            <View style={styles.flex1}>
              <Text style={[styles.infoTitle, active && { color: "#047857" }]}>{active ? "Connected" : "Not Connected"}</Text>
              <Text style={styles.infoText}>{active ? "Your Google Ads account is connected and syncing spend." : "Connect your Google Ads account to start syncing spend."}</Text>
            </View>
          </View>
        )}
        <Text style={styles.note}>New accounts linked under the MCC appear here automatically — no manual connect action needed.</Text>
      </View>
      <GoogleAccountInfo accounts={accounts} spend={spend} />
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Connected Accounts</Text>
        <View style={styles.search}>
          <Search size={16} color={colors.textSoft} />
          <TextInput value={q} onChangeText={setQ} placeholder="Search accounts..." placeholderTextColor={colors.textFaint} style={styles.searchInput} />
        </View>
        {shown.length === 0 ? (
          <Text style={styles.empty}>No connected accounts{q ? " match your search" : " yet"}.</Text>
        ) : pg.pageRows.map(a => (
          <View key={a.id} style={styles.pageRow}>
            <View style={styles.flex1}>
              <Text style={styles.pageName}>{a.name}</Text>
              <Text style={styles.mono}>{a.id}</Text>
              <View style={[styles.kv, styles.mt6]}>
                <Text style={styles.kLabel}>Spend Synced</Text>
                {spend.loading ? <ActivityIndicator size="small" color={colors.textFaint} /> : <Text style={styles.kValue}>{spend.failed ? "—" : rupees(spend.forAccount(a.name))}</Text>}
              </View>
              <View style={styles.kv}>
                <Text style={styles.kLabel}>Connected Since</Text>
                <Text style={styles.kValue}>{formatDate(a.created_at)}</Text>
              </View>
            </View>
            {pill("Active")}
          </View>
        ))}
        <Pager {...pg.pagerProps} rowLabel="Account" />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.page },
  flex1: { flex: 1, minWidth: 0 },
  content: { padding: 16, paddingBottom: 32, gap: 12 },
  head: { gap: 4 },
  title: { fontSize: 16, fontWeight: "700", color: colors.text },
  desc: { fontSize: 12.5, lineHeight: 18, color: colors.textSoft },
  searchRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  search: { flex: 1, height: 42, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, flexDirection: "row", alignItems: "center", paddingHorizontal: 12, gap: 8 },
  searchInput: { flex: 1, fontSize: 14, color: colors.text, paddingVertical: 0 },
  addBtn: { height: 42, paddingHorizontal: 12, borderRadius: 10, backgroundColor: colors.primary, flexDirection: "row", alignItems: "center", gap: 6 },
  filterRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" },
  sortWrap: { flexDirection: "row", alignItems: "center", gap: 6 },
  sortLabel: { fontSize: 12, fontWeight: "600", color: colors.textFaint },
  card: { backgroundColor: colors.white, borderWidth: 1, borderColor: "#EDEFF3", borderRadius: 16, padding: 14, gap: 10 },
  cardHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  titleWrap: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 },
  cardTitle: { fontSize: 15, fontWeight: "700", color: colors.text },
  menuBtn: { width: 30, height: 30, alignItems: "center", justifyContent: "center" },
  pill: { height: 22, paddingHorizontal: 9, borderRadius: 11, justifyContent: "center" },
  pillText: { fontSize: 11, fontWeight: "700" },
  loader: { paddingVertical: 8 },
  infoBox: { flexDirection: "row", gap: 8, alignItems: "flex-start", backgroundColor: "#F8FAFC", borderWidth: 1, borderColor: "#EEF2F6", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  okBox: { backgroundColor: "#ECFDF5", borderColor: "#D1FAE5" },
  infoTitle: { fontSize: 12.5, fontWeight: "700", color: colors.textMid },
  infoText: { fontSize: 12, lineHeight: 17, color: colors.textSoft },
  warnBox: { flexDirection: "row", gap: 8, alignItems: "flex-start", backgroundColor: colors.amberBg, borderWidth: 1, borderColor: colors.amberBorder, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  warnTitle: { fontSize: 12.5, fontWeight: "700", color: "#B45309" },
  warnText: { fontSize: 12, lineHeight: 17, color: "#D97706" },
  warnAction: { fontSize: 12.5, fontWeight: "700", color: "#B45309" },
  foot: { fontSize: 12, color: colors.textFaint },
  cardFoot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, paddingTop: 2 },
  link: { fontSize: 13, fontWeight: "600", color: colors.link },
  dangerLink: { fontSize: 13, fontWeight: "700", color: "#DC2626" },
  primaryBtn: { height: 38, paddingHorizontal: 14, borderRadius: 10, backgroundColor: colors.primary, justifyContent: "center" },
  primaryBtnText: { color: colors.white, fontSize: 13, fontWeight: "600" },
  primaryWide: { height: 44, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  secondaryBtn: { height: 38, paddingHorizontal: 14, borderRadius: 10, borderWidth: 1, borderColor: colors.tintBorder, backgroundColor: colors.tint, justifyContent: "center" },
  secondaryBtnText: { color: colors.navy, fontSize: 13, fontWeight: "700" },
  secondaryWide: { height: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.tintBorder, backgroundColor: colors.tint, alignItems: "center", justifyContent: "center" },
  dangerBtn: { height: 38, paddingHorizontal: 14, borderRadius: 10, borderWidth: 1, borderColor: "#FECACA", backgroundColor: "#FEF2F2", justifyContent: "center" },
  dangerBtnText: { color: "#B91C1C", fontSize: 13, fontWeight: "700" },
  dangerWide: { height: 44, borderRadius: 12, borderWidth: 1, borderColor: "#FECACA", backgroundColor: "#FEF2F2", alignItems: "center", justifyContent: "center" },
  disabled: { opacity: 0.5 },
  banner: { flexDirection: "row", alignItems: "flex-start", gap: 8, borderWidth: 1, borderRadius: 12, padding: 10 },
  bannerOk: { backgroundColor: "#ECFDF5", borderColor: "#D1FAE5" },
  bannerErr: { backgroundColor: "#FEF2F2", borderColor: "#FECACA" },
  bannerInfo: { backgroundColor: colors.white, borderColor: colors.border },
  bannerText: { flex: 1, fontSize: 13, fontWeight: "600", lineHeight: 18 },
  empty: { textAlign: "center", color: colors.textFaint, fontStyle: "italic", paddingVertical: 20, fontSize: 13 },
  needCard: { borderWidth: 2, borderStyle: "dashed", borderColor: colors.border, borderRadius: 16, padding: 18, alignItems: "center", gap: 6 },
  needTitle: { fontSize: 13.5, fontWeight: "700", color: colors.text },
  needText: { fontSize: 12, lineHeight: 17, color: colors.textSoft, textAlign: "center", maxWidth: 260 },
  back: { flexDirection: "row", alignItems: "center" },
  crumb: { fontSize: 13, fontWeight: "700", color: colors.text },
  syncRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  kv: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  kLabel: { fontSize: 12.5, color: colors.textFaint, fontWeight: "600" },
  kValue: { fontSize: 12.5, color: colors.textMid, fontWeight: "700" },
  note: { fontSize: 12, color: colors.textFaint, fontStyle: "italic" },
  pageRow: { flexDirection: "row", alignItems: "flex-start", gap: 10, borderTopWidth: 1, borderTopColor: "#F1F5F9", paddingTop: 10 },
  pageName: { fontSize: 13.5, fontWeight: "700", color: colors.text },
  mono: { fontSize: 11.5, color: colors.textSoft, fontFamily: "monospace" },
  rowWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  mt6: { marginTop: 6 }
});
