"use client";

import React, { createContext, useContext, useState, useEffect, useMemo, useRef } from "react";
import { parseIndianPrice } from "@/lib/validation";
import {
  apiLogin,
  apiVerifyLoginOtp,
  apiResendLoginOtp,
  apiGoogleLogin,
  apiLogout,
  getSignOutCount,
  apiGetMe,
  apiListAllLeads,
  apiGetLead,
  apiCreateLead,
  apiStartBulkImportLeads,
  apiGetBulkImportStatus,
  pollJob,
  BulkImportLeadsApiInput,
  BulkImportLeadsApiResult,
  apiUpdateLeadStatus,
  apiUpdateCallStatus,
  apiEditLead,
  apiReassignLead,
  apiUpdateLeadNote,
  apiDeleteLead,
  apiVerifyLeadKyc,
  apiListUsers,
  apiCreateUser,
  apiEditUser,
  apiResetUserPassword,
  apiChangePassword,
  apiDeactivateUser,
  apiListProperties,
  apiCreateProperty,
  apiEditProperty,
  apiDeleteProperty,
  apiListResaleUnits,
  apiCreateResaleUnit,
  apiGetPendingTasks,
  ApiPendingTaskRow,
  apiCreateFollowup,
  apiListAttendance,
  apiListReimbursements,
  apiCreateReimbursement,
  apiApproveReimbursement,
  apiRejectReimbursement,
  apiDeleteReimbursement,
  apiListInvoices,
  apiCreateInvoice,
  apiGenerateInvoice,
  apiMarkInvoicePaid,
  apiDeleteInvoice,
  apiCreateNotificationStreamTicket,
  buildNotificationStreamUrl,
  apiMarkNotificationRead,
  apiMarkAllNotificationsRead,
  apiClearNotifications,
  apiListCalendarEvents,
  apiCreateCalendarEvent,
  apiDeleteCalendarEvent,
  apiListAdSpend,
  apiListAdLevelSpend,
  apiTriggerAdSpendSync,
  ApiAdSpendSyncTriggerResult,
  apiListMetaConnections,
  apiSetPropertyTeamMembers,
  apiListTimesheets,
  apiPunchIn,
  apiPunchOut,
  apiSubmitRegularization,
  apiApproveRegularization,
  apiRejectRegularization,
  apiGetTenantSettings,
  apiUpdateTenantSettings,
  UpdateTenantSettingsInput,
  isApiSessionActive,
  clearApiSession,
  ApiUser,
  ApiLeadRow,
  ApiUserDirectoryEntry,
  ApiPropertyRow,
  type PropertyKind,
  ApiResaleUnitRow,
  ApiAttendanceRow,
  ApiReimbursementRow,
  ApiInvoiceRow,
  ApiNotificationRow,
  ApiCalendarEventRow,
  ApiAdSpendRow,
  ApiAdLevelSpendRow,
  ApiTimesheetRow,
  ApiTenantSettings,
  ApiRequestError,
  apiCreateCallAttempt,
  apiGetPendingCallAttempt,
  apiResumeCallAttempt,
  apiHoldCallAttempt,
  apiListHeldCallFeedback,
  type HeldCallFeedback,
  FEEDBACK_PENDING_EVENT,
  apiSubmitCallFeedback,
  ApiCallAttemptRow
} from "@/lib/apiClient";
import { NO_LOAD_YET, loadFailed, loadFinished, loadRetrying, type LoadState } from "@/lib/campaignTable";
import { ALL_DATA_TOPICS, EMPTY_DATA_VERSION, useThrottledOnChange, type DataTopic, type DataVersion } from "@/lib/liveRefresh";
import { clearReadCache, markReadCacheOld, setReadCacheLive } from "@/lib/readCache";
import { usePresenceHeartbeat } from "@/lib/usePresenceHeartbeat";
import { Capacitor } from "@capacitor/core";
import { Device } from "@capacitor/device";
import { dbCodeToFrontendStatus, frontendStatusToDbCode, isRealLeadId, isRealId } from "@/lib/leadStatusMapping";
import { normalizeCallResult, type CallStatus, type CallSubStatus } from "@/lib/callSubStatus";
import { initNotificationSoundUnlock, playNotificationSound } from "@/lib/notificationSound";
import { todayIso, toIsoDate } from "@/components/ui/DateRangePicker";
import { consumePendingCallDial } from "@/lib/callTrigger";
import { setPhoneMaskingUser } from "@/lib/maskPII";
import { isMarketing, isViewOnly } from "@/lib/viewOnlyAccess";
import { onAccessChange } from "@/lib/accessChange";
import { duplicateLeadMessage, leadSaveError } from "@/lib/leadSave";

// --- Types ---
export type Role = "ADMIN" | "FINANCE" | "AGENT";

export type SystemType = "CRM" | "HRMS" | "FINANCE" | "ADMIN";

// This test round is CRM-only — HRMS and Finance are hidden everywhere
// (sidebar, direct URL, default system) for every role, Admin included.
// Flip to false to bring both back; nothing else needs to change (see the
// matching check in frontend/src/app/(app)/layout.tsx's checkUserAccess).
export const CRM_ONLY_MODE = true;

export function getAvailableSystems(user: { role: string; department?: string } | null): SystemType[] {
  if (!user) return [];
  const systems: SystemType[] = [];

  if (user.role === "ADMIN" || user.department === "SALES" || isViewOnly(user)) {
    systems.push("CRM");
  }

  if (!CRM_ONLY_MODE && (user.role === "ADMIN" || (user.department && ["SALES", "TECH", "MARKETING", "FINANCE"].includes(user.department)))) {
    systems.push("HRMS");
  }

  if (!CRM_ONLY_MODE && (user.role === "ADMIN" || user.department === "FINANCE" || user.role === "FINANCE")) {
    systems.push("FINANCE");
  }

  if (user.role === "ADMIN") {
    systems.push("ADMIN");
  }

  return systems;
}

export function getDefaultSystem(user: { role: string; department?: string } | null): SystemType {
  if (!user) return "CRM";
  if (user.role === "ADMIN") return "ADMIN";
  if (user.department === "SALES" || isViewOnly(user)) return "CRM";
  if (CRM_ONLY_MODE) return "CRM";
  if (user.department === "FINANCE" || user.role === "FINANCE") return "FINANCE";
  return "HRMS";
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  passwordStatus: "TEMPORARY" | "ACTIVE";
  tempPassword?: string;
  
  // Database fields mapped from Data Dictionary (taskezy_users and admin_users tables)
  user_id?: string;
  admin_id?: string;
  employee_code?: string;
  first_name?: string;
  last_name?: string;
  phone_number?: string;
  company_email?: string;
  personal_email?: string;
  dob?: string;
  designation?: string;
  role_type?: "Manager" | "Member";
  employment_type?: "FULL TIME" | "FREELANCER" | "INTERN" | "AGENCY";
  department?: "SALES" | "TECH" | "MARKETING" | "FINANCE" | "HR";
  status?: "ACTIVE" | "INACTIVE";
  managerId?: string; // real reporting-line relationship — who this person reports to
  managerName?: string;
  password_hash?: string;
  created_at?: string;
  updated_at?: string;
  // Access Control toggles (Settings > Manage Users, Super Admin only) —
  // whether this manager may use the main CRM Leads page's bulk upload
  // (on top of their always-on Data Calling access) and/or run the bulk
  // "change leads' property" action.
  canBulkUploadCrmLeads?: boolean;
  canBulkChangeLeadProperty?: boolean;
  // May see campaign information (Reports, Leads page) — the Campaigns
  // filters, Campaign columns, Active Campaigns. Comes from the server's
  // fixed list (Taskezy-Server/src/config/campaignAccess.ts).
  canViewCampaigns?: boolean;
}

// The 14-value Lead Status list (main Leads page only) — replaced the old
// 32-value list (with real duplicates like "New Lead"/"New", "Booked"/
// "Booking Done") in migration 030. See leadStatusMapping.ts for the
// DB-code mapping and the transition matrix between these values. Data
// Calling has its own, completely independent CallStatus (see
// callStatusMapping.ts) — it is not one of these 14.
export type LeadStatus =
  | "New Lead"
  // Set only by the server when a repeat Meta / Google enquiry matches a
  // cold or Data Calling lead (migration 054) — never picked by hand.
  | "Revived Lead"
  | "RNR"
  | "Call Back"
  | "Dead Lead"
  | "Followup"
  | "EOI"
  | "Site Visit Scheduled"
  | "Site Visit Done"
  | "Low Budget"
  | "Other requirement"
  | "Broker"
  | "Booked"
  | "Cancelled"
  | "Different Location"
  | "Not Interested";

export interface LeadLog {
  timestamp: string;
  message: string;
  user: string;
}

export interface Lead {
  id: string;
  name: string;
  phone: string;
  email: string;
  status: LeadStatus;
  kycDocName?: string;
  kycDocUrl?: string;
  kycVerified: boolean;
  assignedAgent: string;
  assignedAgentId?: string;
  logs: LeadLog[];
  /** History entries not downloaded with the list (it carries only the latest); useFullLeadHistory loads them. */
  historyNotLoaded?: number;
  source?: string;
  /** Removed from the Data Calling list but kept in Leads (migration 065). */
  removedFromDataCalling?: boolean;
  /** Only on the Data Calling analytics' copy of a deleted lead (it can't be opened). */
  deletedFromDataCalling?: boolean;
  subSource?: string; // free-text batch label from bulk upload (e.g. "Kashmiri Data") — lets that batch be filtered/reassigned/reshuffled as a group. undefined for every other ingestion path.
  uploadedByName?: string; // which admin ran the bulk upload (migration 036) — undefined for every other ingestion path, and for leads uploaded before this column existed.
  // Data Calling's own, independent field (migrations 030, 068) — Connected /
  // Call Back / RNR / Not Reachable, completely separate from `status`
  // above. undefined until the lead has been called at least once.
  callStatus?: CallStatus;
  /** Connected: Qualified / Unqualified; Not Reachable: Switch Off / Invalid Number / Never Responded / Out of Service (lib/callSubStatus.ts). */
  callSubStatus?: CallSubStatus;
  /** RNR leads: calls the current agent has made to this lead — shown as NC1, NC2… */
  rnrCallCount?: number;
  /** When the call status was last set (migration 059) — Data Calling reports count the result on this day. */
  callStatusAt?: string;
  /** When a fresh Meta/Google enquiry last revived this lead — a revived Data Calling lead belongs on the Leads page. */
  revivedAt?: string;
  // True when this lead's backend status_code is the internal UNASSIGNED
  // sentinel (no real agent picked it up yet — see leads.service.ts) — it
  // always carries a fallback admin as assignedAgent/assignedAgentId (the
  // DB column is NOT NULL), so that pair can't be used to detect this, and
  // the status itself displays as "New Lead" (UNASSIGNED was deliberately
  // left out of the new 14-value list, see migration 030) — so this is the
  // only remaining signal once an agent is actually, meaningfully assigned.
  isUnassignedInSystem?: boolean;
  createdAtStr?: string;
  campaign?: string;
  metaPageName?: string; // which connected Meta Page this lead came in through
  metaFormId?: string; // which Lead Ad Form on that Page
  metaAdId?: string; // which real Meta ad this lead's submission came from — matches AdLevelSpendRecord.adId for a "platform": "META" row. Google leads have no per-lead ad attribution at all (Sheets-import pipeline, not a webhook), so this stays undefined for them — a real gap, not a bug.
  // Main property, or — when none is set — the Data Calling property, so a
  // qualified Data Calling lead keeps showing the property it was called for.
  property?: string;
  // Data Calling's own property tag (separate list, never picks an agent).
  dataCallingPropertyId?: string;
  dataCallingProperty?: string;
  leadScore?: number;

  // SLA / missed-lead tracking (report parameter: missed = no status update within 20 min of assignment)
  assignedAt?: string; // ISO — when the lead was (last) assigned to its current agent
  firstResponseAt?: string; // ISO — first time status was changed away from the initial state
  reassignedAt?: string; // ISO — set when the lead was moved to a different agent
  previousAgent?: string; // agent the lead was reassigned away from
  notes?: string; // the lead's current note, written by a person
  notesUpdatedAt?: string;
  notesUpdatedBy?: string;
  // Distinct business-calendar days with a real logged phone call — gates
  // the Dead Lead status option, see leadStatusMapping.ts's
  // DEAD_LEAD_MIN_CALL_DAYS / isDeadLeadEligible. undefined for a
  // locally-created lead that hasn't round-tripped through the API yet.
  deadLeadCallDays?: number;
  /** Reached Followup / Site Visit at some point — can't go back to RNR, Dead Lead or Call Back. */
  reachedFollowupOrSiteVisit?: boolean;
  // Manager/Admin-only (migration 047) — how many times a follow-up tied
  // to this lead was flagged MISSED. Stripped server-side for agents, so
  // undefined there (never something to branch display logic on alone —
  // also gate by activeRole, same as handover notes elsewhere).
  missedTaskCount?: number;
  /** Task time — the same date/time Pending Tasks uses (server tasks/taskDue.ts); shown as Next Call Date. */
  taskDueAt?: string;
}

export interface AdSpendRecord {
  id: string;
  platform: "Meta" | "Google";
  accountName: string;
  property?: string;
  date: string; // YYYY-MM-DD
  spend: number;
  leadsGenerated: number;
  // Meta-reported reach for the day; null when not reported (Google rows, days synced before migration 029).
  impressions: number | null;
  clicks: number | null;
  campaignStatus?: "ACTIVE" | "INACTIVE"; // undefined for records with no linked Meta campaign (legacy/manual rows)
}

// Real per-ad, per-day spend/leads with each row's real ad set/ad/creative
// name attached — one level finer than AdSpendRecord (per ad instead of
// per campaign), for Campaign Deep Dive's Ad Set Name/Ad creative Name
// columns and a real per-ad-set/ad-creative CPL breakdown. Covers both
// Meta and Google (platform-tagged) under one shape — creativeName is
// real and Meta-only, adType is real and Google-only (its honest fallback
// label when ad.name is unset), never both on the same row.
export interface AdLevelSpendRecord {
  platform: "Meta" | "Google";
  adId: string;
  adName: string | null;
  creativeName?: string;
  adType?: string;
  adSetName: string;
  campaignId: string;
  campaignName: string;
  campaignStatus: "ACTIVE" | "INACTIVE";
  date: string; // YYYY-MM-DD
  spend: number;
  leadsGenerated: number;
}

// Real, admin-editable business rules — previously hardcoded (geofence
// coords client-side, half-day threshold/GST rate/due-days server-side).
export interface TenantSettings {
  officeLat: number;
  officeLng: number;
  geofenceRadiusMeters: number;
  halfDayThresholdHours: number;
  gstRate: number;
  invoiceDueDays: number;
  /** Company-wide default End of Day report time, "HH:mm" — a Manager can set their own team's override via apiUpdateMyEodReportTime. */
  eodReportTime: string;
}

export type PropertyTeamAssignmentMode = "ALL_MEMBERS" | "CUSTOM_MEMBERS";
export type LeadAssignmentMode = "ROUND_ROBIN" | "PERCENTAGE";

export interface PropertyTeamMember {
  userId: string;
  name: string;
  percentage?: number; // used when leadAssignmentMode === "PERCENTAGE"
}

export interface Property {
  id: string;
  name: string;
  developer: string;
  location: string;
  locality?: string;
  zone?: string;
  price?: string;
  priceType?: "Absolute" | "Starting From";
  type: string;
  propertyStatus?: string;
  membersCount: number;
  description?: string;
  possessionDate?: string;
  projectStatus?: string;
  landParcel?: string;
  towers?: string;
  structure?: string;
  amenities?: string[];
  contactNumber?: string;
  mapUrl?: string;
  websiteUrl?: string;
  brochureUrl?: string;
  leadRegistrationUrl?: string;
  tags?: string[];
  mediaFileNames?: string[];
  teamAssignmentMode?: PropertyTeamAssignmentMode;
  leadAssignmentMode?: LeadAssignmentMode;
  assignedTeam?: PropertyTeamMember[];
  // "LEADS" (main list) or "DATA_CALLING" (Data Calling's own list — no team, campaigns or sheets).
  kind?: PropertyKind;
  createdAt?: string;
}

export interface ResaleUnit {
  id: string;
  property: string;
  builder: string;
  location: string;
  price: string;
  description: string;
  listedBy: string;
  contactNumber: string;
}

