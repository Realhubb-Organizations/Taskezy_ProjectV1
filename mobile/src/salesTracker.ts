// Finance → Sales PNL (Sales Tracker): who can open it, formatting, labels,
// lookups and filters — the app version of the website's
// components/finance/stShared.tsx and lib/salesTracker.ts.
import { useEffect, useState } from "react";
import {
  apiStAddOption, apiStLookups, StBookingStage, StBrokerageStatus, StBrokerageType, StFilters, StLookups, StPaymentStatus
} from "./apiSalesTracker";
import type { YmdRange } from "./components/RangePicker";

// --- Access (website lib/salesTracker.ts; the server enforces the same list) ---

const SALES_TRACKER_EMAILS = [
  "bhavuk@realhubb.in",
  "kushagra@realhubb.in",
  "rakesh@realhubb.in",
  "sanjeev@realhubb.in",
  "srikanth@realhubb.in"
];

export function hasSalesTrackerAccess(email?: string | null): boolean {
  return !!email && SALES_TRACKER_EMAILS.includes(email.trim().toLowerCase());
}

// --- Formatting ---------------------------------------------------------------

export const num = (v: string | number | null | undefined) => Number(v ?? 0) || 0;

const grouped = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });

/** ₹ 1,20,00,000 — Indian grouping, no paise unless there are some. */
export const inr = (v: string | number | null | undefined) => `₹ ${grouped(num(v))}`;

/** 2,00,00,000 — plain Indian grouping, as the list tables show amounts. */
export const amt = (v: string | number | null | undefined) => grouped(num(v));

/** Short form for hints under money fields: ₹1.2 Cr / ₹3 L / ₹45,000. */
export function inrShort(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n >= 1e7) return `₹${+(n / 1e7).toFixed(2)} Cr`;
  if (n >= 1e5) return `₹${+(n / 1e5).toFixed(2)} L`;
  return inr(n);
}

export const pctText = (v: string | number | null | undefined) => `${+num(v).toFixed(4)}%`;

/** Rounds away float noise (0.1 + 0.2) in "what's left" figures. */
export const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;

/** Parses a typed amount/percentage; "" or junk → NaN. */
export const parseNum = (s: string) => (s.trim() === "" ? NaN : Number(s));

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** 18 Nov 2026 — a YYYY-MM-DD date read as a calendar day (no timezone shift). */
export function dateText(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return iso;
  return `${String(d).padStart(2, "0")} ${SHORT_MONTHS[m - 1]} ${y}`;
}

