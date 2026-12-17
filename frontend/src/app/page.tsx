import { createHash } from "crypto";
import type { Metadata } from "next";
import HomeGate from "@/components/HomeGate";
import LandingEffects from "@/components/landing/LandingEffects";
import { LANDING_CSS, LANDING_HTML } from "@/components/landing/landingMarkup";
import schema from "@/components/landing/landingSchema.json";

const title = "Taskezy, the real estate CRM that turns ad leads into bookings";
const image = { url: "/landing/og.png", width: 1200, height: 630, alt: "Taskezy real estate CRM, from ₹499 per user per month" };

export const metadata: Metadata = {
  metadataBase: new URL("https://taskezy.in"),
  title: "Taskezy real estate CRM",
  description:
    "Taskezy is the real estate CRM for developers, channel partners and agents in India. Connect Meta, Google, ChatGPT and affiliate ad accounts, see real ROI, and run payroll and HRMS. From ₹499 per user per month.",
  alternates: { canonical: "/" },
  openGraph: {
    type: "website", siteName: "Taskezy", locale: "en_IN", url: "/", title,
    description: "Every lead source in one CRM, with real ROI, payroll and HRMS built in. From ₹499 per user per month.",
    images: [image]
  },
  twitter: { card: "summary_large_image", title, images: [image] }
};

// Changes whenever the design changes, so the content and its animations are
// always replaced together (otherwise a live update leaves the page frozen).
const version = createHash("md5").update(LANDING_HTML).digest("hex");

// The public landing page. The design is ready-made HTML/CSS, so it's placed as
// is inside #tz-landing; React never re-renders it and LandingEffects runs it.
export default function Home() {
  return (
    <HomeGate>
      {/* eslint-disable-next-line @next/next/no-page-custom-font -- only this page uses Geist */}
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@300;400;500;600&family=Geist+Mono:wght@400;500&display=swap" />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }} />
      <style dangerouslySetInnerHTML={{ __html: LANDING_CSS }} />
      <div key={version} id="tz-landing" dangerouslySetInnerHTML={{ __html: LANDING_HTML }} />
      <LandingEffects key={`effects-${version}`} />
    </HomeGate>
  );
}
