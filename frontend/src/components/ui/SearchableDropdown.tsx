"use client";

import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Filter, Search } from "lucide-react";
import { useCloseOnScroll } from "@/lib/useCloseOnScroll";

// The one dropdown used across CRM (every role): a trigger + a body-portaled
// panel with a search box and checkbox rows. Two flavours share everything
// but the value shape:
//   SearchableMultiSelect — filters; any number of values, [] = no filter.
//   SearchableSelect      — fields that store exactly one value (a lead's
//                           status/agent/property, rows per page, ...).
// Portaled so modals, drawers and scrolling tables never clip the panel.

export interface DropdownOption {
  value: string;
  label: string;
  /** Options sharing a group are listed under that heading, in first-seen order. */
  group?: string;
  /** Shown (SearchableSelect only) greyed out and unselectable, with disabledHint as a title tooltip — e.g. a status not yet reachable. */
  disabled?: boolean;
  disabledHint?: string;
}

type OptionsInput = (string | DropdownOption)[];

/**
 * Trigger styles:
 *   field  — full-width form input (modals, drawers, forms)
 *   pill   — compact bordered filter button (toolbars, card headers)
 *   inline — bare text + chevron (table column headers, footers)
 */
// "toolbar": a page-toolbar filter that sits next to action buttons — same
// height, text and corners as .ui-btn.
// "boxed": a white, lightly shadowed form field (Sales Tracker's Create Payment).
export type DropdownVariant = "field" | "pill" | "inline" | "toolbar" | "boxed";

interface CommonProps {
  options: OptionsInput;
  /** Shown on the trigger when nothing is selected. */
  placeholder?: string;
  searchPlaceholder?: string;
  variant?: DropdownVariant;
  /** Fixed trigger text (e.g. a column header "Status"); the selection then shows as a count badge. */
  label?: string;
  /** Renders an option's label (e.g. with a platform icon) in rows and on the trigger. */
  renderLabel?: (label: string) => React.ReactNode;
  /** Minimum panel width in px; the panel is never narrower than the trigger. */
  panelWidth?: number;
  align?: "left" | "right";
  disabled?: boolean;
  className?: string;
  title?: string;
  /** Optional icon shown before the trigger text. */
  icon?: React.ReactNode;
}

const normalize = (options: OptionsInput): DropdownOption[] =>
  options.map(o => (typeof o === "string" ? { value: o, label: o } : o));

const TRIGGER_BASE: Record<DropdownVariant, string> = {
  field:
    "w-full flex items-center justify-between gap-2 bg-slate-50 border rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-700 focus:outline-none transition-all",
  pill:
    "inline-flex items-center gap-1.5 bg-white h-[35px] sm:min-w-[177px] rounded-[6.5px] px-3 text-[12.5px] font-normal text-slate-900 hover:bg-slate-50 transition-colors max-w-[220px]",
  inline: "inline-flex items-center gap-1 font-bold hover:text-brand-700 whitespace-nowrap",
  toolbar:
    "inline-flex items-center gap-2 bg-white h-[35px] sm:min-w-[177px] px-3.5 rounded-[6.5px] text-[12.5px] font-normal text-slate-900 hover:bg-slate-50 transition-colors max-w-[240px]",
  boxed:
    "w-full flex items-center justify-between gap-2 bg-white border rounded-md shadow-md px-3 py-2 text-xs font-medium text-slate-800 focus:outline-none transition-all"
};

// Autofocusing the search box on touch screens opens the keyboard and shuts the panel.
const finePointer = () => typeof window === "undefined" || window.matchMedia("(pointer: fine)").matches;

