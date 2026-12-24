"use client";

import React, { useState, useEffect, useRef, Suspense } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { Device } from "@capacitor/device";
import { useApp, SystemType, CRM_ONLY_MODE, mapApiNotificationToFrontend } from "@/context/AppContext";
import { canViewOnlyOpen, isHr, isMarketing, isViewOnly } from "@/lib/viewOnlyAccess";
import { notificationHref } from "@/lib/reportDetail";
import { hasSalesTrackerAccess } from "@/lib/salesTracker";
import { HRMS_PAGE, hrmsSignOutUrl, hrmsUrlFor } from "@/lib/hrms";
import { apiGetNotification, apiLogout, apiRegisterDevice, apiRemoveDevice } from "@/lib/apiClient";
import NotificationBell from "@/components/dashboard/NotificationBell";
import NotificationPopup from "@/components/dashboard/NotificationPopup";
import LoginAnimationOverlay from "@/components/LoginAnimationOverlay";
import PullToRefresh from "@/components/PullToRefresh";
import StickyHorizontalScrollbar from "@/components/ui/StickyHorizontalScrollbar";
import TruncatedTextTooltips from "@/components/ui/TruncatedTextTooltips";
import PendingFeedbackPopup from "@/components/crm/PendingFeedbackPopup";
import {
  LayoutDashboard,
  LayoutGrid,
  Target,
  Users,
  Clock,
  Settings,
  Wifi,
  WifiOff,
  RefreshCw,
  LogOut,
  ChevronDown,
  User as UserIcon,
  Shield,
  X,
  Building,
  FileText,
  BarChart,
  Megaphone,
  Phone,
  HelpCircle,
  Video,
  Calendar,
  PanelLeftClose,
  PanelLeftOpen,
  Radio,
  IndianRupee,
  House,
  CalendarClock,
  CalendarDays,
  CalendarCheck2
} from "lucide-react";

// Organization + Help & Support / CRM Tutorials are hidden
// from the sidebar (desktop and mobile) for now — flip to true to bring them back.
const SHOW_SIDEBAR_EXTRA_LINKS = false;
// Desktop sidebar open/closed, remembered in this browser.
const SIDEBAR_COLLAPSED_KEY = "taskezy.sidebarCollapsed";

// Shown in the sidebar footer on every login. Sourced from frontend/VERSION
// and frontend/RELEASE_DATE (via NEXT_PUBLIC_APP_VERSION/
// NEXT_PUBLIC_APP_RELEASE_DATE, written into .env.local at build time by
// scripts/write-version-env.js — see package.json's pre-build scripts and
// scripts/bump-and-build.sh) so this always reflects whatever was actually
// last bumped, never a hand-edited string that can go stale.
const APP_VERSION = `v${process.env.NEXT_PUBLIC_APP_VERSION || "0.00"} | Released on: ${process.env.NEXT_PUBLIC_APP_RELEASE_DATE || "—"}`;

function initialsFor(name?: string): string {
  if (!name) return "U";
  const parts = name.trim().split(" ").filter(Boolean);
  return ((parts[0]?.[0] || "") + (parts[1]?.[0] || "")).toUpperCase() || "U";
}

// Finance icon from the design: a page with lines and a rolled corner.
function FinanceDocIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M17 15V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14" />
      <path d="M17 15h2a2 2 0 0 1 2 2v2a2 2 0 0 1-4 0v-4Z" />
      <path d="M7 8h3M7 11.5h6M10 15h3" />
    </svg>
  );
}

// One navy for every menu icon, so the column reads as one set.
const NAV_ICON_NAVY = "#1E2A5A";

// Menu icons cut from the design (public/nav-icons). Drawn as a mask so the
// same picture shows in its own colour, or white on the active row.
type NavIcon = React.FC<{ className?: string; style?: React.CSSProperties }> & { defaultColor?: string };
function navImageIcon(src: string, defaultColor: string): NavIcon {
  const Icon: NavIcon = ({ className = "", style }) => (
    <span
      aria-hidden="true"
      className={`inline-block shrink-0 bg-current ${className}`}
      style={{ WebkitMaskImage: `url(${src})`, maskImage: `url(${src})`, WebkitMaskSize: "contain", maskSize: "contain", WebkitMaskRepeat: "no-repeat", maskRepeat: "no-repeat", WebkitMaskPosition: "center", maskPosition: "center", ...style }}
    />
  );
  Icon.defaultColor = defaultColor;
  return Icon;
}
const DashboardNavIcon = navImageIcon("/nav-icons/dashboard.png", NAV_ICON_NAVY);
const PropertiesNavIcon = navImageIcon("/nav-icons/properties.png", NAV_ICON_NAVY);
const LeadsNavIcon = navImageIcon("/nav-icons/leads.png", NAV_ICON_NAVY);
const CampaignsNavIcon = navImageIcon("/nav-icons/campaigns.png", NAV_ICON_NAVY);
const DataCallingNavIcon = navImageIcon("/nav-icons/data-calling.png", NAV_ICON_NAVY);
// Same icon pack (Icons8), for the pages the design has no icon for.
const CallLogNavIcon = navImageIcon("/nav-icons/call-log.png", NAV_ICON_NAVY);
const CalendarNavIcon = navImageIcon("/nav-icons/calendar.png", NAV_ICON_NAVY);
const SettingsNavIcon = navImageIcon("/nav-icons/settings.png", NAV_ICON_NAVY);
const ReportsNavIcon = navImageIcon("/nav-icons/reports.png", NAV_ICON_NAVY);
// Colour of a menu icon when its row isn't active.
const navIconColor = (icon: unknown) => (icon as { defaultColor?: string }).defaultColor ?? "#334155";
const NAV_ACTIVE = "bg-[#0B0447] text-white";
// The narrow icon strip uses plain line icons (same shapes as the design's
// pictures) so the column stays light and even next to the other line icons.
const STRIP_LINE_ICONS: Record<string, React.ElementType> = {
  Dashboard: House,
  Properties: CalendarClock,
  Leads: CalendarDays,
  Campaigns: CalendarCheck2,
  "Data Calling": Users,
  "Call Log": Clock,
  Calendar: Calendar,
  Settings: Settings,
  Reports: BarChart
};

// Sidebar open / fold icon: three thin rounded lines.
function HamburgerIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" className={className} aria-hidden="true">
      <path d="M2 5.5h20M2 12.5h20M2 19.5h20" />
    </svg>
  );
}

// CRM icon from the design: three squares and a plus at the top right.
function CrmGridIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
      <path d="M17.5 3v7M14 6.5h7" />
    </svg>
  );
}

// HRMS / Finance while CRM_ONLY_MODE hides them: shown to admins as a greyed,
// non-clickable row with a "Soon" tag (matches the home page's Coming Soon
// cards) instead of disappearing from the sidebar.
function ComingSoonNavRow({ label, icon: Icon, collapsed = false }: { label: string; icon: React.ElementType; collapsed?: boolean }) {
  return (
    <div
      aria-disabled="true"
      title={`${label} (coming soon)`}
      className={`w-full flex items-center text-[13px] font-extrabold text-slate-900 rounded-lg cursor-not-allowed select-none opacity-35 ${
        collapsed ? "justify-center py-2.5" : "justify-between px-[7px] py-[7px]"
      }`}
    >
      <span className={`flex items-center ${collapsed ? "" : "gap-2.5"}`}>
        <Icon className="h-[22px] w-[22px] text-[#2E3A5C]" />
        {!collapsed && label}
      </span>
      {!collapsed && <ChevronDown className="h-3.5 w-3.5 text-slate-900" strokeWidth={2.5} />}
    </div>
  );
}