export interface FollowupCall {
  id: string;
  leadId?: string;
  date: string; // YYYY-MM-DD, for report date-range filtering
  time: string;
  scheduledAt?: string; // raw ISO timestamp — date/time above are display-only and lose precision
  status: "Missed" | "Upcoming" | "Completed";
  leadName: string;
  phone: string;
  type: "Callback" | "Meeting" | "Site Visit";
  assignedTo: string;
  dueNotifiedAt?: string; // when the "reminder due" alert fired — the SLA clock's start
  violationNotifiedAt?: string; // when it was escalated to admins as overdue
  leadMissedCount?: number; // the lead's missed_task_count — Admins/Managers only
}

export interface AttendanceRecord {
  employeeName: string;
  email: string;
  designation: string;
  presentDays: number;
  totalDays: number;
  onTime: number;
  late: number;
}

export interface ReimbursementClaim {
  id: string;
  title: string;
  type: string;
  amount: number;
  status: "Pending" | "Paid" | "Rejected";
  date: string;
  agentName: string;
  notes?: string;
}

export interface TimesheetLog {
  id: string;
  userId: string;
  userName: string;
  date: string; // YYYY-MM-DD
  punchIn: string; // ISO string
  punchOut?: string; // ISO string
  punchInLat?: number;
  punchInLng?: number;
  durationHours?: number;
  status: "Full Day" | "Half Day" | "Regularization Pending" | "Regularized";
  regularizationRequest?: {
    requestedIn: string;
    requestedOut: string;
    reason: string;
    submittedAt: string;
  };
}

export interface Invoice {
  id: string;
  invoiceNumber?: string; // INV-2026-xxxx
  leadId: string;
  clientName: string;
  baseAmount: number;
  cgst: number; // 9%
  sgst: number; // 9%
  totalAmount: number; // 18% GST
  status: "Draft" | "Paid" | "Overdue";
  createdAt: string;
  dueDate: string;
  developerName?: string;
  projectName?: string;
  unitNo?: string;
  unitDimension?: string;
  brokerageType?: "Percentage" | "Flat";
  brokerageRate?: string;
  collectionStatus?: "Pending" | "Partially Collected" | "Collected";
  collectedAmount?: number;
}

export type NotificationCategory =
  | "NEW_LEAD"
  | "REMINDER"
  | "REGULARIZATION"
  | "ATTENDANCE"
  | "LEAVE"
  | "INVOICE"
  | "CLAIM"
  | "KYC"
  | "GENERAL"
  | "REASSIGNMENT"
  | "MISSED_SLA";

export interface Notification {
  id: string;
  system: SystemType; // CRM | HRMS | FINANCE (ADMIN aggregates, never a creation target)
  category: NotificationCategory;
  title: string;
  message: string;
  timestamp: string; // ISO
  read: boolean;
  leadId?: string; // CRM: opens the Lead Detail Drawer directly
  link?: string; // HRMS/Finance: route to navigate to
}

// Mirrors the server (notifications.service.ts): lead-linked alerts in these
// categories stay until the lead is acted on; every other notification is
// informational and is deleted once read.
const LEAD_ACTIVITY_CATEGORIES: NotificationCategory[] = ["REMINDER", "MISSED_SLA", "GENERAL", "REASSIGNMENT", "KYC"];
const isLeadActivity = (n: Notification) => !!n.leadId && LEAD_ACTIVITY_CATEGORIES.includes(n.category);

export type CalendarEventType =
  | "SITE_VISIT"
  | "FOLLOWUP"
  | "BOOKING"
  | "EOI"
  | "HOLIDAY"
  | "ABSENCE"
  | "ADMIN_EVENT"
  | "PAYMENT_REMINDER"
  | "TASK";

export interface CalendarEvent {
  id: string;
  system: SystemType; // CRM | HRMS | FINANCE (ADMIN aggregates, never a creation target)
  type: CalendarEventType;
  title: string;
  date: string; // YYYY-MM-DD
  time?: string; // HH:mm optional
  description?: string;
  leadId?: string; // CRM: opens the Lead Detail Drawer directly
  employeeNames?: string[]; // HRMS ABSENCE: which employees were out that day
  createdBy?: string; // HRMS ADMIN_EVENT: who scheduled it
  amount?: number; // FINANCE: reminder/task amount
}

interface AppState {
  // Subscription Settings
  adminSeats: number;
  financeSeats: number;
  agentSeats: number;
  isPaid: boolean;
  isProvisioned: boolean;
  
  // Auth
  users: User[];
  currentUser: User | null;
  // True until the initial session-restore check (stored token -> /auth/me) completes.
  // Use this to avoid redirecting to /auth/login before that check has had a chance to run.
  authLoading: boolean;
  // True from session start until every domain list (leads, users,
  // properties, ...) has loaded at least once in the background — login/
  // session-restore no longer block on this, so a page can be showing
  // empty lists for a moment after either. Read this to tell "still
  // loading" apart from "genuinely empty" instead of flashing a false
  // empty state.
  isDataLoading: boolean;
  // Distinct from "genuinely empty" — set when loadAllRealData's fetch
  // itself failed (network blip, 5xx, bad session), so a page whose data
  // comes entirely from this bulk load (e.g. Reports) can show a real error
  // state instead of silently rendering empty charts/tables. Call
  // triggerManualRefresh() to retry.
  dataLoadError: boolean;
  // Increments whenever the server reports a lead changed anywhere (status,
  // reassignment, edit, delete, new lead) — list a page's own fetch effect's
  // deps on this to have it refetch live. See the "leads-changed" SSE listener.
  leadsChangedSignal: number;
  // Per-area live version (lib/liveRefresh.ts) — bumped when the server says
  // something in that area changed. Pages read it through useLiveRefresh.
  dataVersion: DataVersion;
  // Bumped only by triggerManualRefresh (pull-to-refresh) — see its own
  // declaration for which pages should depend on this.
  manualRefreshSignal: number;
  // Pull-to-refresh (mobile) calls this — same refresh path the live signal
  // uses, plus a full reload of every bulk-loaded domain, so there's one
  // refresh mechanism in the app, not two.
  triggerManualRefresh: () => void;
  activeRole: Role; // For easy switcher
  activeSystem: SystemType;
  showLoginSplash: boolean;
  setShowLoginSplash: (show: boolean) => void;
  
  // App Modules Data
  leads: Lead[]; // everything EXCEPT bulk-uploaded (Data Calling) leads — see dataCallingLeads
  dataCallingLeads: Lead[]; // ONLY bulk-uploaded leads — the two are mutually exclusive
  properties: Property[];
  resaleUnits: ResaleUnit[];
  pendingTasks: ApiPendingTaskRow[];
  attendanceRecords: AttendanceRecord[];
  reimbursements: ReimbursementClaim[];
  timesheets: TimesheetLog[];
  invoices: Invoice[];
  notifications: Notification[];
  calendarEvents: CalendarEvent[];
  // Set once the native call-state plugin reports a call ended (and
  // restored on session start if one was left unresolved by a force-quit)
  // — non-null blocks the whole app behind CallFeedbackGate until
  // submitCallFeedback resolves it. Native app + Manager/Member only; see
  // project_crm_role_based_lead_scoping memory (2026-10-10).
  pendingCallAttempt: ApiCallAttemptRow | null;
  adSpendRecords: AdSpendRecord[];
  adLevelSpendRecords: AdLevelSpendRecord[];
  // Whether the two lists above have loaded / failed, apart from the rest of
  // the bulk load (isDataLoading), so Campaigns doesn't wait for every lead.
  adSpendLoad: LoadState;
  adLevelSpendLoad: LoadState;
  /** Loads both campaign lists again (Retry on Campaigns). */
  reloadCampaignData: () => Promise<void>;
  refetchAdLevelSpend: () => Promise<void>;
  triggerAdSpendSync: () => Promise<ApiAdSpendSyncTriggerResult>;
  bulkImportLeads: (input: BulkImportLeadsApiInput) => Promise<BulkImportLeadsApiResult>;

  // System State
  isOnline: boolean;
  pendingSyncCount: number;
  isSyncing: boolean;
  metaConnected: boolean;
  tenantSettings: TenantSettings | null;
}

interface AppActions {
  refreshMetaConnectionStatus: () => Promise<void>;
  // Called once the agent returns to the app after triggerLeadCall opens
  // the dialer (web + app) — before the feedback modal even renders. Used
  // to watch real device call state via a native plugin; dropped
  // 2026-10-10 since Android kills this app's backgrounded process during
  // a real call before the listener could ever fire (see callTrigger.ts).
  recordCallEnded: (leadId: string, startedAt: string | undefined, durationSeconds: number) => Promise<void>;
  // Called by the WhatsApp trigger (web + app) once the agent returns to
  // Taskezy after wa.me opened — see recordCallEnded above for the call
  // equivalent; same gate, no call-state plugin involved for this channel.
  recordWhatsAppOpened: (leadId: string) => Promise<void>;
  // Submits the blocking gate's form and clears pendingCallAttempt.
  submitCallFeedback: (outcome: string, notes: string, scheduledAt?: string, rescheduleReason?: string) => Promise<void>;
  /** The feedback screen stopped responding: free the app and hold this feedback on its lead. */
  holdCallFeedbackOnLead: () => Promise<void>;
  /** This user's call feedback held on leads — the "Call feedback pending" popup. */
  heldCallFeedback: HeldCallFeedback[];
  /** Reopen one of them in the feedback popup. */
  openHeldCallFeedback: (id: string) => Promise<void>;
  updateTenantSettings: (input: UpdateTenantSettingsInput) => Promise<{ success: boolean; error?: string }>;
  // SaaS actions
  setSeats: (role: Role, count: number) => void;
  processPayment: () => Promise<boolean>;
  provisionTenant: () => Promise<void>;
  resetRosterPassword: (userId: string, newPass: string) => Promise<{ success: boolean; error?: string }>;
  /**
   * Waits for the server; throws its message on failure. `newPassword` empty
   * keeps the user's current password — it's only reset when one is typed.
   */
  updateUserFields: (
    userId: string,
    firstName: string,
    lastName: string,
    newPassword: string,
    designation: string,
    roleType: "Manager" | "Member",
    status: "ACTIVE" | "INACTIVE",
    managerId?: string | null,
    email?: string,
    department?: User["department"],
    role?: "ADMIN" | "AGENT"
  ) => Promise<void>;
  setCurrentUserPasswordActive: () => void;
  /** Completes the forced-password-reset flow: verifies currentPassword server-side, then sets newPassword. */
  changeOwnPassword: (currentPassword: string, newPassword: string) => Promise<{ success: boolean; error?: string }>;
  // errorType distinguishes genuinely wrong credentials (401/403) from the
  // login endpoint's own rate limiter (429 — 10 attempts/15min, real and
  // enforced server-side) from the API being unreachable entirely (network
  // failure, CORS, or a 5xx — e.g. mid-deploy restart), so the login screen
  // can show an accurate message for each instead of blaming the password
  // for either a server outage or simply having tried too many times.
  // otp: the password was right but this device isn't trusted yet — a code
  // was emailed; finish with verifyLoginOtp.
  loginWithTempPassword: (
    email: string,
    pass: string
  ) => Promise<
    | { user: User }
    | { user: null; otp: { challengeId: string; maskedEmail: string } }
    | { user: null; otp?: undefined; errorType: "invalid_credentials" | "rate_limited" | "network" }
  >;
  /** Second step of password login. On failure, `error` is the server's message ("Incorrect code. 4 attempts left."). */
  verifyLoginOtp: (challengeId: string, code: string, trustDevice: boolean) => Promise<{ user: User } | { user: null; error: string }>;
  resendLoginOtp: (challengeId: string) => Promise<{ error?: string }>;
  /** "Sign in with Google" — on failure, `error` is the server's own message (e.g. wrong domain, no account). */
  loginWithGoogle: (credential: string) => Promise<{ user: User } | { user: null; error: string }>;
  logout: () => void;
  switchUserRole: (role: Role, userId?: string) => void;
  setActiveSystem: (system: SystemType) => void;

  // CRM actions
  /** Saved on the server first; resolves with the server's refusal as `error`. */
  addLead: (lead: Omit<Lead, "id" | "status" | "kycVerified" | "logs"> & { initialStatus?: LeadStatus; initialNote?: string }) => Promise<{ success: boolean; error?: string }>;
  /** Saved on the server first; rejects with the server's refusal. */
  updateLeadStatus: (
    leadId: string,
    status: LeadStatus,
    kycDocName?: string
  ) => Promise<void>;
  /** Data Calling's own, independent field (migration 030) — see updateLeadStatus for the main Lead Status. */
  updateCallStatus: (
    leadId: string,
    callStatus: CallStatus,
    /** Required for Connected and Not Reachable; null for Call Back / RNR. */
    callSubStatus: CallSubStatus | null | undefined,
    /** Required — saved as the lead's note with the update. */
    note: string
  ) => Promise<void>;
  reassignLead: (leadId: string, newAgent: string, note: string) => Promise<void>;
  /** Saves the lead's current note; resolves with the updated lead (or null for a local-only lead). */
  updateLeadNote: (leadId: string, note: string) => Promise<Lead | null>;
  connectMeta: () => Promise<void>;
  disconnectMeta: () => void;

  // Property actions
  addProperty: (property: Omit<Property, "id" | "membersCount">) => Promise<{ success: boolean; error?: string }>;
  addResaleUnit: (unit: Omit<ResaleUnit, "id">) => void;

  // Reimbursement actions
  addReimbursementClaim: (claim: Omit<ReimbursementClaim, "id" | "status" | "date">) => void;
  approveClaim: (id: string) => void;
  rejectClaim: (id: string) => void;

  // HRMS actions
  punchIn: (lat: number, lng: number) => Promise<{ success: boolean; error?: string }>;
  punchOut: () => Promise<{ success: boolean; error?: string }>;
  submitRegularization: (timesheetId: string, requestedIn: string, requestedOut: string, reason: string) => void;
  approveRegularization: (timesheetId: string) => void;
  rejectRegularization: (timesheetId: string) => void;

  // Finance actions
  verifyKYC: (leadId: string) => void;
  addInvoice: (leadId: string, clientName: string, baseAmount: number, projectName?: string) => { success: boolean; error?: string };
  generateInvoice: (invoiceId: string) => void;
  markInvoicePaid: (invoiceId: string) => void;

  // CRUD actions for Admin
  /** Waits for the server; throws its message (e.g. email already in use) on failure. */
  addTeamMember: (user: Omit<User, "id" | "created_at" | "updated_at">) => Promise<void>;
  /** Waits for the server; throws its message on failure. `handover` is required when the user holds leads. */
  /** Make a user Inactive — one-way; nothing they hold moves (users are never deleted). */
  deactivateTeamMember: (userId: string) => Promise<void>;
  deleteLead: (leadId: string) => void;
  removeLeadsLocally: (leadIds: string[]) => void;
  /** Hides leads from the Data Calling list here (they stay in Leads). */
  removeFromDataCallingLocally: (leadIds: string[]) => void;
  editLead: (leadId: string, updatedFields: Partial<Lead>) => void;
  deleteProperty: (propertyId: string) => void;
  editProperty: (propertyId: string, updatedFields: Partial<Property>) => void;
  deleteInvoice: (invoiceId: string) => void;
  deleteClaim: (claimId: string) => void;

  // Connection settings
  setOnlineStatus: (status: boolean) => void;
  triggerSync: () => Promise<void>;

  // Notification actions
  addNotification: (notification: Omit<Notification, "id" | "timestamp" | "read">) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: (system?: SystemType) => void;
  clearNotifications: (system?: SystemType) => Promise<void>;

  // Calendar actions
  addCalendarEvent: (event: Omit<CalendarEvent, "id">) => void;
  addFollowupCall: (input: { scheduledAt: string; leadId?: string; leadName: string; phone?: string; callType: "CALLBACK" | "MEETING" | "SITE_VISIT"; assignedToName: string; rescheduleReason?: string; logActivity?: boolean }) => Promise<void>;
  deleteCalendarEvent: (id: string) => void;
}

const AppContext = createContext<(AppState & AppActions) | undefined>(undefined);

// All mock/demo seed data (INITIAL_LEADS, INITIAL_PROPERTIES, etc.) was removed here — every
// domain is fetched from the real API now. See loadAllRealData() below and the 2026-07-21+
// entries in IMPLEMENTATIONS.md. The functions below map each API response shape to the
// frontend's existing (pre-backend) type shapes, so downstream components didn't need to change.

function mapApiUserToFrontendUser(apiUser: ApiUser): User {
  return {
    id: apiUser.id,
    name: `${apiUser.first_name}${apiUser.last_name ? " " + apiUser.last_name : ""}`,
    email: apiUser.email,
    company_email: apiUser.email,
    role: apiUser.role,
    passwordStatus: apiUser.must_reset_password ? "TEMPORARY" : "ACTIVE",
    first_name: apiUser.first_name,
    last_name: apiUser.last_name || undefined,
    designation: apiUser.designation || undefined,
    // Marketing and HR aren't part of a sales team, so no Manager/Member rules apply to them.
    role_type: isViewOnly(apiUser) ? undefined : apiUser.role_type === "MANAGER" ? "Manager" : apiUser.role_type === "MEMBER" ? "Member" : undefined,
    department: (apiUser.department as User["department"]) || undefined,
    status: "ACTIVE",
    canViewCampaigns: apiUser.can_view_campaigns ?? false
  };
}

