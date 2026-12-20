import { NextFunction, Request, Response } from "express";
import { ApiError } from "../utils/ApiError";
import { AccessTokenPayload, verifyAccessToken } from "../utils/tokens";
import { isOutdatedAccess } from "../utils/currentAccess";
import { canReassignAnyLead, isViewOnly, ViewOnlyDepartment } from "../config/viewOnlyAccess";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AccessTokenPayload;
      /** Raw request body bytes, captured by express.json()'s verify hook — needed for Meta's X-Hub-Signature-256 check (a re-serialized JSON body would not match the signature). */
      rawBody?: Buffer;
    }
  }
}

function readAccessToken(req: Request): AccessTokenPayload {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    throw ApiError.unauthorized();
  }
  const token = header.slice("Bearer ".length);
  let payload: AccessTokenPayload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    throw ApiError.unauthorized("Invalid or expired access token");
  }
  if (isOutdatedAccess(payload)) throw ApiError.unauthorized("Your access has changed. Please log in again.");
  return payload;
}

/**
 * Requires a valid access token; attaches the decoded payload to req.user.
 * A session that still has to replace its temporary password is refused
 * here — the reset screen is not the only thing standing between it and
 * the data.
 */
export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  req.user = readAccessToken(req);
  if (req.user.mustResetPassword) {
    throw ApiError.forbidden("Please set a new password before continuing.");
  }
  next();
}

/** requireAuth minus the temporary-password block — only for /auth/me, /auth/logout and /auth/password. */
export function requireAuthAllowPasswordReset(req: Request, _res: Response, next: NextFunction): void {
  req.user = readAccessToken(req);
  next();
}

/** Restricts a route to specific roles — mirrors the frontend's Role type (ADMIN/FINANCE/AGENT). */
export function requireRole(...allowedRoles: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) throw ApiError.unauthorized();
    if (!allowedRoles.includes(req.user.role)) {
      throw ApiError.forbidden();
    }
    next();
  };
}

/**
 * Admins and sales managers only — for actions agents can't take, e.g.
 * uploading leads. `action` names it in the refusal message.
 */
export function requireAdminOrManager(action: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) throw ApiError.unauthorized();
    if (req.user.role !== "ADMIN" && req.user.roleType !== "MANAGER") {
      throw ApiError.forbidden(`Only admins and managers can ${action}.`);
    }
    next();
  };
}

/** Reassigning leads: Admins, Marketing and sales managers. Whose leads, and to whom, is checked in leads.service.ts. */
export function requireReassignAccess(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) throw ApiError.unauthorized();
  if (canReassignAnyLead(req.user)) return next();
  blockViewOnlyWrites(req, res, () => requireAdminOrManager("reassign leads")(req, res, next));
}

/** Admins, plus users of the given view-only departments (config/viewOnlyAccess.ts) — for reads those departments' pages need. */
export function requireAdminOrDepartment(...departments: ViewOnlyDepartment[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) throw ApiError.unauthorized();
    const allowed = req.user.role === "ADMIN" || (isViewOnly(req.user) && departments.some(d => d === req.user!.department));
    if (!allowed) throw ApiError.forbidden();
    next();
  };
}

/**
 * Marketing and HR see every lead but change nothing (Marketing's one
 * exception is requireReassignAccess above). Goes right after
 * requireAuth on each router whose reads they get, so a route added there
 * later is covered too. Must stay in place wherever isViewOnly widens a
 * scope: several lead writes only check "can you see this lead".
 */
export function blockViewOnlyWrites(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) throw ApiError.unauthorized();
  if (isViewOnly(req.user) && req.method !== "GET" && req.method !== "HEAD") {
    throw ApiError.forbidden("Your access is view only.");
  }
  next();
}
