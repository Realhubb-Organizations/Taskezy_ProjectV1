import { NextFunction, Request, Response } from "express";
import { ApiError } from "../../utils/ApiError";
import { hasCampaignAccess } from "../../config/campaignAccess";
import { findById } from "../users/users.repository";

// Campaign information in Reports (the Campaigns filter, Campaign columns,
// Active Campaigns) is only for the accounts in config/campaignAccess.ts.
// The screens hide it; this stops anyone else asking the server for it.

/** Whether this user may see campaign information. */
export async function canViewCampaigns(userId: string): Promise<boolean> {
  const user = await findById(userId);
  return hasCampaignAccess(user?.email);
}

/** Refuses a report request that filters by campaign from a user without campaign access. */
export async function requireCampaignAccessForCampaignFilter(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    if (req.query.campaign !== undefined && !(await canViewCampaigns(req.user!.sub))) {
      throw ApiError.forbidden("You don't have access to campaign information in reports.");
    }
    next();
  } catch (err) {
    next(err);
  }
}
