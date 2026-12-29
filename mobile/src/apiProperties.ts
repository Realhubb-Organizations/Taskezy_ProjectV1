// Properties — same endpoints, inputs and helpers as the website's
// lib/apiClient.ts (Properties section), context/AppContext.tsx
// (mapApiPropertyToFrontend, addProperty, editProperty, deleteProperty) and
// lib/propertyBrochurePdf.ts (priceLabel, possessionLabel, propertyShareText).
import { ApiUserDirectoryEntry, request, requestEnvelope } from "./api";
import { fullName } from "./directory";
import { SessionUser } from "./helpers";
import { seesAllLeads } from "./viewOnlyAccess";

export type PropertyKind = "LEADS" | "DATA_CALLING";

// The full row the server sends (src/api.ts has a shorter one for pickers).
export interface PropertyRow {
  id: string;
  name: string;
  developer: string;
  location: string;
  locality: string | null;
  zone: string | null;
  price_value: string | null;
  price_type: "ABSOLUTE" | "STARTING_FROM" | null;
  property_type: string;
  property_status: string | null;
  description: string | null;
  possession_date: string | null;
  land_parcel: string | null;
  towers: string | null;
  structure: string | null;
  amenities: string[] | null;
  contact_number: string | null;
  map_url: string | null;
  website_url: string | null;
  brochure_url: string | null;
  lead_registration_url: string | null;
  tags: string[] | null;
  media_file_names: string[] | null;
  team_assignment_mode: "ALL_MEMBERS" | "CUSTOM_MEMBERS";
  lead_assignment_mode: "ROUND_ROBIN" | "PERCENTAGE" | null;
  kind: PropertyKind;
  created_at: string;
  team_members: { userId: string; name: string; percentage: number | null }[];
}

export interface PropertyListFilters {
  search?: string;
  propertyType?: string[];
  sortDir?: "asc" | "desc";
  kind?: PropertyKind;
}

export async function apiListPropertiesPage(page: number, pageSize: number, filters: PropertyListFilters = {}): Promise<{ rows: PropertyRow[]; totalCount: number; totalPages: number }> {
  const parts: string[] = [];
  if (filters.search) parts.push(`search=${encodeURIComponent(filters.search)}`);
  filters.propertyType?.forEach(t => parts.push(`propertyType=${encodeURIComponent(t)}`));
  if (filters.sortDir) parts.push(`sortDir=${filters.sortDir}`);
  if (filters.kind) parts.push(`kind=${filters.kind}`);
  parts.push(`page=${page}`, `pageSize=${pageSize}`);
  const { data, meta } = await requestEnvelope<PropertyRow[]>(`/api/v1/properties?${parts.join("&")}`);
  return { rows: data, totalCount: meta?.totalCount ?? data.length, totalPages: meta?.totalPages ?? 1 };
}

export function apiGetProperty(propertyId: string): Promise<PropertyRow> {
  return request<PropertyRow>(`/api/v1/properties/${propertyId}`);
}

export interface PropertyInput {
  name: string;
  developer: string;
  location: string;
  priceValue?: number;
  priceType?: "ABSOLUTE" | "STARTING_FROM";
  propertyType: string;
  propertyStatus?: string;
  description?: string;
  possessionDate?: string;
  contactNumber?: string;
  mapUrl?: string;
  leadRegistrationUrl?: string;
  teamAssignmentMode?: "ALL_MEMBERS" | "CUSTOM_MEMBERS";
  leadAssignmentMode?: "ROUND_ROBIN" | "PERCENTAGE";
  /** Only on create — a property can't move between lists afterwards. */
  kind?: PropertyKind;
}

export function apiCreateProperty(input: PropertyInput): Promise<PropertyRow> {
  return request<PropertyRow>("/api/v1/properties", { method: "POST", body: JSON.stringify(input) });
}