// Exported so LeadDashboard's server-paginated table can map its own
// directly-fetched pages without duplicating this logic — every other
// caller still goes through the full-array AppContext load.
export function mapApiLeadToFrontendLead(row: ApiLeadRow): Lead {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email || "",
    status: dbCodeToFrontendStatus(row.status_code),
    isUnassignedInSystem: row.status_code === "UNASSIGNED",
    kycVerified: false, // not included in the leads list endpoint yet
    assignedAgent: row.assigned_agent_name,
    assignedAgentId: row.assigned_agent_id,
    previousAgent: row.previous_agent_name || undefined,
    reassignedAt: row.reassigned_at || undefined,
    notes: row.notes || undefined,
    notesUpdatedAt: row.notes_updated_at || undefined,
    notesUpdatedBy: row.notes_updated_by_name || undefined,
    logs: row.logs.map(l => ({ message: l.message, timestamp: l.timestamp, user: l.user })),
    historyNotLoaded: Math.max(0, (row.log_count ?? row.logs.length) - row.logs.length),
    source: row.source || undefined,
    subSource: row.sub_source || undefined,
    removedFromDataCalling: !!row.removed_from_data_calling_at,
    revivedAt: row.revived_at || undefined,
    uploadedByName: row.uploaded_by_name || undefined,
    ...normalizeCallResult(row.call_status, row.call_sub_status),
    rnrCallCount: row.rnr_call_count != null ? Number(row.rnr_call_count) || undefined : undefined,
    callStatusAt: row.call_status_at || undefined,
    campaign: row.campaign || undefined,
    metaPageName: row.meta_page_name || undefined,
    metaFormId: row.meta_form_id || undefined,
    metaAdId: row.meta_ad_id || undefined,
    property: row.property_name || row.data_calling_property_name || undefined,
    dataCallingPropertyId: row.data_calling_property_id || undefined,
    dataCallingProperty: row.data_calling_property_name || undefined,
    leadScore: row.lead_score ?? undefined,
    assignedAt: row.assigned_at || undefined,
    firstResponseAt: row.first_response_at || undefined,
    createdAtStr: row.created_at,
    deadLeadCallDays: Number(row.dead_lead_call_days ?? 0),
    reachedFollowupOrSiteVisit: row.reached_followup_or_site_visit === true,
    missedTaskCount: row.missed_task_count,
    taskDueAt: row.task_due_at ?? undefined
  };
}

// Exported so the Settings "Manage Users" table's server-paginated fetch can
// map its own directly-fetched page without duplicating this logic — same
// convention as mapApiLeadToFrontendLead/mapApiCalendarEventToFrontend above.
// Every other users consumer (dropdowns, name resolution, this file's own
// bulk load) still goes through the full-array AppContext load.
export function mapApiUserDirectoryEntryToFrontendUser(row: ApiUserDirectoryEntry): User {
  return {
    id: row.id,
    name: `${row.first_name}${row.last_name ? " " + row.last_name : ""}`,
    email: row.email,
    company_email: row.email,
    role: row.role as Role,
    passwordStatus: "ACTIVE",
    first_name: row.first_name,
    last_name: row.last_name || undefined,
    designation: row.designation || undefined,
    role_type: row.role_type === "MANAGER" ? "Manager" : row.role_type === "MEMBER" ? "Member" : undefined,
    department: (row.department as User["department"]) || undefined,
    managerId: row.manager_id || undefined,
    managerName: row.manager_name || undefined,
    status: "ACTIVE",
    canBulkUploadCrmLeads: row.can_bulk_upload_crm_leads ?? false,
    canBulkChangeLeadProperty: row.can_bulk_change_lead_property ?? false
  };
}

// "₹1.255 Cr" / "₹85 L" — precise enough that re-saving an edited property
// (which sends this string back through parsePriceToValue) keeps the price.
function formatPriceValue(value: string | null, priceType: string | null): string | undefined {
  if (!value) return undefined;
  const rupees = Number(value);
  if (!Number.isFinite(rupees)) return undefined;
  const trim = (n: number, digits: number) => String(Number(n.toFixed(digits)));
  const formatted = rupees >= 1e7 ? `₹${trim(rupees / 1e7, 4)} Cr` : `₹${trim(rupees / 1e5, 2)} L`;
  return priceType === "STARTING_FROM" ? `${formatted}+` : formatted;
}

export function mapApiPropertyToFrontend(row: ApiPropertyRow): Property {
  return {
    id: row.id,
    name: row.name,
    developer: row.developer,
    location: row.location,
    locality: row.locality || undefined,
    zone: row.zone || undefined,
    createdAt: row.created_at,
    price: formatPriceValue(row.price_value, row.price_type),
    priceType: row.price_type === "STARTING_FROM" ? "Starting From" : row.price_type === "ABSOLUTE" ? "Absolute" : undefined,
    type: row.property_type,
    propertyStatus: row.property_status || undefined,
    membersCount: row.team_members.length,
    assignedTeam: row.team_members.length > 0
      ? row.team_members.map(m => ({ userId: m.userId, name: m.name, percentage: m.percentage ?? undefined }))
      : undefined,
    description: row.description || undefined,
    possessionDate: row.possession_date || undefined,
    landParcel: row.land_parcel || undefined,
    towers: row.towers || undefined,
    structure: row.structure || undefined,
    amenities: row.amenities || undefined,
    contactNumber: row.contact_number || undefined,
    mapUrl: row.map_url || undefined,
    websiteUrl: row.website_url || undefined,
    brochureUrl: row.brochure_url || undefined,
    leadRegistrationUrl: row.lead_registration_url || undefined,
    tags: row.tags || undefined,
    mediaFileNames: row.media_file_names || undefined,
    teamAssignmentMode: row.team_assignment_mode,
    leadAssignmentMode: row.lead_assignment_mode || undefined,
    kind: row.kind
  };
}

// Inverse of formatPriceValue: turns the Add/Edit Property forms' free-text
// price back into rupees for the API. Unparseable text is omitted (the forms
// validate it first, so that only happens for legacy values).
// Understands units ("85 Lakh", "1.91 Cr", "₹45,00,000"); see parseIndianPrice.
function parsePriceToValue(price?: string): number | undefined {
  if (!price) return undefined;
  return parseIndianPrice(price) ?? undefined;
}

export function mapApiResaleUnitToFrontend(row: ApiResaleUnitRow): ResaleUnit {
  return {
    id: row.id,
    property: row.property_name,
    builder: row.builder || "",
    location: row.location || "",
    price: row.price || "",
    description: row.description || "",
    listedBy: row.listed_by || "",
    contactNumber: row.contact_number || ""
  };
}

// Exported (same convention as mapApiLeadToFrontendLead) so the HRMS page's
// server-paginated attendance table can map a fetched page's rows itself,
// the same way LeadDashboard.tsx does for apiListLeadsPage, instead of
// needing the full attendanceRecords array AppContext still bulk-loads for
// other consumers' simple derived counts.
export function mapApiAttendanceToFrontend(row: ApiAttendanceRow): AttendanceRecord {
  return {
    employeeName: row.employee_name,
    email: row.email,
    designation: row.designation || "",
    presentDays: Number(row.present_days),
    totalDays: Number(row.total_days),
    onTime: Number(row.on_time_days),
    late: Number(row.late_days)
  };
}

const CLAIM_STATUS_MAP: Record<string, ReimbursementClaim["status"]> = { PENDING: "Pending", PAID: "Paid", REJECTED: "Rejected" };

export function mapApiReimbursementToFrontend(row: ApiReimbursementRow): ReimbursementClaim {
  return {
    id: row.id,
    title: row.title,
    type: row.claim_type,
    amount: Number(row.amount),
    status: CLAIM_STATUS_MAP[row.status] || "Pending",
    date: row.claim_date.slice(0, 10),
    agentName: row.agent_name,
    notes: row.notes || undefined
  };
}

const INVOICE_STATUS_MAP: Record<string, Invoice["status"]> = { DRAFT: "Draft", PAID: "Paid", OVERDUE: "Overdue" };
const COLLECTION_STATUS_MAP: Record<string, NonNullable<Invoice["collectionStatus"]>> = {
  PENDING: "Pending", PARTIALLY_COLLECTED: "Partially Collected", COLLECTED: "Collected"
};

export function mapApiInvoiceToFrontend(row: ApiInvoiceRow): Invoice {
  return {
    id: row.id,
    invoiceNumber: row.invoice_number || undefined,
    leadId: row.lead_id,
    clientName: row.client_name,
    baseAmount: Number(row.base_amount),
    cgst: Number(row.cgst),
    sgst: Number(row.sgst),
    totalAmount: Number(row.total_amount),
    status: INVOICE_STATUS_MAP[row.status] || "Draft",
    createdAt: row.created_at,
    dueDate: row.due_date.slice(0, 10),
    developerName: row.developer_name || undefined,
    projectName: row.project_name || undefined,
    unitNo: row.unit_no || undefined,
    unitDimension: row.unit_dimension || undefined,
    brokerageType: row.brokerage_type === "PERCENTAGE" ? "Percentage" : row.brokerage_type === "FLAT" ? "Flat" : undefined,
    brokerageRate: row.brokerage_rate || undefined,
    collectionStatus: COLLECTION_STATUS_MAP[row.collection_status] || "Pending",
    collectedAmount: Number(row.collected_amount)
  };
}

// Exported so NotificationBell can map its own server-fetched pages
// (apiListNotificationsPage) the same way AppContext's bulk load does — see
// LeadDashboard's equivalent use of mapApiLeadToFrontendLead.
export function mapApiNotificationToFrontend(row: ApiNotificationRow): Notification {
  return {
    id: row.id,
    system: row.system,
    category: row.category as NotificationCategory,
    title: row.title,
    message: row.message,
    timestamp: row.created_at,
    read: row.read,
    leadId: row.lead_id || undefined,
    link: row.link || undefined
  };
}

// Exported so the CRM/Admin calendar pages' server-range-fetched pages can
// map their own directly-fetched rows without duplicating this logic — same
// convention as mapApiLeadToFrontendLead above. Every other calendar
// consumer (HRMS/Finance pages, this file's own bulk load) still goes
// through the full-array AppContext load.
export function mapApiCalendarEventToFrontend(row: ApiCalendarEventRow): CalendarEvent {
  return {
    id: row.id,
    system: row.system,
    type: row.event_type as CalendarEventType,
    title: row.title,
    date: row.event_date.slice(0, 10),
    time: row.event_time || undefined,
    description: row.description || undefined,
    leadId: row.lead_id || undefined,
    employeeNames: row.attendee_names.length > 0 ? row.attendee_names : undefined,
    createdBy: row.created_by_name || undefined,
    amount: row.amount ? Number(row.amount) : undefined
  };
}

const TIMESHEET_STATUS_MAP: Record<string, TimesheetLog["status"]> = {
  FULL_DAY: "Full Day", HALF_DAY: "Half Day", REGULARIZATION_PENDING: "Regularization Pending", REGULARIZED: "Regularized"
};

// Exported for the same reason as mapApiAttendanceToFrontend above — the
// HRMS page's server-paginated timesheet tables map each fetched page
// themselves rather than needing the full timesheets array.
export function mapApiTimesheetToFrontend(row: ApiTimesheetRow): TimesheetLog {
  return {
    id: row.id,
    userId: row.user_id,
    userName: row.user_name,
    date: row.work_date.slice(0, 10),
    punchIn: row.punch_in,
    punchOut: row.punch_out || undefined,
    punchInLat: row.punch_in_lat ? Number(row.punch_in_lat) : undefined,
    punchInLng: row.punch_in_lng ? Number(row.punch_in_lng) : undefined,
    durationHours: row.duration_hours ? Number(row.duration_hours) : undefined,
    status: TIMESHEET_STATUS_MAP[row.status] || "Half Day",
    regularizationRequest: row.regularization_id
      ? {
          requestedIn: row.requested_in!,
          requestedOut: row.requested_out!,
          reason: row.reason!,
          submittedAt: row.submitted_at!
        }
      : undefined
  };
}

function mapApiTenantSettingsToFrontend(row: ApiTenantSettings): TenantSettings {
  return {
    officeLat: Number(row.office_lat),
    officeLng: Number(row.office_lng),
    geofenceRadiusMeters: row.geofence_radius_meters,
    halfDayThresholdHours: Number(row.half_day_threshold_hours),
    gstRate: Number(row.gst_rate),
    invoiceDueDays: row.invoice_due_days,
    eodReportTime: row.eod_report_time
  };
}

function mapApiAdSpendToFrontend(row: ApiAdSpendRow): AdSpendRecord {
  return {
    id: row.id,
    platform: row.platform === "META" ? "Meta" : "Google",
    accountName: row.account_name,
    property: row.property_name || undefined,
    date: row.spend_date.slice(0, 10),
    spend: Number(row.spend),
    leadsGenerated: row.leads_generated,
    impressions: row.impressions === null || row.impressions === undefined ? null : Number(row.impressions),
    clicks: row.clicks === null || row.clicks === undefined ? null : Number(row.clicks),
    campaignStatus: row.campaign_status || undefined
  };
}

