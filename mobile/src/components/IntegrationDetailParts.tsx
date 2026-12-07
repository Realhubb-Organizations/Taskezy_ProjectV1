// The parts of the website's Connected Apps "View Details" page
// (frontend/src/app/(app)/dashboard/settings/integrations/page.tsx) that
// show numbers and reference info: Meta's Overview numbers, Account
// Information, Lead Mapping, Webhooks and Sync History, plus Google's
// spend figures. Same wording, same sums as the website — it works them out
// from the full lead list and ad-spend list, and so do we (loaded only when
// a details view is open).
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import Svg, { Polyline } from "react-native-svg";
import { API_BASE_URL, ApiGoogleAdsAccount, ApiMetaConnection } from "../api";
import { apiListAdSpend, apiListMetaLeadFacts, ApiMetaConnectionInfo, MetaLeadFact } from "../apiIntegrations";
import type { AdSpendRecord } from "../apiCampaigns";
import { fullName, useDirectory } from "../directory";
import LoadError from "./LoadError";
import { colors } from "../theme";

// The exact OAuth scopes the app asks Meta for, shown as the website's short labels.
const META_RAW_SCOPES = ["pages_show_list", "pages_manage_metadata", "pages_read_engagement", "leads_retrieval", "ads_management", "ads_read", "business_management"];
const META_PERMISSION_LABELS: string[] = Array.from(new Set(META_RAW_SCOPES.map(scope => {
  if (scope.startsWith("pages_")) return "Pages";
  if (scope === "leads_retrieval") return "Lead Ads";
  if (scope.startsWith("ads_")) return "Ads Read";
  if (scope === "business_management") return "Business Management";
  return scope;
})));

// What happens to an inbound Meta lead — same rows as the website.
const META_FIELD_MAPPING: { metaField: string; crmField: string }[] = [
  { metaField: "full_name (or first_name + last_name)", crmField: "Lead Name" },
  { metaField: "phone_number / phone", crmField: "Phone — required, lead is skipped without it" },
  { metaField: "email", crmField: "Email" },
  { metaField: "campaign_name (falls back to form_id, then \"Meta Lead Ads\")", crmField: "Campaign" },
  { metaField: "The connected Page the form was submitted on", crmField: "Source Page / Meta footprint" },
  { metaField: "Campaign name matched to a Property", crmField: "Property + auto-assigned Agent (Round Robin/Percentage); otherwise routed Unassigned to the connecting Admin" }
];

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

const formatDate = (iso: string | undefined | null) => {
  const d = iso ? new Date(iso) : null;
  return d && !isNaN(d.getTime()) ? d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
};
export const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const isSameMonth = (iso: string | null | undefined, ref: Date) => {
  if (!iso) return false;
  const d = new Date(iso);
  return !isNaN(d.getTime()) && d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth();
};

/** Loads `load` while `enabled`; reload() for Retry. */
function useLoad<T>(load: () => Promise<T>, enabled: boolean) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const reload = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try { setData(await load()); } catch { setFailed(true); } finally { setLoading(false); }
  }, [load]);
  useEffect(() => { if (enabled) reload(); }, [enabled, reload]);
  return { data, loading: loading || (enabled && data === null && !failed), failed, reload };
}

// ---------- Meta ----------

export interface MetaPageLeads { last30: number; lastLead?: string }

export interface MetaLeadStats {
  loading: boolean;
  failed: boolean;
  reload: () => void;
  totalLeads: number;
  leadsThisMonth: number;
  monthChangePct: number | null;
  /** Meta leads per day for the last 14 days, oldest first (website dailyLeadTrend). */
  dailyTrend: number[];
  avgLeadsPerPage: number;
  /** Per Page name: leads in the last 30 days and when the latest one arrived. */
  forPage: (pageName: string) => MetaPageLeads;
}

// The lead list plus when it was loaded, so "last 30 days" / "this month" count from that moment.
const loadMetaLeads = async () => ({ facts: await apiListMetaLeadFacts(), at: Date.now() });