function useDropdownPanel(align: "left" | "right", minWidth: number) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [pos, setPos] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const close = () => setOpen(false);
  useCloseOnScroll(open, close, panelRef);

  const place = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.max(rect.width, minWidth);
    const left = align === "right" ? rect.right - width : rect.left;
    const below = window.innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    // Flip above the trigger when there's clearly more room there.
    const flip = below < 240 && above > below;
    const maxHeight = Math.min(360, flip ? above : below);
    setPos({
      top: flip ? rect.top - 6 - maxHeight : rect.bottom + 6,
      left: Math.max(8, Math.min(left, window.innerWidth - width - 8)),
      width,
      maxHeight: Math.max(160, maxHeight)
    });
  };

  const toggle = () => {
    if (open) return close();
    setQuery("");
    place();
    setOpen(true);
  };

  // Keep a flipped panel hugging its trigger once its real height is known.
  useLayoutEffect(() => {
    if (!open || !pos || !panelRef.current || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const h = panelRef.current.offsetHeight;
    if (pos.top < rect.top && pos.top + h < rect.top - 6) {
      setPos(p => (p ? { ...p, top: rect.top - 6 - h } : p));
    }
  }, [open, pos, query]);

  return { open, close, toggle, query, setQuery, pos, triggerRef, panelRef };
}

/** 🔍 that opens into an underlined search box (same as the filter panels). */
function PanelSearch({ query, onQuery, placeholder }: { query: string; onQuery: (q: string) => void; placeholder: string }) {
  const [searching, setSearching] = useState(query !== "");
  return searching ? (
    <div className="flex items-center gap-1.5 min-w-0">
      <Search className="h-3.5 w-3.5 shrink-0 text-slate-600" />
      <input
        autoFocus={finePointer()}
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        placeholder={placeholder}
        className="min-w-0 flex-1 border-0 border-b border-slate-400 bg-transparent px-0.5 py-0.5 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-0 focus:border-[#0B1E6E]"
      />
    </div>
  ) : (
    <button type="button" onClick={() => setSearching(true)} title="Search" className="flex py-0.5 text-slate-600 hover:text-[#0B1E6E]">
      <Search className="h-3.5 w-3.5" />
    </button>
  );
}

function Panel({
  state,
  options,
  searchPlaceholder,
  renderRow,
  footer
}: {
  state: ReturnType<typeof useDropdownPanel>;
  options: DropdownOption[];
  searchPlaceholder: string;
  renderRow: (opt: DropdownOption) => React.ReactNode;
  footer?: React.ReactNode;
}) {
  const { pos, panelRef, query, setQuery, close } = state;
  const q = query.trim().toLowerCase();
  const filtered = options.filter(o => !q || o.label.toLowerCase().includes(q));

  const groups: { name: string | undefined; items: DropdownOption[] }[] = [];
  for (const o of filtered) {
    const g = groups.find(x => x.name === o.group);
    if (g) g.items.push(o);
    else groups.push({ name: o.group, items: [o] });
  }

  if (!pos) return null;
  return createPortal(
    <>
      <div className="fixed inset-0 z-[200]" onClick={close} />
      <div
        ref={panelRef}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}
        className="fixed z-[210] bg-white border border-slate-900 rounded-xl shadow-md flex flex-col overflow-hidden text-left normal-case tracking-normal font-normal"
        style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}
      >
        <div className="px-3 pt-3 pb-1 shrink-0">
          <PanelSearch query={query} onQuery={setQuery} placeholder={searchPlaceholder} />
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto py-1">
          {filtered.length === 0 ? (
            <p className="px-3 py-2 text-[11px] text-slate-400 italic font-normal">
              {options.length === 0 ? "No options yet" : "No matches found"}
            </p>
          ) : (
            groups.map(g => (
              <div key={g.name ?? "__ungrouped"}>
                {g.name && (
                  <p className="px-3 pt-1.5 pb-0.5 text-[9px] font-extrabold uppercase tracking-wide text-slate-400">{g.name}</p>
                )}
                {g.items.map(renderRow)}
              </div>
            ))
          )}
        </div>
        {footer}
      </div>
    </>,
    document.body
  );
}

const rowClass = "flex items-center gap-2 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer";
const checkboxClass = "h-3.5 w-3.5 shrink-0 rounded border-slate-300 accent-[#0B1E6E] focus:ring-0";

