"use client";

import { useEffect } from "react";
import { startLanding } from "./startLanding";

/** Starts the landing page's animations once it's on screen; stops them on leaving. */
export default function LandingEffects() {
  useEffect(() => {
    const root = document.getElementById("tz-landing");
    return root ? startLanding(root) : undefined;
  }, []);
  return null;
}