/** Website: metaLeadsAll / leadsThisMonth / avgLeadsPerPage / leadsForPageLast30Days / lastLeadForPage. */
export function useMetaLeadStats(enabled: boolean, activePages: ApiMetaConnection[]): MetaLeadStats {
  const { data, loading, failed, reload } = useLoad<{ facts: MetaLeadFact[]; at: number }>(loadMetaLeads, enabled);
  return useMemo(() => {
    const leads = data?.facts ?? [];
    const nowMs = data?.at ?? 0;
    const metaLeadsAll = leads.filter(l => !!l.pageName || l.source === "Meta Ads");
    const now = new Date(nowMs);
    const lastMonthRef = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const leadsThisMonth = metaLeadsAll.filter(l => isSameMonth(l.createdAt, now)).length;
    const leadsLastMonth = metaLeadsAll.filter(l => isSameMonth(l.createdAt, lastMonthRef)).length;
    // Website dailyLeadTrend: real daily counts for the trailing 14 days.
    const dailyTrend: number[] = [];
    for (let i = 13; i >= 0; i--) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i).toDateString();
      dailyTrend.push(metaLeadsAll.filter(l => {
        if (!l.createdAt) return false;
        const d = new Date(l.createdAt);
        return !isNaN(d.getTime()) && d.toDateString() === day;
      }).length);
    }
    const byPage = new Map<string, MetaPageLeads>();
    for (const l of leads) {
      if (!l.pageName || !l.createdAt) continue;
      const entry = byPage.get(l.pageName) ?? { last30: 0 };
      const t = new Date(l.createdAt).getTime();
      if (nowMs - t <= THIRTY_DAYS_MS) entry.last30 += 1;
      if (!entry.lastLead || t > new Date(entry.lastLead).getTime()) entry.lastLead = l.createdAt;
      byPage.set(l.pageName, entry);
    }
    return {
      loading,
      failed,
      reload,
      totalLeads: metaLeadsAll.length,
      leadsThisMonth,
      monthChangePct: leadsLastMonth > 0 ? Math.round(((leadsThisMonth - leadsLastMonth) / leadsLastMonth) * 100) : null,
      dailyTrend,
      avgLeadsPerPage: activePages.length > 0 ? Math.round(metaLeadsAll.length / activePages.length) : 0,
      forPage: (pageName: string) => byPage.get(pageName) ?? { last30: 0 }
    };
  }, [data, loading, failed, reload, activePages.length]);
}

const Busy = () => <ActivityIndicator size="small" color={colors.textFaint} style={styles.busy} />;

/** The two numbers on the website's Meta banner. */
export function MetaHeaderNumbers({ pagesConnected, stats }: { pagesConnected: number; stats: MetaLeadStats }) {
  return (
    <View style={styles.numRow}>
      <View style={styles.numBox}>
        <Text style={styles.numValue}>{pagesConnected}</Text>
        <Text style={styles.numLabel}>Pages Connected</Text>
      </View>
      <View style={[styles.numBox, styles.numBoxSplit]}>
        {stats.loading ? <Busy /> : <Text style={styles.numValue}>{stats.failed ? "—" : stats.totalLeads}</Text>}
        <Text style={styles.numLabel}>Total Leads</Text>
      </View>
    </View>
  );
}

/** Website Sparkline: the daily counts as a thin green line (64×24). */
function Sparkline({ points }: { points: number[] }) {
  if (points.length < 2) return null;
  const max = Math.max(...points, 1);
  const min = Math.min(...points, 0);
  const range = max - min || 1;
  const w = 64, h = 24;
  const coords = points.map((v, i) => `${(i / (points.length - 1)) * w},${h - ((v - min) / range) * h}`).join(" ");
  return (
    <Svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={styles.spark}>
      <Polyline points={coords} fill="none" stroke="#10B981" strokeWidth={1.5} />
    </Svg>
  );
}

/** Website statCards: Leads This Month (+ 14-day trend) / Avg Leads / Page / New Pages This Month. */
export function MetaOverviewNumbers({ stats, activePages }: { stats: MetaLeadStats; activePages: ApiMetaConnection[] }) {
  const now = new Date();
  const newPagesThisMonth = activePages.filter(c => isSameMonth(c.created_at, now)).length;
  const pct = stats.monthChangePct;
  return (
    <View style={styles.card}>
      {stats.failed ? (
        <LoadError onRetry={stats.reload} />
      ) : (
        <>
          <View style={styles.kv}>
            <View style={styles.flex1}>
              <Text style={styles.kLabel}>Leads This Month</Text>
              {pct !== null && !stats.loading && (
                <Text style={styles.sub}>{`${pct >= 0 ? "↑" : "↓"} ${Math.abs(pct)}% vs last month`}</Text>
              )}
            </View>
            {!stats.loading && <Sparkline points={stats.dailyTrend} />}
            {stats.loading ? <Busy /> : <Text style={styles.bigValue}>{stats.leadsThisMonth}</Text>}
          </View>
          <View style={[styles.kv, styles.split]}>
            <Text style={styles.kLabel}>Avg Leads / Page</Text>
            {stats.loading ? <Busy /> : <Text style={styles.bigValue}>{stats.avgLeadsPerPage}</Text>}
          </View>
          <View style={[styles.kv, styles.split]}>
            <Text style={styles.kLabel}>New Pages This Month</Text>
            <Text style={styles.bigValue}>{newPagesThisMonth}</Text>
          </View>
        </>
      )}
    </View>
  );
}