function Trigger({
  state,
  variant,
  active,
  disabled,
  className,
  title,
  icon,
  children
}: {
  state: ReturnType<typeof useDropdownPanel>;
  variant: DropdownVariant;
  active: boolean;
  disabled?: boolean;
  className?: string;
  title?: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  const border =
    variant === "inline"
      ? active ? "text-blue-700" : ""
      : state.open
        ? (variant === "pill" || variant === "toolbar" ? "border-[0.5px] border-[#0B0447] bg-white" : "border border-[#0B1E6E] bg-white")
        : variant === "pill" || variant === "toolbar"
          ? (active ? "border-[0.5px] border-black text-blue-700" : "border-[0.5px] border-black")
          : "border border-slate-200";
  return (
    <button
      type="button"
      ref={state.triggerRef}
      onClick={state.toggle}
      disabled={disabled}
      title={title}
      className={`${TRIGGER_BASE[variant]} ${border} disabled:opacity-50 disabled:cursor-not-allowed ${className ?? ""}`}
    >
      {icon}
      {children}
      <ChevronDown className={`ml-auto h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${state.open ? "rotate-180" : ""}`} />
    </button>
  );
}

/**
 * Top row of a column-header filter panel: a 🔍 on the left that opens into an
 * underlined search box, and "Select All" + checkbox on the right.
 */
export function FilterPanelTopRow({
  query,
  onQuery,
  allOn,
  onToggleAll,
  boxClass
}: {
  query: string;
  onQuery: (q: string) => void;
  allOn: boolean;
  onToggleAll: () => void;
  boxClass: string;
}) {
  return (
    <div className="flex items-center gap-2 pb-2">
      <div className="min-w-0 flex-1">
        <PanelSearch query={query} onQuery={onQuery} placeholder="Search..." />
      </div>
      <label className="ml-auto flex items-center gap-2 text-xs font-medium text-slate-600 cursor-pointer whitespace-nowrap">
        Select All
        <input type="checkbox" className={boxClass} checked={allOn} onChange={onToggleAll} />
      </label>
    </div>
  );
}

/** Bottom-right broom (under the Select All checkbox) — shown only while something is selected. */
export function FilterPanelClear({ onClear }: { onClear?: () => void }) {
  if (!onClear) return null;
  return (
    <div className="flex justify-end pt-2.5 mt-2 border-t border-slate-100 shrink-0">
      <button type="button" onClick={onClear} title="Clear filter" className="flex w-4 justify-center opacity-70 hover:opacity-100">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icons/clear-filter.png" alt="Clear filter" className="h-4 w-4" />
      </button>
    </div>
  );
}

const headerBox = "h-4 w-4 shrink-0 rounded border-slate-400 text-[#0B1E6E] accent-[#0B1E6E] focus:ring-0 cursor-pointer";

/** A group heading's checkbox: ticked when the whole group is, a dash when only part of it is. */
function GroupCheckbox({ all, some, onToggle }: { all: boolean; some: boolean; onToggle: () => void }) {
  const ref = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => { if (ref.current) ref.current.indeterminate = some && !all; }, [some, all]);
  return <input ref={ref} type="checkbox" className={headerBox} checked={all} onChange={onToggle} />;
}

