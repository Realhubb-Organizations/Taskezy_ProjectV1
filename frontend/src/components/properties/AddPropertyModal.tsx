"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X } from "lucide-react";
import { useApp, Property, LeadAssignmentMode, PropertyTeamAssignmentMode, PropertyTeamMember } from "@/context/AppContext";
import { CardListSkeleton } from "@/components/ui/Skeletons";
import { SearchableMultiSelect, SearchableSelect } from "@/components/ui/SearchableDropdown";
import { DatePicker } from "@/components/ui/DateRangePicker";
import { useDialog } from "@/components/ui/DialogProvider";
import FieldError, { fieldErrorClass } from "@/components/ui/FieldError";
import { collectErrors, normalizeIndianMobile, phoneInputProps, sanitizePhoneInput, validatePhone, validatePrice, validateText, validateUrl } from "@/lib/validation";

type DetailsField = "developer" | "name" | "propertyType" | "price" | "leadRegistrationUrl" | "contactNumber" | "location" | "mapUrl";

/** Details-tab rules, shared by Add Property and the properties page's Edit drawer. */
export function validatePropertyDetails(v: Record<DetailsField, string>) {
  return collectErrors<DetailsField>({
    developer: validateText(v.developer, { label: "Builder name" }),
    name: validateText(v.name, { label: "Property name" }),
    propertyType: v.propertyType.trim() ? null : "Select at least one property type.",
    price: validatePrice(v.price, { label: "Quoted price" }),
    leadRegistrationUrl: validateUrl(v.leadRegistrationUrl, { label: "Lead registration URL" }),
    contactNumber: validatePhone(v.contactNumber, { label: "Contact number" }),
    location: validateText(v.location, { label: "Location", max: 300 }),
    mapUrl: validateUrl(v.mapUrl, { label: "Map URL" })
  });
}

interface AddPropertyModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (name: string) => void;
  /** Prefills the form from an existing property (used by the properties table's Duplicate action) — always creates a new property, never edits the source. */
  duplicateFrom?: Property | null;
  /** Which list the new property joins (Leads or Data Calling). */
  kind?: "LEADS" | "DATA_CALLING";
}

export const PROPERTY_TYPES = ["Apartment", "Villa", "Plot", "Commercial", "Residential", "Mixed-Use"];
export const PROPERTY_STATUSES = ["Pre-Launch", "Under Construction", "Ready to Move", "Sold Out"];

// A property can span several types (e.g. Apartment + Villa) but the API
// stores property_type as one string, so multiple picks are joined with ", ".
export const splitPropertyTypes = (value: string): string[] =>
  value.split(",").map(t => t.trim()).filter(Boolean);

// Joins picks back into that one string, in PROPERTY_TYPES' own order so the
// saved value is stable ("Apartment, Villa", never "Villa, Apartment"
// depending on click order); unknown legacy types are kept at the end.
export const joinPropertyTypes = (picked: string[]): string =>
  PROPERTY_TYPES.filter(t => picked.includes(t)).concat(picked.filter(t => !PROPERTY_TYPES.includes(t))).join(", ");

// Options for the Property Type field — the standard list plus any legacy
// type already on the property, so it stays visible and can be unticked.
export const propertyTypeOptions = (value: string): string[] =>
  Array.from(new Set([...PROPERTY_TYPES, ...splitPropertyTypes(value)]));

// Design look: bold black labels, white boxes with a light grey border and soft shadow.
const LABEL = "block text-[12.5px] font-bold text-black mb-1.5";
const INPUT = "w-full h-8 bg-white border border-[#ABABAB]/75 rounded-[4px] shadow-[0_2px_2px_rgba(0,0,0,0.15)] px-3 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#0B0447]";
const SELECT = "!bg-[#F5F5F5] !border-[#ABABAB]/75 !rounded-[4px] !shadow-[0_2px_2px_rgba(0,0,0,0.15)] h-8 !py-0 [&_svg]:text-slate-900";
const RADIO = "h-4 w-4 accent-black cursor-pointer";

// One consistent 3-column grid on tablet/desktop, collapsing to a single
// stacked column on mobile — every field below just declares how many of
// those 3 columns it takes (col-span-1 by default, col-span-2 for the two
// wider fields), instead of each row hand-picking its own column count.
function Field({
  label,
  span = 1,
  error,
  ...props
}: { label: string; span?: 1 | 2; error?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className={span === 2 ? "sm:col-span-2" : undefined}>
      <label className={LABEL}>{label}</label>
      <input
        {...props}
        aria-invalid={!!error}
        className={`${INPUT} ${fieldErrorClass(!!error)}`}
      />
      <FieldError message={error} />
    </div>
  );
}