/** Website "Account Information" card (Meta). */
export function MetaAccountInfo({ activePages }: { activePages: ApiMetaConnection[] }) {
  const { users } = useDirectory();
  const pages = activePages as (ApiMetaConnection & ApiMetaConnectionInfo)[];
  const mostRecent = [...pages].sort((a, b) => new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime())[0];
  const connectedBy = mostRecent?.connected_by ? users.find(u => u.id === mostRecent.connected_by) : undefined;
  const accountName = (connectedBy ? fullName(connectedBy) : "") || mostRecent?.connected_by || null;
  const adAccountId = pages.find(c => c.ad_account_id)?.ad_account_id;
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Account Information</Text>
      {pages.length === 0 ? (
        <Text style={styles.note}>Nothing to show until a Page is connected.</Text>
      ) : (
        <>
          <Field label="Account Name" value={accountName || "—"} />
          <Field label="Email" value={connectedBy?.email || "—"} />
          <Field label="Time Zone" value="Asia/Kolkata (GMT +05:30)" />
          <Field label="Account ID" value={adAccountId || "—"} mono />
          <Field label="Currency" value="INR (₹)" />
          <View style={styles.field}>
            <Text style={styles.kLabel}>Permissions</Text>
            <View style={styles.chips}>
              {META_PERMISSION_LABELS.map(p => <View key={p} style={styles.chip}><Text style={styles.chipText}>{p}</Text></View>)}
            </View>
          </View>
        </>
      )}
    </View>
  );
}

function Field({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <View style={styles.field}>
      <Text style={styles.kLabel}>{label}</Text>
      <Text style={[styles.kValue, mono && styles.mono]} selectable>{value}</Text>
    </View>
  );
}

export function MetaLeadMapping() {
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Lead Mapping</Text>
      <Text style={styles.desc}>How an inbound Meta Lead Ads submission becomes a lead in this CRM — fixed by the integration, not configurable per Page.</Text>
      {META_FIELD_MAPPING.map((row, i) => (
        <View key={i} style={styles.mapRow}>
          <Text style={styles.mapFrom}>{row.metaField}</Text>
          <Text style={styles.mapTo}>→ {row.crmField}</Text>
        </View>
      ))}
    </View>
  );
}

export function MetaWebhook() {
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Webhook Endpoint</Text>
      <Text style={styles.desc}>Meta delivers new Lead Ads submissions to this endpoint in real time — every connected Page above is subscribed to it automatically when connected, no manual setup needed.</Text>
      <View style={styles.codeBox}>
        <Text style={styles.mono} selectable>{`${API_BASE_URL}/api/v1/meta/webhook`}</Text>
      </View>
    </View>
  );
}

export function MetaSyncHistory() {
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Sync History</Text>
      <Text style={styles.desc}>Meta Ads is real-time and event-driven, not a periodic batch sync — there&apos;s no sync run history to show. Every new lead lands in the Leads table the moment Meta sends it; check a lead&apos;s Activity Log there for exactly when it arrived.</Text>
    </View>
  );
}

// ---------- Google ----------

export interface GoogleSpend {
  loading: boolean;
  failed: boolean;
  reload: () => void;
  total: number;
  forAccount: (accountName: string) => number;
}

/** Website spendForAccount / totalGoogleSpend — sums of the Google ad_spend rows. */
export function useGoogleSpend(enabled: boolean): GoogleSpend {
  const { data, loading, failed, reload } = useLoad<AdSpendRecord[]>(apiListAdSpend, enabled);
  return useMemo(() => {
    const google = (data ?? []).filter(r => r.platform === "Google");
    const byAccount = new Map<string, number>();
    google.forEach(r => byAccount.set(r.accountName, (byAccount.get(r.accountName) ?? 0) + r.spend));
    return {
      loading,
      failed,
      reload,
      total: google.reduce((sum, r) => sum + r.spend, 0),
      forAccount: (name: string) => byAccount.get(name) ?? 0
    };
  }, [data, loading, failed, reload]);
}

