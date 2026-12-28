"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Bell, UserPlus, AlarmClock, Briefcase, DollarSign, ChevronDown, Repeat, AlertTriangle, X } from "lucide-react";
import { useApp, getAvailableSystems, mapApiNotificationToFrontend, Notification, NotificationCategory, SystemType } from "@/context/AppContext";
import { hrmsUrlFor } from "@/lib/hrms";
import { apiGetNotificationCounts, apiListNotificationsPage, type NotificationCounts, type NotificationListFilters } from "@/lib/apiClient";
import { CardListSkeleton } from "@/components/ui/Skeletons";
import { notificationHref } from "@/lib/reportDetail";
import { isRealId } from "@/lib/leadStatusMapping";

function timeAgo(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function categoryIcon(category: NotificationCategory) {
  switch (category) {
    case "NEW_LEAD":
      return UserPlus;
    case "REMINDER":
      return AlarmClock;
    case "REASSIGNMENT":
      return Repeat;
    case "MISSED_SLA":
      return AlertTriangle;
    case "REGULARIZATION":
    case "ATTENDANCE":
    case "LEAVE":
      return Briefcase;
    case "INVOICE":
    case "CLAIM":
    case "KYC":
      return DollarSign;
    default:
      return Bell;
  }
}

const sortDesc = (a: Notification, b: Notification) =>
  new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();

interface NotificationGroup {
  key: string;
  label: string;
  emptyText: string;
  items: Notification[];
  count: number;
}

export default function NotificationBell() {
  const { notifications, currentUser, activeSystem, markNotificationRead, clearNotifications, isDataLoading } = useApp();
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [activeGroupKey, setActiveGroupKey] = useState<string>("");

  // Anyone whose account spans more than one system — admins (CRM/HRMS/
  // Finance), and SALES agents/managers (CRM/HRMS) — gets a scope picker
  // here instead of one long row of tabs. A user scoped to a single system
  // (TECH/MARKETING → HRMS only, FINANCE dept → HRMS/Finance) sees no
  // picker and the bell just shows their one system. Finance never appears
  // for someone without Finance access, since getAvailableSystems already
  // excludes it for them.
  //
  // HRMS (Dastak) alerts — leave decided, payslip sent… — come in even while
  // CRM-only mode hides the rest of HRMS, so anyone who can open HRMS gets the
  // HRMS scope too, next to CRM (Dastak ADR 0050).
  const availableScopes = useMemo(() => {
    const scopes = getAvailableSystems(currentUser).filter((s): s is Exclude<SystemType, "ADMIN"> => s !== "ADMIN");
    const opensHrms = !!hrmsUrlFor(currentUser);
    return opensHrms && !scopes.includes("HRMS") ? [...scopes, "HRMS" as const] : scopes;
  }, [currentUser]);
  const showScopePicker = availableScopes.length > 1;
  const [systemScope, setSystemScope] = useState<Exclude<SystemType, "ADMIN">>("CRM");
  const [scopeDropdownOpen, setScopeDropdownOpen] = useState(false);

  // Keep the picker's selection valid as the available scopes change (e.g. on login).
  useEffect(() => {
    if (availableScopes.length && !availableScopes.includes(systemScope)) {
      setSystemScope(availableScopes[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availableScopes]);

  const effectiveScope: SystemType = showScopePicker ? systemScope : (availableScopes[0] || activeSystem);

  // Unread/tab totals come from the server (`notifications` is live-only now).
  const [counts, setCounts] = useState<NotificationCounts | null>(null);
  const refreshCounts = useCallback(() => {
    apiGetNotificationCounts()
      .then(setCounts)
      .catch((err) => console.warn("Could not load notification counts:", err));
  }, []);

  useEffect(() => {
    if (currentUser) refreshCounts();
  }, [currentUser, notifications.length, refreshCounts]);

  useEffect(() => {
    if (isOpen && currentUser) refreshCounts();
  }, [isOpen, currentUser, refreshCounts]);

  // Opening the bell with nothing unread in the chosen scope but something in
  // another (an HRMS alert while CRM is picked) goes to that one, so the badge
  // never points at an empty list.
  useEffect(() => {
    if (!isOpen || !counts || !showScopePicker) return;
    const unreadIn = (s: Exclude<SystemType, "ADMIN">) => counts.unreadBySystem[s as keyof NotificationCounts["unreadBySystem"]] ?? 0;
    if (unreadIn(systemScope) > 0) return;
    const withUnread = availableScopes.find(s => unreadIn(s) > 0);
    if (withUnread) setSystemScope(withUnread);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, counts]);

  const badgeScopes = (showScopePicker ? availableScopes : [effectiveScope]) as (keyof NotificationCounts["unreadBySystem"])[];
  const unreadCount = counts ? badgeScopes.reduce((sum, s) => sum + counts.unreadBySystem[s], 0) : 0;

  const newLeads = useMemo(
    () => notifications.filter(n => n.system === "CRM" && n.category === "NEW_LEAD").sort(sortDesc),
    [notifications]
  );
  const reminders = useMemo(
    () => notifications.filter(n => n.system === "CRM" && n.category === "REMINDER").sort(sortDesc),
    [notifications]
  );
  // Catch-all for every other CRM category (reassignment, KYC, invoice,
  // missed-SLA, general) — without this, anything outside New Leads/Reminders
  // was silently unreachable in the CRM view even though it was delivered.
  const crmActivity = useMemo(
    () => notifications.filter(n => n.system === "CRM" && n.category !== "NEW_LEAD" && n.category !== "REMINDER").sort(sortDesc),
    [notifications]
  );
  const hrmsNotifs = useMemo(
    () => notifications.filter(n => n.system === "HRMS").sort(sortDesc),
    [notifications]
  );
  const financeNotifs = useMemo(
    () => notifications.filter(n => n.system === "FINANCE").sort(sortDesc),
    [notifications]
  );

  // Scoped to effectiveScope (the admin's CRM/HRMS/Finance picker, or the
  // only system a non-admin user has) rather than raw activeSystem — CRM is
  // the only scope with real sub-categories, so it's the only one that gets
  // a second-level tab row; HRMS/Finance are a single flat list each.
  const groups: NotificationGroup[] = useMemo(() => {
    const g = counts?.groups;
    if (effectiveScope === "CRM") {
      return [
        { key: "new-leads", label: "New Leads", emptyText: "No new leads right now.", items: newLeads, count: g?.newLeads ?? 0 },
        { key: "reminders", label: "Reminder Alerts", emptyText: "No reminders scheduled.", items: reminders, count: g?.reminders ?? 0 },
        { key: "activity", label: "Activity Alerts", emptyText: "No other alerts.", items: crmActivity, count: g?.activity ?? 0 }
      ];
    }
    if (effectiveScope === "HRMS") {
      return [{ key: "hrms", label: "HRMS", emptyText: "No HRMS notifications.", items: hrmsNotifs, count: g?.hrms ?? 0 }];
    }
    return [{ key: "finance", label: "Finance", emptyText: "No finance notifications.", items: financeNotifs, count: g?.finance ?? 0 }];
  }, [effectiveScope, counts, newLeads, reminders, crmActivity, hrmsNotifs, financeNotifs]);

  // Keep the selected sub-tab valid whenever the scope (or panel) changes
  useEffect(() => {
    if (!groups.some(g => g.key === activeGroupKey)) {
      setActiveGroupKey(groups[0]?.key || "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveScope, isOpen]);

  const activeGroup = groups.find(g => g.key === activeGroupKey) || groups[0];

  // ---- Server-fetched dropdown list (replaces client-side slicing of the
  // full, bulk-loaded `notifications` array AppContext keeps for other
  // consumers — see AppContext's loadAllRealData and home/page.tsx's own
  // notification-derived counts, which still need that full array and are
  // untouched here) ----
  // Loads 10 at a time as the list is scrolled, scoped to that tab's
  // system/category; restarts at page 1 on a scope/tab switch or reopen.
  const ROWS_PER_PAGE = 10;
  const [page, setPage] = useState(1);
  const [serverRows, setServerRows] = useState<Notification[]>([]);
  const [serverTotalCount, setServerTotalCount] = useState(0);
  const [serverLoading, setServerLoading] = useState(false);
  // Distinct from "0 notifications" — a failed fetch must never look like a
  // genuinely-empty tab. Same pattern as properties page's propertiesLoadError,
  // simplified to a plain text row (no retry button) since this is a small
  // transient panel that naturally refetches the next time it's opened.
  const [notificationsLoadError, setNotificationsLoadError] = useState(false);

  const fetchResetKey = `${effectiveScope}|${activeGroup?.key}|${isOpen}`;
  useEffect(() => {
    // Also clears the previous tab's server rows so they can't flash/leak
    // into the newly selected tab while its own fetch is still in flight.
    setPage(1);
    setServerRows([]);
    setServerTotalCount(0);
  }, [fetchResetKey]);

  // Live items that already existed when page 1 was asked for. The server left
  // them out if they expired or are finished, so they mustn't be added back.
  const [knownAtFetch, setKnownAtFetch] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    if (!isOpen || !activeGroup) return;
    let cancelled = false;
    const liveIds = new Set(activeGroup.items.map(n => n.id).filter(isRealId));
    setServerLoading(true);
    setNotificationsLoadError(false);
    // Mirrors each group's own client-side filter above (system + category),
    // just evaluated server-side — see notifications.routes.ts's
    // listNotificationsQuerySchema for the matching system/category/
    // excludeCategory params.
    const filters: NotificationListFilters =
      activeGroup.key === "new-leads" ? { system: "CRM", category: ["NEW_LEAD"] } :
      activeGroup.key === "reminders" ? { system: "CRM", category: ["REMINDER"] } :
      activeGroup.key === "activity" ? { system: "CRM", excludeCategory: ["NEW_LEAD", "REMINDER"] } :
      activeGroup.key === "hrms" ? { system: "HRMS" } :
      activeGroup.key === "finance" ? { system: "FINANCE" } :
      {};
    apiListNotificationsPage(page, ROWS_PER_PAGE, filters)
      .then((result) => {
        if (cancelled) return;
        const rows = result.rows.map(mapApiNotificationToFrontend);
        if (page === 1) setKnownAtFetch(liveIds);
        setServerRows(prev => {
          if (page === 1) return rows;
          const seen = new Set(prev.map(r => r.id));
          return [...prev, ...rows.filter(r => !seen.has(r.id))];
        });
        setServerTotalCount(result.totalCount);
      })
      .catch((err) => {
        if (cancelled) return;
        console.warn("Could not load the notifications page:", err);
        setNotificationsLoadError(true);
      })
      .finally(() => {
        if (!cancelled) setServerLoading(false);
      });
    return () => { cancelled = true; };
    // fetchResetKey already captures effectiveScope/activeGroup.key/isOpen —
    // this just adds `page` on top of that same key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchResetKey, page]);

  // On page 1, merge in live (SSE-pushed) items for this tab that the server
  // list doesn't have yet; older pages are purely server-fetched history.
  const liveNewItems = useMemo(() => {
    if (page !== 1 || !activeGroup) return [];
    const existingIds = new Set(serverRows.map(r => r.id));
    return activeGroup.items.filter(n => !n.read && !existingIds.has(n.id) && !knownAtFetch.has(n.id));
  }, [activeGroup, serverRows, page, knownAtFetch]);

  const pagedItems = [...liveNewItems, ...serverRows];
  const hasMore = serverRows.length < serverTotalCount;

  const listScrollRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = listScrollRef.current;
    const target = sentinelRef.current;
    if (!isOpen || !hasMore || !root || !target) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !serverLoading) setPage(p => p + 1);
      },
      { root, rootMargin: "120px" }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [isOpen, hasMore, serverLoading, serverRows.length]);

  const handleItemClick = (n: Notification) => {
    if (!n.read && n.system !== "ADMIN") {
      const sys = n.system;
      setCounts(prev => prev && {
        ...prev,
        unreadBySystem: { ...prev.unreadBySystem, [sys]: Math.max(0, prev.unreadBySystem[sys] - 1) }
      });
    }
    markNotificationRead(n.id);
    setServerRows(prev => prev.map(r => (r.id === n.id ? { ...r, read: true } : r)));
    setIsOpen(false);
    const href = notificationHref(n);
    if (href) router.push(href);
  };

  // Clears every notification of the caller's own in the system currently
  // shown (all its tabs). The server only ever deletes the caller's rows.
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState("");
  const closeClearConfirm = () => {
    if (clearing) return;
    setClearConfirmOpen(false);
    setClearError("");
  };
  const confirmClearAll = async () => {
    setClearing(true);
    setClearError("");
    try {
      await clearNotifications(effectiveScope);
      setServerRows([]);
      setServerTotalCount(0);
      refreshCounts();
      setClearConfirmOpen(false);
    } catch (err) {
      console.warn("Could not clear notifications:", err);
      setClearError("Could not clear notifications. Please try again.");
    } finally {
      setClearing(false);
    }
  };

  const renderItem = (n: Notification) => {
    const Icon = categoryIcon(n.category);
    return (
      <button
        key={n.id}
        onClick={() => handleItemClick(n)}
        className={`w-full flex items-start gap-3 px-6 py-3.5 text-left hover:bg-slate-50 transition-colors border-b border-slate-200 last:border-b-0 ${
          !n.read ? "bg-[#F7F8FE]" : ""
        }`}
      >
        <Icon className={`h-4 w-4 mt-0.5 shrink-0 ${!n.read ? "text-[#0B0447]" : "text-slate-400"}`} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className={`text-[12.5px] font-bold truncate ${!n.read ? "text-black" : "text-slate-600"}`}>{n.title}</p>
            {!n.read && <span className="h-1.5 w-1.5 rounded-full bg-[#0B0447] shrink-0" />}
          </div>
          <p className="text-[12px] text-slate-600 mt-0.5 line-clamp-2">{n.message}</p>
          <p className="text-[10.5px] text-slate-400 mt-1">{timeAgo(n.timestamp)}</p>
        </div>
      </button>
    );
  };

  const scopeLabel = (s: SystemType) => (s === "FINANCE" ? "Finance" : s);

  return (
    <>
      <button
        onClick={() => setIsOpen(true)}
        className="relative p-2 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors"
        title="Notifications"
      >
        <Bell className="h-5 w-5" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 h-4 min-w-[16px] px-1 rounded-full bg-red-600 text-white text-[9px] font-bold flex items-center justify-center">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {/* Full-height right-docked drawer — same createPortal + slide-in
          pattern as the Filter drawer elsewhere in this app, instead of a
          small anchored dropdown. */}
      {isOpen && createPortal(
        <div className="fixed inset-0 z-[100]">
          <div className="fixed inset-0 bg-black/20" onClick={() => setIsOpen(false)} />
          {/* Same frame as the lead detail and Settings drawers. */}
          <div className="ui-drawer max-w-[400px]">
            <div className="ui-drawer-top">
              <button onClick={() => setIsOpen(false)} className="text-slate-400 hover:text-slate-700" title="Close">
                <X className="h-4.5 w-4.5" />
              </button>
            </div>
            {/* Header */}
            <div className="flex items-center justify-between px-6 pt-6 pb-3 shrink-0 gap-2">
              <h3 className="ui-drawer-title shrink-0">Notifications</h3>
              {/* System scope picker — anyone with more than one system
                  (admins across CRM/HRMS/Finance, SALES agents/managers
                  across CRM/HRMS) gets it here; a single-system user does
                  not. Sits where the old "Mark all read" action used to be. */}
              {showScopePicker && (
                <div className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => setScopeDropdownOpen(o => !o)}
                    className="flex items-center gap-1 bg-white border-[0.5px] border-black hover:bg-slate-50 rounded-[6.5px] pl-2.5 pr-2 h-7 text-[12.5px] text-black transition-colors"
                  >
                    {scopeLabel(systemScope)}
                    <ChevronDown className={`h-3.5 w-3.5 text-slate-900 transition-transform ${scopeDropdownOpen ? "rotate-180" : ""}`} />
                  </button>
                  {scopeDropdownOpen && (
                    <>
                      <div className="fixed inset-0 z-[105]" onClick={() => setScopeDropdownOpen(false)} />
                      <div className="absolute right-0 top-full mt-1.5 w-32 bg-white border border-slate-200 rounded-xl shadow-lg py-1 z-[110] overflow-hidden">
                        {availableScopes.map(s => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => { setSystemScope(s); setScopeDropdownOpen(false); }}
                            className={`w-full text-left px-3 py-1.5 text-[12.5px] transition-colors ${
                              systemScope === s ? "bg-[#0B0447] text-white" : "text-black hover:bg-slate-50"
                            }`}
                          >
                            {scopeLabel(s)}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Sub-tab filter (CRM only, e.g. New Leads/Reminder/Activity) —
                segmented pill tabs, same toggle-switcher style as the Data
                Calling page's tab bar, instead of a native select. */}
            {groups.length > 1 && (
              <div className="px-6 pt-2 pb-3 border-b border-slate-200 shrink-0">
                <div className="ui-toggle flex w-full">
                  {groups.map(g => (
                    <button
                      key={g.key}
                      onClick={() => setActiveGroupKey(g.key)}
                      className={`ui-toggle-item flex-auto min-w-0 px-3 text-[12px] whitespace-nowrap truncate ${activeGroupKey === g.key ? "ui-toggle-item-active" : ""}`}
                    >
                      {g.label}{g.count > 0 ? ` (${g.count})` : ""}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Active group content */}
            <div ref={listScrollRef} className="flex-1 overflow-y-auto">
              {notificationsLoadError && pagedItems.length === 0 ? (
                <p className="px-4 py-6 text-center text-[11px] font-semibold text-amber-600 flex items-center justify-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Couldn&apos;t load notifications.
                </p>
              ) : (isDataLoading || serverLoading) && pagedItems.length === 0 ? (
                <div className="px-4 py-3">
                  <CardListSkeleton count={4} />
                </div>
              ) : !activeGroup || pagedItems.length === 0 ? (
                <p className="px-4 py-6 text-center text-[11px] text-slate-400 italic">
                  {activeGroup?.emptyText || "No notifications."}
                </p>
              ) : (
                <>
                  {pagedItems.map(renderItem)}
                  {serverLoading && (
                    <div className="px-4 py-3">
                      <CardListSkeleton count={3} />
                    </div>
                  )}
                  <div ref={sentinelRef} className="h-px" />
                </>
              )}
            </div>

            {pagedItems.length > 0 && (
              <div className="px-6 py-3 border-t border-slate-200 shrink-0 pb-[calc(0.75rem_+_env(safe-area-inset-bottom))]">
                <button
                  type="button"
                  onClick={() => setClearConfirmOpen(true)}
                  className="ui-btn w-full bg-white border-[0.5px] border-red-500 text-red-600 hover:bg-red-50"
                >
                  Clear all
                </button>
              </div>
            )}
          </div>

          {/* Clear-all confirmation — same modal shell as LeadDashboard's delete confirmation. */}
          {clearConfirmOpen && (
            <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
              <div className="fixed inset-0 bg-slate-900/40" onClick={closeClearConfirm} />
              <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md">
                <div className="px-6 pt-6 pb-4 border-b border-slate-100">
                  <h3 className="ui-title">Clear Notifications</h3>
                </div>
                <div className="px-6 py-5 space-y-3">
                  <p className="text-sm text-slate-700">
                    Clear all your {scopeLabel(effectiveScope)} notifications? This cannot be undone.
                  </p>
                  {clearError && (
                    <div className="p-2.5 bg-red-50 border border-red-100 text-[11px] text-red-700 rounded-xl font-bold flex items-center gap-2">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>{clearError}</span>
                    </div>
                  )}
                </div>
                <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-100">
                  <button
                    type="button"
                    disabled={clearing}
                    onClick={closeClearConfirm}
                    className="ui-btn ui-btn-secondary disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={clearing}
                    onClick={confirmClearAll}
                    className="ui-btn ui-btn-danger disabled:bg-slate-300 disabled:cursor-not-allowed"
                  >
                    {clearing ? "Clearing..." : "Clear all"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>,
        document.body
      )}
    </>
  );
}