// HRMS for the accounts in NEXT_PUBLIC_HRMS_EMAILS (lib/hrms.ts): opens
// Taskezy's /hrms page, which shows Dastak inside this layout, styled like the
// other module rows.
function HrmsLinkRow({ icon: Icon, collapsed = false, active = false }: { icon: React.ElementType; collapsed?: boolean; active?: boolean }) {
  return (
    <Link
      href={HRMS_PAGE}
      title="HRMS"
      aria-current={active ? "page" : undefined}
      className={`w-full flex items-center text-[13px] font-extrabold text-slate-900 rounded-lg hover:bg-slate-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0B1E6E]/30 ${
        active ? "bg-slate-100" : ""
      } ${collapsed ? "justify-center py-2.5" : "px-[7px] py-[7px]"}`}
    >
      <span className={`flex items-center ${collapsed ? "" : "gap-2.5"}`}>
        <Icon className="h-[22px] w-[22px] text-[#2E3A5C]" />
        {!collapsed && "HRMS"}
      </span>
    </Link>
  );
}

function checkUserAccess(user: { role: string; email?: string; department?: string; role_type?: string } | null, path: string): boolean {
  if (!user) return false;

  // Finance is only the Sales Tracker, open to its named accounts and HR
  // (lib/salesTracker.ts), and not hidden by CRM_ONLY_MODE.
  if (path.startsWith("/dashboard/finance")) {
    return hasSalesTrackerAccess(user);
  }

  // HRMS (Dastak) is open to everyone on the HRMS list, whatever their
  // department: HR and Marketing agents are view-only for the CRM, but that
  // rule shouldn't hide HRMS from them. Dastak decides what each person sees.
  if (path.split("?")[0].replace(/\/+$/, "") === HRMS_PAGE) {
    return hrmsUrlFor(user.email) !== null;
  }

  // This test round is CRM-only — see CRM_ONLY_MODE in AppContext.tsx.
  // Overrides even Admin, so the module disappears from nav and renders
  // Access Denied on a direct URL hit, for everyone, until flipped back.
  if (
    CRM_ONLY_MODE &&
    (path.startsWith("/dashboard/hrms") ||
      path.startsWith("/hrms/dashboard"))
  ) {
    return false;
  }

  if (user.role === "ADMIN") return true; // GOD ADMIN has absolute monitoring access

  if (isViewOnly(user)) return canViewOnlyOpen(user, path);

  // Campaigns: admin-only within CRM — campaign management isn't something
  // a Sales Member/Manager should reach, whether via the sidebar link
  // (filtered out below) or by navigating to the URL directly.
  if (path.startsWith("/dashboard/crm/campaigns")) {
    return user.role === "ADMIN";
  }

  // Calendar: admins and sales managers, not sales agents.
  if (path.startsWith("/dashboard/crm/calendar")) {
    return user.department === "SALES" && user.role_type === "Manager";
  }

  // CRM: accessible only to SALES department
  if (path.startsWith("/dashboard/crm") || path.startsWith("/crm/dashboard")) {
    return user.department === "SALES";
  }

  // HRMS: accessible to all departments (SALES, TECH, MARKETING, FINANCE)
  if (path.startsWith("/dashboard/hrms") || path.startsWith("/hrms/dashboard")) {
    return !!(user.department && ["SALES", "TECH", "MARKETING", "FINANCE"].includes(user.department));
  }

  // Admin Cockpit: accessible only to ADMIN
  if (path.startsWith("/dashboard/admin")) {
    return user.role === "ADMIN";
  }

  // Team Activity (live presence roster): Admin-only monitoring screen.
  if (path.startsWith("/dashboard/team-activity")) {
    return user.role === "ADMIN";
  }

  // Settings: Manage Users / Connected Apps (OAuth) / roster data — admin-level
  // actions, not something a Manager or Member should be able to open at all.
  if (path.startsWith("/dashboard/settings")) {
    return user.role === "ADMIN";
  }

  return true;
} // Properties, Reports, Organization are open to other departments

// Matches resolveNotificationSoundKind in lib/notificationSound.ts — the
// server picks the same channel id per category/system when it sends a push
// (see Taskezy-Server/src/modules/notifications/push.service.ts).
const PUSH_SOUND_CHANNELS: { id: string; name: string; sound: string; importance: 4; visibility: 1 }[] = [
  { id: "leads", name: "New Leads", sound: "leads.mp3", importance: 4, visibility: 1 },
  { id: "reminder", name: "Reminders", sound: "reminder.mp3", importance: 4, visibility: 1 },
  { id: "activity", name: "Activity Alerts", sound: "activity.mp3", importance: 4, visibility: 1 },
  { id: "hrms", name: "HRMS", sound: "hrms.mp3", importance: 4, visibility: 1 },
  { id: "finance", name: "Finance", sound: "finance.mp3", importance: 4, visibility: 1 }
];

