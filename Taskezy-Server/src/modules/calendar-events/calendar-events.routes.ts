import { Router } from "express";
import { requireAuth, blockViewOnlyWrites } from "../../middleware/auth";
import { sendOk, sendPaginated } from "../../utils/apiResponse";

/**
 * The Calendar was removed (28 Dec 2026). Phones still on an older app (before
 * version 1.0.1) send an entry with every call, booking or EOI and show an
 * error if it fails, so they get a normal answer, but nothing is saved or
 * listed. Delete this module and the calendar_events tables once nobody is on
 * an older app.
 */
export const calendarEventsRouter = Router();

calendarEventsRouter.use(requireAuth, blockViewOnlyWrites);

calendarEventsRouter.get("/", (_req, res) => {
  sendPaginated(res, [], { page: 1, pageSize: 500, totalCount: 0, totalPages: 1 });
});

calendarEventsRouter.post("/", (_req, res) => {
  sendOk(res, { saved: false }, 201);
});
