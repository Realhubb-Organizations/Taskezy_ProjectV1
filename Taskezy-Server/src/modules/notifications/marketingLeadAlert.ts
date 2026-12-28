import { logger } from "../../utils/logger";
import { listActiveMarketingIds } from "../users/users.repository";
import { createNotification } from "./notifications.service";

/**
 * Shows a new Meta or Google lead in every Marketing user's bell (New Leads
 * tab). Bell only: no phone alert, pop-up or sound, since they'd get one for
 * every lead. Never throws: the lead is already saved.
 */
export async function tellMarketingAboutNewLead(lead: { title: string; message: string; leadId: string }): Promise<void> {
  try {
    for (const recipientUserId of await listActiveMarketingIds()) {
      await createNotification({ system: "CRM", category: "NEW_LEAD", ...lead, recipientUserId, link: "/dashboard/crm", bellOnly: true });
    }
  } catch (err) {
    logger.error({ err, leadId: lead.leadId }, "Could not tell Marketing about a new lead");
  }
}
