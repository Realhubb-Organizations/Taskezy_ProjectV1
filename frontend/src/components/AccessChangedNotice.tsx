"use client";

import { useEffect } from "react";
import { useDialog } from "@/components/ui/DialogProvider";
import { clearAccessChange, onAccessChange, readAccessChange } from "@/lib/accessChange";

/** Tells someone who was signed out because an admin changed their access (lib/accessChange.ts) what changed. */
export default function AccessChangedNotice() {
  const { confirm } = useDialog();
  useEffect(() => {
    const show = async () => {
      const change = readAccessChange();
      if (!change) return;
      await confirm({
        title: "Your access has changed",
        message: `Your access was changed from ${change.from} to ${change.to}. Please log in again to continue.`,
        confirmLabel: "OK",
        cancelLabel: null
      });
      clearAccessChange();
    };
    show();
    return onAccessChange(show);
  }, [confirm]);
  return null;
}
