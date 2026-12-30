"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useApp } from "@/context/AppContext";
import { isViewOnly } from "@/lib/viewOnlyAccess";
import { apiGetLeadStats, apiListFollowupsPage } from "@/lib/apiClient";
import { ChevronRight } from "lucide-react";
import { LineSkeleton } from "@/components/ui/Skeletons";
import { toIsoDate } from "@/components/ui/DateRangePicker";
import { useLiveRefresh } from "@/lib/useLiveRefresh";
import { canLoadAdSpend, useAdSpendCampaigns, useAdSpendRows } from "@/lib/useAdSpend";
import { isLoading } from "@/lib/campaignTable";
import { hrmsUrlFor } from "@/lib/hrms";
import HrmsLink from "@/components/HrmsLink";

// The universal post-login landing page — a lightweight, module-summary
// front door (CRM/HRMS/Finance), distinct from each module's own dashboard
// at /crm/dashboard, /hrms/dashboard and /finance/dashboard. Used to be one
// of several branches inside the old bare /dashboard route, which made
// /dashboard show either this or a module-specific view depending on
// runtime state — confusing both as a URL and in the sidebar (that route
// was also registered as CRM's own "Dashboard" nav item, so it force-
// expanded the CRM group even when this generic view was what rendered).
// Every number on this page comes from data that's now loaded in the
// background after login (see AppContext's isDataLoading) rather than
// blocking navigation on it — this stands in for one of those values with
// a same-sized skeleton line instead of flashing "0" while it's still on
// its way, which would otherwise look like a real (and alarming) zero.
function Metric({ loading, className, children }: { loading: boolean; className: string; children: React.ReactNode }) {
  if (loading) return <LineSkeleton width={44} height={16} />;
  return <p className={className}>{children}</p>;
}

// Card styles from the home page design.
const CARD = "relative bg-white rounded-[20px] shadow-[0_3px_8px_rgba(15,23,42,0.12)] p-6 min-h-[17rem] flex flex-col justify-between";
const BIG = "mt-1 text-[22px] leading-7 font-bold text-slate-900";
const SUB = "mt-1 text-xs font-bold text-slate-600";
const VALUE = "mt-0.5 text-base font-bold text-slate-900";
const KNOW_MORE = "mt-8 inline-flex items-center gap-0.5 text-[13px] text-[#2563EB]";

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-slate-500 truncate">{label}</p>
      {children}
    </div>
  );
}

// The module's logo from the design; its name in text until the image file is added.
function ModuleLogo({ src, label, height }: { src: string; label: string; height: number }) {
  const [missing, setMissing] = useState(false);
  return (
    <div className="h-12 flex items-center">
      {missing ? (
        <p className="text-2xl font-extrabold text-[#0B1E6E]">{label}</p>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={label} onError={() => setMissing(true)} style={{ height }} className="w-auto" />
      )}
    </div>
  );
}

// "Coming soon" corner ribbon for modules that aren't open yet (HRMS,
// Finance): a diagonal band wrapped over the card's top-right corner, with
// darker folds where it tucks behind the top and right edges. The card's own
// content is greyed and blurred underneath. Only CRM is clickable for now.
function ComingSoonRibbon() {
  return (
    <div aria-label="Coming soon" className="pointer-events-none absolute -top-2 -right-2 z-10 h-[100px] w-[100px] overflow-hidden">
      <span aria-hidden="true" className="absolute top-0 left-[14px] h-2 w-2 bg-[#050F3D]" />
      <span aria-hidden="true" className="absolute top-[78px] right-0 h-2 w-2 bg-[#050F3D]" />
      <span className="absolute top-[24px] -left-[10px] w-[150px] rotate-45 bg-[#0B1E6E] py-1 text-center text-[10px] font-extrabold leading-[14px] tracking-wider text-white shadow-md">
        COMING SOON
      </span>
    </div>
  );
}

