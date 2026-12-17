import { Request, Response, Router } from "express";
import { z } from "zod";
import { env } from "../../config/env";
import { requireAdminOrDepartment, requireAuth, requireRole } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { sendOk } from "../../utils/apiResponse";
import { asyncHandler } from "../../utils/asyncHandler";
import { ApiError } from "../../utils/ApiError";
import { logger } from "../../utils/logger";
import {
  exchangeCodeForUserToken,
  fetchLeadData,
  getAdAccounts,
  getLongLivedUserToken,
  getManagedPages,
  getOAuthDialogUrl,
  signOAuthState,
  subscribePageToLeadgen,
  verifyOAuthState,
  verifyWebhookSignature
} from "./meta-client";
import { ingestMetaLead } from "./meta.lead-ingest";
import { getPageStatuses, syncPages } from "./meta.pageSync";
import * as repo from "./meta.repository";

export const metaRouter = Router();

// --- Admin-only: connect a Meta Page --------------------------------------

// Returns the dialog URL as JSON (rather than a server-side redirect) because
// this is called via an authenticated fetch() from the SPA — a plain
// top-level browser navigation can't carry the app's Bearer access token.
// The frontend does the actual window.location navigation with the URL below.
metaRouter.get(
  "/connect",
  requireAuth,
  requireRole("ADMIN"),
  (req: Request, res: Response) => {
    sendOk(res, { url: getOAuthDialogUrl(signOAuthState(req.user!.sub)) });
  }
);

// Meta redirects the admin's browser here after they approve — this is a
// top-level navigation, not an XHR, so there's no Authorization header;
// the connecting admin's identity is recovered from the signed `state`.
metaRouter.get(
  "/callback",
  asyncHandler(async (req: Request, res: Response) => {
    const settingsUrl = `${env.FRONTEND_URL}/dashboard/settings`;
    const { code, state, error } = req.query as Record<string, string | undefined>;

    if (error || !code || !state) {
      res.redirect(`${settingsUrl}?meta_error=1`);
      return;
    }
    const adminId = verifyOAuthState(state);
    if (!adminId) {
      res.redirect(`${settingsUrl}?meta_error=invalid_state`);
      return;
    }

    try {
      const shortLivedToken = await exchangeCodeForUserToken(code);
      const { accessToken: longLivedToken } = await getLongLivedUserToken(shortLivedToken);
      const pages = await getManagedPages(longLivedToken);

      if (pages.length === 0) {
        res.redirect(`${settingsUrl}?meta_error=no_pages`);
        return;
      }

      // Each Page on its own: one Page Meta refuses (e.g. the person's access on
      // it is too limited) must not stop the others or the ad-account refresh.
      let connected = 0;
      const failed: string[] = [];
      for (const page of pages) {
        try {
          await subscribePageToLeadgen(page.id, page.access_token);
          await repo.upsertConnection({
            pageId: page.id,
            pageName: page.name,
            pageAccessToken: page.access_token,
            connectedBy: adminId
          });
          connected++;
        } catch (err) {
          logger.warn({ err, pageId: page.id }, "Could not connect this Meta Page; connecting the rest");
          failed.push(page.name);
        }
      }

      // Ad accounts (for real campaign spend sync — see jobs/metaAdSpendSync.ts).
      // Not every connection necessarily grants ads_read/ads_management, or the
      // admin may not manage any ad account — non-fatal either way, Page/lead
      // functionality above already succeeded regardless.
      try {
        const adAccounts = await getAdAccounts(longLivedToken);
        for (const account of adAccounts) {
          await repo.upsertAdAccount({ id: account.id, name: account.name, connectedBy: adminId, userToken: longLivedToken });
        }
      } catch (err) {
        logger.warn({ err }, "Could not fetch/store ad accounts during Meta OAuth callback — Page/lead sync is unaffected");
      }

      // At most 5 names (plus a count) so the redirect address stays short.
      const result = new URLSearchParams({ meta_connected: String(connected) });
      failed.slice(0, 5).forEach(name => result.append("meta_failed", name));
      if (failed.length > 5) result.set("meta_failed_more", String(failed.length - 5));
      res.redirect(`${settingsUrl}?${result}`);
    } catch (err) {
      logger.error({ err }, "Meta OAuth callback failed");
      res.redirect(`${settingsUrl}?meta_error=1`);
    }
  })
);

