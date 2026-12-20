import compression from "compression";
import cookieParser from "cookie-parser";
import cors from "cors";
import express, { Express } from "express";
import helmet from "helmet";
import { env } from "./config/env";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { createHttpLogger } from "./middleware/httpLogger";
import { apiRateLimiter } from "./middleware/rateLimiter";
import { ApiError } from "./utils/ApiError";
import { authRouter } from "./modules/auth/auth.routes";
import { leadsRouter } from "./modules/leads/leads.routes";
import { usersRouter } from "./modules/users/users.routes";
import { healthRouter } from "./modules/health/health.routes";
import { propertiesRouter } from "./modules/properties/properties.routes";
import { resaleUnitsRouter } from "./modules/resale-units/resale-units.routes";
import { followupsRouter } from "./modules/followups/followups.routes";
import { attendanceRouter } from "./modules/attendance/attendance.routes";
import { timesheetsRouter } from "./modules/timesheets/timesheets.routes";
import { reimbursementsRouter } from "./modules/reimbursements/reimbursements.routes";
import { invoicesRouter } from "./modules/invoices/invoices.routes";
import { salesTrackerRouter } from "./modules/sales-tracker/salesTracker.routes";
import { hrmsRouter } from "./modules/hrms/hrms.routes";
import { notificationsRouter } from "./modules/notifications/notifications.routes";
import { presenceRouter } from "./modules/presence/presence.routes";
import { devicesRouter } from "./modules/devices/devices.routes";
import { calendarEventsRouter } from "./modules/calendar-events/calendar-events.routes";
import { adSpendRouter } from "./modules/ad-spend/ad-spend.routes";
import { metaRouter } from "./modules/meta/meta.routes";
import { googleAdsRouter } from "./modules/google-ads/google-ads.routes";
import { tenantSettingsRouter } from "./modules/tenant-settings/tenant-settings.routes";
import { sheetImportRouter } from "./modules/sheet-import/sheet-import.routes";
import { callAttemptsRouter } from "./modules/call-attempts/call-attempts.routes";
import { callLogRouter } from "./modules/call-log/call-log.routes";
import { tasksRouter } from "./modules/tasks/tasks.routes";
import { missedRecordsRouter } from "./modules/missed-records/missedRecords.routes";
import { teamReportRouter } from "./modules/reports/teamReport.routes";
import { reportExportsRouter } from "./modules/reports/reportExports.routes";
import { dataCallingAnalyticsRouter } from "./modules/reports/dataCallingAnalytics.routes";
import { demoRequestsRouter } from "./modules/demo-requests/demoRequests.routes";
import { broadcastOnWrite } from "./utils/dataChanged";

export function createApp(): Express {
  const app = express();

  // Behind a reverse proxy / load balancer (nginx, Render, Railway, etc.) so
  // req.ip and req.secure reflect the real client, not the proxy hop.
  app.set("trust proxy", 1);

  app.use(helmet());
  app.use(
    cors({
      origin(origin, callback) {
        // No Origin header (server-to-server, curl, health checks) — allow.
        if (!origin || env.corsAllowedOrigins.includes(origin)) {
          callback(null, true);
        } else {
          callback(new ApiError(403, "Origin not allowed", "CORS_FORBIDDEN"));
        }
      },
      credentials: true, // required for the httpOnly refresh-token cookie
      // Browsers ask permission (an extra OPTIONS request) before each call;
      // this lets them remember the answer for 2 hours, Chrome's maximum.
      maxAge: 7200,
      // Lets the browser read the file name of a download (Leads export).
      exposedHeaders: ["Content-Disposition"]
    })
  );
  app.use(compression());
  // Admin CRM Data Calling's bulk lead upload can carry 100k+ {name, phone}
  // rows as JSON — tens of MB, well over the 1mb app-wide limit below. Scoped
  // to just this one ADMIN-only route rather than raising the global limit
  // (which stays tight as DoS mitigation for every other endpoint);
  // body-parser skips re-parsing a body it's already parsed, so registering
  // this first and the tighter one after doesn't double-parse or conflict.
  app.use("/api/v1/leads/bulk-import", express.json({ limit: "25mb" }));
  // Bulk-delete can now carry up to 50,000 lead ids ("Delete all" on Data
  // Calling) — ~2mb as JSON, over the 1mb app-wide limit below. Same
  // scoped-override reasoning as bulk-import just above.
  app.use("/api/v1/leads/bulk-delete", express.json({ limit: "5mb" }));
  app.use(
    express.json({
      limit: "1mb", // bounded body size — cheap DoS mitigation
      // Meta's X-Hub-Signature-256 webhook signature is computed over the exact
      // bytes they sent — stash them here since req.body below is parsed/re-orderable.
      verify: (req, _res, buf) => {
        (req as Express.Request & { rawBody?: Buffer }).rawBody = buf;
      }
    })
  );
  app.use(cookieParser());
  app.use(createHttpLogger());

  app.use("/api", apiRateLimiter);

  app.use("/health", healthRouter);
  app.use("/api/v1/auth", authRouter);
  app.use("/api/v1/leads", leadsRouter);
  // Writes in these areas tell every open screen to refresh (utils/dataChanged.ts).
  app.use("/api/v1/users", broadcastOnWrite("users"), usersRouter);
  app.use("/api/v1/properties", broadcastOnWrite("properties"), propertiesRouter);
  app.use("/api/v1/resale-units", resaleUnitsRouter);
  // Follow-up and call writes tell only the people who see the lead (in their routes); Pending Tasks still refresh for everyone.
  app.use("/api/v1/followups", broadcastOnWrite("tasks"), followupsRouter);
  app.use("/api/v1/tasks", tasksRouter);
  app.use("/api/v1/missed-records", missedRecordsRouter);
  app.use("/api/v1/call-attempts", broadcastOnWrite("tasks"), callAttemptsRouter);
  app.use("/api/v1/call-log", broadcastOnWrite("calllog"), callLogRouter);
  app.use("/api/v1/attendance", attendanceRouter);
  app.use("/api/v1/timesheets", timesheetsRouter);
  app.use("/api/v1/reimbursements", reimbursementsRouter);
  app.use("/api/v1/invoices", invoicesRouter);
  app.use("/api/v1/sales-tracker", salesTrackerRouter);
  app.use("/api/v1/hrms", hrmsRouter);
  app.use("/api/v1/notifications", notificationsRouter);
  app.use("/api/v1/presence", presenceRouter);
  app.use("/api/v1/devices", devicesRouter);
  app.use("/api/v1/calendar-events", broadcastOnWrite("calendar"), calendarEventsRouter);
  app.use("/api/v1/ad-spend", adSpendRouter);
  app.use("/api/v1/reports", teamReportRouter);
  app.use("/api/v1/reports", reportExportsRouter);
  app.use("/api/v1/reports", dataCallingAnalyticsRouter);
  app.use("/api/v1/meta", metaRouter);
  app.use("/api/v1/google-ads", googleAdsRouter);
  app.use("/api/v1/tenant-settings", tenantSettingsRouter);
  // Public: the Google Ads lead-form sheet's Apps Script calls this directly
  // with a static API key (see sheet-import.routes.ts) — deliberately its own
  // top-level mount, not nested under /api/v1/leads, so it never runs through
  // that router's blanket requireAuth (leads.routes.ts:26).
  app.use("/api/v1/integrations/sheet-leads", sheetImportRouter);

  // Public: the landing page's "Book a demo" form.
  app.use("/api/v1/demo-requests", demoRequestsRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
