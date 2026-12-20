// "Book a demo" form on the public landing page (taskezy.in): emails the
// request to the support inbox. Public, so: fixed choices, short fields, a
// hidden field only bots fill in, and a per-IP limit. Nothing is stored; if the
// email can't be sent the visitor is told, so a request is never lost silently.
import { Router } from "express";
import { z } from "zod";
import { BUSINESS_TIMEZONE } from "../../utils/businessDate";
import { demoRequestRateLimiter } from "../../middleware/rateLimiter";
import { validate } from "../../middleware/validate";
import { ApiError } from "../../utils/ApiError";
import { asyncHandler } from "../../utils/asyncHandler";
import { escapeHtml } from "../../utils/escapeHtml";
import { logger } from "../../utils/logger";
import { sendEmail } from "../../utils/mailer";

const DEMO_REQUEST_EMAIL = "taskezysupport@gmail.com";

const demoRequestSchema = z.object({
  name: z.string().trim().min(2, "Enter your name").max(80).transform(s => s.replace(/\s+/g, " ")),
  phone: z.string().trim().max(20).regex(/^\+?[\d\s()-]+$/, "Enter a valid phone number")
    .refine(p => { const n = p.replace(/\D/g, "").length; return n >= 10 && n <= 15; }, "Enter a valid phone number"),
  role: z.enum(["Developer", "Channel partner", "Small business", "Individual agent"]),
  teamSize: z.enum(["1 to 5", "6 to 20", "21 to 50", "51 to 200", "200+"]),
  website: z.string().max(200).optional() // hidden on the page; people leave it empty
});

export const demoRequestsRouter = Router();

demoRequestsRouter.post(
  "/",
  demoRequestRateLimiter,
  validate({ body: demoRequestSchema }),
  asyncHandler(async (req, res) => {
    const { name, phone, role, teamSize, website } = req.body as z.infer<typeof demoRequestSchema>;
    if (!website) {
      const at = new Intl.DateTimeFormat("en-IN", { timeZone: BUSINESS_TIMEZONE, dateStyle: "medium", timeStyle: "short" }).format(new Date());
      const fields = [["Name", name], ["Phone / WhatsApp", phone], ["They are a", role], ["Team size", teamSize], ["Requested on", at]];
      const html =
        `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111827"><p><b>New demo request from taskezy.in</b></p><table>` +
        fields.map(([k, v]) => `<tr><td style="padding:4px 16px 4px 0;color:#6b7280">${k}</td><td>${escapeHtml(v)}</td></tr>`).join("") +
        `</table></div>`;
      try {
        await sendEmail(DEMO_REQUEST_EMAIL, `Demo request: ${name} (${role})`, `New demo request from taskezy.in\n\n${fields.map(f => f.join(": ")).join("\n")}`, html);
      } catch (err) {
        logger.error({ err }, "Demo request email failed");
        throw new ApiError(503, "Your request could not be sent", "DEMO_REQUEST_FAILED");
      }
    }
    res.status(201).json({ success: true, data: { sent: true } });
  })
);