/** 2026-11-17 / 15:51:07 in the viewer's own time (website "Last Updated"). */
export function dateTimeParts(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return { date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, time: `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` };
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
/** 18th Nov 26 */
export function shortDate(isoDate: string) {
  const [y, m, d] = isoDate.slice(0, 10).split("-").map(Number);
  return `${ordinal(d)} ${SHORT_MONTHS[m - 1]} ${String(y).slice(2)}`;
}
/** 18th Nov 26, 11:20:07 */
export function shortDateTime(iso: string) {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${ordinal(d.getDate())} ${SHORT_MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}, ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export const monthText = (ym: string) => {
  const [y, m] = ym.split("-");
  return `${SHORT_MONTHS[Number(m) - 1]} ${y}`;
};

/** This month and the 35 before it, newest first, as { value: "YYYY-MM", label: "Nov 2026" }. */
export const MONTH_OPTIONS = (() => {
  const out: { value: string; label: string }[] = [];
  const d = new Date();
  d.setDate(1);
  for (let i = 0; i < 36; i++) {
    const value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    out.push({ value, label: monthText(value) });
    d.setMonth(d.getMonth() - 1);
  }
  return out;
})();

/** +91-9800142923 for a 10-digit Indian mobile; anything else as stored. */
export const phoneText = (phone: string) => (/^\d{10}$/.test(phone) ? `+91-${phone}` : phone);

// --- Labels and tones -----------------------------------------------------------

const BUILT_IN_TYPE_LABEL: Record<string, string> = { BASIC: "Basic", NRI: "NRI", AOP: "AOP" };
export const typeLabel = (t: StBrokerageType) => BUILT_IN_TYPE_LABEL[t] ?? t;

export const BROKERAGE_STATUS_LABEL: Record<StBrokerageStatus, string> = { PENDING: "Pending", IN_PROGRESS: "In Progress", CLOSED: "Closed" };
export const PAYMENT_STATUS_LABEL: Record<StPaymentStatus, string> = {
  PENDING: "Pending", INVOICE_RAISED: "Invoice Raised", GST_PENDING: "GST Pending", COMPLETED: "Completed", REJECTED: "Rejected"
};
export const STAGE_LABEL: Record<StBookingStage, string> = { PENDING: "Pending", IN_PROGRESS: "In Progress", CLOSED: "Closed", CANCELLED: "Cancelled" };

export type Tone = "orange" | "yellow" | "blue" | "green" | "slate" | "red";
/** Soft pill colours (Tailwind 100 background / 700 text, as on the website). */
export const TONES: Record<Tone, { bg: string; fg: string }> = {
  orange: { bg: "#FFEDD5", fg: "#C2410C" },
  yellow: { bg: "#FEF9C3", fg: "#A16207" },
  blue: { bg: "#DBEAFE", fg: "#2563EB" },
  green: { bg: "#DCFCE7", fg: "#15803D" },
  slate: { bg: "#F1F5F9", fg: "#64748B" },
  red: { bg: "#FEE2E2", fg: "#B91C1C" }
};
export const BROKERAGE_TONE: Record<StBrokerageStatus, Tone> = { PENDING: "orange", IN_PROGRESS: "blue", CLOSED: "green" };
export const PAYMENT_TONE: Record<StPaymentStatus, Tone> = { PENDING: "orange", INVOICE_RAISED: "yellow", GST_PENDING: "orange", COMPLETED: "green", REJECTED: "red" };
export const STAGE_TONE: Record<StBookingStage, Tone> = { PENDING: "orange", IN_PROGRESS: "blue", CLOSED: "green", CANCELLED: "slate" };

// Payment status flow (website PaymentsTab): forward only, one step at a time.
export const PAYMENT_FLOW: StPaymentStatus[] = ["PENDING", "INVOICE_RAISED", "GST_PENDING", "COMPLETED"];
export const PAYMENT_FILTER_STATUSES: StPaymentStatus[] = ["INVOICE_RAISED", "GST_PENDING", "COMPLETED", "PENDING", "REJECTED"];
export function nextStatuses(status: StPaymentStatus): StPaymentStatus[] {
  switch (status) {
    case "PENDING": return ["INVOICE_RAISED", "REJECTED"];
    case "INVOICE_RAISED": return ["GST_PENDING", "COMPLETED", "REJECTED"];
    case "GST_PENDING": return ["COMPLETED", "REJECTED"];
    default: return [];
  }
}

// --- Lookups (properties + CRM users), fetched once ---------------------------

export interface Lookups {
  properties: { value: string; label: string }[];
  users: { value: string; label: string }[];
  propertyTypes: string[];
  brokerageTypes: { value: StBrokerageType; label: string }[];
  /** Saves a typed-in property type / brokerage type so it's in the list from now on. */
  addOption: (kind: "PROPERTY_TYPE" | "BROKERAGE_TYPE", value: string) => Promise<void>;
}

type LookupData = Omit<Lookups, "addOption">;
const EMPTY_LOOKUPS: LookupData = { properties: [], users: [], propertyTypes: [], brokerageTypes: [] };
const toLookupData = (r: StLookups): LookupData => ({
  properties: r.properties.map(p => ({ value: p.id, label: p.name })),
  users: r.users.map(u => ({ value: u.id, label: u.name })),
  propertyTypes: r.propertyTypes,
  brokerageTypes: r.brokerageTypes
});

let lookupsPromise: Promise<LookupData> | null = null;
const lookupListeners = new Set<(l: LookupData) => void>();

async function addLookupOption(kind: "PROPERTY_TYPE" | "BROKERAGE_TYPE", value: string) {
  const next = toLookupData(await apiStAddOption(kind, value));
  lookupsPromise = Promise.resolve(next);
  lookupListeners.forEach(fn => fn(next));
}

/** Signed out: the next person loads their own lookups. */
export function resetSalesTrackerLookups() {
  lookupsPromise = null;
}

export function useLookups(): Lookups {
  const [lookups, setLookups] = useState<LookupData>(EMPTY_LOOKUPS);
  useEffect(() => {
    if (!lookupsPromise) {
      lookupsPromise = apiStLookups().then(toLookupData).catch(err => { lookupsPromise = null; throw err; });
    }
    let active = true;
    lookupListeners.add(setLookups);
    lookupsPromise.then(l => { if (active) setLookups(l); }).catch(err => console.warn("Could not load Sales Tracker lookups:", err));
    return () => { active = false; lookupListeners.delete(setLookups); };
  }, []);
  return { ...lookups, addOption: addLookupOption };
}

// --- Filters ----------------------------------------------------------------------

export interface FilterState {
  search: string;
  propertyId: string[];
  status: string[];
  /** Overview: bookings with a payment in these statuses. */
  paymentStatus: string[];
  dateRange: YmdRange | null;
  month: string;
}

export const EMPTY_FILTERS: FilterState = { search: "", propertyId: [], status: [], paymentStatus: [], dateRange: null, month: "" };

export const toApiFilters = (f: FilterState): StFilters => ({
  search: f.search.trim() || undefined,
  propertyId: f.propertyId,
  status: f.status,
  paymentStatus: f.paymentStatus,
  from: f.dateRange?.start,
  to: f.dateRange?.end,
  month: f.month || undefined
});

/** Search box text, applied 300ms after typing stops. */
export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** A server-paged list that reloads when its key / page / refresh changes. */
export function usePaged<T>(load: (page: number, size: number) => Promise<{ rows: T[]; totalCount: number }>, key: string, refreshSignal: number) {
  const [rows, setRows] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(10);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [lastKey, setLastKey] = useState(key);
  // A new filter goes back to page 1 (reset while rendering, not in an effect).
  if (key !== lastKey) {
    setLastKey(key);
    setPage(1);
    setLoading(true);
  }
  useEffect(() => {
    let active = true;
    load(page, size)
      .then(r => { if (active) { setRows(r.rows); setTotal(r.totalCount); setError(false); } })
      .catch(err => { console.warn("Could not load Sales Tracker list:", err); if (active) { setRows([]); setTotal(0); setError(true); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
    // key stands for everything `load` closes over
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, page, size, refreshSignal, retry]);
  return {
    rows, total, page, setPage, size,
    setSize: (n: number) => { setSize(n); setPage(1); },
    loading, error,
    retry: () => { setLoading(true); setRetry(n => n + 1); }
  };
}

/**
 * Ticked rows (Bookings / Payments → Delete): Select (or a long press) starts
 * ticking; a new page or filter clears the ticks.
 */
export function useRowSelection<T>(rows: T[], idOf: (row: T) => string) {
  const [selecting, setSelecting] = useState(false);
  const [ids, setIds] = useState<Set<string>>(new Set());
  const pageKey = rows.map(idOf).join(",");
  const [lastKey, setLastKey] = useState(pageKey);
  if (pageKey !== lastKey) {
    setLastKey(pageKey);
    setIds(new Set());
  }
  const allSelected = rows.length > 0 && rows.every(r => ids.has(idOf(r)));
  const toggle = (row: T) => setIds(prev => {
    const next = new Set(prev);
    const id = idOf(row);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  return {
    selecting,
    ids,
    count: ids.size,
    start: (row?: T) => { setSelecting(true); if (row) setIds(new Set([idOf(row)])); },
    exit: () => { setSelecting(false); setIds(new Set()); },
    table: {
      active: selecting,
      isSelected: (row: T) => ids.has(idOf(row)),
      onToggle: toggle,
      allSelected,
      onToggleAll: () => setIds(allSelected ? new Set() : new Set(rows.map(idOf)))
    }
  };
}
