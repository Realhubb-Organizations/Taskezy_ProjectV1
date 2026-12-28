import { pool } from "../../db/pool";
import { logger } from "../../utils/logger";
import { normalizeLeadPhone } from "../leads/leads.repository";
import { findLeadForRevival, markLeadRevived } from "../leads/leadRevival";
import { isUniqueViolation, findFallbackAdminId } from "../users/users.repository";
import { createNotification } from "../notifications/notifications.service";
import { findPropertyIdByCampaignName } from "../properties/properties.repository";
import { pickAgentForProperty } from "../properties/properties.assignment";
import { broadcastLeadChanged } from "../leads/leads.realtime";
import { tellMarketingAboutNewLead } from "../notifications/marketingLeadAlert";
import { alertUnlinkedSource } from "../notifications/unlinkedSourceAlert";
import { MetaLeadData } from "./meta-client";

function firstFieldValue(fieldData: MetaLeadData["field_data"], keys: string[]): string | undefined {
  for (const datum of fieldData) {
    if (keys.includes(datum.name.toLowerCase()) && datum.values[0]) return datum.values[0];
  }
  return undefined;
}

/**
 * Turns one Meta leadgen event into a `leads` row. If the lead's campaign
 * matches a property (see findPropertyIdByCampaignName) AND that property
 * has an assignable team, it's routed through the same Round Robin /
 * Percentage rule a manually created lead for that property would use.
 * Otherwise — no property match, or a property with no configured team —
 * it lands UNASSIGNED on the connecting admin for a manager to route
 * manually, same as before.
 */
export async function ingestMetaLead(leadData: MetaLeadData, connectingAdminId: string, pageName: string): Promise<void> {
  const combinedFirstLast = [firstFieldValue(leadData.field_data, ["first_name"]), firstFieldValue(leadData.field_data, ["last_name"])]
    .filter(Boolean)
    .join(" ");
  const rawName = firstFieldValue(leadData.field_data, ["full_name", "name"]) ?? (combinedFirstLast || undefined);
  // Some forms ask "WhatsApp number" instead of Meta's standard phone question.
  const rawPhone = firstFieldValue(leadData.field_data, ["phone_number", "phone"]) ?? firstFieldValue(leadData.field_data, ["whatsapp_number"]);
  const email = firstFieldValue(leadData.field_data, ["email"]);

  if (!rawPhone) {
    logger.warn({ leadgenId: leadData.id }, "Meta lead has no phone_number field — skipped, leads.phone is required");
    return;
  }
  const phone = normalizeLeadPhone(rawPhone);
  if (!phone) {
    logger.warn({ leadgenId: leadData.id }, "Meta lead phone is not a valid Indian mobile or +country-code number — skipped");
    return;
  }

  // Matched by campaign NAME (see properties.repository.findPropertyIdByCampaignName)
  // — only meaningful when Meta actually gave us the real campaign_name, not
  // our own form_id/"Meta Lead Ads" fallback. Resolved up front (not just in
  // the fresh-lead path below) so a revival can name the property this
  // specific submission is actually about, even though revival never
  // changes the lead's own stored property.
  const propertyId = leadData.campaign_name ? await findPropertyIdByCampaignName(leadData.campaign_name) : undefined;

  // Same prospect submitting another lead form — matched by phone, or by
  // email when given (name is never matched on, too many false-positive
  // risks). Marks the EXISTING lead revived and notifies instead of
  // creating a duplicate; skips the property/agent-assignment work below
  // entirely since nothing new is being inserted.
  const revival = await findLeadForRevival(phone, email ?? null);
  if (revival) {
    await markLeadRevived(revival, "Meta Ads Webhook", propertyId);
    logger.info({ leadgenId: leadData.id, existingLeadId: revival.id, matchedBy: revival.matched_by }, "Meta lead matched an existing lead — marked revived instead of creating a duplicate");
    return;
  }

  const name = rawName || "Meta Lead";
  const campaign = leadData.campaign_name || leadData.form_id || "Meta Lead Ads";
  const autoAssignedAgentId = propertyId ? await pickAgentForProperty(propertyId) : undefined;
  // Unrouted leads always wait on the Tech Admin (findFallbackAdminId); the
  // admin who connected the page is only the backup if that account isn't active.
  const assignedAgentId = autoAssignedAgentId ?? (await findFallbackAdminId(connectingAdminId)) ?? connectingAdminId;
  const statusCode = autoAssignedAgentId ? "NEW_LEAD" : "UNASSIGNED";

  try {
    const { rows, rowCount } = await pool.query<{ id: string }>(
      `INSERT INTO leads (name, phone, email, source, campaign, assigned_agent_id, status_code, assigned_at, meta_leadgen_id, property_id, meta_page_name, meta_form_id, meta_ad_id)
       VALUES ($1, $2, $3, 'Meta Ads', $4, $5, $6, now(), $7, $8, $9, $10, $11)
       ON CONFLICT (meta_leadgen_id) DO NOTHING
       RETURNING id`,
      [
        name, phone, email ?? null, campaign, assignedAgentId, statusCode, leadData.id, propertyId ?? null,
        pageName, leadData.form_id ?? null, leadData.ad_id ?? null
      ]
    );

    // rowCount is 0 when ON CONFLICT DO NOTHING suppressed the insert (a
    // retried/re-delivered webhook for a leadgen_id we already have) — don't
    // re-notify for something that isn't actually a new lead.
    if (rowCount && rows[0]) {
      await createNotification({
        system: "CRM",
        category: "NEW_LEAD",
        title: "New Meta Lead",
        message: `${name} — via ${campaign}`,
        recipientUserId: assignedAgentId,
        leadId: rows[0].id,
        link: "/dashboard/crm"
      });
      await tellMarketingAboutNewLead({ title: "New Meta Lead", message: `${name} — via ${campaign}`, leadId: rows[0].id });
      broadcastLeadChanged(rows[0].id);
      // Unrouted because its campaign isn't linked to any property yet: tell
      // admins (once a day per campaign, Reminder Alerts).
      if (!propertyId && leadData.campaign_name) {
        await alertUnlinkedSource("meta-campaign", leadData.campaign_name);
      }
    }
  } catch (err) {
    // The only remaining unique constraint this insert can hit is leads.phone
    // (meta_leadgen_id conflicts are already absorbed by ON CONFLICT above) —
    // an existing customer submitted the form again. Note it, don't duplicate.
    if (isUniqueViolation(err)) {
      // Same revival handling as the proactive check above (clean Activity
      // History note + agent/manager/admin notification) — this only fires
      // on a genuine race (another request inserted the same phone between
      // our check and this insert), so it stays rare, but should still look
      // and behave identically to the normal case, not a separate bare note.
      const revival = await findLeadForRevival(phone, email ?? null);
      if (revival) {
        await markLeadRevived(revival, "Meta Ads Webhook", propertyId);
      }
      logger.info({ leadgenId: leadData.id, existingLeadId: revival?.id }, "Meta lead phone already exists in leads — marked revived instead of creating a duplicate");
      return;
    }
    throw err;
  }
}
