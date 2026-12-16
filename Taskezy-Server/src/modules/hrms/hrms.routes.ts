import { Request, Response, Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { asyncHandler } from "../../utils/asyncHandler";
import { sendOk } from "../../utils/apiResponse";
import { ApiError } from "../../utils/ApiError";
import { query } from "../../db/pool";
import { hasHrmsAccess, makeHrmsPass } from "./hrms.service";

export const hrmsRouter = Router();

hrmsRouter.use(requireAuth);

// POST /api/v1/hrms/pass → { pass }: a one-time pass that signs the current
// person in to HRMS (Dastak). The access token carries no email, so it's
// looked up per request (one PK read), as the Sales Tracker does.
hrmsRouter.post(
  "/pass",
  asyncHandler(async (req: Request, res: Response) => {
    const { rows } = await query<{ email: string }>(`SELECT email FROM users WHERE id = $1 AND status = 'ACTIVE'`, [req.user!.sub]);
    const email = rows[0]?.email;
    if (!hasHrmsAccess(email)) throw ApiError.forbidden("You don't have access to HRMS.");
    sendOk(res, { pass: makeHrmsPass(email) });
  })
);
