"use client";

import { useEffect, useRef } from "react";

/**
 * For a report tab's pinned filter row: keeps --report-filters-h on the
 * surrounding .report-pins element equal to the row's height while it is
 * pinned (position: sticky, md and up), so card headings stick right under
 * it — also when the filters wrap onto a second line. 0 when not pinned.
 */
export function usePinnedFilterRow<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    const root = el?.closest<HTMLElement>(".report-pins");
    if (!el || !root) return;
    const update = () => {
      const pinned = getComputedStyle(el).position === "sticky";
      root.style.setProperty("--report-filters-h", pinned ? `${el.offsetHeight}px` : "0px");
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      root.style.removeProperty("--report-filters-h");
    };
  }, []);
  return ref;
}