export default function HomePage() {
  const { currentUser, invoices, reimbursements, timesheets, isDataLoading, users } = useApp();

  const now = new Date();
  const sevenDaysAgo = new Date(now);
  sevenDaysAgo.setDate(now.getDate() - 7);
  const isWithinLast7Days = (iso?: string) => !!iso && new Date(iso) >= sevenDaysAgo;

  // This is a personal "Hey, {name}!" front door, so the CRM lead count on
  // it has to read as that person's own pipeline — not an org-wide number —
  // for anyone below Admin. Mirrors the isSalesMember/scopedLeads scoping
  // already used on the CRM dashboard (crm/dashboard/page.tsx) for sales
  // agents, extended here to also scope Managers to their own direct team.
  // Admin is untouched: scopedAgentIds stays undefined and GET /leads/stats
  // falls through to the full, unscoped count exactly as before.
  const isAdmin = currentUser?.role === "ADMIN";
  const hrmsUrl = hrmsUrlFor(currentUser);
  const scopedAgentIds = useMemo(() => {
    if (isAdmin || !currentUser || isViewOnly(currentUser)) return undefined;
    const ids = new Set([currentUser.id]);
    if (currentUser.role_type === "Manager") {
      users.filter(u => u.managerId === currentUser.id).forEach(u => ids.add(u.id));
    }
    return Array.from(ids);
  }, [isAdmin, currentUser, users]);

  // CRM — all real: leads created in the window (scoped above for
  // non-admins), campaigns the ad-spend sync currently reports ACTIVE,
  // spend/lead-count in the same window (CPL derived from those, not a
  // separate estimate — these stay org-wide, since an ad campaign isn't
  // owned by one agent), and follow-ups still pending action.
  const [leadsLast7Days, setLeadsLast7Days] = useState<number | null>(null);
  // Live: other people's changes refresh these numbers.
  const { liveVersion: leadsLive } = useLiveRefresh("leads");
  const { liveVersion: followupsLive } = useLiveRefresh("followups");
  useEffect(() => {
    // Same leads as the Leads page — not fresh Data Calling uploads.
    apiGetLeadStats({ assignedAgentId: scopedAgentIds, dateFrom: toIsoDate(sevenDaysAgo), dateTo: toIsoDate(now), excludeBulkUpload: true })
      .then(stats => setLeadsLast7Days(stats.totalLeads))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopedAgentIds, leadsLive]);
  // Campaign cards (Admin + Marketing): the short campaign list, and spend
  // rows from 8 days back. isWithinLast7Days still decides which days count;
  // the extra day covers it reaching back further just after midnight.
  const canSeeSpend = canLoadAdSpend(currentUser);
  const eightDaysAgo = new Date(now);
  eightDaysAgo.setDate(now.getDate() - 8);
  const { campaigns, load: campaignsLoad } = useAdSpendCampaigns(canSeeSpend);
  const { rows: adSpendRecords, load: spendLoad } = useAdSpendRows({ dateFrom: toIsoDate(eightDaysAgo) }, canSeeSpend);
  const campaignCardsLoading = canSeeSpend ? isLoading(campaignsLoad) || isLoading(spendLoad) : isDataLoading;
  const activeCampaignsCount = campaigns.filter(c => c.anyActive).length;
  const spendLast7Days = adSpendRecords.filter(r => isWithinLast7Days(r.date)).reduce((s, r) => s + r.spend, 0);
  const leadsGenLast7Days = adSpendRecords.filter(r => isWithinLast7Days(r.date)).reduce((s, r) => s + r.leadsGenerated, 0);
  const avgCplLast7Days = leadsGenLast7Days > 0 ? spendLast7Days / leadsGenLast7Days : 0;
  // Finance card's Bookings: Booked leads on the Leads page, counted on the
  // server (scoped to what this person can see, same as their Leads page).
  const [bookingsCount, setBookingsCount] = useState<number | null>(null);
  useEffect(() => {
    apiGetLeadStats({ status: ["BOOKED"], excludeBulkUpload: true })
      .then(stats => setBookingsCount(stats.totalLeads))
      .catch(() => {});
  }, [leadsLive]);
  const [pendingFollowUps, setPendingFollowUps] = useState<number | null>(null);
  useEffect(() => {
    apiListFollowupsPage(1, 1, { status: ["UPCOMING"] })
      .then(result => setPendingFollowUps(result.totalCount))
      .catch(() => {});
  }, [followupsLive]);

  // HRMS — Present/Pending Info use real timesheet/regularization data.
  // "Leave applications" and "WFH" have no backing feature anywhere in this
  // schema (no leave-request table, no remote-work flag) — shown honestly
  // as 0 rather than invented, matching how every other unavailable metric
  // in this app is handled (e.g. Talk Time: "No data").
  const todayStr = toIsoDate(now);
  const presentTodayCount = timesheets.filter(ts => ts.date === todayStr).length;
  const pendingRegularizations = timesheets.filter(ts => ts.status === "Regularization Pending").length;
  const leavesAppliedLast7Days = 0;
  const employeesOnLeave = 0;
  const wfhCount = 0;

  // Finance — invoices in the window (+ distinct projects they cover),
  // current booked-lead count, total invoices as the closest real
  // "transactions" proxy (no separate ledger table exists), and total
  // reimbursement claims.
  const invoicesLast7Days = invoices.filter(i => isWithinLast7Days(i.createdAt));
  const propertiesInvoicedLast7Days = new Set(invoicesLast7Days.map(i => i.projectName).filter(Boolean)).size;

  return (
    <div className="pb-4 sm:-mt-2 lg:-mt-3.5 animate-fade-in">
      <div className="pb-4 mb-6 border-b border-slate-200">
        <h2 className="text-lg font-bold text-slate-900">Hey, {currentUser?.name}!</h2>
        <p className="mt-0.5 text-[13px] text-slate-500">Are you ready to experience how the growth process work?</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5 lg:gap-7">
        {/* CRM */}
        <Link href="/crm/dashboard" className={`${CARD} hover:shadow-[0_6px_14px_rgba(15,23,42,0.14)] transition-shadow`}>
          <div>
            <ModuleLogo src="/module-crm.png" label="CRM" height={46} />
            <p className="mt-5 text-xs text-slate-500">Leads in last 7 days</p>
            <Metric loading={leadsLast7Days === null} className={BIG}>{leadsLast7Days}</Metric>
            <Metric loading={campaignCardsLoading} className={SUB}>
              <span className="text-[#2563EB]">{activeCampaignsCount} Active</span> Campaigns
            </Metric>
            <div className="mt-5 grid grid-cols-3 gap-3">
              <Stat label="Spends">
                <Metric loading={campaignCardsLoading} className={VALUE}>{spendLast7Days >= 1000 ? `${(spendLast7Days / 1000).toFixed(1)}K` : spendLast7Days.toFixed(0)}</Metric>
              </Stat>
              <Stat label="Avg CPL">
                <Metric loading={campaignCardsLoading} className={VALUE}>{avgCplLast7Days.toFixed(2)}</Metric>
              </Stat>
              <Stat label="Follow Ups">
                <Metric loading={pendingFollowUps === null} className={VALUE}>{pendingFollowUps}</Metric>
              </Stat>
            </div>
          </div>
          <span className={KNOW_MORE}>Know More <ChevronRight className="h-3.5 w-3.5" /></span>
        </Link>

        {/* HRMS: Dastak, in its own tab (inside the phone app at /hrms), for the accounts the server allows */}
        {hrmsUrl ? (
        <HrmsLink
          url={hrmsUrl}
          className={`${CARD} hover:shadow-[0_6px_14px_rgba(15,23,42,0.14)] transition-shadow`}>
          <div>
            <ModuleLogo src="/module-hrms.png" label="HRMS" height={38} />
            <p className="mt-5 text-xs text-slate-500">Attendance, leave, payroll and people</p>
            <p className={SUB}>Open the HR workspace</p>
          </div>
          <span className={KNOW_MORE}>Open HRMS <ChevronRight className="h-3.5 w-3.5" /></span>
        </HrmsLink>
        ) : (
        <div aria-disabled="true" className={`${CARD} cursor-not-allowed`}>
          <ComingSoonRibbon />
          <div className="flex flex-1 flex-col justify-between blur-[1.5px] opacity-70 select-none pointer-events-none">
          <div>
            <ModuleLogo src="/module-hrms.png" label="HRMS" height={38} />
            <p className="mt-5 text-xs text-slate-500">Applied Leaves in last 7 days</p>
            <p className={BIG}>{leavesAppliedLast7Days}</p>
            <p className={SUB}><span className="text-[#2563EB]">{employeesOnLeave} Employees</span> Applied</p>
            <div className="mt-5 grid grid-cols-3 gap-3">
              <Stat label="Present">
                <Metric loading={isDataLoading} className={VALUE}>{presentTodayCount}</Metric>
              </Stat>
              <Stat label="Pending Info">
                <Metric loading={isDataLoading} className={`${VALUE} text-red-500`}>{pendingRegularizations}</Metric>
              </Stat>
              <Stat label="WFH">
                <p className={VALUE}>{wfhCount}</p>
              </Stat>
            </div>
          </div>
          <span className={`${KNOW_MORE} text-slate-400`}>Know More <ChevronRight className="h-3.5 w-3.5" /></span>
          </div>
        </div>
        )}

        {/* Finance */}
        <div aria-disabled="true" className={`${CARD} cursor-not-allowed`}>
          <ComingSoonRibbon />
          <div className="flex flex-1 flex-col justify-between blur-[1.5px] opacity-70 select-none pointer-events-none">
          <div>
            <ModuleLogo src="/module-finance.png" label="Finance" height={40} />
            <p className="mt-5 text-xs text-slate-500">Raised Invoices in last 7 days</p>
            <Metric loading={isDataLoading} className={BIG}>{invoicesLast7Days.length}</Metric>
            <Metric loading={isDataLoading} className={SUB}>
              <span className="text-[#2563EB]">{propertiesInvoicedLast7Days} Properties</span> Included
            </Metric>
            <div className="mt-5 grid grid-cols-3 gap-3">
              <Stat label="Bookings">
                <Metric loading={bookingsCount === null} className={VALUE}>{bookingsCount}</Metric>
              </Stat>
              <Stat label="Transactions">
                <Metric loading={isDataLoading} className={VALUE}>{invoices.length}</Metric>
              </Stat>
              <Stat label="Reimbursements">
                <Metric loading={isDataLoading} className={VALUE}>{reimbursements.length}</Metric>
              </Stat>
            </div>
          </div>
          <span className={`${KNOW_MORE} text-slate-400`}>Know More <ChevronRight className="h-3.5 w-3.5" /></span>
          </div>
        </div>
      </div>
    </div>
  );
}
