// Property brochure PDF — the phone version of the website's
// lib/propertyBrochurePdf.ts (jsPDF). Same content, same order and the same
// look: off-white A4 page, a left strip with "PROPERTY BROCHURE" set
// vertically between two hairlines, a dark circle top-right, and a narrow
// column of uppercase headings over small body text. Built as HTML and turned
// into a PDF with expo-print (all sizes in pt, like the website's jsPDF).
//
//   Download brochure → the PDF in the share sheet (save to Files / Drive …),
//                       since a phone has no plain "Downloads" save here.
//   Share on WhatsApp → like the website on phones: the share sheet with the
//                       PDF + the WhatsApp message together (pick WhatsApp,
//                       then the chat). If that can't be done, WhatsApp opens
//                       with just the message (the website's laptop path).
import { Alert, Linking } from "react-native";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { File } from "expo-file-system";
import { exportFile } from "./exportFiles";
import ShareFile from "../modules/share-file";
import { possessionLabel, priceLabel, PropertyRow, propertyShareText } from "./apiProperties";
import { isShareCancel } from "./download";

const PAGE_W = 595.28; // A4 in pt
const PAGE_H = 841.89;
const PAPER = "#F9F8F8";
const HAIRLINE = "#DCDCDC";
const CIRCLE = "#555555";
const INK = "#111111";
const BODY = "#3A3A3A";
const STRIP_LEFT = 18;
const STRIP_RIGHT = 87.5;
const COL_X = 218;
const COL_W = 305;
const LINE_H = 13.5;