/** The bordered checkbox panel (🔍 · Select All ☐ · options · 🧹) every multi-pick dropdown opens. */
function CheckboxFilterPanel({
  state,
  opts,
  selected,
  onChange,
  render
}: {
  state: ReturnType<typeof useDropdownPanel>;
  opts: DropdownOption[];
  selected: string[];
  onChange: (next: string[]) => void;
  render: (l: string) => React.ReactNode;
}) {
  const { pos, panelRef, query, setQuery, close } = state;
  const q = query.trim().toLowerCase();
  // A search also matches a group's heading, so "neha" finds Neha's whole team.
  const filtered = opts.filter(o => !q || o.label.toLowerCase().includes(q) || !!o.group?.toLowerCase().includes(q));
  const allOn = opts.length > 0 && opts.every(o => selected.includes(o.value));
  const toggle = (v: string) => onChange(selected.includes(v) ? selected.filter(s => s !== v) : [...selected, v]);
  // Options with a `group` are listed under a heading that is itself a
  // checkbox: it ticks / clears every option in that group (e.g. a whole team).
  const grouped = filtered.some(o => o.group);
  const groups: { name: string | undefined; items: DropdownOption[] }[] = [];
  for (const o of filtered) {
    const g = groups.find(x => x.name === o.group);
    if (g) g.items.push(o);
    else groups.push({ name: o.group, items: [o] });
  }
  const toggleGroup = (items: DropdownOption[]) => {
    const values = items.map(o => o.value);
    const allIn = values.every(v => selected.includes(v));
    onChange(allIn ? selected.filter(v => !values.includes(v)) : Array.from(new Set([...selected, ...values])));
  };
  const optionRow = (o: DropdownOption, indent: boolean) => (
    <label key={`${o.group ?? ""}|${o.value}`} className={`flex items-center gap-2.5 cursor-pointer text-xs text-slate-800 ${indent ? "pl-5" : ""}`}>
      <input type="checkbox" className={headerBox} checked={selected.includes(o.value)} onChange={() => toggle(o.value)} />
      <span className="truncate">{render(o.label)}</span>
    </label>
  );
  if (!pos) return null;
  return createPortal(

        <>
          <div className="fixed inset-0 z-[200]" onClick={close} />
          <div
            ref={panelRef}
            onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}
            className="fixed z-[210] flex flex-col rounded-xl border border-slate-900 bg-white p-3 shadow-md text-left normal-case tracking-normal font-normal"
            style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}
          >
            <FilterPanelTopRow
              query={query}
              onQuery={setQuery}
              allOn={allOn}
              onToggleAll={() => onChange(allOn ? [] : Array.from(new Set(opts.map(o => o.value))))}
              boxClass={headerBox}
            />
            <div className="flex-1 min-h-0 overflow-y-auto space-y-2.5 pt-1">
              {filtered.length === 0 ? (
                <p className="text-[11px] text-slate-400 italic">{opts.length === 0 ? "No options yet" : "No matches found"}</p>
              ) : (
                grouped ? (
                  groups.map(g => {
                    const on = g.items.filter(o => selected.includes(o.value)).length;
                    return (
                      <div key={g.name ?? "__ungrouped"} className="space-y-2">
                        {g.name && (
                          <label className="flex items-center gap-2.5 cursor-pointer text-xs font-bold text-slate-900">
                            <GroupCheckbox all={on === g.items.length} some={on > 0} onToggle={() => toggleGroup(g.items)} />
                            <span className="truncate">{g.name}</span>
                          </label>
                        )}
                        {g.items.map(o => optionRow(o, !!g.name))}
                      </div>
                    );
                  })
                ) : (
                  filtered.map(o => optionRow(o, false))
                )
              )}
            </div>
            <FilterPanelClear onClear={selected.length > 0 ? () => onChange([]) : undefined} />
          </div>
        </>,
        document.body
        );
}

/** Column-header filter: "Label ⏷" (solid funnel, blue while filtering) with the bordered checkbox panel. */
function HeaderFilter({
  state,
  label,
  opts,
  selected,
  onChange,
  render,
  disabled,
  className,
  title
}: {
  state: ReturnType<typeof useDropdownPanel>;
  label: string;
  opts: DropdownOption[];
  selected: string[];
  onChange: (next: string[]) => void;
  render: (l: string) => React.ReactNode;
  disabled?: boolean;
  className?: string;
  title?: string;
}) {
  return (
    <>
      <button
        type="button"
        ref={state.triggerRef}
        onClick={state.toggle}
        disabled={disabled}
        title={title}
        aria-expanded={state.open}
        className={`inline-flex items-center gap-1.5 font-bold whitespace-nowrap focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed ${className ?? ""}`}
      >
        <span className="truncate">{label}</span>
        <Filter fill="currentColor" className={`h-3.5 w-3.5 shrink-0 ${selected.length ? "text-blue-600" : "text-slate-500"}`} />
      </button>
      {state.open && <CheckboxFilterPanel state={state} opts={opts} selected={selected} onChange={onChange} render={render} />}
    </>
  );
}

const CountBadge = ({ n }: { n: number }) =>
  n > 0 ? <span className="bg-[#0B1E6E] text-white rounded-full px-1.5 text-[10px] leading-4 shrink-0">{n}</span> : null;