/** The two numbers on the website's Google banner. */
export function GoogleHeaderNumbers({ accountsConnected, spend }: { accountsConnected: number; spend: GoogleSpend }) {
  return (
    <View style={styles.numRow}>
      <View style={styles.numBox}>
        <Text style={styles.numValue}>{accountsConnected}</Text>
        <Text style={styles.numLabel}>Accounts Connected</Text>
      </View>
      <View style={[styles.numBox, styles.numBoxSplit]}>
        {spend.loading ? <Busy /> : <Text style={styles.numValue}>{spend.failed ? "—" : rupees(spend.total)}</Text>}
        <Text style={styles.numLabel}>Total Spend Synced</Text>
      </View>
    </View>
  );
}

/** Website "Account Information" card (Google). */
export function GoogleAccountInfo({ accounts, spend }: { accounts: ApiGoogleAdsAccount[]; spend: GoogleSpend }) {
  const firstLinked = [...accounts].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())[0]?.created_at;
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Account Information</Text>
      {accounts.length === 0 ? (
        <Text style={styles.note}>Nothing to show until an account is linked.</Text>
      ) : spend.failed ? (
        <>
          <View style={styles.kv}><Text style={styles.kLabel}>Accounts Linked</Text><Text style={styles.kValue}>{accounts.length}</Text></View>
          <View style={styles.kv}><Text style={styles.kLabel}>First Linked</Text><Text style={styles.kValue}>{formatDate(firstLinked)}</Text></View>
          <LoadError onRetry={spend.reload} />
        </>
      ) : (
        <>
          <View style={styles.kv}><Text style={styles.kLabel}>Accounts Linked</Text><Text style={styles.kValue}>{accounts.length}</Text></View>
          <View style={styles.kv}><Text style={styles.kLabel}>First Linked</Text><Text style={styles.kValue}>{formatDate(firstLinked)}</Text></View>
          <View style={styles.kv}>
            <Text style={styles.kLabel}>Total Spend Synced</Text>
            {spend.loading ? <Busy /> : <Text style={styles.kValue}>{rupees(spend.total)}</Text>}
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  spark: { marginRight: 12 },
  flex1: { flex: 1, minWidth: 0 },
  card: { backgroundColor: colors.white, borderWidth: 1, borderColor: "#EDEFF3", borderRadius: 16, padding: 14, gap: 10 },
  cardTitle: { fontSize: 15, fontWeight: "700", color: colors.text },
  desc: { fontSize: 12.5, lineHeight: 18, color: colors.textSoft },
  note: { fontSize: 12, color: colors.textFaint, fontStyle: "italic" },
  numRow: { flexDirection: "row", borderTopWidth: 1, borderTopColor: "#F1F5F9", paddingTop: 10 },
  numBox: { flex: 1, alignItems: "center", gap: 2 },
  numBoxSplit: { borderLeftWidth: 1, borderLeftColor: "#E2E8F0" },
  numValue: { fontSize: 18, fontWeight: "800", color: colors.text },
  numLabel: { fontSize: 11, fontWeight: "600", color: colors.textSoft },
  busy: { height: 24 },
  kv: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  split: { borderTopWidth: 1, borderTopColor: "#F1F5F9", paddingTop: 10 },
  kLabel: { fontSize: 12.5, color: colors.textFaint, fontWeight: "600" },
  kValue: { fontSize: 12.5, color: colors.textMid, fontWeight: "700" },
  bigValue: { fontSize: 17, color: colors.text, fontWeight: "800" },
  sub: { fontSize: 11, color: colors.textFaint, fontWeight: "600", marginTop: 2 },
  field: { gap: 3 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 2 },
  chip: { backgroundColor: "#F1F5F9", borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 },
  chipText: { fontSize: 11, fontWeight: "700", color: colors.textMid },
  mapRow: { gap: 3, borderTopWidth: 1, borderTopColor: "#F1F5F9", paddingTop: 10 },
  mapFrom: { fontSize: 12, fontWeight: "600", color: colors.textSoft },
  mapTo: { fontSize: 12.5, fontWeight: "700", color: colors.text },
  codeBox: { backgroundColor: "#F8FAFC", borderWidth: 1, borderColor: "#EEF2F6", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10 },
  mono: { fontSize: 11.5, color: colors.textMid, fontFamily: "monospace" }
});