function mapApiAdLevelSpendToFrontend(row: ApiAdLevelSpendRow): AdLevelSpendRecord {
  return {
    platform: row.platform === "META" ? "Meta" : "Google",
    adId: row.ad_id,
    adName: row.ad_name,
    creativeName: row.creative_name || undefined,
    adType: row.ad_type || undefined,
    adSetName: row.ad_set_name,
    campaignId: row.campaign_id,
    campaignName: row.campaign_name,
    campaignStatus: row.campaign_status,
    date: row.spend_date.slice(0, 10),
    spend: Number(row.spend),
    leadsGenerated: row.leads_generated
  };
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Subscription Configuration State - default to active subscription for easy demoing!
  const [adminSeats, setAdminSeats] = useState(1);
  const [financeSeats, setFinanceSeats] = useState(1);
  const [agentSeats, setAgentSeats] = useState(12);
  const [isPaid, setIsPaid] = useState(true);
  const [isProvisioned, setIsProvisioned] = useState(true);

  // Authentication & Users State
  const [users, setUsers] = useState<User[]>([]); // fetched from the real API — see loadAllRealData below
  
  // No more hardcoded pre-logged-in user — a real session (real login, or a
  // token restored from a previous session) is required. See `authLoading` /
  // the session-restore effect below and RequireAuth in dashboard/layout.tsx.
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  // Set during render (not in an effect) so the pages rendered below this
  // provider already mask — or don't — on their very first paint.
  setPhoneMaskingUser(currentUser);
  const [authLoading, setAuthLoading] = useState(true);
  const [activeRole, setActiveRole] = useState<Role>("ADMIN");
  const [activeSystem, setActiveSystem] = useState<SystemType>("ADMIN");
  const [showLoginSplash, setShowLoginSplash] = useState(false);

  // Core Module States — all fetched from the real API now (see the
  // session-restore effect and loadAllRealData below). Empty until a real
  // session exists; nothing here falls back to mock data anymore.
  // Raw state holds EVERY lead regardless of source — mutations (reassign,
  // status update, KYC, create) must be able to find/update any lead no
  // matter where it came from. The public `leads` and `dataCallingLeads`
  // context values below are derived, mutually-exclusive views over this:
  // Data Calling is a separate cold-outreach pipeline (bulk-uploaded
  // contact lists) from the rest of the CRM's real, ad-driven leads, so a
  // bulk-uploaded lead must show on Data Calling and NOWHERE else — not in
  // the main Leads dashboard, not in Reports/Campaign Analytics totals.
  const [allLeads, setAllLeads] = useState<Lead[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);
  const [resaleUnits, setResaleUnits] = useState<ResaleUnit[]>([]);
  // Sales dashboard's Pending Tasks queue — server-merged (see
  // apiGetPendingTasks), scoped entirely server-side off the session. Kept
  // out of loadAllRealData's own Promise.allSettled batch and given its own
  // effect below (watching leadsChangedSignal) instead, since a changed
  // lead/follow-up should refetch this live, the same way LeadDashboard's
  // own server-paginated fetch already does.
  const [pendingTasks, setPendingTasks] = useState<ApiPendingTaskRow[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);
  const [reimbursements, setReimbursements] = useState<ReimbursementClaim[]>([]);
  const [timesheets, setTimesheets] = useState<TimesheetLog[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([]);
  // Kept when its agent signs out, so signing out is no way around the form, but
  // shown only to that agent (never over the sign-in page or to the next person).
  const [openCallAttempt, setPendingCallAttempt] = useState<ApiCallAttemptRow | null>(null);
  const pendingCallAttempt = openCallAttempt && openCallAttempt.caller_user_id === currentUser?.id ? openCallAttempt : null;
  const [adSpendRecords, setAdSpendRecords] = useState<AdSpendRecord[]>([]);
  const [adLevelSpendRecords, setAdLevelSpendRecords] = useState<AdLevelSpendRecord[]>([]);
  const [adSpendLoad, setAdSpendLoad] = useState<LoadState>(NO_LOAD_YET);
  const [adLevelSpendLoad, setAdLevelSpendLoad] = useState<LoadState>(NO_LOAD_YET);

  // True from the moment a session starts (fresh login or a restored one)
  // until loadAllRealData's first pass for it finishes. Login/session-restore
  // no longer block navigation on this (see loginWithTempPassword and the
  // mount effect below) — they set authLoading false and let the user into
  // the app as soon as their identity is known, with every domain list
  // still empty for a moment while it loads in the background. Pages can
  // read this to tell "still loading" apart from "genuinely no leads yet"
  // instead of flashing an empty state — real skeleton loading UI is the
  // next piece of work, this flag is what it hooks into.
  const [isDataLoading, setIsDataLoading] = useState(true);
  // See dataLoadError on AppContextType — distinct from an empty org.
  const [dataLoadError, setDataLoadError] = useState(false);

  // Campaign spend (per campaign, and per ad). Each list loads on its own, so
  // one failing doesn't empty the other. Never throws: a failure is reported
  // through the load states and the previous rows stay.
  // Only the newest run counts, so a slow older one can't undo a Retry.
  const campaignRunRef = useRef(0);
  const dataRunRef = useRef(0);
  const reloadCampaignData = async () => {
    const run = ++campaignRunRef.current;
    const isLatest = () => run === campaignRunRef.current;
    setAdSpendLoad(loadRetrying);
    setAdLevelSpendLoad(loadRetrying);
    await Promise.all([
      apiListAdSpend()
        .then(rows => { if (!isLatest()) return; setAdSpendRecords(rows.map(mapApiAdSpendToFrontend)); setAdSpendLoad(loadFinished()); })
        .catch(err => { console.warn("Could not load campaign spend:", err); if (isLatest()) setAdSpendLoad(loadFailed); }),
      apiListAdLevelSpend()
        .then(rows => { if (!isLatest()) return; setAdLevelSpendRecords(rows.map(mapApiAdLevelSpendToFrontend)); setAdLevelSpendLoad(loadFinished()); })
        .catch(err => { console.warn("Could not load ad-level spend:", err); if (isLatest()) setAdLevelSpendLoad(loadFailed); })
    ]);
  };

  // Signed out: everything loaded for that person goes back to its starting
  // value, so the next person on this tab, who may have less access, never sees
  // it. Replies still on their way are refused in apiClient (signOutCount), and
  // the run counters stop an old load from reporting into the next session.
  // (Held call feedback clears in its own effect; the open call-feedback form
  // stays for the same person, see openCallAttempt.)
  useEffect(() => {
    if (currentUser) return;
    campaignRunRef.current += 1;
    dataRunRef.current += 1;
    setAllLeads([]);
    setUsers([]);
    setProperties([]);
    setResaleUnits([]);
    setPendingTasks([]);
    setNotifications([]);
    setAttendanceRecords([]);
    setReimbursements([]);
    setTimesheets([]);
    setInvoices([]);
    setCalendarEvents([]);
    setAdSpendRecords([]);
    setAdLevelSpendRecords([]);
    setAdSpendLoad(NO_LOAD_YET);
    setAdLevelSpendLoad(NO_LOAD_YET);
    setTenantSettings(null);
    setMetaConnected(false);
    setIsDataLoading(true);
    setDataLoadError(false);
  }, [currentUser]);

  // Real backend integration (Taskezy-Server) — every domain below is fetched
  // from the real database. Nothing in this file falls back to mock data.
  const loadAllRealData = async (user?: User | null) => {
    // A load left over from the person who just signed out must not fill in, or
    // fail, the next person's session. With two loads for the same person
    // (pull-to-refresh), both fill the lists and the newest reports the state.
    const startedIn = getSignOutCount();
    const isSignedOut = () => getSignOutCount() !== startedIn;
    const run = ++dataRunRef.current;
    const isOld = () => isSignedOut() || run !== dataRunRef.current;
    setIsDataLoading(true);
    setDataLoadError(false);
    // /ad-spend and /meta/connections are Admin + Marketing only (same as
    // Campaigns, see layout.tsx's checkUserAccess) — other roles keep the
    // empty defaults rather than eating a guaranteed 403.
    const canSeeCampaigns = user?.role === "ADMIN" || isMarketing(user);
    // Asked for first, not after every lead: Campaigns only needs these, and
    // the last calls of a load are the ones the rate limit refuses.
    const campaignData = canSeeCampaigns ? reloadCampaignData() : Promise.resolve();
    try {
      // Each list loads on its own (allSettled): one failing endpoint — e.g.
      // a 500 or 429 on resale units — used to throw away EVERY list and
      // show the whole CRM as empty. Now only that list stays empty.
      // HRMS/Finance lists are skipped entirely while CRM_ONLY_MODE hides
      // those modules (5 fewer requests on every load) — invoices and
      // calendar events included: their only reachable consumers are
      // dashboard/finance and dashboard/hrms, both Access-Denied while
      // CRM_ONLY_MODE is on (see layout.tsx's checkUserAccess), and the
      // real calendar pages (crm/calendar, admin/calendar) already fetch
      // their own date-range data instead of reading this bulk array.
      // Flipping CRM_ONLY_MODE back to false restores all five automatically.
      const skip = <T,>(empty: T) => Promise.resolve(empty);
      const [leadsR, usersR, propertiesR, resaleR, attendanceR, reimbursementsR, invoicesR, calendarR, timesheetsR, tenantR] = await Promise.allSettled([
        apiListAllLeads(),
        apiListUsers(),
        apiListProperties(),
        apiListResaleUnits(),
        CRM_ONLY_MODE ? skip([] as Awaited<ReturnType<typeof apiListAttendance>>) : apiListAttendance(),
        CRM_ONLY_MODE ? skip([] as Awaited<ReturnType<typeof apiListReimbursements>>) : apiListReimbursements(),
        CRM_ONLY_MODE ? skip([] as Awaited<ReturnType<typeof apiListInvoices>>) : apiListInvoices(),
        CRM_ONLY_MODE ? skip([] as Awaited<ReturnType<typeof apiListCalendarEvents>>) : apiListCalendarEvents(),
        CRM_ONLY_MODE ? skip([] as Awaited<ReturnType<typeof apiListTimesheets>>) : apiListTimesheets(),
        apiGetTenantSettings()
      ]);
      if (isSignedOut()) return;
      const failed: string[] = [];
      const use = <T,>(r: PromiseSettledResult<T>, name: string, apply: (v: T) => void) => {
        if (r.status === "fulfilled") apply(r.value);
        else { failed.push(name); console.warn(`Could not load ${name}:`, r.reason); }
      };
      use(leadsR, "leads", v => setAllLeads(v.map(mapApiLeadToFrontendLead)));
      use(usersR, "users", v => setUsers(v.map(mapApiUserDirectoryEntryToFrontendUser)));
      use(propertiesR, "properties", v => setProperties(v.map(mapApiPropertyToFrontend)));
      use(resaleR, "resale units", v => setResaleUnits(v.map(mapApiResaleUnitToFrontend)));
      use(attendanceR, "attendance", v => setAttendanceRecords(v.map(mapApiAttendanceToFrontend)));
      use(reimbursementsR, "reimbursements", v => setReimbursements(v.map(mapApiReimbursementToFrontend)));
      use(invoicesR, "invoices", v => setInvoices(v.map(mapApiInvoiceToFrontend)));
      use(calendarR, "calendar events", v => setCalendarEvents(v.map(mapApiCalendarEventToFrontend)));
      use(timesheetsR, "timesheets", v => setTimesheets(v.map(mapApiTimesheetToFrontend)));
      use(tenantR, "tenant settings", v => setTenantSettings(mapApiTenantSettingsToFrontend(v)));
      // The CRM can't work without these two — flag it so pages can say so.
      if (!isOld() && (failed.includes("leads") || failed.includes("users"))) setDataLoadError(true);

      // isDataLoading still covers the campaign lists too (Home, Reports, Settings).
      await campaignData;
      if (canSeeCampaigns) {
        try {
          const connections = await apiListMetaConnections();
          setMetaConnected(connections.some(c => c.status === "ACTIVE"));
        } catch {
          // Non-fatal — Connected Apps tab will still show real state on its own fetch.
        }
      }
    } catch (err) {
      // Server unreachable or session invalid. Nothing to fall back to
      // anymore — surfaced as empty lists in the UI, not fake data.
      console.warn("Could not load real data from the API:", err);
      if (!isOld()) setDataLoadError(true);
    } finally {
      if (!isOld()) setIsDataLoading(false);
    }
  };

  // Re-fetches just the ad-level rows (Campaign Deep Dive's Ad Set
  // Name/Ad creative Name/CPL columns) without reloading every other
  // domain — used to pick up new rows after a manual sync trigger.
  const refetchAdLevelSpend = async () => {
    const apiAdLevelSpend = await apiListAdLevelSpend();
    setAdLevelSpendRecords(apiAdLevelSpend.map(mapApiAdLevelSpendToFrontend));
    setAdLevelSpendLoad(loadFinished());
  };

  // Admin CRM Data Calling's bulk Excel upload. The server queues this
  // (jobs/queue.ts's bulk-import-leads worker — a real upload can be
  // 100k+ rows, too long to hold an HTTP request open) and returns a
  // jobId immediately; polling here keeps this function's contract
  // (await it, get the final counts back) identical to before, so
  // UploadLeadsModal/data-calling's page need no changes at all.
  // The API only returns counts (created/duplicates/skipped rows), not the
  // created leads themselves, so a full leads refetch afterward is what
  // actually brings the new rows into view — matches this file's
  // optimistic-update-elsewhere/refetch-here split, since there's no local
  // lead object to optimistically construct for rows the server assigned
  // via Round Robin/Percentage.
  const bulkImportLeads = async (input: BulkImportLeadsApiInput): Promise<BulkImportLeadsApiResult> => {
    const { jobId } = await apiStartBulkImportLeads(input);
    const result = await pollJob(() => apiGetBulkImportStatus(jobId));
    if (result.created > 0) {
      const apiLeads = await apiListAllLeads();
      setAllLeads(apiLeads.map(mapApiLeadToFrontendLead));
    }
    return result;
  };

  // Wakes the real Meta/Google ad-level sync jobs early (Campaign Deep
  // Dive's Sync button) instead of waiting for their 6h interval. Does not
  // bypass either platform's real rate limits — it only starts checking
  // for new data sooner, so the caller should keep polling refetchAdLevelSpend
  // for a while afterward rather than expecting an instant result.
  const triggerAdSpendSync = async () => {
    return apiTriggerAdSpendSync();
  };

  // Fired from two places — callTrigger.ts's in-memory return-watcher (the
  // common case: process survived the call) and this file's own
  // session-restore mount effect below (the process got killed mid-call
  // and this is a cold restart — see callTrigger.ts's PENDING_CALL_KEY for
  // how that case is still caught). Either way, creates the
  // PENDING_FEEDBACK row immediately — before CallFeedbackGate even
  // renders — so the block survives a further force-quit right after.
  const recordCallEnded = async (leadId: string, startedAt: string | undefined, durationSeconds: number) => {
    const attempt = await apiCreateCallAttempt({ leadId, channel: "CALL", startedAt, durationSeconds });
    setPendingCallAttempt(attempt);
  };

  // Fired when the agent returns to Taskezy after the WhatsApp button
  // opened wa.me (lib/callTrigger.ts's triggerLeadWhatsApp) — there's no
  // "message sent" signal to wait for, so this is the trigger itself, not
  // a confirmation of anything. CallFeedbackGate asks Yes/No from here.
  const recordWhatsAppOpened = async (leadId: string) => {
    const attempt = await apiCreateCallAttempt({ leadId, channel: "WHATSAPP" });
    setPendingCallAttempt(attempt);
  };

  const holdCallFeedbackOnLead = async () => {
    if (!pendingCallAttempt) return;
    await apiHoldCallAttempt(pendingCallAttempt.id);
    setPendingCallAttempt(null);
    refreshHeldCallFeedback();
  };

  // Feedback held on leads: listed in the "Call feedback pending" popup until
  // filled. Reloaded on login, whenever a popup opens or closes, and when an
  // admin/manager force-closes one.
  const [heldCallFeedback, setHeldCallFeedback] = useState<HeldCallFeedback[]>([]);
  const refreshHeldCallFeedback = () => {
    apiListHeldCallFeedback().then(setHeldCallFeedback).catch(() => { /* keep the last list */ });
  };
  useEffect(() => {
    if (!currentUser) { setHeldCallFeedback([]); return; }
    refreshHeldCallFeedback();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id, pendingCallAttempt?.id]);
  const openHeldCallFeedback = async (id: string) => {
    const attempt = await apiResumeCallAttempt(id);
    if (attempt.status === "PENDING_FEEDBACK") setPendingCallAttempt(attempt);
    refreshHeldCallFeedback();
  };

  // An action on a lead was refused because this agent still owes call
  // feedback for it (held on the lead after the screen stopped responding or
  // a force-close) — reopen that feedback form.
  useEffect(() => {
    const onFeedbackPending = (event: Event) => {
      const { attemptId } = (event as CustomEvent<{ attemptId: string }>).detail;
      apiResumeCallAttempt(attemptId)
        .then(attempt => { if (attempt.status === "PENDING_FEEDBACK") setPendingCallAttempt(attempt); })
        .catch((err) => console.warn("Could not reopen the pending call feedback:", err));
    };
    window.addEventListener(FEEDBACK_PENDING_EVENT, onFeedbackPending);
    return () => window.removeEventListener(FEEDBACK_PENDING_EVENT, onFeedbackPending);
  }, []);

  // While the call-feedback popup is open, ask the server once a minute
  // whether it's still open there — it may have been force-closed or
  // finished on another device. The live "call-attempt-resolved" event
  // above usually gets there first; this covers a dropped connection.
  useEffect(() => {
    const openId = pendingCallAttempt?.id;
    if (!openId) return;
    const timer = setInterval(() => {
      apiGetPendingCallAttempt()
        .then(current => { if (!current || current.id !== openId) setPendingCallAttempt(current); })
        .catch(() => { /* offline — keep the popup as it is */ });
    }, 60_000);
    return () => clearInterval(timer);
  }, [pendingCallAttempt?.id]);

  const submitCallFeedback = async (outcome: string, notes: string, scheduledAt?: string, rescheduleReason?: string) => {
    if (!pendingCallAttempt) return;
    try {
      await apiSubmitCallFeedback(pendingCallAttempt.id, { outcome, notes, scheduledAt, rescheduleReason });
    } catch (err) {
      // An older server refuses feedback for a call that was already closed
      // (e.g. force-closed by an admin). Nothing is left to save on this
      // popup then, so let the agent out instead of trapping them.
      if (!(err instanceof ApiRequestError && (err.status === 404 || /already submitted/i.test(err.message)))) throw err;
    }
    setPendingCallAttempt(null);
    // The status, note and next call are all saved by now (the server creates
    // the next call before answering) — reload this user's tasks straight away.
    refreshPendingTasksNow();
  };

  // On mount: if a token survived a page refresh, restore the session and
  // pull all real data. If not (or the server is down), currentUser stays
  // null and RequireAuth (dashboard/layout.tsx) redirects to /auth/login.
  useEffect(() => {
    if (!isApiSessionActive()) {
      setAuthLoading(false);
      return;
    }
    apiGetMe()
      .then((apiUser) => {
        const mapped = mapApiUserToFrontendUser(apiUser);
        // A temporary-password session left without setting a new password
        // (closed tab, reload, Back): the reset form needs the password they
        // typed, which is gone now, so sign them out and let them log in again.
        if (mapped.passwordStatus === "TEMPORARY") {
          apiLogout().catch(() => {});
          setAuthLoading(false);
          return;
        }
        setCurrentUser(mapped);
        setActiveRole(mapped.role);
        setActiveSystem(getDefaultSystem(mapped));
        // authLoading gates RequireAuth's redirect-to-login check, not the
        // page's own data — clear it as soon as identity is confirmed so a
        // page refresh doesn't re-block the whole app behind the same full
        // fetch loadAllRealData does (that was the other place, besides
        // fresh login, this app-wide stall was coming from). The fetch
        // itself still runs, just in the background — see isDataLoading.
        setAuthLoading(false);
        loadAllRealData(mapped);
        // Re-shows CallFeedbackGate after a force-quit/relaunch mid-feedback
        // — not just within the same in-memory session, and not just on the
        // same device: call_attempts.status = PENDING_FEEDBACK is scoped to
        // the AGENT (caller_user_id), not to whichever phone/browser created
        // it, so a call made on the mobile app and left unanswered must
        // still gate the web platform (or any other session) for that same
        // agent. Checked on every session restore regardless of platform —
        // only STARTING a new call stays native/allowlisted-web-only (see
        // canTriggerLeadCall), finishing one someone else started does not.
        //
        // Backend-authoritative check first: if there's already an
        // unresolved PENDING_FEEDBACK row, show that — never overwrite it
        // with a newer call's marker. Only once that comes back empty do we
        // fall back to callTrigger.ts's local pending-dial marker (a no-op
        // on any device/session that never actually dialed from it), which
        // catches the case the backend could never know about on its own:
        // the app process got killed mid-call before recordCallEnded ever
        // ran, so no row was created in the first place. See callTrigger.ts
        // for the full reasoning.
        apiGetPendingCallAttempt()
          .then(async (existing) => {
            if (existing) {
              setPendingCallAttempt(existing);
              consumePendingCallDial(); // superseded — don't also process it below
              return;
            }
            const pendingDial = consumePendingCallDial();
            if (pendingDial) {
              const durationSeconds = Math.max(0, Math.round((Date.now() - new Date(pendingDial.startedAt).getTime()) / 1000));
              await recordCallEnded(pendingDial.leadId, pendingDial.startedAt, durationSeconds);
            }
          })
          .catch((err) => console.warn("Could not check for a pending call-feedback gate:", err));
      })
      .catch(() => {
        clearApiSession();
        setAuthLoading(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // An admin changed this person's access (lib/accessChange.ts): signed out
  // here too, and the layout then sends them to the login page.
  useEffect(() => onAccessChange(() => {
    clearApiSession();
    setCurrentUser(null);
  }), []);

  // Connectivity & Edge Sync Simulation
  const [isOnline, setIsOnline] = useState(true);
  const [pendingSyncQueue, setPendingSyncQueue] = useState<any[]>([]);
  const [isSyncing, setIsSyncing] = useState(false);
  // Reflects whether any meta_connections row is ACTIVE — set on initial load
  // for ADMINs (see loadAllRealData) and refreshed after Connect/Disconnect.
  const [metaConnected, setMetaConnected] = useState(false);
  const [tenantSettings, setTenantSettings] = useState<TenantSettings | null>(null);

  const refreshMetaConnectionStatus = async () => {
    try {
      const connections = await apiListMetaConnections();
      setMetaConnected(connections.some(c => c.status === "ACTIVE"));
    } catch {
      // Non-admin or unreachable — leave metaConnected as-is.
    }
  };

  const updateTenantSettings = async (input: UpdateTenantSettingsInput): Promise<{ success: boolean; error?: string }> => {
    try {
      const updated = await apiUpdateTenantSettings(input);
      setTenantSettings(mapApiTenantSettingsToFrontend(updated));
      return { success: true };
    } catch (err) {
      return { success: false, error: err instanceof ApiRequestError ? err.message : "Could not save settings." };
    }
  };

  // Update online state event listener
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  // One-time browser-autoplay unlock (see notificationSound.ts) — attaches
  // once on mount, independent of the SSE connection lifecycle below.
  useEffect(() => {
    return initNotificationSoundUnlock();
  }, []);

  // Bumped whenever the server says a lead changed (see the "leads-changed"
  // SSE listener below) — pages with their own server-paginated lead fetch
  // (LeadDashboard) list this in their fetch effect's deps to refetch their
  // current page live, without ever holding the full leads list themselves.
  const [leadsChangedSignal, setLeadsChangedSignal] = useState(0);
  const leadsChangedQueueRef = useRef<Set<string>>(new Set());
  const leadsChangedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Debounces just the SOUND for a burst of "notification" events (e.g. a
  // bulk import's per-agent summaries arriving close together) to one play,
  // not one per event — the notification list itself still updates live,
  // unthrottled, per event below.
  const pendingSoundRef = useRef<{ category: string; system: string } | null>(null);
  const notificationSoundTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Bumped only by triggerManualRefresh (pull-to-refresh) — distinct from
  // leadsChangedSignal, which is specifically about live lead-changed SSE
  // events. Any page with its own server-paginated fetch (Call Log,
  // Properties, Resale, HRMS, Finance, Manage Users, either Calendar) should
  // list this in its fetch effect's deps so pull-to-refresh actually
  // refetches what's on screen there too, not just the global context state
  // loadAllRealData covers.
  const [manualRefreshSignal, setManualRefreshSignal] = useState(0);
  const triggerManualRefresh = () => {
    clearReadCache(); // a refresh the user asked for always goes to the server
    setLeadsChangedSignal((s) => s + 1);
    setManualRefreshSignal((s) => s + 1);
    loadAllRealData(currentUser);
  };

  // Fetched once per login (plus pull-to-refresh via manualRefreshSignal),
  // not on every live leadsChangedSignal bump — a real production check
  // found this can be a multi-MB response (thousands of still-untouched
  // "New Lead" leads each becoming their own task), so refetching it on
  // every single lead/follow-up change anywhere in the company was too
  // expensive. Same "fetch at login, refresh on pull-to-refresh" cadence
  // leads themselves already use.
  useEffect(() => {
    if (!currentUser) return;
    let cancelled = false;
    apiGetPendingTasks()
      .then(result => { if (!cancelled) setPendingTasks(result); })
      .catch(() => { /* leave the previous tasks showing on a transient failure */ });
    return () => { cancelled = true; };
  }, [currentUser, manualRefreshSignal]);

  // ── Live refresh ─────────────────────────────────────────────────────────
  // The server's `data-changed` event names the areas that changed (only
  // changes this user can see). They are applied as one version bump per area
  // 0.5s later (plus the server's own 0.3s grouping ≈ 1s end to end), and
  // while changes keep coming, at most every 3s — a burst of edits costs each
  // screen one refetch every few seconds, not one per edit.
  const LIVE_REFRESH_DELAY_MS = 500;
  const LIVE_REFRESH_MIN_GAP_MS = 3000;
  const [dataVersion, setDataVersion] = useState<DataVersion>(EMPTY_DATA_VERSION);
  const pendingTopicsRef = useRef<Set<DataTopic>>(new Set());
  const topicsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastLiveRefreshRef = useRef(0);
  const bumpTopics = (topics: DataTopic[]) => {
    // Saved copies go old now, before the pages refetch below (lib/readCache.ts).
    markReadCacheOld(topics);
    topics.forEach((t) => pendingTopicsRef.current.add(t));
    if (topicsTimerRef.current) return;
    const wait = Math.max(LIVE_REFRESH_DELAY_MS, lastLiveRefreshRef.current + LIVE_REFRESH_MIN_GAP_MS - Date.now());
    topicsTimerRef.current = setTimeout(() => {
      topicsTimerRef.current = null;
      lastLiveRefreshRef.current = Date.now();
      const batch = Array.from(pendingTopicsRef.current);
      pendingTopicsRef.current.clear();
      setDataVersion((prev) => {
        const next = { ...prev };
        batch.forEach((t) => { next[t] = prev[t] + 1; });
        return next;
      });
      if (batch.includes("leads")) setLeadsChangedSignal((s) => s + 1);
    }, wait);
  };
  const bumpTopicsRef = useRef(bumpTopics);
  bumpTopicsRef.current = bumpTopics;

  const refreshPendingTasksNow = () => {
    apiGetPendingTasks().then(setPendingTasks).catch(() => { /* keep the previous tasks */ });
  };
  // The user's own status change / new follow-up: refresh their Pending Tasks
  // shortly after the server confirms, instead of waiting out the 30s cap
  // (which stays for everyone else's changes). Several saves close together
  // = one refresh after the last one.
  const ownTasksTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshOwnTasksSoon = () => {
    if (ownTasksTimerRef.current) clearTimeout(ownTasksTimerRef.current);
    ownTasksTimerRef.current = setTimeout(() => {
      ownTasksTimerRef.current = null;
      refreshPendingTasksNow();
    }, 1500);
  };

  // Shared lists held here refresh on their own areas' changes, capped so a
  // busy team can't make every screen download them over and over: pending
  // tasks can be multi-MB (see above) → at most every 30s.
  useThrottledOnChange(dataVersion.tasks + dataVersion.leads + dataVersion.followups, 30_000, () => {
    if (!currentUser) return;
    apiGetPendingTasks().then(setPendingTasks).catch(() => { /* keep the previous tasks */ });
  });
  useThrottledOnChange(dataVersion.users, 5_000, () => {
    if (!currentUser) return;
    apiListUsers().then((rows) => setUsers(rows.map(mapApiUserDirectoryEntryToFrontendUser))).catch(() => { /* keep the previous list */ });
  });
  useThrottledOnChange(dataVersion.properties, 5_000, () => {
    if (!currentUser) return;
    apiListProperties().then((rows) => setProperties(rows.map(mapApiPropertyToFrontend))).catch(() => { /* keep the previous list */ });
  });
  // Bulk-loaded ad-spend records (Campaigns tab table, CSV export, Deep
  // Dive's base list) — loaded once at login otherwise, so without this a
  // completed Meta/Google sync never showed up on an already-open session
  // short of a manual reload. Admin + Marketing, same as the initial load, so a
  // Manager/Member session's adspend bump doesn't eat a guaranteed 403.
  useThrottledOnChange(dataVersion.adspend, 30_000, () => {
    if (!currentUser || (currentUser.role !== "ADMIN" && !isMarketing(currentUser))) return;
    apiListAdSpend().then((rows) => { setAdSpendRecords(rows.map(mapApiAdSpendToFrontend)); setAdSpendLoad(loadFinished()); }).catch(() => { /* keep the previous list */ });
  });
  // Full reload of the bulk-loaded leads (Data Calling, dashboard cards read
  // these) — only for bulk changes, where fetching each changed lead one by
  // one would flood the API. At most once a minute.
  const [allLeadsReloadSignal, setAllLeadsReloadSignal] = useState(0);
  useThrottledOnChange(allLeadsReloadSignal, 60_000, () => {
    if (!currentUser) return;
    apiListAllLeads().then((rows) => setAllLeads(rows.map(mapApiLeadToFrontendLead))).catch(() => { /* keep the previous list */ });
  });

  // Safety net for anything missed while the tab was in the background (or
  // the phone app was closed): coming back after 30s+ refreshes every area.
  useEffect(() => {
    if (!currentUser) return;
    let hiddenAt: number | null = null;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") { hiddenAt = Date.now(); return; }
      if (hiddenAt !== null && Date.now() - hiddenAt > 30_000) {
        bumpTopicsRef.current(ALL_DATA_TOPICS);
        setAllLeadsReloadSignal((s) => s + 1);
      }
      hiddenAt = null;
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [currentUser?.id]);

  // Reports this session's own active/idle state so Admin's Team Activity
  // page has something to show — see usePresenceHeartbeat.ts.
  usePresenceHeartbeat(!!currentUser);

  // Live notifications (Meta leads, etc.) over Server-Sent Events — one
  // connection per session, reopened whenever the signed-in user changes.
  // Each connection attempt mints a fresh one-time ticket first (see
  // apiClient's buildNotificationStreamUrl comment) — a ticket is single-use,
  // so EventSource's own built-in auto-reconnect (which just re-opens the
  // *same* URL) would fail every time after the first drop. onerror below
  // closes the dead connection and reconnects manually with a new ticket
  // instead of relying on that native behaviour.
  useEffect(() => {
    if (!currentUser) return;
    let cancelled = false;
    let source: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let streamDropped = false;

    const connect = async () => {
      if (cancelled) return;
      let ticket: string;
      try {
        ({ ticket } = await apiCreateNotificationStreamTicket());
      } catch {
        // Not signed in yet, or a transient failure — retry shortly rather
        // than leaving live notifications dead for the rest of the session.
        if (!cancelled) reconnectTimer = setTimeout(connect, 5000);
        return;
      }
      if (cancelled) return;

      // Native app only — same `${manufacturer} ${model}` label the
      // heartbeat sends (usePresenceHeartbeat.ts) and layout.tsx already
      // captures for push registration, so this connection and that
      // heartbeat correlate to the same per-device presence row. Web
      // leaves this undefined; the backend derives a label from the
      // browser's own User-Agent instead.
      let deviceLabel: string | undefined;
      if (Capacitor.isNativePlatform()) {
        deviceLabel = await Device.getInfo()
          .then((info) => `${info.manufacturer} ${info.model}`.trim())
          .catch(() => undefined);
      }
      if (cancelled) return;

      source = new EventSource(buildNotificationStreamUrl(ticket, deviceLabel));
      // After a dropped connection, catch up on anything sent while it was down.
      source.onopen = () => {
        setReadCacheLive(true); // other people's changes reach this tab from now on
        if (streamDropped) {
          streamDropped = false;
          bumpTopicsRef.current(ALL_DATA_TOPICS);
        }
      };

      source.addEventListener("data-changed", (event) => {
        const { topics } = JSON.parse((event as MessageEvent).data) as { topics: DataTopic[] };
        bumpTopicsRef.current(topics);
      });

      // Content-free: the payload is only { leadId }, never lead data. Pages
      // refetch their own page through the normal authorized API, which is
      // the only place access is decided — broadcasting data itself here
      // would mean re-deciding who-sees-what a second time, and any gap
      // between the two becomes a real leak. Queued + debounced so a bulk
      // import touching 100 leads causes one refetch, not 100.
      source.addEventListener("leads-changed", (event) => {
        const { leadId, bulk } = JSON.parse((event as MessageEvent).data) as { leadId?: string; bulk?: boolean };
        if (bulk) { setAllLeadsReloadSignal((s) => s + 1); return; }
        if (!leadId) return;
        leadsChangedQueueRef.current.add(leadId);
        if (leadsChangedTimerRef.current) clearTimeout(leadsChangedTimerRef.current);
        leadsChangedTimerRef.current = setTimeout(() => {
          const ids = Array.from(leadsChangedQueueRef.current);
          leadsChangedQueueRef.current.clear();
          // (Page refetches come from the matching `data-changed` event.)
          // Many leads at once (bulk reassign/delete): one capped full
          // reload instead of a request per lead, which could hit the
          // API's rate limit.
          if (ids.length > 20) { setAllLeadsReloadSignal((s) => s + 1); return; }
          // Keep the full bulk-loaded array (Reports, etc.) live too —
          // refetch each changed lead; a 404/403 means deleted or no longer
          // visible to this user, so drop it rather than leave it stale.
          // Any other failure (rate limit, network) keeps the lead as it was.
          ids.forEach((id) => {
            apiGetLead(id)
              .then((row) => {
                const mapped = mapApiLeadToFrontendLead(row);
                setAllLeads((prev) =>
                  prev.some((l) => l.id === mapped.id) ? prev.map((l) => (l.id === mapped.id ? mapped : l)) : [mapped, ...prev]
                );
              })
              .catch((err) => {
                if (err instanceof ApiRequestError && (err.status === 404 || err.status === 403)) {
                  setAllLeads((prev) => prev.filter((l) => l.id !== id));
                }
              });
          });
        }, 600);
      });

      // An admin/manager force-closed this user's call-feedback popup.
      source.addEventListener("call-attempt-resolved", (event) => {
        const { id } = JSON.parse((event as MessageEvent).data) as { id: string };
        setPendingCallAttempt(prev => (prev && prev.id === id ? null : prev));
        apiListHeldCallFeedback().then(setHeldCallFeedback).catch(() => {});
      });

      source.addEventListener("notification", (event) => {
        const row = JSON.parse((event as MessageEvent).data) as ApiNotificationRow;
        const notif = mapApiNotificationToFrontend(row);
        setNotifications(prev => (prev.some(n => n.id === notif.id) ? prev : [notif, ...prev]));

        // Debounced — see pendingSoundRef above. "Latest wins" if different
        // notification types land in the same burst.
        pendingSoundRef.current = { category: notif.category, system: notif.system };
        if (notificationSoundTimerRef.current) clearTimeout(notificationSoundTimerRef.current);
        notificationSoundTimerRef.current = setTimeout(() => {
          if (pendingSoundRef.current) playNotificationSound(pendingSoundRef.current.category, pendingSoundRef.current.system);
          pendingSoundRef.current = null;
        }, 600);

        // The notification itself was real-time, but until now nothing made the
        // CRM's actual leads list (table, KPI counts) catch up — a new Meta
        // lead wouldn't appear there until a manual page refresh. Fetch just
        // that one lead and merge it in instead of a full reload.
        if (notif.category === "NEW_LEAD" && notif.leadId) {
          apiGetLead(notif.leadId)
            .then((leadRow) => {
              const mapped = mapApiLeadToFrontendLead(leadRow);
              setAllLeads(prev => (prev.some(l => l.id === mapped.id) ? prev : [mapped, ...prev]));
            })
            .catch((err) => console.warn("Could not fetch the new lead for live update:", err));
        }
      });
      source.onerror = () => {
        setReadCacheLive(false);
        streamDropped = true;
        source?.close();
        source = null;
        if (!cancelled) reconnectTimer = setTimeout(connect, 3000);
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      source?.close();
      setReadCacheLive(false);
    };
  }, [currentUser?.id]);

  // Notification actions
  const addNotification = (notification: Omit<Notification, "id" | "timestamp" | "read">) => {
    const notif: Notification = {
      ...notification,
      id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      read: false
    };
    setNotifications(prev => [notif, ...prev]);
  };

  const markNotificationRead = (id: string) => {
    setNotifications(prev =>
      prev.flatMap(n => (n.id !== id ? [n] : isLeadActivity(n) ? [{ ...n, read: true }] : []))
    );
    if (isApiSessionActive() && isRealId(id)) {
      apiMarkNotificationRead(id).catch((err) => console.warn("Could not persist notification read-state to the database:", err));
    }
  };

  const markAllNotificationsRead = (system?: SystemType) => {
    setNotifications(prev =>
      prev.flatMap(n => (system && n.system !== system ? [n] : isLeadActivity(n) ? [{ ...n, read: true }] : []))
    );
    if (isApiSessionActive()) {
      apiMarkAllNotificationsRead(system).catch((err) => console.warn("Could not persist mark-all-read to the database:", err));
    }
  };

  // Throws if the server delete fails, so the caller can tell the user nothing was cleared.
  const clearNotifications = async (system?: SystemType) => {
    if (isApiSessionActive()) await apiClearNotifications(system);
    setNotifications(prev => prev.filter(n => system && n.system !== system));
  };

  // Calendar actions
  const addCalendarEvent = (event: Omit<CalendarEvent, "id">) => {
    const newEvent: CalendarEvent = {
      ...event,
      id: `cal-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    };
    setCalendarEvents(prev => [newEvent, ...prev]);

    if (isApiSessionActive()) {
      const attendeeUserIds = newEvent.employeeNames
        ?.map(name => users.find(u => u.name === name)?.id)
        .filter((id): id is string => Boolean(id));

      apiCreateCalendarEvent({
        system: newEvent.system,
        eventType: newEvent.type,
        title: newEvent.title,
        date: newEvent.date,
        time: newEvent.time,
        description: newEvent.description,
        leadId: newEvent.leadId && isRealId(newEvent.leadId) ? newEvent.leadId : undefined,
        amount: newEvent.amount,
        attendeeUserIds: attendeeUserIds?.length ? attendeeUserIds : undefined
      })
        .then((created) => {
          setCalendarEvents(prev => prev.map(e => (e.id === newEvent.id ? mapApiCalendarEventToFrontend(created) : e)));
        })
        .catch((err) => console.warn("Could not persist new calendar event to the database:", err));
    }
  };

  // Writes to followup_calls alongside calendar_events (see addCalendarEvent
  // call sites for SITE_VISIT/FOLLOWUP reminders) — the followup_calls table
  // used to only ever contain whatever was seeded, since nothing wrote to it.
  // Resolves once saved. A Schedule Call ▾ booking (logActivity) rejects on
  // failure so its dropdown can show why; other callers keep the old
  // fire-and-forget behaviour.
  const addFollowupCall = (input: { scheduledAt: string; leadId?: string; leadName: string; phone?: string; callType: "CALLBACK" | "MEETING" | "SITE_VISIT"; assignedToName: string; rescheduleReason?: string; logActivity?: boolean }): Promise<void> => {
    const assignee = users.find(u => u.name === input.assignedToName);
    if (!isApiSessionActive() || !assignee) return Promise.resolve();
    const saved = apiCreateFollowup({
      scheduledAt: input.scheduledAt,
      leadId: input.leadId && isRealId(input.leadId) ? input.leadId : undefined,
      leadName: input.leadName,
      phone: input.phone,
      callType: input.callType,
      assignedToId: assignee.id,
      rescheduleReason: input.rescheduleReason,
      logActivity: input.logActivity
    })
      .then(() => {
        refreshOwnTasksSoon(); // the new call shows as Upcoming right away
      });
    if (input.logActivity) return saved;
    return saved.catch((err) => console.warn("Could not persist new follow-up to the database:", err));
  };

  const deleteCalendarEvent = (id: string) => {
    setCalendarEvents(prev => prev.filter(e => e.id !== id));
    if (isApiSessionActive() && isRealId(id)) {
      apiDeleteCalendarEvent(id).catch((err) => console.warn("Could not delete calendar event from the database:", err));
    }
  };

  // Dynamic Seat Changer
  const setSeats = (role: Role, count: number) => {
    if (count < 1) return;
    if (role === "ADMIN") setAdminSeats(count);
    else if (role === "FINANCE") setFinanceSeats(count);
    else if (role === "AGENT") setAgentSeats(count);
  };

  // Payment process simulation
  const processPayment = async () => {
    return new Promise<boolean>((resolve) => {
      setTimeout(() => {
        setIsPaid(true);
        resolve(true);
      }, 1500);
    });
  };

  // Zero-Touch Provisioning simulator
  const provisionTenant = async () => {
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        setIsProvisioned(true);
        resolve();
      }, 2000);
    });
  };

  // Roster Password manager (Force Reset) — sets newPass server-side, which
  // (per updatePasswordHash) also flips must_reset_password so the user is
  // required to set their own password on next login.
  const resetRosterPassword = async (userId: string, newPass: string): Promise<{ success: boolean; error?: string }> => {
    if (isApiSessionActive() && isRealId(userId)) {
      try {
        await apiResetUserPassword(userId, newPass);
      } catch (err) {
        return { success: false, error: err instanceof ApiRequestError ? err.message : "Could not reset the password. Please try again." };
      }
    }
    setUsers(prev => prev.map(u => (u.id === userId ? { ...u, tempPassword: newPass, passwordStatus: "TEMPORARY" } : u)));
    return { success: true };
  };

  // Admin Direct Member Editor
  const updateUserFields = async (
    userId: string,
    firstName: string,
    lastName: string,
    newPassword: string,
    designation: string,
    roleType: "Manager" | "Member",
    status: "ACTIVE" | "INACTIVE",
    managerId?: string | null,
    email?: string,
    department?: User["department"],
    role?: "ADMIN" | "AGENT"
  ) => {
    if (isApiSessionActive() && isRealId(userId)) {
      await apiEditUser(userId, {
        firstName,
        lastName,
        email: email || undefined,
        designation,
        roleType: roleType === "Manager" ? "MANAGER" : "MEMBER",
        status,
        managerId: managerId !== undefined ? (managerId || null) : undefined,
        department,
        role
      });
      // Only when the admin typed a new one — a profile edit no longer
      // resets the password (it used to, to whatever was in the box).
      if (newPassword) await apiResetUserPassword(userId, newPassword);
    }
    const managerName = managerId ? users.find(u => u.id === managerId)?.name : undefined;
    setUsers(prev => prev.map(u => {
      if (u.id === userId) {
        return {
          ...u,
          first_name: firstName,
          last_name: lastName,
          ...(email ? { email, company_email: email } : {}),
          ...(department ? { department } : {}),
          ...(role ? { role } : {}),
          name: `${firstName} ${lastName}`.trim(),
          designation,
          role_type: roleType,
          status,
          ...(managerId !== undefined ? { managerId: managerId || undefined, managerName } : {}),
          updated_at: new Date().toISOString()
        };
      }
      return u;
    }));
  };

  // Login handler
  // Shared by password login (with or without the emailed code) once the
  // server has issued a session.
  const startPasswordSession = (apiUser: ApiUser): User => {
    const mapped = mapApiUserToFrontendUser(apiUser);
    setCurrentUser(mapped);
    setActiveRole(mapped.role);
    setActiveSystem(getDefaultSystem(mapped));
    // Deliberately not awaited — the actual login (auth check + issuing a
    // token) is fast; it was this full fetch of every domain (leads,
    // users, properties, invoices, ...) that made "login" feel like it
    // took several seconds. The dashboard can render the moment identity
    // is known and hydrate as this resolves in the background instead of
    // blocking navigation on it (see isDataLoading above).
    // A temporary password gets nothing but the reset form until it's
    // replaced (the API refuses these calls anyway) — changeOwnPassword
    // loads the data afterwards.
    if (mapped.passwordStatus !== "TEMPORARY") {
      loadAllRealData(mapped);
      setShowLoginSplash(true);
    }
    return mapped;
  };

  const loginWithTempPassword: AppActions["loginWithTempPassword"] = async (email, pass) => {
    try {
      const result = await apiLogin(email, pass);
      if (result.otpRequired) {
        return { user: null, otp: { challengeId: result.challengeId, maskedEmail: result.maskedEmail } };
      }
      return { user: startPasswordSession(result.user) };
    } catch (err) {
      // A 401/403 from the API means the credentials really are wrong. A
      // 429 means the login endpoint's own rate limiter (10 attempts/15min)
      // kicked in — the server was reached and is fine, it's just refusing
      // further attempts for a while; that's a real, separate condition
      // from either "wrong password" or "server unreachable" and deserves
      // its own message rather than collapsing into one of the other two
      // (which is exactly what caused a rate-limited attempt to show
      // "Invalid email or password" — misleading, since the password may
      // well be correct). Anything else — the fetch itself failing
      // (network/CORS), or the API returning a 5xx — means the server was
      // unreachable, not that the password was wrong.
      const isBadCredentials = err instanceof ApiRequestError && (err.status === 401 || err.status === 403);
      const isRateLimited = err instanceof ApiRequestError && err.status === 429;
      if (!(err instanceof ApiRequestError)) {
        console.error("Login request failed (is Taskezy-Server running?):", err);
      }
      const errorType = isBadCredentials ? "invalid_credentials" : isRateLimited ? "rate_limited" : "network";
      return { user: null, errorType };
    }
  };

  const verifyLoginOtp: AppActions["verifyLoginOtp"] = async (challengeId, code, trustDevice) => {
    try {
      return { user: startPasswordSession(await apiVerifyLoginOtp(challengeId, code, trustDevice)) };
    } catch (err) {
      // 4xx messages are written for the user ("Incorrect code. 4 attempts left.").
      if (err instanceof ApiRequestError && err.status < 500) return { user: null, error: err.message };
      return { user: null, error: "We couldn't reach the server. Please check your connection and try again." };
    }
  };

  const resendLoginOtp: AppActions["resendLoginOtp"] = async (challengeId) => {
    try {
      await apiResendLoginOtp(challengeId);
      return {};
    } catch (err) {
      if (err instanceof ApiRequestError) return { error: err.message };
      return { error: "We couldn't reach the server. Please check your connection and try again." };
    }
  };

  // Same post-login steps as loginWithTempPassword above. The server's
  // refusal messages are specific and safe to show as is ("Please use your
  // @realhubb.in Google account.", "No Taskezy account is linked to …").
  const loginWithGoogle = async (credential: string): Promise<{ user: User } | { user: null; error: string }> => {
    try {
      const mapped = mapApiUserToFrontendUser(await apiGoogleLogin(credential));
      setCurrentUser(mapped);
      setActiveRole(mapped.role);
      setActiveSystem(getDefaultSystem(mapped));
      loadAllRealData(mapped);
      setShowLoginSplash(true);
      return { user: mapped };
    } catch (err) {
      if (err instanceof ApiRequestError) {
        if (err.status === 429) return { user: null, error: "Too many sign-in attempts. Please wait a few minutes and try again." };
        if (err.status < 500) return { user: null, error: err.message };
      } else {
        console.error("Google sign-in request failed (is Taskezy-Server running?):", err);
      }
      return { user: null, error: "We couldn't reach the server. Please check your connection and try again in a moment." };
    }
  };

  const setCurrentUserPasswordActive = () => {
    if (!currentUser) return;
    setUsers(prev => prev.map(u => {
      if (u.id === currentUser.id) {
        const updated = { ...u, passwordStatus: "ACTIVE" as const };
        delete updated.tempPassword;
        return updated;
      }
      return u;
    }));
    setCurrentUser(prev => prev ? { ...prev, passwordStatus: "ACTIVE" } : null);
    setShowLoginSplash(true);
  };

  const changeOwnPassword = async (currentPassword: string, newPassword: string): Promise<{ success: boolean; error?: string }> => {
    try {
      await apiChangePassword(currentPassword, newPassword);
      // Leaving the forced reset: the data load skipped at login runs now.
      if (currentUser?.passwordStatus === "TEMPORARY") loadAllRealData(currentUser);
      setCurrentUserPasswordActive();
      return { success: true };
    } catch (err) {
      const message = err instanceof ApiRequestError && err.status === 401
        ? "Current password is incorrect."
        : "Could not update your password. Please try again.";
      return { success: false, error: message };
    }
  };

  const logout = () => {
    setCurrentUser(null);
    if (isApiSessionActive()) {
      apiLogout().catch(() => {});
    } else {
      clearApiSession();
    }
  };

  const switchUserRole = (role: Role, userId?: string) => {
    setActiveRole(role);
    if (userId) {
      const matchingUser = users.find(u => u.id === userId);
      if (matchingUser) {
        setCurrentUser(matchingUser);
        setActiveSystem(getDefaultSystem(matchingUser));
      }
    } else {
      const matchingUser = users.find(u => u.role === role);
      if (matchingUser) {
        setCurrentUser(matchingUser);
        setActiveSystem(getDefaultSystem(matchingUser));
      }
    }
  };

  // CRM State Rules
  // Saved on the server first: the lead shows up only once it is really saved,
  // and a refusal (a duplicate phone, a team rule) comes back as the error. The
  // server checks duplicates against every lead, not just the ones loaded here.
  const addLead = async ({ initialStatus, initialNote, ...leadData }: Omit<Lead, "id" | "status" | "kycVerified" | "logs"> & { initialStatus?: LeadStatus; initialNote?: string }): Promise<{ success: boolean; error?: string }> => {
    const note = initialNote?.trim() || "";
    const phoneRegex = /^([6-9]\d{9}|\+[1-9]\d{7,14})$/;
    if (!phoneRegex.test(leadData.phone)) {
      return { success: false, error: "Validation Error: Lead must contain a valid 10-digit Indian mobile number or a +country-code foreign number." };
    }
    const notifyNewLead = (lead: Lead) => addNotification({
      system: "CRM",
      category: "NEW_LEAD",
      title: "New Lead Captured",
      message: `${lead.name} • ${lead.property || "Unassigned Project"} • via ${lead.source || lead.campaign || "Manual Entry"}`,
      leadId: lead.id
    });

    if (isApiSessionActive()) {
      const realAgent = users.find(u => u.name === leadData.assignedAgent);
      if (!realAgent) return { success: false, error: leadData.assignedAgent ? `No team member named "${leadData.assignedAgent}".` : "Please choose a member in Assigned To." };
      const realProperty = leadData.property ? properties.find(p => p.name === leadData.property) : undefined;
      let created: Lead;
      try {
        created = mapApiLeadToFrontendLead(await apiCreateLead({
          name: leadData.name,
          phone: leadData.phone,
          email: leadData.email || undefined,
          source: leadData.source,
          campaign: leadData.campaign,
          propertyId: realProperty?.id,
          assignedAgentId: realAgent.id,
          // Admin's Status pick on Upload New Lead; blank = New Lead.
          statusCode: initialStatus && initialStatus !== "New Lead" ? frontendStatusToDbCode(initialStatus) : undefined
        }));
      } catch (err) {
        return { success: false, error: leadSaveError(err, leadData.phone) };
      }
      // The Notes box on Upload New Lead — saved like any other lead note
      // (lead's note + Activity History) once the lead exists.
      if (note) {
        try {
          created = { ...created, ...mapApiLeadToFrontendLead(await apiUpdateLeadNote(created.id, note)) };
        } catch (err) {
          console.warn("Lead created, but its note could not be saved:", err);
        }
      }
      const saved = created;
      setAllLeads(prev => [saved, ...prev.filter(l => l.id !== saved.id)]);
      notifyNewLead(saved);
      return { success: true };
    }

    // No server (local demo data): checked against the leads held here.
    const isDuplicate = allLeads.some(l => l.phone === leadData.phone);
    if (isDuplicate) {
      return { success: false, error: duplicateLeadMessage(leadData.phone) };
    }

    const newLead: Lead = {
      ...leadData,
      id: `lead-${Date.now()}`,
      status: initialStatus || "New Lead",
      kycVerified: false,
      assignedAt: new Date().toISOString(),
      ...(note ? { notes: note, notesUpdatedAt: new Date().toISOString(), notesUpdatedBy: currentUser?.name } : {}),
      logs: [{ timestamp: new Date().toISOString(), message: `Lead added manually. Assigned to ${leadData.assignedAgent}`, user: currentUser?.name || "System" }]
    };

    setAllLeads(prev => [newLead, ...prev]);
    notifyNewLead(newLead);

    return { success: true };
  };

  // CRM Directed Acyclic Graph Status Transition Checks
  // Saved on the server first; the page changes only once it is saved, and a
  // refusal is thrown for the caller to show. The lead needn't be in any list
  // loaded here — it used to be looked up there first, so a lead not loaded
  // yet said "Status updated" without saving anything.
  const updateLeadStatus = async (
    leadId: string,
    targetStatus: LeadStatus,
    kycDocName?: string
  ): Promise<void> => {
    const now = new Date().toISOString();
    let lead: Lead | undefined;
    if (isApiSessionActive() && isRealLeadId(leadId)) {
      const dbCode = frontendStatusToDbCode(targetStatus);
      if (!dbCode) throw new Error(`"${targetStatus}" can't be saved.`);
      const saved = mapApiLeadToFrontendLead(await apiUpdateLeadStatus(leadId, dbCode));
      lead = saved;
      setAllLeads(prev => prev.map(l => (l.id === leadId ? { ...l, ...saved, ...(targetStatus === "Booked" ? { kycDocName } : {}) } : l)));
      refreshOwnTasksSoon();
      // The server deletes this lead's activity alerts on a status update; drop live copies too.
      setNotifications(prev => prev.filter(n => !(n.leadId === leadId && isLeadActivity(n))));
    } else {
      // Local demo lead (no server): same change, made here.
      lead = allLeads.find(l => l.id === leadId);
      if (!lead) throw new Error("Lead not found.");
      const by = currentUser?.name || "System";
      setAllLeads(prev => prev.map(l => (l.id === leadId
        ? {
            ...l,
            status: targetStatus,
            firstResponseAt: l.firstResponseAt ?? now,
            logs: [...l.logs, { timestamp: now, message: `Status changed to "${targetStatus}"`, user: by }],
            ...(targetStatus === "Booked" ? { kycDocName } : {})
          }
        : l)));
    }

    if (targetStatus === "Booked") {
      // No invoice is created here any more: Booked only starts the Sales
      // PNL approval, and invoices/payments live in Sales PNL.
      addCalendarEvent({
        system: "CRM",
        type: "BOOKING",
        title: `Booking Finalized — ${lead.name}`,
        date: todayIso(),
        description: `${lead.property || "Property"} • Sent for booking approval`,
        leadId: lead.id
      });
    } else if (targetStatus === "EOI") {
      addCalendarEvent({
        system: "CRM",
        type: "EOI",
        title: `EOI Submitted — ${lead.name}`,
        date: todayIso(),
        description: `${lead.property || "Property"} • Expression of interest recorded.`,
        leadId: lead.id
      });
    }
    // pendingTasks is only ever fetched at login + pull-to-refresh (see that
    // effect's own comment — refetching it on every lead change anywhere in
    // the company was too expensive), so without this a task the agent just
    // acted on keeps sitting in Missed/Pending until their next refresh.
    // If the lead is still genuinely actionable (e.g. still RNR), the next
    // real fetch naturally re-adds it with an up-to-date due time.
    setPendingTasks(prev => prev.filter(t => t.leadId !== leadId));
  };

  // Data Calling's own, independent field (migration 030) — no transition
  // rules, no kycDocName/invoice/calendar side effects like
  // updateLeadStatus above; a Connected result on a bulk-uploaded lead
  // graduates it out of Data Calling into the main CRM leads list.
  // Every update carries a required note, saved as the lead's note in the
  // same server transaction, plus the optional Connected-only sub-status
  // (migration 033). Saved to the server first, so the row never shows a
  // change the server refused. Rejects on failure.
  const updateCallStatus = async (
    leadId: string,
    callStatus: CallStatus,
    callSubStatus: CallSubStatus | null | undefined,
    note: string
  ): Promise<void> => {
    // The server finds the lead itself — it needn't be in this page's loaded
    // list (the Dashboard's Data Calling tasks change it from there).
    if (isApiSessionActive() && isRealLeadId(leadId)) {
      const updated = mapApiLeadToFrontendLead(await apiUpdateCallStatus(leadId, callStatus, callSubStatus, note));
      // Replace the server-owned fields explicitly so a cleared sub-status
      // (undefined) doesn't get skipped by the spread.
      setAllLeads(prev => prev.map(l => (l.id === leadId ? { ...l, ...updated, callSubStatus: updated.callSubStatus, callStatusAt: updated.callStatusAt, rnrCallCount: updated.rnrCallCount } : l)));
      refreshOwnTasksSoon();
      return;
    }

    const lead = allLeads.find(l => l.id === leadId);
    if (!lead) throw new Error("Lead not found.");

    // Local-only lead: same rules as the server.
    const nextSub = callSubStatus ?? undefined;
    const now = new Date().toISOString();
    const by = currentUser?.name || "System";
    const logs = [...lead.logs];
    if (lead.callStatus !== callStatus || nextSub === lead.callSubStatus) logs.push({ timestamp: now, message: `Call status changed to "${callStatus}"`, user: by });
    if (nextSub !== lead.callSubStatus) logs.push({ timestamp: now, message: nextSub ? `Sub-status changed to "${nextSub}"` : "Sub-status cleared", user: by });
    logs.push({ timestamp: now, message: `Note: ${note}`, user: by });
    const promote = callStatus === "Connected" && nextSub === "Qualified" && lead.source === "Bulk Upload";
    const demote = !!lead.subSource && lead.source === "Data" && !(callStatus === "Connected" && nextSub === "Qualified");
    setAllLeads(prev => prev.map(l => (l.id === leadId
      ? {
          ...l,
          callStatus,
          callSubStatus: nextSub,
          // Only an actual change moves the day the result counts on (same as the server).
          callStatusAt: lead.callStatus !== callStatus || lead.callSubStatus !== nextSub ? now : lead.callStatusAt,
          notes: note,
          notesUpdatedAt: now,
          notesUpdatedBy: by,
          logs,
          ...(promote ? { source: "Data", status: "New Lead" as LeadStatus } : {}),
          ...(demote ? { source: "Bulk Upload" } : {})
        }
      : l)));
  };

  // Reassigns a lead to a new agent and restarts its SLA clock (used to correct missed leads)
  // Saves to the server first and only then updates local state, so the UI
  // never shows a reassignment the server refused. Rejects on failure.
  const reassignLead = async (leadId: string, newAgent: string, note: string): Promise<void> => {
    if (isApiSessionActive() && isRealLeadId(leadId)) {
      const realAgent = users.find(u => u.name === newAgent);
      if (!realAgent) throw new Error(`No team member named "${newAgent}".`);
      await apiReassignLead(leadId, realAgent.id, note);
    }

    const lead = allLeads.find(l => l.id === leadId);
    if (!lead) return;

    const previousAgent = lead.assignedAgent;
    lead.previousAgent = previousAgent;
    lead.assignedAgent = newAgent;
    lead.reassignedAt = new Date().toISOString();
    lead.assignedAt = new Date().toISOString();
    lead.firstResponseAt = undefined;
    lead.notes = note;
    lead.notesUpdatedAt = new Date().toISOString();
    lead.notesUpdatedBy = currentUser?.name;
    lead.logs.push({
      timestamp: new Date().toISOString(),
      message: `Reassigned to ${newAgent}. Note: ${note}`,
      user: currentUser?.name || "System"
    });
    setAllLeads([...allLeads]);

    addNotification({
      system: "CRM",
      category: "GENERAL",
      title: "Lead Reassigned",
      message: `${lead.name} moved from ${previousAgent} to ${newAgent}.`,
      leadId: lead.id
    });
  };

  const updateLeadNote = async (leadId: string, note: string): Promise<Lead | null> => {
    let updated: Lead | null = null;
    if (isApiSessionActive() && isRealLeadId(leadId)) {
      updated = mapApiLeadToFrontendLead(await apiUpdateLeadNote(leadId, note));
    }
    setAllLeads(prev => prev.map(l => (l.id === leadId
      ? (updated ? { ...l, ...updated } : {
          ...l,
          notes: note,
          notesUpdatedAt: new Date().toISOString(),
          notesUpdatedBy: currentUser?.name,
          logs: [...l.logs, { timestamp: new Date().toISOString(), message: `Note: ${note}`, user: currentUser?.name || "System" }]
        })
      : l)));
    return updated;
  };

  const connectMeta = async () => {
    setMetaConnected(true);
  };

  const disconnectMeta = () => {
    setMetaConnected(false);
  };

  // Add Property
  // Awaited and rolled back on failure, not fire-and-forget: this used to
  // add the optimistic local row and return immediately, so the caller
  // (AddPropertyModal) always reported success and closed even when the
  // API call failed — the fake property then sat in local state forever
  // with nothing actually saved. Now the caller can tell the difference.
  const addProperty = async (propertyData: Omit<Property, "id" | "membersCount">): Promise<{ success: boolean; error?: string }> => {
    const newProp: Property = {
      ...propertyData,
      id: `prop-${Date.now()}`,
      membersCount: 0,
      createdAt: new Date().toISOString()
    };
    // `properties` is the main (Leads) list every picker reads — Data
    // Calling properties are fetched separately, so they never land here.
    const isDataCalling = newProp.kind === "DATA_CALLING";
    if (!isDataCalling) setProperties(prev => [...prev, newProp]);

    if (!isApiSessionActive()) {
      return { success: true }; // no session (offline/dev) — local-only, same as before
    }

    try {
      let finalRow = await apiCreateProperty({
        name: newProp.name,
        developer: newProp.developer,
        location: newProp.location,
        locality: newProp.locality,
        zone: newProp.zone,
        priceValue: parsePriceToValue(newProp.price),
        priceType: newProp.priceType === "Starting From" ? "STARTING_FROM" : "ABSOLUTE",
        propertyType: newProp.type,
        propertyStatus: newProp.propertyStatus,
        description: newProp.description,
        possessionDate: newProp.possessionDate,
        landParcel: newProp.landParcel,
        towers: newProp.towers,
        structure: newProp.structure,
        amenities: newProp.amenities,
        contactNumber: newProp.contactNumber,
        mapUrl: newProp.mapUrl,
        websiteUrl: newProp.websiteUrl,
        brochureUrl: newProp.brochureUrl,
        leadRegistrationUrl: newProp.leadRegistrationUrl,
        tags: newProp.tags,
        mediaFileNames: newProp.mediaFileNames,
        teamAssignmentMode: newProp.teamAssignmentMode,
        leadAssignmentMode: newProp.leadAssignmentMode,
        kind: newProp.kind
      });
      if (newProp.teamAssignmentMode === "CUSTOM_MEMBERS" && newProp.assignedTeam && newProp.assignedTeam.length > 0) {
        finalRow = await apiSetPropertyTeamMembers(
          finalRow.id,
          newProp.assignedTeam.map(m => ({ userId: m.userId, percentage: m.percentage }))
        );
      }
      if (!isDataCalling) setProperties(prev => prev.map(p => (p.id === newProp.id ? mapApiPropertyToFrontend(finalRow) : p)));
      return { success: true };
    } catch (err) {
      if (!isDataCalling) setProperties(prev => prev.filter(p => p.id !== newProp.id)); // roll back — it was never actually saved
      return { success: false, error: err instanceof Error ? err.message : "Could not create the property. Please try again." };
    }
  };

  // Add Resale
  const addResaleUnit = (unitData: Omit<ResaleUnit, "id">) => {
    const newUnit: ResaleUnit = {
      ...unitData,
      id: `resale-${Date.now()}`
    };
    setResaleUnits(prev => [...prev, newUnit]);

    if (isApiSessionActive()) {
      apiCreateResaleUnit({
        propertyName: newUnit.property,
        builder: newUnit.builder || undefined,
        location: newUnit.location || undefined,
        price: newUnit.price || undefined,
        description: newUnit.description || undefined,
        listedBy: newUnit.listedBy || undefined,
        contactNumber: newUnit.contactNumber || undefined
      })
        .then((created) => {
          setResaleUnits(prev => prev.map(u => (u.id === newUnit.id ? mapApiResaleUnitToFrontend(created) : u)));
        })
        .catch((err) => console.warn("Could not persist new resale unit to the database:", err));
    }
  };

  // Reimbursements
  const addReimbursementClaim = (claimData: Omit<ReimbursementClaim, "id" | "status" | "date">) => {
    const newClaim: ReimbursementClaim = {
      ...claimData,
      id: `claim-${Date.now()}`,
      status: "Pending",
      date: todayIso()
    };
    setReimbursements(prev => [newClaim, ...prev]);
    addNotification({
      system: "FINANCE",
      category: "CLAIM",
      title: "New Reimbursement Claim",
      message: `${newClaim.agentName} submitted "${newClaim.title}" • ₹${newClaim.amount.toLocaleString()}`,
      link: "/dashboard/finance?tab=reimbursements"
    });

    if (isApiSessionActive()) {
      apiCreateReimbursement({ title: newClaim.title, claimType: newClaim.type, amount: newClaim.amount, notes: newClaim.notes })
        .then((created) => {
          setReimbursements(prev => prev.map(c => (c.id === newClaim.id ? mapApiReimbursementToFrontend(created) : c)));
        })
        .catch((err) => console.warn("Could not persist new reimbursement claim to the database:", err));
    }
  };

  const approveClaim = (id: string) => {
    setReimbursements(prev => prev.map(c => c.id === id ? { ...c, status: "Paid" } : c));
    if (isApiSessionActive() && isRealId(id)) {
      apiApproveReimbursement(id).catch((err) => console.warn("Could not persist claim approval to the database:", err));
    }
  };

  const rejectClaim = (id: string) => {
    setReimbursements(prev => prev.map(c => c.id === id ? { ...c, status: "Rejected" } : c));
    if (isApiSessionActive() && isRealId(id)) {
      apiRejectReimbursement(id).catch((err) => console.warn("Could not persist claim rejection to the database:", err));
    }
  };

  // HRMS actions
  // Geofence enforcement is real and server-side now (tenant_settings-driven,
  // see Taskezy-Server) — this used to do its own (inaccurate, hardcoded)
  // client-side pre-check and optimistically show "success" before the real
  // API call resolved, which could tell a user they'd punched in while the
  // actual database write silently failed. Now genuinely async: the UI only
  // reflects what the server actually accepted.
  const punchIn = async (lat: number, lng: number): Promise<{ success: boolean; error?: string }> => {
    if (!isApiSessionActive()) {
      return { success: false, error: "You must be signed in to punch in." };
    }
    try {
      const created = await apiPunchIn(lat, lng);
      setTimesheets(prev => [mapApiTimesheetToFrontend(created), ...prev]);
      return { success: true };
    } catch (err) {
      return { success: false, error: err instanceof ApiRequestError ? err.message : "Punch-in failed." };
    }
  };

  const punchOut = async (): Promise<{ success: boolean; error?: string }> => {
    const todayStr = todayIso();
    const active = timesheets.find(ts => ts.date === todayStr && !ts.punchOut);
    if (!active) return { success: false, error: "No active shift found to punch out." };

    if (!isApiSessionActive() || !isRealId(active.id)) {
      return { success: false, error: "You must be signed in to punch out." };
    }
    try {
      const updated = await apiPunchOut();
      setTimesheets(prev => prev.map(ts => (ts.id === active.id ? mapApiTimesheetToFrontend(updated) : ts)));
      return { success: true };
    } catch (err) {
      return { success: false, error: err instanceof ApiRequestError ? err.message : "Punch-out failed." };
    }
  };

  const submitRegularization = (timesheetId: string, reqIn: string, reqOut: string, reason: string) => {
    setTimesheets(prev => prev.map(ts => {
      if (ts.id === timesheetId) {
        return {
          ...ts,
          status: "Regularization Pending" as const,
          regularizationRequest: {
            requestedIn: `${ts.date}T${reqIn}:00.000Z`,
            requestedOut: `${ts.date}T${reqOut}:00.000Z`,
            reason,
            submittedAt: new Date().toISOString()
          }
        };
      }
      return ts;
    }));

    const ts = timesheets.find(t => t.id === timesheetId);
    addNotification({
      system: "HRMS",
      category: "REGULARIZATION",
      title: "Attendance Regularization Requested",
      message: `${ts?.userName || "An employee"} submitted a correction request: "${reason}"`,
      link: "/dashboard/hrms?tab=attendance"
    });

    if (isApiSessionActive() && isRealId(timesheetId) && ts) {
      const requestedIn = `${ts.date}T${reqIn}:00.000Z`;
      const requestedOut = `${ts.date}T${reqOut}:00.000Z`;
      apiSubmitRegularization(timesheetId, requestedIn, requestedOut, reason)
        .then((updated) => setTimesheets(prev => prev.map(t => (t.id === timesheetId ? mapApiTimesheetToFrontend(updated) : t))))
        .catch((err) => console.warn("Could not persist regularization request to the database:", err));
    }
  };

  const approveRegularization = (timesheetId: string) => {
    setTimesheets(prev => prev.map(ts => {
      if (ts.id === timesheetId && ts.regularizationRequest) {
        const reqIn = ts.regularizationRequest.requestedIn;
        const reqOut = ts.regularizationRequest.requestedOut;
        const hours = 9.0; // Simulated full day approval
        
        return {
          ...ts,
          punchIn: reqIn,
          punchOut: reqOut,
          durationHours: hours,
          status: "Regularized" as const,
          regularizationRequest: undefined
        };
      }
      return ts;
    }));

    if (isApiSessionActive() && isRealId(timesheetId)) {
      apiApproveRegularization(timesheetId)
        .then((updated) => setTimesheets(prev => prev.map(ts => (ts.id === timesheetId ? mapApiTimesheetToFrontend(updated) : ts))))
        .catch((err) => console.warn("Could not persist regularization approval to the database:", err));
    }
  };

  const rejectRegularization = (timesheetId: string) => {
    setTimesheets(prev => prev.map(ts => {
      if (ts.id === timesheetId) {
        return {
          ...ts,
          status: ts.durationHours && ts.durationHours >= 4.0 ? "Full Day" as const : "Half Day" as const,
          regularizationRequest: undefined
        };
      }
      return ts;
    }));

    if (isApiSessionActive() && isRealId(timesheetId)) {
      apiRejectRegularization(timesheetId)
        .then((updated) => setTimesheets(prev => prev.map(ts => (ts.id === timesheetId ? mapApiTimesheetToFrontend(updated) : ts))))
        .catch((err) => console.warn("Could not persist regularization rejection to the database:", err));
    }
  };

  // Finance actions
  const verifyKYC = (leadId: string) => {
    setAllLeads(prev => prev.map(l => l.id === leadId ? { ...l, kycVerified: true } : l));
    const lead = allLeads.find(l => l.id === leadId);
    addNotification({
      system: "FINANCE",
      category: "KYC",
      title: "KYC Document Verified",
      message: `${lead?.name || "Lead"}'s KYC document has been verified. Invoice generation unlocked.`,
      link: "/dashboard/finance?tab=billing"
    });

    if (isApiSessionActive() && isRealLeadId(leadId)) {
      apiVerifyLeadKyc(leadId).catch((err) => console.warn("Could not persist KYC verification to the database:", err));
    }
  };

  const addInvoice = (leadId: string, clientName: string, baseAmount: number, projectName?: string) => {
    // invoices.lead_id is NOT NULL in the schema — an invoice with no real lead can't be persisted.
    if (!allLeads.some(l => l.id === leadId)) {
      return { success: false, error: "Select a lead for this invoice." };
    }

    const localInvoiceId = `inv-${Date.now()}`;
    setInvoices(prev => [...prev, {
      id: localInvoiceId,
      leadId,
      clientName,
      baseAmount,
      cgst: baseAmount * 0.09,
      sgst: baseAmount * 0.09,
      totalAmount: baseAmount * 1.18,
      status: "Draft",
      createdAt: new Date().toISOString(),
      dueDate: new Date(Date.now() + 86400000 * 15).toISOString(),
      projectName
    }]);

    if (isApiSessionActive() && isRealLeadId(leadId)) {
      apiCreateInvoice({ leadId, clientName, baseAmount, projectName })
        .then((created) => setInvoices(prev => prev.map(i => (i.id === localInvoiceId ? mapApiInvoiceToFrontend(created) : i))))
        .catch((err) => console.warn("Could not persist new invoice to the database:", err));
    }

    return { success: true };
  };

  const generateInvoice = (invoiceId: string) => {
    setInvoices(prev => prev.map(inv => {
      if (inv.id === invoiceId) {
        const base = inv.baseAmount;
        const cgst = base * 0.09;
        const sgst = base * 0.09;
        const total = base + cgst + sgst;
        const invoiceNum = `INV-2026-${Math.floor(1000 + Math.random() * 9000)}`;

        return {
          ...inv,
          invoiceNumber: invoiceNum,
          cgst: Number(cgst.toFixed(2)),
          sgst: Number(sgst.toFixed(2)),
          totalAmount: Number(total.toFixed(2)),
          status: "Paid",
          createdAt: new Date().toISOString()
        };
      }
      return inv;
    }));

    const inv = invoices.find(i => i.id === invoiceId);
    addNotification({
      system: "FINANCE",
      category: "INVOICE",
      title: "Invoice Generated",
      message: `Invoice for ${inv?.clientName || "client"} generated with 18% GST applied.`,
      link: "/dashboard/finance?tab=billing"
    });

    if (isApiSessionActive() && isRealId(invoiceId)) {
      apiGenerateInvoice(invoiceId)
        .then((updated) => setInvoices(prev => prev.map(i => (i.id === invoiceId ? mapApiInvoiceToFrontend(updated) : i))))
        .catch((err) => console.warn("Could not persist invoice generation to the database:", err));
    }
  };

  const markInvoicePaid = (invoiceId: string) => {
    setInvoices(prev => prev.map(inv => inv.id === invoiceId ? { ...inv, status: "Paid" } : inv));
    if (isApiSessionActive() && isRealId(invoiceId)) {
      apiMarkInvoicePaid(invoiceId).catch((err) => console.warn("Could not persist invoice payment to the database:", err));
    }
  };

  // CRUD actions for Admin
  const EMPLOYMENT_TYPE_TO_API: Record<string, "FULL_TIME" | "FREELANCER" | "INTERN" | "AGENCY"> = {
    "FULL TIME": "FULL_TIME", FREELANCER: "FREELANCER", INTERN: "INTERN", AGENCY: "AGENCY"
  };

  // Added to the roster only once the server has created the account, so a
  // rejected one (invalid field, email already in use) never looks created.
  const addTeamMember = async (u: Omit<User, "id" | "created_at" | "updated_at">) => {
    if (!isApiSessionActive()) {
      const now = new Date().toISOString();
      setUsers(prev => [...prev, { ...u, id: `user-${Date.now()}`, passwordStatus: "ACTIVE", created_at: now, updated_at: now }]);
      return;
    }
    const created = await apiCreateUser({
      firstName: u.first_name || u.name,
      lastName: u.last_name || undefined,
      email: u.email,
      phoneNumber: u.phone_number || undefined,
      designation: u.designation,
      role: u.role,
      roleType: u.role_type === "Manager" ? "MANAGER" : u.role_type === "Member" ? "MEMBER" : undefined,
      employmentType: u.employment_type ? EMPLOYMENT_TYPE_TO_API[u.employment_type] : undefined,
      department: u.department,
      managerId: u.managerId,
      password: u.tempPassword || u.password_hash || ""
    });
    setUsers(prev => [...prev, mapApiUserDirectoryEntryToFrontendUser(created)]);
  };

  // Removed locally only once the server has deleted the user (and handed
  // their leads over), so a rejected delete never looks like it worked.
  const deactivateTeamMember = async (id: string) => {
    if (isApiSessionActive() && isRealId(id)) await apiDeactivateUser(id);
    setUsers(prev => prev.map(u => (u.id === id ? { ...u, status: "INACTIVE" as const } : u)));
  };

  const deleteLead = (id: string) => {
    setAllLeads(prev => prev.filter(l => l.id !== id));
    if (isApiSessionActive() && isRealLeadId(id)) {
      apiDeleteLead(id).catch((err) => console.warn("Could not delete lead from the database:", err));
    }
  };

  const removeLeadsLocally = (leadIds: string[]) => {
    const removed = new Set(leadIds);
    setAllLeads(prev => prev.filter(l => !removed.has(l.id)));
  };

  const removeFromDataCallingLocally = (leadIds: string[]) => {
    const hidden = new Set(leadIds);
    setAllLeads(prev => prev.map(l => (hidden.has(l.id) ? { ...l, removedFromDataCalling: true } : l)));
  };

  const editLead = (id: string, updatedFields: Partial<Lead>) => {
    setAllLeads(prev => prev.map(l => l.id === id ? { ...l, ...updatedFields } : l));
    if (isApiSessionActive() && isRealLeadId(id)) {
      apiEditLead(id, {
        name: updatedFields.name,
        email: updatedFields.email,
        source: updatedFields.source,
        campaign: updatedFields.campaign,
        leadScore: updatedFields.leadScore
      }).catch((err) => console.warn("Could not persist lead edit to the database:", err));
    }
  };

  const deleteProperty = (id: string) => {
    setProperties(prev => prev.filter(p => p.id !== id));
    if (isApiSessionActive() && isRealId(id)) {
      apiDeleteProperty(id).catch((err) => console.warn("Could not delete property from the database:", err));
    }
  };

  const editProperty = (id: string, updatedFields: Partial<Property>) => {
    setProperties(prev => prev.map(p => p.id === id ? { ...p, ...updatedFields } : p));
    if (isApiSessionActive() && isRealId(id)) {
      apiEditProperty(id, {
        name: updatedFields.name,
        developer: updatedFields.developer,
        location: updatedFields.location,
        locality: updatedFields.locality,
        zone: updatedFields.zone,
        priceValue: updatedFields.price !== undefined ? parsePriceToValue(updatedFields.price) : undefined,
        priceType: updatedFields.priceType ? (updatedFields.priceType === "Starting From" ? "STARTING_FROM" : "ABSOLUTE") : undefined,
        propertyType: updatedFields.type,
        propertyStatus: updatedFields.propertyStatus,
        description: updatedFields.description,
        possessionDate: updatedFields.possessionDate,
        landParcel: updatedFields.landParcel,
        towers: updatedFields.towers,
        structure: updatedFields.structure,
        amenities: updatedFields.amenities,
        contactNumber: updatedFields.contactNumber,
        mapUrl: updatedFields.mapUrl,
        websiteUrl: updatedFields.websiteUrl,
        brochureUrl: updatedFields.brochureUrl,
        leadRegistrationUrl: updatedFields.leadRegistrationUrl,
        tags: updatedFields.tags,
        mediaFileNames: updatedFields.mediaFileNames,
        teamAssignmentMode: updatedFields.teamAssignmentMode,
        leadAssignmentMode: updatedFields.leadAssignmentMode
      }).catch((err) => console.warn("Could not persist property edit to the database:", err));

      if (updatedFields.assignedTeam !== undefined) {
        apiSetPropertyTeamMembers(
          id,
          updatedFields.assignedTeam.map(m => ({ userId: m.userId, percentage: m.percentage }))
        )
          .then((updated) => setProperties(prev => prev.map(p => (p.id === id ? mapApiPropertyToFrontend(updated) : p))))
          .catch((err) => console.warn("Could not persist property team assignment to the database:", err));
      }
    }
  };

  const deleteInvoice = (id: string) => {
    setInvoices(prev => prev.filter(i => i.id !== id));
    if (isApiSessionActive() && isRealId(id)) {
      apiDeleteInvoice(id).catch((err) => console.warn("Could not delete invoice from the database:", err));
    }
  };

  const deleteClaim = (id: string) => {
    setReimbursements(prev => prev.filter(c => c.id !== id));
    if (isApiSessionActive() && isRealId(id)) {
      apiDeleteReimbursement(id).catch((err) => console.warn("Could not delete claim from the database:", err));
    }
  };

  // Connection Manager
  const setOnlineStatus = (status: boolean) => {
    setIsOnline(status);
  };

  const triggerSync = async () => {
    if (pendingSyncQueue.length === 0) return;
    setIsSyncing(true);
    await new Promise(resolve => setTimeout(resolve, 2000));
    setPendingSyncQueue([]);
    setIsSyncing(false);
  };

  // Data Calling (bulk-uploaded cold-outreach contact lists) is a separate
  // pipeline from the rest of the CRM's real, ad-driven leads. A lead still
  // sitting untouched (source "Bulk Upload") shows ONLY on Data Calling —
  // everywhere else (Leads dashboard, Reports, Campaign Analytics totals,
  // etc.) shows everything BUT those. Once a Data Calling lead is promoted
  // (Connected + Qualified — see leads.service.ts, source flips to "Data"),
  // it starts showing in the main CRM's `leads` too, but it does NOT
  // disappear from Data Calling's own Qualified Leads list — an admin
  // working that page needs to see which of their uploads actually
  // converted, drill into it, etc. `subSource` (the purchased-dataset
  // label, e.g. "Kashmiri Data") is set once at upload time and never
  // cleared, including through promotion, so "has a subSource" is the
  // stable "this lead came from Data Calling" signal — unlike `source`,
  // which is deliberately allowed to change. Every other page in the app
  // already just destructures `leads` from context, so this one split is
  // the only place that needs to know about any of this.
  // Same rule as the server's ON_LEADS_PAGE_SQL (qualifiedLeads.ts): a Data
  // Calling lead (has a subSource) shows here only once Connected + Qualified,
  // or revived by a fresh enquiry — not just because its source changed.
  const leads = useMemo(
    () => allLeads.filter(l =>
      l.source !== "Bulk Upload" &&
      (!l.subSource || !!l.revivedAt || (l.callStatus === "Connected" && l.callSubStatus === "Qualified"))
    ),
    [allLeads]
  );
  // A lead removed from Data Calling but kept in Leads (migration 065) isn't listed here.
  const dataCallingLeads = useMemo(() => allLeads.filter(l => !!l.subSource && !l.removedFromDataCalling), [allLeads]);

  return (
    <AppContext.Provider
      value={{
        adminSeats,
        financeSeats,
        agentSeats,
        isPaid,
        isProvisioned,
        users,
        currentUser,
        authLoading,
        isDataLoading,
        dataLoadError,
        leadsChangedSignal,
        dataVersion,
        manualRefreshSignal,
        triggerManualRefresh,
        activeRole,
        activeSystem,
        showLoginSplash,
        setShowLoginSplash,
        setActiveSystem,
        leads,
        dataCallingLeads,
        properties,
        resaleUnits,
        pendingTasks,
        attendanceRecords,
        reimbursements,
        timesheets,
        invoices,
        notifications,
        calendarEvents,
        pendingCallAttempt,
        recordCallEnded,
        recordWhatsAppOpened,
        submitCallFeedback,
        holdCallFeedbackOnLead,
        heldCallFeedback,
        openHeldCallFeedback,
        adSpendRecords,
        adLevelSpendRecords,
        adSpendLoad,
        adLevelSpendLoad,
        reloadCampaignData,
        refetchAdLevelSpend,
        triggerAdSpendSync,
        bulkImportLeads,
        isOnline,
        pendingSyncCount: pendingSyncQueue.length,
        isSyncing,
        metaConnected,
        refreshMetaConnectionStatus,
        tenantSettings,
        updateTenantSettings,
        setSeats,
        processPayment,
        provisionTenant,
        resetRosterPassword,
        updateUserFields,
        setCurrentUserPasswordActive,
        changeOwnPassword,
        loginWithTempPassword,
        verifyLoginOtp,
        resendLoginOtp,
        loginWithGoogle,
        logout,
        switchUserRole,
        addLead,
        updateLeadStatus,
        updateCallStatus,
        reassignLead,
        updateLeadNote,
        connectMeta,
        disconnectMeta,
        addProperty,
        addResaleUnit,
        addReimbursementClaim,
        approveClaim,
        rejectClaim,
        punchIn,
        punchOut,
        submitRegularization,
        approveRegularization,
        rejectRegularization,
        verifyKYC,
        addInvoice,
        generateInvoice,
        markInvoicePaid,
        addTeamMember,
        deactivateTeamMember,
        deleteLead,
        removeLeadsLocally,
        removeFromDataCallingLocally,
        editLead,
        deleteProperty,
        editProperty,
        deleteInvoice,
        deleteClaim,
        setOnlineStatus,
        triggerSync,
        addNotification,
        markNotificationRead,
        markAllNotificationsRead,
        clearNotifications,
        addCalendarEvent,
        addFollowupCall,
        deleteCalendarEvent
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (context === undefined) {
    throw new Error("useApp must be used within an AppProvider");
  }
  return context;
};
