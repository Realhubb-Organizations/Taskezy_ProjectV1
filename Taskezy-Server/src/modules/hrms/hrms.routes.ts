import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { env } from "../../config/env";
import { requireAuth } from "../../middleware/auth";
import { asyncHandler } from "../../utils/asyncHandler";
import { sendOk } from "../../utils/apiResponse";
import { ApiError } from "../../utils/ApiError";
import { query } from "../../db/pool";
import { validate } from "../../middleware/validate";
import { HRMS_NOTIFY_CATEGORIES, hasHrmsAccess, isBearerKey, makeHrmsPass, notifyFromHrms } from "./hrms.service";

export const hrmsRouter = Router();

// --- Server to server: Dastak's backend calls this with HRMS_NOTIFY_KEY (no
// user session), so it sits ahead of requireAuth, like the sheet import.
function requireHrmsNotifyKey(req: Request, res: Response, next: NextFunction): void {
  if (!isBearerKey(req.headers.authorization, env.HRMS_NOTIFY_KEY)) {
    res.sendStatus(401);
    return;
  }
  next();
}

const hrmsNotificationSchema = z.object({
  email: z.string().trim().email().max(254),
  category: z.enum(HRMS_NOTIFY_CATEGORIES),
  title: z.string().trim().min(1).max(150),
  message: z.string().trim().min(1).max(2000),
  // Only into the HRMS page, never elsewhere in the CRM.
  link: z.string().max(500).regex(/^\/hrms(?:[/?#]|$)/, "link must start with /hrms").optional()
});

// POST /api/v1/hrms/notifications → { sent }: one of Dastak's alerts for one
// person, as an HRMS notification (bell + phones). sent: false when no active
// Taskezy user has that email; Dastak then leaves it in Dastak only. Not a 404,
// so Dastak can tell "no such person" from "this endpoint isn't here yet".
hrmsRouter.post(
  "/notifications",
  requireHrmsNotifyKey,
  validate({ body: hrmsNotificationSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    sendOk(res, { sent: await notifyFromHrms(req.body) });
  })
);

hrmsRouter.use(requireAuth);

// POST /api/v1/hrms/pass → { pass }: a one-time pass that signs the current
// person in to HRMS (Dastak). The access token carries no email, so it's
// looked up per request (one PK read), as the Sales Tracker does.
hrmsRouter.post(
  "/pass",
  asyncHandler(async (req: Request, res: Response) => {
    const { rows } = await query<{ email: string }>(`SELECT email FROM users WHERE id = $1 AND status = 'ACTIVE'`, [req.user!.sub]);
    const email = rows[0]?.email;
    if (!email || !(await hasHrmsAccess(email))) throw ApiError.forbidden("You don't have access to HRMS.");
    sendOk(res, { pass: makeHrmsPass(email) });
  })
);
