"use client";

import React, { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { ExternalLink } from "lucide-react";
import { useApp } from "@/context/AppContext";
import { hrmsFrameSrc, hrmsUrlFor } from "@/lib/hrms";
import HrmsLink from "@/components/HrmsLink";

// HRMS (Dastak) inside Taskezy's own layout, for the Taskezy phone app only.
// Each visit gets a fresh one-time pass; Dastak allows only taskezy.in to show
// it this way. In a browser HRMS opens in its own tab instead (owner,
// 2026-12-30: no second menu next to Taskezy's), so an old tab, a reload or a
// bookmark of /hrms offers that tab rather than showing HRMS here.
export default function HrmsPage() {
  const { currentUser } = useApp();
  const hrmsUrl = hrmsUrlFor(currentUser);

  if (!hrmsUrl) {
    return <p className="text-sm text-slate-500">HRMS isn&apos;t switched on for your account yet. Ask HR.</p>;
  }
  if (!Capacitor.isNativePlatform()) {
    return <HrmsInItsOwnTab url={hrmsUrl} />;
  }
  return <HrmsInsideTaskezy url={hrmsUrl} />;
}

function HrmsInItsOwnTab({ url }: { url: string }) {
  return (
    <div className="flex h-[calc(100dvh-3.5rem-6rem)] md:h-[calc(100dvh-4rem-4rem)] flex-col items-center justify-center gap-4 text-center">
      <p className="text-base font-semibold text-slate-800">HRMS opens in its own tab</p>
      <p className="max-w-sm text-sm text-slate-500">Attendance, leave, payroll and people, signed in as you.</p>
      <HrmsLink
        url={url}
        className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 transition-colors">
        Open HRMS <ExternalLink className="h-4 w-4" />
      </HrmsLink>
    </div>
  );
}

function HrmsInsideTaskezy({ url }: { url: string }) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void hrmsFrameSrc(url).then(next => {
      if (!cancelled) setSrc(next);
    });
    return () => {
      cancelled = true;
    };
  }, [url]);

  return (
    <div className="-m-3 sm:-m-6 lg:-m-8 h-[calc(100dvh-3.5rem-6rem)] md:h-[calc(100dvh-4rem)]">
      {src ? (
        <iframe
          src={src}
          title="HRMS"
          allow="geolocation; clipboard-write"
          className="h-full w-full border-0 bg-white"
        />
      ) : (
        <div className="flex h-full items-center justify-center text-sm text-slate-500">Opening HRMS…</div>
      )}
    </div>
  );
}
