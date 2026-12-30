"use client";

import React from "react";
import Link from "next/link";
import { Capacitor } from "@capacitor/core";
import { HRMS_PAGE, openHrmsTab } from "@/lib/hrms";

// The way into HRMS (Dastak) everywhere on the website. In a browser it opens
// HRMS in its own tab, signed in, so there are never two menus side by side;
// inside the Taskezy phone app it stays in the app at /hrms.
export default function HrmsLink({
  url,
  className,
  title,
  ariaLabel,
  ariaCurrent,
  children
}: {
  url: string;
  className?: string;
  title?: string;
  ariaLabel?: string;
  ariaCurrent?: "page";
  children: React.ReactNode;
}) {
  if (Capacitor.isNativePlatform()) {
    return (
      <Link href={HRMS_PAGE} className={className} title={title} aria-label={ariaLabel} aria-current={ariaCurrent}>
        {children}
      </Link>
    );
  }
  return (
    <a
      href={`${url}/`}
      target="_blank"
      rel="noopener"
      className={className}
      title={title}
      aria-label={ariaLabel}
      onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        openHrmsTab(url);
      }}
    >
      {children}
    </a>
  );
}