// Marketing reads this list (Settings → Connected Apps, view only); every other route here stays Admin only.
metaRouter.get("/connections", requireAuth, requireAdminOrDepartment("MARKETING"), asyncHandler(async (_req: Request, res: Response) => {
  sendOk(res, await repo.listConnections());
}));

// Settings → Meta Ads: every Page's state, and a Sync that connects missing Pages
// with the Facebook logins Taskezy already holds (see meta.pageSync.ts).
metaRouter.get("/pages", requireAuth, requireRole("ADMIN"), asyncHandler(async (_req: Request, res: Response) => {
  sendOk(res, await getPageStatuses());
}));

const syncPagesSchema = z.object({
  pageIds: z.array(z.string().regex(/^\d{1,30}$/, "Page ids are numeric")).min(1).max(200).optional()
});

metaRouter.post(
  "/pages/sync",
  requireAuth,
  requireRole("ADMIN"),
  validate({ body: syncPagesSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    sendOk(res, await syncPages(req.user!.sub, req.body.pageIds));
  })
);

const connectionIdParamSchema = z.object({ id: z.string().uuid() });

metaRouter.delete(
  "/connections/:id",
  requireAuth,
  requireRole("ADMIN"),
  validate({ params: connectionIdParamSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const ok = await repo.disconnect(req.params.id);
    if (!ok) throw ApiError.notFound("Meta connection not found");
    sendOk(res, { disconnected: true });
  })
);

// --- Public: Meta calls these directly, no user session involved ---------

/** GET verify handshake — Meta calls this once when the webhook subscription is (re)configured in the App Dashboard. */
metaRouter.get("/webhook", (req: Request, res: Response) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  if (mode === "subscribe" && token === env.META_WEBHOOK_VERIFY_TOKEN && typeof challenge === "string") {
    res.status(200).type("text/plain").send(challenge);
  } else {
    res.sendStatus(403);
  }
});

interface MetaWebhookPayload {
  object: string;
  entry: Array<{
    id: string;
    changes: Array<{ field: string; value: { page_id?: string; leadgen_id?: string } }>;
  }>;
}

async function processLeadgenEvent(pageId: string, leadgenId: string): Promise<void> {
  const connection = await repo.getActiveConnectionByPageId(pageId);
  if (!connection) {
    logger.warn({ pageId, leadgenId }, "leadgen webhook for a Page with no active meta_connections row — ignored");
    return;
  }
  const leadData = await fetchLeadData(leadgenId, connection.pageToken);
  await ingestMetaLead(leadData, connection.connectedBy, connection.pageName);
}

/** POST delivery — one or more new leads. ACK fast, process after responding so Meta never sees our DB/Graph-API latency. */
metaRouter.post("/webhook", asyncHandler(async (req: Request, res: Response) => {
  const signature = req.headers["x-hub-signature-256"];
  const rawBody = req.rawBody;
  if (!rawBody || typeof signature !== "string" || !verifyWebhookSignature(rawBody, signature)) {
    res.sendStatus(403);
    return;
  }

  res.sendStatus(200);

  const payload = req.body as MetaWebhookPayload;
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== "leadgen") continue;
      const pageId = change.value.page_id ?? entry.id;
      const leadgenId = change.value.leadgen_id;
      if (!pageId || !leadgenId) continue;
      try {
        await processLeadgenEvent(pageId, leadgenId);
      } catch (err) {
        logger.error({ err, pageId, leadgenId }, "Failed to process Meta leadgen webhook event");
      }
    }
  }
}));
