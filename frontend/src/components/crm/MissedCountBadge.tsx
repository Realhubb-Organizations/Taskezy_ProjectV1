"use client";

import React from "react";
import { usePathname } from "next/navigation";
import { useApp } from "@/context/AppContext";
import { isMarketing, isViewOnly } from "@/lib/viewOnlyAccess";

// How many times this lead's scheduled calls were missed (leads.missed_task_count,
// counted by the follow-up scheduler). Admins, Managers, Marketing and HR only: the server
// already leaves the number out for everyone else, and this checks the role
// again so it can never show to an agent. Nothing renders at 0. Marketing's
// Dashboard carries no salesperson task information, so it stays off there.
export default function MissedCountBadge({ count }: { count?: number }) {
  const { activeRole, currentUser } = useApp();
  const onDashboard = usePathname() === "/crm/dashboard";
  const canSee = activeRole === "ADMIN" || currentUser?.role_type === "Manager" || (isViewOnly(currentUser) && !(isMarketing(currentUser) && onDashboard));
  if (!canSee || !count) return null;
  return (
    <p
      className="mt-0.5 text-[10px] font-semibold text-red-600 whitespace-nowrap"
      title={`Scheduled calls for this lead were missed ${count} time${count === 1 ? "" : "s"}`}
    >
      Missed ×{count}
    </p>
  );
}
