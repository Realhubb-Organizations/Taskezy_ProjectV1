"use client";

import React, { useEffect, useState } from "react";
import { useApp } from "@/context/AppContext";
import { hrmsFrameSrc, hrmsUrlFor } from "@/lib/hrms";

// HRMS (Dastak) inside Taskezy's own layout, so the sidebar and top bar stay
// around it. Each visit gets a fresh one-time pass; Dastak allows only
// taskezy.in to show it this way. Location is shared with the frame for web
// check-in; downloads (payslips, reports) open as usual.
export default function HrmsPage() {
  const { currentUser } = useApp();
  const hrmsUrl = hrmsUrlFor(currentUser?.email);
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!hrmsUrl) return;
    let cancelled = false;
    void hrmsFrameSrc(hrmsUrl).then(next => {
      if (!cancelled) setSrc(next);
    });
    return () => {
      cancelled = true;
    };
  }, [hrmsUrl]);

  if (!hrmsUrl) {
    return <p className="text-sm text-slate-500">HRMS isn&apos;t switched on for your account yet. Ask HR.</p>;
  }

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