export function apiEditProperty(propertyId: string, input: Partial<PropertyInput>): Promise<PropertyRow> {
  return request<PropertyRow>(`/api/v1/properties/${propertyId}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function apiSetPropertyTeamMembers(propertyId: string, members: { userId: string; percentage?: number }[]): Promise<PropertyRow> {
  return request<PropertyRow>(`/api/v1/properties/${propertyId}/team-members`, { method: "PUT", body: JSON.stringify({ members }) });
}

export function apiDeleteProperty(propertyId: string): Promise<{ deleted: boolean }> {
  return request<{ deleted: boolean }>(`/api/v1/properties/${propertyId}`, { method: "DELETE" });
}

// ---------- Form lists (components/properties/AddPropertyModal.tsx) ----------

export const PROPERTY_TYPES = ["Apartment", "Villa", "Plot", "Commercial", "Residential", "Mixed-Use"];
export const PROPERTY_STATUSES = ["Pre-Launch", "Under Construction", "Ready to Move", "Sold Out"];

export const splitPropertyTypes = (value: string): string[] => value.split(",").map(t => t.trim()).filter(Boolean);

export const joinPropertyTypes = (picked: string[]): string =>
  PROPERTY_TYPES.filter(t => picked.includes(t)).concat(picked.filter(t => !PROPERTY_TYPES.includes(t))).join(", ");

export const propertyTypeOptions = (value: string): string[] => Array.from(new Set([...PROPERTY_TYPES, ...splitPropertyTypes(value)]));

// ---------- Display (AppContext formatPriceValue, propertyBrochurePdf.ts) ----------

/** "₹1.255 Cr" / "₹85 L", "+" on the end for a starting-from price. */
export function formatPriceValue(value: string | null, priceType: string | null): string | undefined {
  if (!value) return undefined;
  const rupees = Number(value);
  if (!Number.isFinite(rupees)) return undefined;
  const trim = (n: number, digits: number) => String(Number(n.toFixed(digits)));
  const formatted = rupees >= 1e7 ? `₹${trim(rupees / 1e7, 4)} Cr` : `₹${trim(rupees / 1e5, 2)} L`;
  return priceType === "STARTING_FROM" ? `${formatted}+` : formatted;
}

export const priceOf = (p: PropertyRow) => formatPriceValue(p.price_value, p.price_type);

export function priceLabel(p: PropertyRow): string | undefined {
  const price = priceOf(p);
  if (!price) return undefined;
  return price.endsWith("+") ? `${price.slice(0, -1)} onwards` : price;
}

// "2027-12-31" -> "Dec 2027"
export function possessionLabel(date?: string | null): string | undefined {
  if (!date) return undefined;
  const d = new Date(`${date}T00:00:00`);
  return Number.isNaN(d.getTime()) ? date : d.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
}

/** Same message as the website's "Share on WhatsApp" / "Copy details". */
export function propertyShareText(p: PropertyRow): string {
  const line = (label: string, value?: string | null) => (value ? `*${label}:* ${value}` : null);
  const header = [
    `*${p.name}*`,
    [p.developer && `by ${p.developer}`, [p.locality, p.location].filter(Boolean).join(", ")].filter(Boolean).join(" · ")
  ].filter(Boolean);
  const facts = [
    line("Price", priceLabel(p)),
    line("Type", [p.property_type, p.property_status].filter(Boolean).join(" · ")),
    line("Configuration", p.structure),
    line("Possession", possessionLabel(p.possession_date)),
    line("Land parcel", [p.land_parcel, p.towers].filter(Boolean).join(" · ") || undefined)
  ].filter(Boolean);
  const amenities = (p.amenities ?? []).map(a => a.trim()).filter(Boolean);
  const amenityLine = amenities.length
    ? `*Amenities:* ${amenities.slice(0, 5).join(", ")}${amenities.length > 5 ? ` and ${amenities.length - 5} more` : ""}`
    : null;
  const links = [line("Location", p.map_url), line("Website", p.website_url), line("Brochure", p.brochure_url)].filter(Boolean);
  return [header.join("\n"), facts.join("\n"), amenityLine, links.join("\n")].filter(Boolean).join("\n\n");
}

// ---------- Form checks (website lib/validation.ts) ----------

const HAS_LETTER_OR_DIGIT_RE = /[\p{L}\d]/u;

export function validateText(raw: string, { required = true, label = "This field", min = 2, max = 200 } = {}): string | null {
  const value = raw.trim();
  if (!value) return required ? `${label} is required.` : null;
  if (value.length < min) return `${label} must be at least ${min} characters.`;
  if (value.length > max) return `${label} must be at most ${max} characters.`;
  if (!HAS_LETTER_OR_DIGIT_RE.test(value)) return `${label} must contain letters or numbers.`;
  return null;
}

export function validateUrl(raw: string, { required = false, label = "Link" } = {}): string | null {
  const value = raw.trim();
  if (!value) return required ? `${label} is required.` : null;
  // Same rule as the website's new URL() check: http(s), a dotted host, no spaces.
  const m = /^(https?):\/\/([^/?#\s:@]+(?::[^/?#\s@]*)?@)?([^/?#\s:]+)(:\d+)?([/?#][^\s]*)?$/i.exec(value);
  if (!m || !m[3].includes(".")) return "Enter a full link starting with https://, e.g. https://maps.google.com/...";
  return value.length > 1000 ? `${label} is too long.` : null;
}

export function parseIndianPrice(raw: string): number | null {
  const match = /^\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?)\s*(cr|crs|crore|crores|l|lac|lacs|lakh|lakhs|k)?\s*\+?\s*$/i.exec(raw);
  if (!match) return null;
  const amount = Number(match[1].replace(/,/g, ""));
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const unit = (match[2] || "").toLowerCase();
  const multiplier = unit.startsWith("c") ? 1e7 : unit.startsWith("l") ? 1e5 : unit === "k" ? 1e3 : amount < 1000 ? 1e7 : 1;
  return Math.round(amount * multiplier);
}

export function validatePrice(raw: string, { required = false, label = "Price" } = {}): string | null {
  const value = raw.trim();
  if (!value) return required ? `${label} is required.` : null;
  return parseIndianPrice(value) === null ? "Enter a price like 1.91 Cr, 85 Lakh or 4500000." : null;
}

// ---------- Team label (website properties/page.tsx teamLabelForProperty) ----------
// Admin: real team ("All Members", one name, or "N Members"). Manager: only
// their own direct reports on it. Agent: "Assigned" if they're on it, else blank.

type Member = { userId: string; name: string };

export function salesTeamOf(users: ApiUserDirectoryEntry[]): ApiUserDirectoryEntry[] {
  return users.filter(u => u.department === "SALES" && u.role !== "ADMIN");
}

function assignedOrAll(p: PropertyRow, users: ApiUserDirectoryEntry[]): Member[] {
  return p.team_assignment_mode === "CUSTOM_MEMBERS" && p.team_members.length > 0
    ? p.team_members
    : salesTeamOf(users).map(u => ({ userId: u.id, name: fullName(u) }));
}

function myTeamMembersOnProperty(p: PropertyRow, user: SessionUser, users: ApiUserDirectoryEntry[]): Member[] {
  if (user.roleType !== "Manager") return [];
  const myTeamIds = new Set(users.filter(u => u.manager_id === user.id).map(u => u.id));
  return assignedOrAll(p, users).filter(m => myTeamIds.has(m.userId));
}

/** The names behind a tappable "N Members" / "All Members" label. */
export function teamMembersToList(p: PropertyRow, user: SessionUser, users: ApiUserDirectoryEntry[]): Member[] {
  if (seesAllLeads(user)) return assignedOrAll(p, users);
  return myTeamMembersOnProperty(p, user, users);
}

export function teamLabelForProperty(p: PropertyRow, user: SessionUser, users: ApiUserDirectoryEntry[]): string {
  if (seesAllLeads(user)) {
    if (p.team_assignment_mode === "CUSTOM_MEMBERS" && p.team_members.length > 0) {
      return p.team_members.length === 1 ? p.team_members[0].name : `${p.team_members.length} Members`;
    }
    return "All Members";
  }
  if (user.roleType === "Manager") {
    const mine = myTeamMembersOnProperty(p, user, users);
    if (mine.length === 0) return "";
    return mine.length === 1 ? mine[0].name : `${mine.length} Members`;
  }
  return assignedOrAll(p, users).some(m => m.userId === user.id) ? "Assigned" : "";
}