/** Same file name as the website. */
export function brochureFileName(p: PropertyRow): string {
  return `${p.name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "property"}-brochure.pdf`;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function brochureHtml(p: PropertyRow): string {
  const sections: string[] = [];
  const section = (title: string, body: string) =>
    sections.push(`<section><h2>${esc(title.toUpperCase())}</h2>${body}</section>`);
  const lines = (items: string[]) => items.map(i => `<p class="line">${esc(i)}</p>`).join("");
  const bullets = (items: string[]) => `<ul>${items.map(i => `<li>${esc(i)}</li>`).join("")}</ul>`;

  const description = p.description?.trim();
  if (description) {
    section("Project Overview", description.split(/\n/).map(l => l.trim())
      .map(l => (l ? `<p class="para">${esc(l)}</p>` : `<div class="blank"></div>`)).join(""));
  }

  const location = [[p.locality, p.location].filter(Boolean).join(", "), p.zone && `${p.zone} zone`].filter(Boolean) as string[];
  if (location.length) section("Location", lines(location));

  const usp = [p.land_parcel, p.towers, p.structure].map(v => v?.trim()).filter(Boolean) as string[];
  if (usp.length) section("USP", bullets(usp));

  const amenities = (p.amenities ?? []).map(a => a.trim()).filter(Boolean);
  if (amenities.length) section("Key Features & Amenities", bullets(amenities));

  const price = priceLabel(p);
  const possession = possessionLabel(p.possession_date);
  const configuration = [
    price && `Starting Price: ${price}`,
    [p.property_type, p.property_status].filter(Boolean).join(" · "),
    possession && `Possession: ${possession}`
  ].filter(Boolean) as string[];
  if (configuration.length) section("Configuration", lines(configuration));

  const links: [string, string][] = [];
  if (p.website_url) links.push(["Website", p.website_url]);
  if (p.map_url) links.push(["Location map", p.map_url]);
  if (p.brochure_url) links.push(["Developer brochure", p.brochure_url]);
  if (links.length) {
    section("More Information", links.map(([label, url]) =>
      `<p class="link"><span class="label">${esc(label)}:</span><a href="${esc(url)}">${esc(url)}</a></p>`).join(""));
  }

  const contact = p.contact_number
    ? `<p class="line">Contact Us at:</p><p class="line">${esc(p.contact_number)}</p><div class="rule after-contact"></div>`
    : `<div class="rule no-contact"></div>`;

  // The vertical title: one box per letter, spread evenly over 540pt (the
  // website's jsPDF character spacing), running bottom to top.
  const stripTitle = "PROPERTY BROCHURE".split("").map(c => `<span>${c === " " ? "&nbsp;" : c}</span>`).join("");

  return `<!doctype html>
<html><head><meta charset="utf-8"><title>${esc(p.name)}</title>
<style>
  @page { size: ${PAGE_W}pt ${PAGE_H}pt; margin: 0; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { margin: 0; padding: 0; background: ${PAPER}; }
  body { font-family: "Inter", "Roboto", "Helvetica Neue", Arial, sans-serif; color: ${BODY}; }
  .paper { position: fixed; left: 0; top: 0; width: ${PAGE_W}pt; height: ${PAGE_H}pt; background: ${PAPER}; z-index: -2; }
  .hair { position: fixed; top: 0; width: 0.6pt; height: ${PAGE_H - 26}pt; background: ${HAIRLINE}; }
  .strip-title { position: fixed; left: 38pt; top: 602pt; width: 540pt; height: 30pt; line-height: 30pt;
    transform-origin: 0 0; transform: rotate(-90deg); display: flex; justify-content: space-between;
    font-size: 30pt; font-weight: 300; color: ${INK}; white-space: nowrap; }
  .circle { position: absolute; left: ${447 - 113}pt; top: ${36 - 113}pt; width: 226pt; height: 226pt; border-radius: 50%; background: ${CIRCLE}; z-index: -1; }
  table.page { margin-left: ${COL_X}pt; width: ${COL_W}pt; border-collapse: collapse; }
  table.page td { padding: 0; }
  .top { height: 54pt; }
  .bottom { height: 48pt; }
  .first { height: 111pt; }
  h1 { margin: 0 0 8pt; font-size: 15.5pt; line-height: 18.6pt; font-weight: 600; color: ${INK}; text-transform: uppercase; }
  .line { margin: 0; font-size: 7.5pt; line-height: ${LINE_H}pt; }
  .rule { height: 0.6pt; background: ${HAIRLINE}; }
  .rule.after-contact { margin-top: 10pt; }
  .rule.no-contact { margin-top: 4pt; }
  section { margin-top: 12pt; padding-bottom: 10pt; }
  section + section { margin-top: 0; }
  h2 { margin: 0 0 4.5pt; font-size: 8pt; line-height: ${LINE_H}pt; font-weight: 600; color: ${INK}; break-after: avoid; page-break-after: avoid; }
  .para { margin: 0; font-size: 7.5pt; line-height: ${LINE_H}pt; text-align: justify; }
  .blank { height: 5pt; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { position: relative; padding-left: 14pt; font-size: 7.5pt; line-height: ${LINE_H}pt; break-inside: avoid; }
  li::before { content: "\\2022"; position: absolute; left: 3pt; }
  .link { margin: 0; font-size: 7.5pt; line-height: ${LINE_H}pt; display: flex; }
  .link .label { width: 80pt; flex-shrink: 0; }
  .link a { color: ${BODY}; text-decoration: none; overflow: hidden; white-space: nowrap; text-overflow: clip; max-width: ${COL_W - 80}pt; }
</style></head>
<body>
  <div class="paper"></div>
  <div class="hair" style="left:${STRIP_LEFT}pt"></div>
  <div class="hair" style="left:${STRIP_RIGHT}pt"></div>
  <div class="strip-title">${stripTitle}</div>
  <div class="circle"></div>
  <table class="page">
    <thead><tr><td class="top"></td></tr></thead>
    <tfoot><tr><td class="bottom"></td></tr></tfoot>
    <tbody><tr><td>
      <div class="first"></div>
      <h1>${esc(p.name)}</h1>
      ${contact}
      ${sections.join("\n")}
    </td></tr></tbody>
  </table>
</body></html>`;
}

/** Makes the brochure PDF in the app's cache, named like the website's file. */
export async function createBrochureFile(p: PropertyRow): Promise<File> {
  const { uri } = await Print.printToFileAsync({ html: brochureHtml(p), width: Math.round(PAGE_W), height: Math.round(PAGE_H) }); // whole points (the native side takes ints)
  const dest = exportFile(brochureFileName(p));
  if (dest.exists) dest.delete();
  await Promise.resolve(new File(uri).move(dest));
  return exportFile(brochureFileName(p));
}

/** Website "Download brochure" (error text is the website's toast). */
export async function downloadPropertyBrochure(p: PropertyRow): Promise<void> {
  try {
    const file = await createBrochureFile(p);
    if (!(await Sharing.isAvailableAsync())) throw new Error("Sharing isn't available on this phone.");
    await Sharing.shareAsync(file.uri, { mimeType: "application/pdf", UTI: "com.adobe.pdf", dialogTitle: brochureFileName(p) });
  } catch (err) {
    if (isShareCancel(err)) return;
    console.error("Brochure PDF failed:", err);
    Alert.alert("Couldn't create the brochure PDF. Please try again.");
  }
}

/** Website "Share on WhatsApp", phone path: PDF + message in the share sheet. */
export async function sharePropertyOnWhatsApp(p: PropertyRow): Promise<void> {
  const text = propertyShareText(p);
  try {
    if (ShareFile) {
      const file = await createBrochureFile(p);
      await ShareFile.shareFileWithText(file.uri, "application/pdf", text, null);
      return;
    }
  } catch (err) {
    if (isShareCancel(err)) return;
    console.error("Sharing the brochure failed:", err);
  }
  Linking.openURL(`https://wa.me/?text=${encodeURIComponent(text)}`).catch(() => {
    Alert.alert("Couldn't open WhatsApp", "Please try again.");
  });
}
