import React from "react";

// Table cells show the date and time on two lines so neither gets cut off
// in narrow Date / Next Call Date columns.
/** sizeClass: the time line's text size (default 11px; the Leads table passes its own). */
export function DateTimeLines({ date, time, sizeClass = "text-[11px]" }: { date: string; time?: string; sizeClass?: string }) {
  return (
    <>
      <span className="block whitespace-nowrap">{date}</span>
      {time && <span className={`block whitespace-nowrap ${sizeClass} text-slate-400`}>{time}</span>}
    </>
  );
}

export function dateTimeParts(iso: string | undefined): { date: string; time?: string } {
  if (!iso) return { date: "—" };
  const d = new Date(iso);
  if (isNaN(d.getTime())) return { date: iso };
  return {
    date: d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }),
    time: d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })
  };
}