function DashboardLayoutContent({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const activeTabParam = searchParams.get("tab");

  // Android kills this app's whole process under memory pressure far more
  // aggressively than a typical app (confirmed on-device via logcat,
  // 2026-10-10 — the process was killed ~7s after backgrounding for a
  // phone call, alongside a mass kill of dozens of other cached apps). The
  // next foreground is a full cold restart, which reloads the Capacitor
  // server.url from scratch with no memory of which page was open — so
  // the last real route is persisted here on every navigation and
  // restored after a cold restart (see auth/login/page.tsx's redirect)
  // instead of always landing back on /home.
  useEffect(() => {
    try {
      window.localStorage.setItem("lastRoute", activeTabParam ? `${pathname}?tab=${activeTabParam}` : pathname);
    } catch {
      // Private browsing / storage disabled — losing "remember last page" is harmless, just skip it.
    }
  }, [pathname, activeTabParam]);

  const {
    currentUser,
    authLoading,
    activeRole,
    isOnline,
    pendingSyncCount,
    isSyncing,
    switchUserRole,
    setOnlineStatus,
    triggerSync,
    logout,
    activeSystem,
    setActiveSystem,
    showLoginSplash,
    setShowLoginSplash,
    markNotificationRead
  } = useApp();

  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  // Desktop-only sidebar collapse (icon rail) — the mobile drawer/bottom tab
  // bar are separate, `md:hidden`-gated UI and are unaffected by this.
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(true);
  // Remember open/closed across refreshes: read once after mount (so the
  // first render matches the server's), saved only when the user opens or
  // closes it — never from an effect, which could overwrite the saved value.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(SIDEBAR_COLLAPSED_KEY);
      if (saved !== null) setIsSidebarCollapsed(saved === "1");
    } catch { /* storage blocked: keep the default */ }
  }, []);
  const changeSidebarCollapsed = (collapsed: boolean) => {
    setIsSidebarCollapsed(collapsed);
    try { localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? "1" : "0"); } catch { /* ignore */ }
  };
  const pushTokenRef = useRef<string | null>(null);

  // Phones: while the on-screen keyboard is up for a text field (lead
  // search, notes, forms), the fixed bottom tab bar would ride up on top of
  // the keyboard and cover the results — hide it until the keyboard closes.
  // "Keyboard up" = a text field has focus AND the visible viewport shrank
  // well below its normal height (so a focused field after the keyboard was
  // dismissed with Back doesn't keep the bar hidden).
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  useEffect(() => {
    const isTextField = (el: Element | null) =>
      el instanceof HTMLElement &&
      (el.isContentEditable ||
        el.tagName === "TEXTAREA" ||
        (el.tagName === "INPUT" && !["checkbox", "radio", "button", "submit", "reset", "range", "file", "color", "date", "time"].includes((el as HTMLInputElement).type)));
    const vv = window.visualViewport;
    let fullHeight = vv ? vv.height : window.innerHeight;
    const update = () => {
      const focused = isTextField(document.activeElement);
      const height = vv ? vv.height : window.innerHeight;
      if (!focused) fullHeight = Math.max(height, vv ? 0 : fullHeight); // rotation / no keyboard: re-baseline
      setKeyboardOpen(focused && (!vv || height < fullHeight - 120));
    };
    const onFocusChange = () => setTimeout(update, 50);
    document.addEventListener("focusin", onFocusChange);
    document.addEventListener("focusout", onFocusChange);
    vv?.addEventListener("resize", update);
    window.addEventListener("resize", update);
    return () => {
      document.removeEventListener("focusin", onFocusChange);
      document.removeEventListener("focusout", onFocusChange);
      vv?.removeEventListener("resize", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  const [expandedGroups, setExpandedGroups] = useState<Set<SystemType>>(new Set());
  const toggleGroup = (key: SystemType) => {
    setExpandedGroups(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // Which top-level group (HRMS/CRM/FINANCE) the current page belongs to —
  // used below to auto-expand that group. Computed from pathname alone
  // (not from sidebarGroups/checkUserAccess) so it's available before the
  // authLoading/currentUser early returns further down, keeping this hook
  // call order-stable across renders.
  const activeGroupKey: SystemType | null =
    pathname.startsWith("/dashboard/hrms") || pathname.startsWith("/hrms/dashboard") ? "HRMS" :
    pathname.startsWith("/dashboard/crm") || pathname.startsWith("/crm/dashboard") ? "CRM" :
    pathname.startsWith("/dashboard/finance") ? "FINANCE" :
    null;

  // Auto-expand whichever group you navigate into — but only when the
  // active group actually changes, not on every render. Previously
  // `isExpanded` OR'd in "is a page in this group currently active", which
  // meant clicking the group's collapse chevron while on one of its own
  // pages had no effect: the group re-expanded itself immediately because
  // that OR condition stayed true regardless of expandedGroups. Now
  // expandedGroups is the only thing isExpanded reads (see below), so an
  // explicit collapse actually sticks.
  useEffect(() => {
    if (!activeGroupKey) return;
    setExpandedGroups(prev => (prev.has(activeGroupKey) ? prev : new Set(prev).add(activeGroupKey)));
  }, [activeGroupKey]);

  // Modals simulation state
  const [activeModal, setActiveModal] = useState<string | null>(null);

  // Real auth required now — no more default logged-in user. Redirect to
  // login once the session-restore check (see AppContext) has finished and
  // confirmed there's no valid session, rather than on every render. This
  // effect (and every hook above it) must run unconditionally on every
  // render — the early returns below happen only in the JSX we return, never
  // by skipping hook calls, or React's hooks-order invariant breaks.
  useEffect(() => {
    if (!authLoading && !currentUser) {
      router.push("/auth/login");
    }
  }, [authLoading, currentUser, router]);

  // Still on a temporary password (e.g. pressed Back on the "set a new
  // password" screen): no app pages until it's replaced — sign out and send
  // them back to log in again.
  const mustResetPassword = currentUser?.passwordStatus === "TEMPORARY";
  useEffect(() => {
    if (!mustResetPassword) return;
    logout();
    router.replace("/auth/login");
  }, [mustResetPassword, logout, router]);

  // Registers this phone for push notifications once logged in, so leads,
  // reminders and missed-SLA alerts still arrive while the app is closed or
  // the phone is locked. No-op outside the native app.
  useEffect(() => {
    if (!Capacitor.isNativePlatform() || !currentUser) return;
    const handles: Promise<{ remove: () => Promise<void> }>[] = [];
    handles.push(PushNotifications.addListener("registration", (token) => {
      pushTokenRef.current = token.value;
      // Best-effort — a real device name is a nicety for Settings' per-user
      // device list, not required for push delivery itself, so a failure
      // here still registers the token with no name rather than failing.
      Device.getInfo()
        .then((info) => `${info.manufacturer} ${info.model}`.trim())
        .catch(() => undefined)
        .then((deviceName) => apiRegisterDevice(token.value, "android", deviceName).catch(() => {}));
    }));
    handles.push(PushNotifications.addListener("registrationError", (err) => {
      console.warn("Push registration failed:", err);
    }));
    // Same destination as clicking the notification in the bell: the push
    // only carries the notification's id and link, so the full notification
    // (lead, title, sent time) is loaded by id first. If that fails (deleted,
    // offline), the push's own fields are the fallback.
    handles.push(PushNotifications.addListener("pushNotificationActionPerformed", (action) => {
      const data = action.notification.data ?? {};
      const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
      const fromPush = {
        title: action.notification.title ?? "",
        link: str(data.link),
        timestamp: "",
        system: str(data.system),
        leadId: str(data.leadId)
      };
      const go = (n: Parameters<typeof notificationHref>[0]) => {
        const href = notificationHref(n);
        if (href) router.push(href);
      };
      const notificationId = str(data.notificationId);
      if (!notificationId) return go(fromPush);
      apiGetNotification(notificationId)
        .then(row => {
          markNotificationRead(row.id);
          go(mapApiNotificationToFrontend(row));
        })
        .catch(() => go(fromPush));
    }));
    PushNotifications.checkPermissions().then((perm) => {
      const granted = perm.receive === "granted"
        ? Promise.resolve(true)
        : PushNotifications.requestPermissions().then((r) => r.receive === "granted");
      granted.then((ok) => {
        if (!ok) return;
        // One channel per sound kind, matching the web's notificationSound.ts mapping.
        // Android locks a channel's sound at creation — ponytail: bump the id (e.g.
        // "leads_v2") if a sound file is ever swapped, rather than trying to update it.
        PUSH_SOUND_CHANNELS.forEach((ch) => PushNotifications.createChannel(ch).catch(() => {}));
        PushNotifications.register();
      });
    });
    return () => { handles.forEach((h) => h.then((l) => l.remove())); };
  }, [currentUser?.id, router]);

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-xs font-bold text-slate-500">
        Checking session...
      </div>
    );
  }

  if (!currentUser || mustResetPassword) {
    return null; // redirect above is in flight
  }

  // Sidebar groups — CRM/HRMS/FINANCE are always shown together, each
  // independently expandable, rather than switched between one at a time.
  // Clicking any item inside a group sets activeSystem to that group so
  // everything downstream that already keys off activeSystem (Settings,
  // NotificationBell, the Home dashboard's per-role content) keeps working
  // exactly as before — only how the sidebar presents them changed.
  const crmItems = [
    { name: "Dashboard", href: "/crm/dashboard", activeCheck: (p: string, t?: string | null) => p === "/crm/dashboard" || p.startsWith("/crm/dashboard/"), icon: DashboardNavIcon },
    { name: "Properties", href: "/dashboard/properties", activeCheck: (p: string, t?: string | null) => p === "/dashboard/properties", icon: PropertiesNavIcon },
    { name: "Leads", href: "/dashboard/crm", activeCheck: (p: string, t?: string | null) => p === "/dashboard/crm", icon: LeadsNavIcon },
    { name: "Campaigns", href: "/dashboard/crm/campaigns", activeCheck: (p: string) => p.startsWith("/dashboard/crm/campaigns"), icon: CampaignsNavIcon },
    { name: "Data Calling", href: "/dashboard/crm/data-calling", activeCheck: (p: string) => p.startsWith("/dashboard/crm/data-calling"), icon: DataCallingNavIcon },
    { name: "Call Log", href: "/dashboard/crm/call-log", activeCheck: (p: string) => p.startsWith("/dashboard/crm/call-log"), icon: CallLogNavIcon },
    { name: "Calendar", href: "/dashboard/crm/calendar", activeCheck: (p: string, t?: string | null) => p === "/dashboard/crm/calendar", icon: CalendarNavIcon },
    { name: "Settings", href: "/dashboard/settings", activeCheck: (p: string, t?: string | null) => p === "/dashboard/settings", icon: SettingsNavIcon },
    { name: "Reports", href: "/dashboard/reports", activeCheck: (p: string, t?: string | null) => p === "/dashboard/reports", icon: ReportsNavIcon }
  ];

  const hrmsItems = [
    { name: "Teams", href: "/dashboard/hrms?tab=teams", activeCheck: (p: string, t?: string | null) => p === "/dashboard/hrms" && t === "teams", icon: Users },
    { name: "Attendance", href: "/dashboard/hrms?tab=attendance", activeCheck: (p: string, t?: string | null) => p === "/dashboard/hrms" && t === "attendance", icon: Clock },
    { name: "HR Dashboard", href: "/hrms/dashboard", activeCheck: (p: string, t?: string | null) => p === "/hrms/dashboard", icon: LayoutDashboard },
    { name: "Calendar", href: "/dashboard/hrms?tab=calendar", activeCheck: (p: string, t?: string | null) => p === "/dashboard/hrms" && t === "calendar", icon: Calendar },
    // HRMS Settings/Reports are a distinct, HRMS-flavored view of the shared
    // pages (geofence/half-day rules; all-employee attendance report) — not
    // the same global destination CRM's Settings/Reports items point to.
    { name: "Settings", href: "/dashboard/settings?tab=HRMS", activeCheck: (p: string, t?: string | null) => p === "/dashboard/settings" && t === "HRMS", icon: Settings },
    { name: "Reports", href: "/dashboard/hrms?tab=reports", activeCheck: (p: string, t?: string | null) => p === "/dashboard/hrms" && t === "reports", icon: BarChart }
  ];

  const financeItems = [
    { name: "Sales PNL", href: "/dashboard/finance", activeCheck: (p: string, t?: string | null) => p === "/dashboard/finance", icon: IndianRupee }
  ];

  const sidebarGroups = (
    [
      { key: "HRMS" as SystemType, label: "HRMS", icon: Target, baseHref: "/dashboard/hrms", items: hrmsItems },
      { key: "CRM" as SystemType, label: "CRM", icon: CrmGridIcon, baseHref: "/dashboard/crm", items: crmItems },
      { key: "FINANCE" as SystemType, label: "FINANCE", icon: FinanceDocIcon, baseHref: "/dashboard/finance", items: financeItems }
    ]
  )
    .filter(g => checkUserAccess(currentUser, g.baseHref))
    .map(g => ({ ...g, items: g.items.filter(item => checkUserAccess(currentUser, item.href)) }));

  // Admins still see HRMS / Finance (as "Soon" rows) while CRM-only mode hides them.
  const showComingSoonModules = CRM_ONLY_MODE && currentUser?.role === "ADMIN";
  const hrmsUrl = hrmsUrlFor(currentUser?.email);
  // ...except Finance for the Sales Tracker accounts, who get the real group.
  const showFinanceComingSoon = showComingSoonModules && !sidebarGroups.some(g => g.key === "FINANCE");

  // Static links, always visible below the groups regardless of which is expanded.
  const staticBottomLinks = [
    { name: "Organization", href: "/dashboard/organization", activeCheck: (p: string) => p === "/dashboard/organization", icon: Building },
    { name: "Team Activity", href: "/dashboard/team-activity", activeCheck: (p: string) => p === "/dashboard/team-activity", icon: Radio }
  ].filter(item => checkUserAccess(currentUser, item.href));

  const groupForCurrentPage = sidebarGroups.find(g => g.items.some(i => i.activeCheck(pathname, activeTabParam)));
  const activeGroupForMobile = groupForCurrentPage || sidebarGroups.find(g => g.key === activeSystem) || sidebarGroups[0];
  // Mobile bottom tab bar: whichever system's group is currently active, its
  // first 4 items become fixed tabs (mirrors a native app's tab bar);
  // anything beyond that — plus the other groups/Organization/Help/Logout —
  // lives behind the "More" tab (the same drawer used on desktop-hidden screens).
  // CRM: Leads · Calling · Dashboard · Campaigns · Reports, same as the
  // mobile app (Properties and Calendar stay in the ☰ menu). Campaigns is for
  // Admin and Marketing, so everyone else gets Call Log in that slot.
  // Marketing has no Data Calling, so Properties takes that one; HR has
  // neither Campaigns nor Call Log, so Properties takes that one.
  const mobileNavLayout: Record<string, { left: string[]; right: string[] }> = {
    CRM: {
      left: ["Leads", isMarketing(currentUser) ? "Properties" : "Data Calling"],
      right: currentUser?.role === "ADMIN" || isMarketing(currentUser) ? ["Campaigns", "Reports"] : [isHr(currentUser) ? "Properties" : "Call Log", "Reports"]
    },
    HRMS: { left: ["Teams", "Attendance"], right: ["Calendar", "Reports"] },
    FINANCE: { left: ["Sales PNL"], right: [] }
  };
  const mobileSlots = activeGroupForMobile ? mobileNavLayout[activeGroupForMobile.key] : undefined;
  const findMobileItem = (name: string) => activeGroupForMobile?.items.find(i => i.name === name);
  const mobileLeftItems = (mobileSlots?.left ?? []).map(findMobileItem).filter((i): i is NonNullable<typeof i> => !!i);
  const mobileRightItems = (mobileSlots?.right ?? []).map(findMobileItem).filter((i): i is NonNullable<typeof i> => !!i);
  const mobileDashboardItem = activeGroupForMobile?.items.find(i => i.name.endsWith("Dashboard"));

  // Short names under the bottom-bar icons (a phone tab bar has ~50px per tab).
  const mobileTabLabel = (name: string) => (name === "Data Calling" ? "Calling" : name.endsWith("Dashboard") ? "Dashboard" : name);

  const handleLogout = async () => {
    if (pushTokenRef.current) apiRemoveDevice(pushTokenRef.current).catch(() => {});
    // HRMS users sign out of HRMS too (lib/hrms.ts). Taskezy's own sign-out
    // finishes first, so leaving the page can't cut it off. Not in the phone
    // app, which never opens HRMS in its own window.
    const hrmsSignOut = Capacitor.isNativePlatform() ? null : hrmsSignOutUrl(currentUser?.email);
    if (hrmsSignOut) {
      await apiLogout().catch(() => {});
      logout();
      window.location.assign(hrmsSignOut);
      return;
    }
    logout();
    router.push("/auth/login");
  };

  const getActiveTabName = () => {
    if (pathname === "/home") return "Home";
    // The Leads/Leads Analytics toggle on /dashboard/crm is internal
    // component state, not a route — LeadDashboard.tsx mirrors it into
    // ?tab=analytics so this header can reflect it.
    if (pathname === "/dashboard/crm" && activeTabParam === "analytics") return "Leads Analytics";
    // Same pattern for the Campaigns page's Campaigns/Campaigns Analytics
    // toggle.
    if (pathname === "/dashboard/crm/campaigns" && activeTabParam === "analytics") return "Campaigns Analytics";
    for (const group of sidebarGroups) {
      for (const item of group.items) {
        if (item.activeCheck(pathname, activeTabParam)) return item.name;
      }
    }
    for (const item of staticBottomLinks) {
      if (item.activeCheck(pathname)) return item.name;
    }
    return "Dashboard";
  };

  const hasPageAccess = checkUserAccess(currentUser, pathname);

  return (
    // h-screen, not min-h-screen: this must be PINNED to the viewport, not
    // just "at least" it — <main> below is meant to be the one true
    // scrollable region (it has overflow-y-auto), but that only ever
    // activates if something above it actually caps the layout at viewport
    // height. With min-h-screen, this div (and everything in it) just grows
    // taller than the viewport to fit all content instead, <main> never
    // becomes shorter than its own content, and the page's real scroll
    // silently falls through to the window/document — which is NOT what
    // PullToRefresh.tsx or any of the scroll-spy table components assume
    // (they all read <main>'s own scrollTop). Root cause of "scrolling does
    // nothing" app-wide, confirmed live on-device via adb (swipe gestures
    // produced zero movement even with PullToRefresh's own pointer handling
    // fully disabled as a diagnostic).
    <div className="h-screen flex bg-slate-50 text-slate-800">
      {/* Desktop Sidebar — collapses to an icon rail; mobile uses a separate drawer/bottom-tab pattern below, entirely unaffected by this. */}
      <aside
        className={`hidden md:flex md:flex-col md:fixed md:inset-y-0 border-r border-slate-200 bg-white z-20 transition-all duration-200 ${
          isSidebarCollapsed ? "md:w-[86px]" : "md:w-[216px]"
        }`}
      >
        {isSidebarCollapsed ? (
        /* Icon rail (design): Y logo + menu on top, then HRMS / CRM / Finance
           with a chevron each. Opening a section lists its pages as icons. */
        <div className="flex flex-col flex-grow pt-[22px] pb-4 overflow-y-auto overflow-x-hidden">
          <div className="flex items-center justify-center gap-2.5 h-8 mb-9 flex-shrink-0">
            <Link href="/home" title="Home" className="shrink-0">
              <img src="/taskezy-mark.png" alt="TASKEZY" className="h-[25px] w-auto" />
            </Link>
            <button
              type="button"
              onClick={() => changeSidebarCollapsed(false)}
              className="text-slate-900 hover:text-[#0B1E6E] transition-colors"
              title="Expand sidebar"
              aria-label="Expand sidebar"
            >
              <HamburgerIcon className="h-[18px] w-[18px]" />
            </button>
          </div>

          <nav className="flex flex-col items-center gap-1">
            {[
              { key: "HRMS" as SystemType, label: "HRMS", icon: Target as React.ElementType, soon: !hrmsUrl && showComingSoonModules && !sidebarGroups.some(g => g.key === "HRMS") },
              { key: "CRM" as SystemType, label: "CRM", icon: CrmGridIcon as React.ElementType, soon: false },
              { key: "FINANCE" as SystemType, label: "Finance", icon: FinanceDocIcon as React.ElementType, soon: showFinanceComingSoon }
            ].map(entry => {
              if (entry.key === "HRMS" && hrmsUrl) {
                const Icon = entry.icon;
                return (
                  <Link key={entry.key} href={HRMS_PAGE} title="HRMS" aria-label="HRMS" className={`flex items-center rounded-lg px-1 py-[7px] transition-colors hover:bg-slate-50 ${pathname === HRMS_PAGE ? "bg-slate-100" : ""}`}>
                    <Icon className="h-[22px] w-[22px] text-[#2E3A5C]" />
                  </Link>
                );
              }
              const group = sidebarGroups.find(g => g.key === entry.key);
              if (!group && !entry.soon) return null;
              const isOpen = !!group && expandedGroups.has(entry.key);
              const Icon = entry.icon;
              return (
                <div key={entry.key} className="flex flex-col items-center gap-1">
                  <button
                    type="button"
                    onClick={() => { if (group) toggleGroup(entry.key); }}
                    title={entry.soon ? `${entry.label} (coming soon)` : entry.label}
                    aria-expanded={group ? isOpen : undefined}
                    aria-disabled={entry.soon || undefined}
                    className={`flex items-center gap-1 rounded-lg px-1 py-[7px] transition-colors ${entry.soon ? "cursor-not-allowed opacity-35" : "hover:bg-slate-50"}`}
                  >
                    <Icon className="h-[22px] w-[22px] text-[#2E3A5C]" />
                    <ChevronDown className={`h-3 w-3 text-slate-900 transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`} strokeWidth={2.5} />
                  </button>
                  {isOpen && group && (
                    <div className="flex flex-col items-center gap-1 animate-fade-in">
                      {group.items.map(item => {
                        const isActive = item.activeCheck(pathname, activeTabParam);
                        return (
                          <Link
                            key={item.name}
                            href={item.href}
                            title={item.name}
                            aria-label={item.name}
                            onClick={() => setActiveSystem(group.key)}
                            className={`flex items-center justify-center h-8 w-8 rounded-[6.5px] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0B1E6E]/30 ${
                              isActive ? NAV_ACTIVE : "hover:bg-slate-50"
                            }`}
                          >
                            {(() => {
                              const StripIcon = STRIP_LINE_ICONS[item.name] ?? item.icon;
                              return <StripIcon className={`h-[18px] w-[18px] ${isActive ? "" : "text-slate-600"}`} strokeWidth={1.75} />;
                            })()}
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        </div>
        ) : (<>
        <div className="flex flex-col flex-grow pt-[22px] pb-4 overflow-y-auto overflow-x-hidden">
          {/* Logo + collapse toggle */}
          <div className="flex items-center justify-between flex-shrink-0 h-8 mb-9 pl-[22px] pr-[18px]">
            <Link href="/home" className="flex items-center min-w-0">
              <img src="/taskezy-logo-clean.png" alt="TASKEZY Logo" className="h-8 w-auto max-w-[135px] object-contain" />
            </Link>
            <button
              type="button"
              onClick={() => changeSidebarCollapsed(true)}
              // Lined up with the TASKEZY letters, which sit low in the logo image (the arrow takes the top).
              className="text-slate-900 hover:text-[#0B1E6E] transition-colors shrink-0 translate-y-[6px]"
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
            >
              <HamburgerIcon className="h-[18px] w-[18px]" />
            </button>
          </div>

          {/* Navigation Groups — HRMS/CRM/FINANCE always visible, each independently expandable */}
          <nav className="flex-1 space-y-1 px-3.5">
            {hrmsUrl
              ? <HrmsLinkRow icon={Target} collapsed={isSidebarCollapsed} active={pathname === HRMS_PAGE} />
              : showComingSoonModules && <ComingSoonNavRow label="HRMS" icon={Target} collapsed={isSidebarCollapsed} />}
            {sidebarGroups.map((group) => {
              const isExpanded = !isSidebarCollapsed && expandedGroups.has(group.key);
              return (
                <div key={group.key}>
                  <button
                    onClick={() => {
                      if (isSidebarCollapsed) {
                        changeSidebarCollapsed(false);
                        setExpandedGroups(prev => new Set(prev).add(group.key));
                      } else {
                        toggleGroup(group.key);
                      }
                    }}
                    title={group.label}
                    className={`w-full flex items-center text-[13px] font-extrabold text-slate-900 rounded-lg hover:bg-slate-50 transition-colors ${
                      isSidebarCollapsed ? "justify-center py-2.5" : "justify-between px-[7px] py-[7px]"
                    } focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0B1E6E]/30`}
                  >
                    <span className={`flex items-center ${isSidebarCollapsed ? "" : "gap-2"}`}>
                      <group.icon className="h-[22px] w-[22px] text-[#2E3A5C]" />
                      {!isSidebarCollapsed && group.label}
                    </span>
                    {!isSidebarCollapsed && (
                      <ChevronDown className={`h-3.5 w-3.5 text-slate-900 transition-transform duration-200 ${isExpanded ? "rotate-180" : ""}`} strokeWidth={2.5} />
                    )}
                  </button>

                  {isExpanded && (
                    <div className="mt-1.5 mb-2 ml-[18px] mr-[7px] space-y-1 animate-fade-in">
                      {group.items.map((item) => {
                        const isActive = item.activeCheck(pathname, activeTabParam);
                        return (
                          <Link
                            key={item.name}
                            href={item.href}
                            onClick={() => setActiveSystem(group.key)}
                            className={`flex items-center gap-3 px-3 h-[35px] text-[12.5px] font-normal leading-none rounded-[6.5px] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0B1E6E]/30 ${
                              isActive ? NAV_ACTIVE : "text-slate-900 hover:bg-slate-50"
                            }`}
                          >
                            <item.icon className="h-[18px] w-[18px]" style={isActive ? undefined : { color: navIconColor(item.icon) }} />
                            {item.name}
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}

            {showFinanceComingSoon && <ComingSoonNavRow label="FINANCE" icon={FinanceDocIcon} collapsed={isSidebarCollapsed} />}


            {/* Static links — Organization, then Help/Tutorials/Contact — always visible regardless of which group is expanded */}
            {SHOW_SIDEBAR_EXTRA_LINKS && (<>
            <div className="pt-3 mt-3 border-t border-slate-100 space-y-1">
              {staticBottomLinks.map((item) => {
                const isActive = item.activeCheck(pathname);
                return (
                  <Link
                    key={item.name}
                    href={item.href}
                    title={item.name}
                    className={`flex items-center text-xs font-bold rounded-lg transition-all duration-200 ${
                      isSidebarCollapsed ? "justify-center py-2" : "px-4 py-2"
                    } ${isActive ? "bg-[#0B1E6E] text-white shadow-sm" : "text-slate-500 hover:bg-slate-50 hover:text-slate-900"}`}
                  >
                    <item.icon className={`h-4 w-4 ${isSidebarCollapsed ? "" : "mr-2.5"} ${isActive ? "text-white" : "text-slate-400"}`} />
                    {!isSidebarCollapsed && item.name}
                  </Link>
                );
              })}
            </div>

            <div className="pt-3 mt-3 border-t border-slate-100 space-y-1 text-[11px] font-bold text-slate-450">
              <button
                onClick={() => setActiveModal("help")}
                title="Help & Support"
                className={`w-full flex items-center hover:text-slate-800 transition-colors ${isSidebarCollapsed ? "justify-center py-2" : "px-4 py-1.5"}`}
              >
                <HelpCircle className={`h-3.5 w-3.5 ${isSidebarCollapsed ? "" : "mr-2"}`} /> {!isSidebarCollapsed && "Help & Support"}
              </button>
              <button
                onClick={() => setActiveModal("tutorials")}
                title="CRM Tutorials"
                className={`w-full flex items-center hover:text-slate-800 transition-colors ${isSidebarCollapsed ? "justify-center py-2" : "px-4 py-1.5"}`}
              >
                <Video className={`h-3.5 w-3.5 ${isSidebarCollapsed ? "" : "mr-2"}`} /> {!isSidebarCollapsed && "CRM Tutorials"}
              </button>
            </div>
            </>)}
          </nav>
        </div>

        </>)}
      </aside>

      {/* Main content wrapper */}
      {/* h-screen, not min-h-screen — same reasoning as the outer wrapper above. */}
      <div className={`flex flex-col flex-1 w-full h-screen transition-all duration-200 ${isSidebarCollapsed ? "md:pl-[86px]" : "md:pl-[216px]"}`}>
        {/* Top Header Bar */}
        <header
          className="app-header sticky top-0 z-10 flex-shrink-0 h-14 md:h-16 border-b border-slate-200 bg-white/70 backdrop-blur-md flex items-center justify-between px-3 sm:px-6 lg:px-8 gap-2"
          style={{ paddingTop: "env(safe-area-inset-top)" }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
              aria-label={isMobileMenuOpen ? "Close menu" : "Open menu"}
              aria-expanded={isMobileMenuOpen}
              className="md:hidden relative h-10 w-10 -ml-2 shrink-0 flex items-center justify-center rounded-lg hover:bg-slate-100 active:bg-slate-200 transition-colors"
            >
              <span className={`absolute h-0.5 w-5 rounded-full bg-slate-700 transition-all duration-300 ease-out ${isMobileMenuOpen ? "translate-y-0 rotate-45" : "-translate-y-1.5"}`} />
              <span className={`absolute h-0.5 w-5 rounded-full bg-slate-700 transition-all duration-300 ease-out ${isMobileMenuOpen ? "opacity-0 scale-x-0" : "opacity-100"}`} />
              <span className={`absolute h-0.5 w-5 rounded-full bg-slate-700 transition-all duration-300 ease-out ${isMobileMenuOpen ? "translate-y-0 -rotate-45" : "translate-y-1.5"}`} />
            </button>
            <h1 className="text-sm font-bold text-black truncate">{getActiveTabName()}</h1>
          </div>

          <div className="flex items-center gap-3 sm:gap-4 shrink-0">
            <NotificationBell />

            {/* User menu — avatar + name dropdown, replaces the old separate profile footer/badge; Logout lives here now. */}
            <div className="relative">
              <button
                onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
                className="flex items-center justify-center sm:justify-start gap-1.5 min-h-10 min-w-10 sm:min-h-0 sm:min-w-0"
              >
                <span className="h-8 w-8 rounded-full bg-[#0B1E6E] text-white text-xs font-bold flex items-center justify-center shrink-0">
                  {initialsFor(currentUser?.name)}
                </span>
                <ChevronDown className={`h-3.5 w-3.5 text-slate-400 transition-transform duration-200 hidden sm:block ${isUserMenuOpen ? "rotate-180" : ""}`} />
              </button>

              {isUserMenuOpen && (
                <>
                  {/* Portaled to <body>: the header's backdrop-blur makes it the containing block for fixed children, which would confine this to the 56px header. z-[9] keeps it above page content but below the header (z-10), so the menu inside the header stays clickable. */}
                  {typeof document !== "undefined" && createPortal(
                    <div className="fixed inset-0 z-[9]" onClick={() => setIsUserMenuOpen(false)} />,
                    document.body
                  )}
                  <div className="absolute right-0 mt-2 w-56 bg-white border border-slate-200 rounded-xl shadow-xl z-40 overflow-hidden animate-fade-in">
                    <div className="px-4 py-3 border-b border-slate-100">
                      <p className="text-xs font-bold text-slate-800 truncate">{currentUser?.name}</p>
                      <p className="text-[10px] text-slate-500 truncate">{currentUser?.email}</p>
                    </div>
                    <button
                      onClick={() => {
                        setIsUserMenuOpen(false);
                        handleLogout();
                      }}
                      className="w-full flex items-center gap-2 px-4 py-2.5 text-xs font-bold text-red-600 hover:bg-red-50 transition-colors"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Logout
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        {/* Mobile Sidebar drawer */}
        <>
            <div
              aria-hidden={!isMobileMenuOpen}
              className={`fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-30 md:hidden transition-[opacity,visibility] duration-300 ${isMobileMenuOpen ? "opacity-100 visible" : "opacity-0 invisible"}`}
              onClick={() => setIsMobileMenuOpen(false)}
            />
            <div
              aria-hidden={!isMobileMenuOpen}
              className={`fixed inset-y-0 left-0 w-[82vw] max-w-72 bg-white border-r border-slate-200 p-5 flex flex-col z-40 md:hidden overflow-y-auto transition-[transform,opacity,visibility] duration-300 ease-out ${isMobileMenuOpen ? "translate-x-0 opacity-100 visible" : "-translate-x-full opacity-0 invisible"}`}
            >
              <div className="flex items-center justify-between mb-4 border-b border-slate-100 pb-4">
                <Link href="/home" className="flex items-center">
                  <img
                    src="/taskezy-logo-clean.png"
                    alt="TASKEZY Logo"
                    className="h-8 w-auto max-w-[140px] object-contain"
                  />
                </Link>
                <button
                  onClick={() => setIsMobileMenuOpen(false)}
                  className="inline-flex items-center justify-center min-h-10 min-w-10 sm:min-h-0 sm:min-w-0 p-1 rounded-lg text-slate-500 hover:text-slate-800"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Connected user + edge sync controls — desktop shows these in the
                  header/sidebar footer; on mobile both live here instead. */}
              <div className="mb-4 p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2.5">
                <div className="flex items-center gap-2.5">
                  <div className="h-8 w-8 rounded-full bg-white border border-slate-200 flex items-center justify-center text-slate-500 shrink-0">
                    <UserIcon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-800 truncate">{currentUser?.name}</p>
                    <p className="text-[10px] text-slate-500 truncate">{currentUser?.email}</p>
                  </div>
                </div>
                <div className="flex items-center justify-between text-[10px] pt-2 border-t border-slate-200">
                  <button
                    onClick={() => setOnlineStatus(!isOnline)}
                    className={`flex items-center gap-1.5 font-bold min-h-10 -my-3 px-2 -mx-2 ${isOnline ? "text-emerald-600" : "text-amber-600"}`}
                  >
                    {isOnline ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5 animate-pulse" />}
                    {isOnline ? "Online" : "Offline"}
                  </button>
                  {pendingSyncCount > 0 && (
                    <button
                      onClick={triggerSync}
                      disabled={isSyncing || !isOnline}
                      className={`flex items-center gap-1 text-brand-600 font-semibold min-h-10 -my-3 px-2 -mx-2 disabled:opacity-40 ${isSyncing ? "animate-spin" : ""}`}
                    >
                      <RefreshCw className="h-3 w-3" />
                      Sync ({pendingSyncCount})
                    </button>
                  )}
                </div>
              </div>

              <nav className="space-y-1 flex-1 overflow-y-auto">
                {hrmsUrl
                  ? <HrmsLinkRow icon={Target} active={pathname === HRMS_PAGE} />
                  : showComingSoonModules && <ComingSoonNavRow label="HRMS" icon={Target} />}
                {sidebarGroups.map((group) => {
                  const isExpanded = expandedGroups.has(group.key);
                  return (
                    <div key={group.key}>
                      <button
                        onClick={() => toggleGroup(group.key)}
                        className="w-full flex items-center justify-between px-4 py-2.5 text-xs font-extrabold text-slate-800 rounded-lg hover:bg-slate-50 transition-colors"
                      >
                        <span className="flex items-center gap-2.5">
                          <group.icon className="h-4.5 w-4.5 text-brand-700" />
                          {group.label}
                        </span>
                        <ChevronDown className={`h-3.5 w-3.5 text-slate-400 transition-transform duration-200 ${isExpanded ? "rotate-180" : ""}`} />
                      </button>
                      {isExpanded && (
                        <div className="mt-1 ml-4 pl-3.5 border-l border-slate-150 space-y-0.5">
                          {group.items.map((item) => {
                            const isActive = item.activeCheck(pathname, activeTabParam);
                            return (
                              <Link
                                key={item.name}
                                href={item.href}
                                className={`flex items-center gap-3 min-h-10 px-3 text-[13px] font-normal rounded-[6.5px] ${
                                  isActive ? NAV_ACTIVE : "text-slate-900 hover:bg-slate-50"
                                }`}
                                onClick={() => {
                                  setActiveSystem(group.key);
                                  setIsMobileMenuOpen(false);
                                }}
                              >
                                <item.icon className="h-[18px] w-[18px]" style={isActive ? undefined : { color: navIconColor(item.icon) }} />
                                {item.name}
                              </Link>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}

                {showFinanceComingSoon && <ComingSoonNavRow label="FINANCE" icon={FileText} />}

                {/* Settings — right after FINANCE, same as the desktop sidebar
                    (no page yet, Admin-only, see the desktop copy's comment) */}
                {currentUser?.role === "ADMIN" && (
                  <button
                    type="button"
                    title="Settings (coming soon)"
                    className="w-full flex items-center px-4 py-2.5 text-xs font-extrabold text-slate-800 rounded-lg hover:bg-slate-50 transition-colors"
                  >
                    <span className="flex items-center gap-2.5">
                      <Settings className="h-4.5 w-4.5 text-brand-700" />
                      SETTINGS
                    </span>
                  </button>
                )}

                {/* Organization — present on the desktop sidebar but previously
                    missing here, leaving mobile with no way to reach it at all. */}
                {SHOW_SIDEBAR_EXTRA_LINKS && staticBottomLinks.length > 0 && (
                  <div className="space-y-1 pt-2 mt-2 border-t border-slate-100">
                    {staticBottomLinks.map((item) => {
                      const isActive = item.activeCheck(pathname);
                      return (
                        <Link
                          key={item.name}
                          href={item.href}
                          className={`flex items-center min-h-10 sm:min-h-0 px-4 py-1.5 text-xs font-semibold rounded-lg ${
                            isActive ? "bg-[#0B1E6E] text-white shadow-sm" : "text-slate-500 hover:bg-slate-50"
                          }`}
                          onClick={() => setIsMobileMenuOpen(false)}
                        >
                          <item.icon className={`mr-2 h-4 w-4 ${isActive ? "text-white" : "text-slate-400"}`} />
                          {item.name}
                        </Link>
                      );
                    })}
                  </div>
                )}

                {/* Help / Support — same as the desktop sidebar's bottom links, also previously missing on mobile */}
                {SHOW_SIDEBAR_EXTRA_LINKS && (
                <div className="space-y-1 pt-2 border-t border-slate-100 text-[11px] font-bold text-slate-450">
                  <button
                    onClick={() => setActiveModal("help")}
                    className="w-full flex items-center min-h-10 sm:min-h-0 px-4 py-1.5 hover:text-slate-800 transition-colors"
                  >
                    <HelpCircle className="mr-2 h-3.5 w-3.5" /> Help &amp; Support
                  </button>
                  <button
                    onClick={() => setActiveModal("tutorials")}
                    className="w-full flex items-center min-h-10 sm:min-h-0 px-4 py-1.5 hover:text-slate-800 transition-colors"
                  >
                    <Video className="mr-2 h-3.5 w-3.5" /> CRM Tutorials
                  </button>
                </div>
                )}
              </nav>

              {/* Logout — present in the desktop sidebar footer, previously
                  had no mobile equivalent at all. */}
              <div className="flex-shrink-0 border-t border-slate-200 pt-3 mt-3">
                <button
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    handleLogout();
                  }}
                  className="w-full flex items-center gap-2 min-h-10 sm:min-h-0 px-4 py-2 text-xs font-bold text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                >
                  <LogOut className="h-4 w-4" />
                  Sign Out
                </button>
                <div className="mt-3 text-center text-[10px] leading-4 text-slate-400">
                  <p>{new Date().getFullYear()} © Taskezy</p>
                  <p>{APP_VERSION}</p>
                </div>
              </div>
            </div>
        </>

        {/* Banner for each notification that arrives while the app is open */}
        <NotificationPopup />

        {/* Mobile bottom tab bar — the primary navigation surface on phones,
            matching a native app's tab bar. "More" opens the drawer above,
            which holds everything that doesn't fit as a fixed tab. */}
        <nav
          className={`md:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 shadow-[0_-2px_8px_rgba(0,0,0,0.04)] select-none ${keyboardOpen ? "hidden" : ""}`}
          style={{ paddingBottom: "env(safe-area-inset-bottom)", WebkitTouchCallout: "none" }}
        >
          {/* One flat row: every tab the same size, Dashboard in the middle (same as the mobile app). */}
          <div className="flex items-end">
            {[...mobileLeftItems, ...(mobileDashboardItem ? [mobileDashboardItem] : []), ...mobileRightItems].map((item) => {
              const isActive = item.activeCheck(pathname, activeTabParam);
              return (
                <Link
                  key={item.name}
                  href={item.href}
                  aria-label={item.name}
                  title={item.name}
                  className={`flex-1 flex flex-col items-center justify-center gap-0.5 pt-2 pb-1.5 min-w-0 active:opacity-60 ${
                    isActive ? "text-[#0B0447]" : "text-slate-600"
                  }`}
                >
                  <item.icon className="h-5 w-5" style={{ color: isActive ? "#0B0447" : navIconColor(item.icon) }} />
                  <span className={`max-w-full truncate text-[9px] min-[390px]:text-[10px] leading-tight tracking-tight ${isActive ? "font-bold" : "font-semibold"}`}>{mobileTabLabel(item.name)}</span>
                  <span className={`mt-0.5 h-[3px] w-5 rounded-full ${isActive ? "bg-[#0B0447]" : "bg-transparent"}`} />
                </Link>
              );
            })}
          </div>
        </nav>

        {/* Core Container — bottom padding on mobile clears the fixed tab bar */}
        {/* overscroll-y-none, not overscroll-y-contain: `contain` only stops
            scroll-chaining to the parent, it does not suppress this
            element's OWN native overscroll bounce/glow — so pulling down
            past scrollTop 0 could still let that glow win the touch
            sequence (it runs on the compositor thread ahead of JS), leaving
            PullToRefresh.tsx's pointer handlers without enough movement to
            cross REFRESH_THRESHOLD — the pull silently does nothing (or
            works inconsistently) on a real Android device even though the
            code looks correct. `none` suppresses the glow itself. See
            project_crm_role_based_lead_scoping memory (2026-10-10). */}
        {/* min-h-0: a flex child defaults to min-height:auto, which refuses
            to shrink below its own content size even inside an h-screen
            parent — the other half of the fix above. Without this, <main>
            still grows to fit all its content instead of capping at the
            remaining viewport space and letting overflow-y-auto do its job. */}
        {/* Call feedback held after the popup got stuck — no lead work until it's filled */}
        <PendingFeedbackPopup />
        <main className={`flex-1 min-h-0 p-3 sm:p-6 lg:p-8 ${keyboardOpen ? "pb-3" : "pb-24"} md:pb-8 bg-slate-50/50 overflow-y-auto overflow-x-hidden overscroll-y-none`}>
          <PullToRefresh>
            {hasPageAccess ? children : (
              <div className="min-h-[60vh] flex flex-col items-center justify-center p-6 text-center space-y-6 bg-white border border-slate-200 rounded-3xl shadow-sm max-w-2xl mx-auto my-8 animate-fade-in">
                <div className="h-16 w-16 rounded-2xl bg-red-50 border border-red-200 flex items-center justify-center text-red-650 shadow-md">
                  <Shield className="h-8 w-8 animate-pulse" />
                </div>
                <div className="space-y-2 max-w-md">
                  <h3 className="ui-title tracking-tight">Security Access Gated</h3>
                  <p className="ui-desc leading-relaxed">
                    Your profile <span className="text-brand-700 font-bold">({currentUser?.email})</span> in the <span className="font-semibold text-brand-700">{currentUser?.department || "unassigned"}</span> department is unauthorized to access <span className="font-mono bg-slate-100 text-red-650 px-1 py-0.5 rounded font-bold">{pathname}</span>.
                  </p>
                  <p className="text-[10px] text-slate-400 leading-relaxed">
                    The TaskEzy multi-tenant security architecture enforces strict separation between CRM lead pipelines, HRMS telemetry, and Finance ledgers.
                  </p>
                </div>
                <div className="pt-2">
                  <Link
                    href="/home"
                    className="bg-[#0B1E6E] hover:bg-[#081650] text-white font-bold px-4 py-2.5 rounded-lg text-xs transition-all shadow-md"
                  >
                    Return to Home
                  </Link>
                </div>
              </div>
            )}
          </PullToRefresh>
        </main>
        {/* Wide tables: keeps a horizontal scrollbar at the bottom of the window. */}
        <StickyHorizontalScrollbar />
        {/* Table cells cut off with "…": full text on hover. */}
        <TruncatedTextTooltips />
      </div>

      {showLoginSplash && (
        <LoginAnimationOverlay onComplete={() => setShowLoginSplash(false)} />
      )}
    </div>
  );
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-slate-50 text-xs font-bold text-slate-500">Loading control cockpit...</div>}>
      <DashboardLayoutContent>{children}</DashboardLayoutContent>
    </Suspense>
  );
}