export default function AddPropertyModal({ isOpen, onClose, onSuccess, duplicateFrom, kind = "LEADS" }: AddPropertyModalProps) {
  const isDataCalling = kind === "DATA_CALLING";
  const { toast, confirm: confirmDialog } = useDialog();
  const { users, addProperty, isDataLoading } = useApp();

  const [activeTab, setActiveTab] = useState<"details" | "team">("details");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Property Details — field set and order match the provided design exactly.
  const [developer, setDeveloper] = useState("");
  const [name, setName] = useState("");
  const [propertyType, setPropertyType] = useState("");
  const [propertyStatus, setPropertyStatus] = useState("");
  const [possessionDate, setPossessionDate] = useState("");
  const [price, setPrice] = useState("");
  const [leadRegistrationUrl, setLeadRegistrationUrl] = useState("");
  const [description, setDescription] = useState("");
  const [contactNumber, setContactNumber] = useState("");
  const [location, setLocation] = useState("");
  const [mapUrl, setMapUrl] = useState("");

  // Team Access Settings
  const [teamAssignmentMode, setTeamAssignmentMode] = useState<PropertyTeamAssignmentMode>("ALL_MEMBERS");
  const [leadAssignmentMode, setLeadAssignmentMode] = useState<LeadAssignmentMode>("ROUND_ROBIN");
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [memberPercentages, setMemberPercentages] = useState<Record<string, number>>({});
  const [memberSearch, setMemberSearch] = useState("");

  const salesTeam = users.filter(u => u.department === "SALES" && u.role !== "ADMIN");
  const visibleTeam = salesTeam.filter(m => m.name.toLowerCase().includes(memberSearch.toLowerCase()));

  const [detailErrors, setDetailErrors] = useState<Partial<Record<DetailsField, string>>>({});
  const clearDetailError = (field: DetailsField) =>
    setDetailErrors(prev => (prev[field] ? { ...prev, [field]: undefined } : prev));

  const resetForm = () => {
    setDetailErrors({});
    setActiveTab("details");
    setDeveloper("");
    setName("");
    setPropertyType("");
    setPropertyStatus("");
    setPossessionDate("");
    setPrice("");
    setLeadRegistrationUrl("");
    setDescription("");
    setContactNumber("");
    setLocation("");
    setMapUrl("");
    setTeamAssignmentMode("ALL_MEMBERS");
    setLeadAssignmentMode("ROUND_ROBIN");
    setSelectedMemberIds([]);
    setMemberPercentages({});
    setMemberSearch("");
  };

  // Prefill from the source property whenever a duplicate is requested — a
  // fresh copy, not a live edit link back to the original.
  useEffect(() => {
    if (isOpen && duplicateFrom) {
      setDeveloper(duplicateFrom.developer);
      setName(`${duplicateFrom.name} (Copy)`);
      setPropertyType(duplicateFrom.type);
      setPropertyStatus(duplicateFrom.propertyStatus || "");
      setPossessionDate(duplicateFrom.possessionDate || "");
      setPrice(duplicateFrom.price || "");
      setLeadRegistrationUrl(duplicateFrom.leadRegistrationUrl || "");
      setDescription(duplicateFrom.description || "");
      setContactNumber(duplicateFrom.contactNumber || "");
      setLocation(duplicateFrom.location);
      setMapUrl(duplicateFrom.mapUrl || "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, duplicateFrom]);

  if (!isOpen) return null;

  const handleClose = () => {
    resetForm();
    onClose();
  };

  const toggleMember = (userId: string) => {
    setSelectedMemberIds(prev => (prev.includes(userId) ? prev.filter(id => id !== userId) : [...prev, userId]));
  };

  const selectedPercentageTotal = selectedMemberIds.reduce((sum, id) => sum + (memberPercentages[id] || 0), 0);
  const showSplitLeft = leadAssignmentMode === "PERCENTAGE" && selectedMemberIds.length > 0;

  const validateDetailsTab = (): boolean => {
    const errors = validatePropertyDetails({ developer, name, propertyType, price, leadRegistrationUrl, contactNumber, location, mapUrl });
    setDetailErrors(errors);
    if (Object.keys(errors).length > 0) {
      toast("Please fix the highlighted fields.", "warning");
      return false;
    }
    return true;
  };

  const handleSaveAndNext = () => {
    if (validateDetailsTab()) setActiveTab("team");
  };

  const handleCreateProperty = async () => {
    if (!validateDetailsTab()) {
      setActiveTab("details");
      return;
    }
    if (teamAssignmentMode === "CUSTOM_MEMBERS" && selectedMemberIds.length === 0) {
      toast("Select at least one team member, or switch to All Members.", "warning");
      return;
    }
    if (teamAssignmentMode === "CUSTOM_MEMBERS" && leadAssignmentMode === "PERCENTAGE" && selectedPercentageTotal !== 100) {
      if (!(await confirmDialog({
        title: "Save anyway?",
        message: `Selected member percentages add up to ${selectedPercentageTotal}%, not 100%.`,
        confirmLabel: "Save anyway"
      }))) return;
    }

    const assignedTeam: PropertyTeamMember[] | undefined =
      teamAssignmentMode === "CUSTOM_MEMBERS"
        ? selectedMemberIds.map(id => {
            const member = salesTeam.find(u => u.id === id);
            return {
              userId: id,
              name: member?.name || "Unknown",
              percentage: leadAssignmentMode === "PERCENTAGE" ? memberPercentages[id] || 0 : undefined
            };
          })
        : undefined;

    const propertyData: Omit<Property, "id" | "membersCount"> = {
      name: name.trim(),
      developer: developer.trim(),
      location: location.trim(),
      price: price.trim() || undefined,
      priceType: "Absolute",
      type: propertyType,
      propertyStatus: propertyStatus || undefined,
      description: description || undefined,
      possessionDate: possessionDate || undefined,
      contactNumber: contactNumber.trim() ? normalizeIndianMobile(contactNumber) ?? undefined : undefined,
      mapUrl: mapUrl.trim() || undefined,
      leadRegistrationUrl: leadRegistrationUrl.trim() || undefined,
      teamAssignmentMode,
      leadAssignmentMode: teamAssignmentMode === "CUSTOM_MEMBERS" ? leadAssignmentMode : undefined,
      assignedTeam,
      kind
    };

    setIsSubmitting(true);
    const result = await addProperty(propertyData);
    setIsSubmitting(false);
    if (!result.success) {
      toast(result.error || "Could not create the property. Please try again.", "error");
      return;
    }
    onSuccess(name);
    handleClose();
  };

  // Portaled to <body> so the backdrop always covers the full viewport —
  // rendered inline it sat inside the app shell and left an uncovered strip
  // along the top edge.
  return createPortal(
    <>
      <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50" onClick={handleClose} />
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4">
        <div className="w-full sm:max-w-[780px] h-[95vh] sm:h-auto sm:max-h-[90vh] bg-white rounded-t-[24px] sm:rounded-[24px] shadow-[0_4px_4px_rgba(0,0,0,0.25)] flex flex-col overflow-hidden">
          {/* Header */}
          <div className="flex justify-between items-start px-8 pt-7 pb-2 shrink-0">
            <div className="min-w-0">
              <h3 className="text-[20px] font-bold text-black">Add Property details</h3>
              <p className="ui-desc mt-0.5">Added to both Leads Properties and Data Calling Properties.</p>
            </div>
            <button onClick={handleClose} className="text-slate-400 hover:text-slate-600">
              <X className="h-4.5 w-4.5" />
            </button>
          </div>

          {/* Tabs */}
          <div className="flex gap-10 mx-8 mt-3 border-b border-slate-200 shrink-0">
            <button
              onClick={() => setActiveTab("details")}
              className={`pb-2 text-[15px] font-bold border-b-2 transition-all ${
                activeTab === "details" ? "border-[#0B0447] text-[#0B0447]" : "border-transparent text-black hover:text-[#0B0447]"
              }`}
            >
              Property Details
            </button>
            {/* Data Calling properties have no team — their leads are assigned by hand. */}
            {!isDataCalling && (
              <button
                onClick={() => setActiveTab("team")}
                className={`pb-2 text-[15px] font-bold border-b-2 transition-all ${
                  activeTab === "team" ? "border-[#0B0447] text-[#0B0447]" : "border-transparent text-black hover:text-[#0B0447]"
                }`}
              >
                Team Access Settings
              </button>
            )}
          </div>

          {/* Scrollable body */}
          <div className="flex-1 overflow-y-auto px-8 py-6">
            {activeTab === "details" && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-8 gap-y-6 animate-fade-in">
                <Field label="Builder Name" type="text" maxLength={200} value={developer} onChange={(e) => { setDeveloper(e.target.value); clearDetailError("developer"); }} placeholder="e.g. developer name" error={detailErrors.developer} />
                <Field label="Property Name" type="text" maxLength={200} value={name} onChange={(e) => { setName(e.target.value); clearDetailError("name"); }} placeholder="e.g. property name" error={detailErrors.name} />
                <div>
                  <label className={LABEL}>Property Type</label>
                  <SearchableMultiSelect
                    variant="boxed"
                    className={SELECT}
                    options={propertyTypeOptions(propertyType)}
                    selected={splitPropertyTypes(propertyType)}
                    onChange={(next) => { setPropertyType(joinPropertyTypes(next)); clearDetailError("propertyType"); }}
                    placeholder="Select property type(s)"
                    searchPlaceholder="Search property types..."
                  />
                  <FieldError message={detailErrors.propertyType} />
                </div>

                <div>
                  <label className={LABEL}>Property Status</label>
                  <SearchableSelect
                    variant="boxed"
                    className={SELECT}
                    options={PROPERTY_STATUSES}
                    value={propertyStatus}
                    onChange={setPropertyStatus}
                    placeholder="Select property status"
                    searchPlaceholder="Search status..."
                    clearable
                  />
                </div>
                <div>
                  <label className={LABEL}>Possession Date</label>
                  <DatePicker value={possessionDate} onChange={setPossessionDate} className={`${INPUT} text-left`} />
                </div>
                <Field label="Quoted Price" type="text" maxLength={40} value={price} onChange={(e) => { setPrice(e.target.value); clearDetailError("price"); }} placeholder="e.g. 1.91 Cr or 85 Lakh" error={detailErrors.price} />

                <Field label="Lead Registration URL" type="url" inputMode="url" maxLength={1000} value={leadRegistrationUrl} onChange={(e) => { setLeadRegistrationUrl(e.target.value); clearDetailError("leadRegistrationUrl"); }} placeholder="e.g. https://landing-page.com/form" error={detailErrors.leadRegistrationUrl} />
                <div className="sm:col-span-2 sm:row-span-2 flex flex-col">
                  <label className={LABEL}>Description</label>
                  <textarea
                    value={description}
                    maxLength={5000}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="e.g. project description"
                    rows={3}
                    className={`${INPUT} h-auto flex-1 min-h-[80px] py-2 resize-none`}
                  />
                </div>

                <Field label="Contact Number" {...phoneInputProps} value={contactNumber} onChange={(e) => { setContactNumber(sanitizePhoneInput(e.target.value)); clearDetailError("contactNumber"); }} placeholder="e.g. 9845012345" error={detailErrors.contactNumber} />

                <Field label="Location" type="text" maxLength={300} value={location} onChange={(e) => { setLocation(e.target.value); clearDetailError("location"); }} placeholder="e.g. enter location" error={detailErrors.location} />
                <Field label="Map URL" span={2} type="url" inputMode="url" maxLength={1000} value={mapUrl} onChange={(e) => { setMapUrl(e.target.value); clearDetailError("mapUrl"); }} placeholder="e.g. https://maps.google.com/..." error={detailErrors.mapUrl} />
              </div>
            )}

            {activeTab === "team" && (
              <div className="space-y-4 animate-fade-in">
                <div className={`rounded-[13px] px-6 py-6 space-y-5 ${
                  teamAssignmentMode === "CUSTOM_MEMBERS"
                    ? "border border-slate-700 bg-gradient-to-b from-white to-[#A9CFFB] shadow-[0_2px_2px_rgba(0,0,0,0.25)]"
                    : "bg-[#F7F8FE] shadow-[0_2px_4px_rgba(0,0,0,0.25)]"
                }`}>
                  <span className="block text-[13px] font-bold text-black">Select Team Members</span>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        checked={teamAssignmentMode === "ALL_MEMBERS"}
                        onChange={() => setTeamAssignmentMode("ALL_MEMBERS")}
                        className={RADIO}
                      />
                      <span className={`text-[12.5px] ${teamAssignmentMode === "ALL_MEMBERS" ? "text-black" : "text-slate-500"}`}>All Members</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        checked={teamAssignmentMode === "CUSTOM_MEMBERS"}
                        onChange={() => setTeamAssignmentMode("CUSTOM_MEMBERS")}
                        className={RADIO}
                      />
                      <span className={`text-[12.5px] ${teamAssignmentMode === "CUSTOM_MEMBERS" ? "text-black" : "text-slate-500"}`}>Custom Members</span>
                    </label>
                  </div>

                  {teamAssignmentMode === "CUSTOM_MEMBERS" && (
                    <div className="space-y-5 animate-fade-in">
                      <div className="pt-5 pb-5 border-y border-slate-300/70">
                        <span className="block text-[13px] font-bold text-black mb-4">Select Distribution</span>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="radio"
                              checked={leadAssignmentMode === "ROUND_ROBIN"}
                              onChange={() => setLeadAssignmentMode("ROUND_ROBIN")}
                              className={RADIO}
                            />
                            <span className={`text-[12.5px] ${leadAssignmentMode === "ROUND_ROBIN" ? "text-black" : "text-slate-500"}`}>Round Robin</span>
                          </label>
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="radio"
                              checked={leadAssignmentMode === "PERCENTAGE"}
                              onChange={() => setLeadAssignmentMode("PERCENTAGE")}
                              className={RADIO}
                            />
                            <span className={`text-[12.5px] ${leadAssignmentMode === "PERCENTAGE" ? "text-black" : "text-slate-500"}`}>Percentage Split</span>
                          </label>
                        </div>
                      </div>

                      <div className="relative sm:w-[60%]">
                        <Search className="h-4 w-4 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={memberSearch}
                          onChange={(e) => setMemberSearch(e.target.value)}
                          placeholder="Looking for your team members?"
                          className={`w-full h-8 bg-white border border-black rounded-[4px] pl-8 ${showSplitLeft ? "pr-24" : "pr-3"} text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none`}
                        />
                        {/* Percentage Split: how much is still left to give out (or how much over). */}
                        {showSplitLeft && (
                          <span className={`absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-medium tabular-nums ${
                            selectedPercentageTotal === 100 ? "text-emerald-600" : selectedPercentageTotal > 100 ? "text-red-600" : "text-amber-600"
                          }`}>
                            {selectedPercentageTotal === 100
                              ? "100% done"
                              : selectedPercentageTotal > 100
                                ? `${selectedPercentageTotal - 100}% over`
                                : `${100 - selectedPercentageTotal}% left`}
                          </span>
                        )}
                      </div>

                      <div className="sm:w-[60%] border border-black rounded-[4px] max-h-48 overflow-y-auto bg-white px-2 py-1 [&>div]:border-b [&>div]:border-slate-200 [&>div:last-child]:border-b-0">
                        {isDataLoading && visibleTeam.length === 0 ? (
                          <div className="p-2">
                            <CardListSkeleton count={3} />
                          </div>
                        ) : visibleTeam.length === 0 ? (
                          <p className="text-[10px] text-slate-400 italic p-3">No matching team members.</p>
                        ) : (
                          visibleTeam.map(member => {
                            const isChecked = selectedMemberIds.includes(member.id);
                            return (
                              <div key={member.id} className="flex items-center justify-between px-1.5 py-2 hover:bg-slate-50">
                                <label className="flex items-center gap-2.5 cursor-pointer min-w-0 flex-1">
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => toggleMember(member.id)}
                                    className="h-3.5 w-3.5 rounded-[3px] accent-black cursor-pointer"
                                  />
                                  <span className="text-[12.5px] text-black truncate">{member.name}</span>
                                </label>
                                {isChecked && leadAssignmentMode === "PERCENTAGE" && (
                                  <div className="flex items-center gap-2 shrink-0 pr-2">
                                    <input
                                      type="number"
                                      min={0}
                                      max={100}
                                      value={memberPercentages[member.id] || ""}
                                      onChange={(e) =>
                                        setMemberPercentages(prev => ({ ...prev, [member.id]: Number(e.target.value) }))
                                      }
                                      className="w-10 bg-transparent border-0 border-b border-slate-300 px-0.5 py-0 text-[12.5px] text-black text-center tabular-nums focus:outline-none focus:ring-0 focus:border-black [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                                    />
                                    <span className="text-[12.5px] text-black">%</span>
                                  </div>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>

                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex justify-end items-center gap-3 px-8 pt-2 pb-7 shrink-0">
            <button
              onClick={handleClose}
              className="ui-btn ui-btn-secondary sm:min-w-[110px]"
            >
              Cancel
            </button>
            {activeTab === "details" && !isDataCalling ? (
              <button
                onClick={handleSaveAndNext}
                className="ui-btn ui-btn-primary sm:min-w-[110px]"
              >
                Save &amp; Next
              </button>
            ) : (
              <button
                onClick={handleCreateProperty}
                disabled={isSubmitting}
                className="ui-btn ui-btn-primary sm:min-w-[110px] disabled:opacity-60"
              >
                {isSubmitting ? "Creating..." : "Create Property"}
              </button>
            )}
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}