export function SearchableMultiSelect({
  options,
  selected,
  onChange,
  placeholder = "All",
  searchPlaceholder = "Search...",
  variant = "pill",
  label,
  renderLabel,
  panelWidth = 220,
  align = "left",
  disabled,
  className,
  title,
  icon
}: CommonProps & { selected: string[]; onChange: (next: string[]) => void }) {
  const state = useDropdownPanel(align, panelWidth);
  const opts = useMemo(() => normalize(options), [options]);
  const labelOf = (v: string) => opts.find(o => o.value === v)?.label ?? v;
  const render = (l: string) => (renderLabel ? renderLabel(l) : l);


  // A column-header filter ("Assigned To", "Property"...): funnel + bordered panel.
  if (variant === "inline" && label) {
    return (
      <HeaderFilter
        state={state}
        label={label}
        opts={opts}
        selected={selected}
        onChange={onChange}
        render={render}
        disabled={disabled}
        className={className}
        title={title}
      />
    );
  }

  let triggerContent: React.ReactNode;
  if (label) {
    triggerContent = <><span className="truncate">{label}</span><CountBadge n={selected.length} /></>;
  } else if (selected.length === 0) {
    triggerContent = <span className={`truncate ${variant === "field" ? "text-slate-400 font-semibold" : ""}`}>{placeholder}</span>;
  } else if (selected.length === 1) {
    triggerContent = <span className="truncate">{render(labelOf(selected[0]))}</span>;
  } else {
    triggerContent = (
      <>
        <span className="truncate">{labelOf(selected[0])}</span>
        <span className="bg-[#0B1E6E] text-white rounded-full px-1.5 text-[10px] leading-4 shrink-0">+{selected.length - 1}</span>
      </>
    );
  }

  return (
    <>
      <Trigger state={state} variant={variant} active={selected.length > 0} disabled={disabled} className={className} title={title} icon={icon}>
        {triggerContent}
      </Trigger>
      {state.open && <CheckboxFilterPanel state={state} opts={opts} selected={selected} onChange={onChange} render={render} />}
    </>
  );
}

export function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = "Select...",
  searchPlaceholder = "Search...",
  variant = "field",
  label,
  renderLabel,
  panelWidth = 200,
  align = "left",
  disabled,
  className,
  title,
  icon,
  clearable = false
}: CommonProps & {
  value: string;
  onChange: (next: string) => void;
  /** Adds a "Clear selection" row that sets the value back to "". */
  clearable?: boolean;
}) {
  const state = useDropdownPanel(align, panelWidth);
  const opts = useMemo(() => normalize(options), [options]);
  const selectedOpt = opts.find(o => o.value === value);
  const render = (l: string) => (renderLabel ? renderLabel(l) : l);
  const hasValue = !!selectedOpt || value !== "";

  const triggerContent = label ? (
    <span className="truncate">{label}</span>
  ) : hasValue ? (
    <span className="truncate">{render(selectedOpt?.label ?? value)}</span>
  ) : (
    <span className={`truncate ${variant === "field" ? "text-slate-400 font-semibold" : variant === "boxed" ? "text-slate-400 font-normal" : ""}`}>{placeholder}</span>
  );

  const pick = (v: string) => { onChange(v); state.close(); };

  return (
    <>
      <Trigger state={state} variant={variant} active={!!label && value !== ""} disabled={disabled} className={className} title={title} icon={icon}>
        {triggerContent}
      </Trigger>
      {state.open && (
        <Panel
          state={state}
          options={opts}
          searchPlaceholder={searchPlaceholder}
          renderRow={(o) => (
            // Single choice: a plain row with a tick on the selected one
            // (checkboxes here wrongly suggested several could be picked).
            <button
              type="button"
              key={o.value}
              role="option"
              aria-selected={o.value === value}
              aria-disabled={o.disabled}
              disabled={o.disabled}
              title={o.disabled ? o.disabledHint : undefined}
              onClick={() => { if (!o.disabled) pick(o.value); }}
              className={`${rowClass} w-full text-left ${
                o.disabled ? "opacity-40 cursor-not-allowed" : o.value === value ? "bg-blue-50/60 text-[#0B1E6E]" : ""
              }`}
            >
              <span className="truncate flex-1">{render(o.label)}</span>
              {o.value === value && <Check className="h-3.5 w-3.5 shrink-0 text-[#0B1E6E]" aria-hidden="true" />}
            </button>
          )}
          footer={
            clearable && value !== "" && (
              <div className="px-3 pb-3">
                <FilterPanelClear onClear={() => pick("")} />
              </div>
            )
          }
        />
      )}
    </>
  );
}
