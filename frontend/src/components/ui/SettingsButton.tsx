"use client";

import React from "react";
import { SlidersHorizontal } from "lucide-react";

// The "Settings" button that opens a page's filter / column drawer. Sized from
// the Figma design (209 × 70, radius 13), which is drawn at 2×: 105 × 35 here,
// the same height as the date-range control beside it.
export default function SettingsButton({ onClick, className = "" }: { onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex h-[35px] w-[105px] shrink-0 items-center justify-center gap-2 rounded-[6.5px] border-[0.5px] border-black bg-white text-[12.5px] font-normal text-slate-900 transition-colors hover:bg-slate-50 ${className}`}
    >
      <SlidersHorizontal className="h-[12.5px] w-[12.5px] text-blue-600" />
      Settings
    </button>
  );
}
