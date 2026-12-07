// Bulk lead calls — the same endpoints, bodies and job polling as the
// website's frontend/src/lib/apiClient.ts (bulk import + precheck, bulk
// delete / reassign / set property). Nothing here needs a server change.
import { request } from "./api";

// ---------- queued jobs ----------

export interface JobStatus<T> {
  state: "created" | "retry" | "active" | "completed" | "cancelled" | "failed";
  result?: T;
}

/** Website pollJob: checks every 2s until the job settles, then returns its result or throws. */
export async function pollJob<T>(getStatus: () => Promise<JobStatus<T>>): Promise<T> {
  let status = await getStatus();
  while (status.state === "created" || status.state === "retry" || status.state === "active") {
    await new Promise(resolve => setTimeout(resolve, 2000));
    status = await getStatus();
  }
  if (status.state !== "completed" || status.result === undefined) {
    throw new Error("The request failed — please try again.");
  }
  return status.result;
}

// ---------- bulk import (Excel upload) ----------

export interface BulkImportLeadsInput {
  /** Data Calling's batch label. Omitted for the Leads page's own upload. */
  subSource?: string;
  /** A real lead channel (e.g. "Meta Ads") — keeps the leads out of Data Calling. Omitted = "Bulk Upload". */
  source?: string;
  restoreArchivedMatches?: boolean;
  assignmentMode: "PROPERTY" | "AGENT";
  propertyId?: string;
  /** Data Calling's own property tag for the whole file — never picks agents. */
  dataCallingPropertyId?: string;
  agentIds?: string[];
  leads: { name: string; phone: string; email?: string }[];
}

export interface BulkImportLeadsResult {
  created: number;
  duplicates: number;
  skipped: { row: number; reason: string }[];
  restored: number;
}

export interface BulkImportPrecheckResult {
  totalRows: number;
  activeDuplicateCount: number;
  archivedMatchCount: number;
  archivedMatchesPreview: { name: string; phone: string; deletedAt: string; deletedByName: string }[];
}

export function apiPrecheckBulkImportLeads(leads: { name: string; phone: string; email?: string }[]): Promise<BulkImportPrecheckResult> {
  return request<BulkImportPrecheckResult>("/api/v1/leads/bulk-import/precheck", { method: "POST", body: JSON.stringify({ leads }) });
}

/** Website AppContext.bulkImportLeads: start the queued import, then wait for its result. */
export async function apiBulkImportLeads(input: BulkImportLeadsInput): Promise<BulkImportLeadsResult> {
  const { jobId } = await request<{ jobId: string }>("/api/v1/leads/bulk-import", { method: "POST", body: JSON.stringify(input) });
  return pollJob(() => request<JobStatus<BulkImportLeadsResult>>(`/api/v1/leads/bulk-import/${jobId}/status`));
}

// ---------- delete ----------

/** Leads page single delete (Data Calling uses apiDeleteDataCallingLead). */
export function apiDeleteLead(leadId: string, opts: { fromDataCalling?: boolean } = {}): Promise<{ deleted: boolean; removedFromDataCalling?: boolean }> {
  return request(`/api/v1/leads/${leadId}${opts.fromDataCalling ? "?from=data-calling" : ""}`, { method: "DELETE" });
}

export interface BulkDeleteLeadsResult {
  requested: number;
  deleted: number;
  notFound: number;
  blocked: { id: string; reason: string }[];
  /** From the Data Calling page: qualified leads only removed from Data Calling, kept in Leads. */
  removedFromDataCalling?: string[];
}

export async function apiBulkDeleteLeads(leadIds: string[], opts: { fromDataCalling?: boolean } = {}): Promise<BulkDeleteLeadsResult> {
  const { jobId } = await request<{ jobId: string }>("/api/v1/leads/bulk-delete", {
    method: "POST",
    body: JSON.stringify({ leadIds, ...(opts.fromDataCalling ? { from: "DATA_CALLING" } : {}) })
  });
  return pollJob(() => request<JobStatus<BulkDeleteLeadsResult>>(`/api/v1/leads/bulk-delete/${jobId}/status`));
}

// ---------- reassign ----------

export interface BulkReassignLeadsResult {
  requested: number;
  moved: number;
  skipped: number;
  failed: { id: string; reason: string }[];
}

export async function apiBulkReassignLeads(leadIds: string[], newAgentId: string, note?: string): Promise<BulkReassignLeadsResult> {
  const { jobId } = await request<{ jobId: string }>("/api/v1/leads/bulk-reassign", {
    method: "POST",
    body: JSON.stringify({ leadIds, newAgentId, note })
  });
  return pollJob(() => request<JobStatus<BulkReassignLeadsResult>>(`/api/v1/leads/bulk-reassign/${jobId}/status`));
}

// ---------- set property ----------

export interface BulkSetLeadPropertyResult {
  requested: number;
  updated: number;
  skipped: number;
  failed: { id: string; reason: string }[];
}

export async function apiBulkSetLeadProperty(
  leadIds: string[],
  propertyId: string | null,
  note?: string,
  kind: "MAIN" | "DATA_CALLING" = "MAIN"
): Promise<BulkSetLeadPropertyResult> {
  const { jobId } = await request<{ jobId: string }>("/api/v1/leads/bulk-set-property", {
    method: "POST",
    body: JSON.stringify({ leadIds, propertyId, note, kind })
  });
  return pollJob(() => request<JobStatus<BulkSetLeadPropertyResult>>(`/api/v1/leads/bulk-set-property/${jobId}/status`));
}

/** Website splitEvenly: several assignees get the leads dealt out in turn. */
export function splitEvenly<T>(items: T[], buckets: number): T[][] {
  const out: T[][] = Array.from({ length: buckets }, () => []);
  items.forEach((item, i) => out[i % buckets].push(item));
  return out;
}
