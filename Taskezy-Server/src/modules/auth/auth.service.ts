import { OAuth2Client } from "google-auth-library";
import { env } from "../../config/env";
import { query } from "../../db/pool";
import { ApiError } from "../../utils/ApiError";
import { logger } from "../../utils/logger";
import { hashPassword, verifyPassword } from "../../utils/password";
import {
  generateRefreshToken,
  hashRefreshToken,
  refreshTokenExpiryDate,
  signAccessToken
} from "../../utils/tokens";
import * as loginOtp from "./loginOtp";
import { CAN_VIEW_CAMPAIGNS_SQL } from "../../config/campaignAccess";
import { hasHrmsAccess } from "../hrms/hrms.service";

interface UserRow {
  id: string;
  first_name: string;
  last_name: string | null;
  email: string;
  role: string;
  department: string | null;
  role_type: string | null;
  designation: string | null;
  status: string;
  password_hash: string;
  must_reset_password: boolean;
  /** May see campaign information — config/campaignAccess.ts. */
  can_view_campaigns: boolean;
}

/** The signed-in person as every sign-in answer and /auth/me send it. */
export type PublicUser = Omit<UserRow, "password_hash"> & {
  /**
   * May open HRMS (Dastak): Dastak's own answer (modules/hrms), so the
   * website and the apps never carry a list of emails themselves.
   */
  can_open_hrms: boolean;
};

export interface AuthResult {
  accessToken: string;
  refreshToken: string;
  user: PublicUser;
}

async function toPublicUser(user: UserRow): Promise<PublicUser> {
  const { password_hash: _password_hash, ...rest } = user;
  return { ...rest, can_open_hrms: await hasHrmsAccess(rest.email) };
}

// familyId links every refresh token descended from one login together —
// omit it (e.g. at login) to start a new family; pass the prior token's
// family_id (e.g. at rotation) to keep extending the same one. This is what
// lets refresh() tell "a legitimate next rotation" apart from "a replay of a
// token that's already been rotated past" (see refresh() below).
// The family id also goes into the access token as `sid` (one per device
// sign-in), so the API limiter gives each sign-in its own budget.
async function issueTokenPair(
  user: UserRow,
  familyId?: string
): Promise<{ accessToken: string; refreshToken: string }> {
  const refreshToken = generateRefreshToken();

  const { rows } = await query<{ family_id: string }>(
    familyId
      ? `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, family_id) VALUES ($1, $2, $3, $4) RETURNING family_id`
      : `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3) RETURNING family_id`,
    familyId
      ? [user.id, hashRefreshToken(refreshToken), refreshTokenExpiryDate(), familyId]
      : [user.id, hashRefreshToken(refreshToken), refreshTokenExpiryDate()]
  );

  const accessToken = signAccessToken({
    sub: user.id,
    name: `${user.first_name}${user.last_name ? " " + user.last_name : ""}`,
    role: user.role,
    department: user.department,
    roleType: user.role_type,
    sid: rows[0].family_id,
    ...(user.must_reset_password ? { mustResetPassword: true } : {})
  });

  return { accessToken, refreshToken };
}

// Every successful login, regardless of method or whether the device was
// ever "trusted" — Settings > Manage Users' device list reads this.
// Best-effort: a failure here must never block an otherwise-successful
// login.
async function recordLogin(userId: string, method: "PASSWORD" | "GOOGLE", userAgent: string | undefined): Promise<void> {
  await query(
    `INSERT INTO login_history (user_id, device_label, method) VALUES ($1, $2, $3)`,
    [userId, loginOtp.describeDevice(userAgent), method]
  ).catch(err => logger.error({ err, userId }, "Could not record login history"));
}

// A correct password either signs in straight away (trusted device, or email
// OTP switched off) or starts an email OTP challenge — see loginOtp.ts.
export type LoginOutcome =
  | { otpRequired: false; auth: AuthResult }
  | { otpRequired: true; challengeId: string; maskedEmail: string };

export async function login(
  email: string,
  password: string,
  trustedDeviceToken: string | undefined,
  userAgent: string | undefined
): Promise<LoginOutcome> {
  // Case-insensitive — email addresses aren't case-sensitive in practice,
  // and an admin typing "Neha@..." at user-creation time while Neha logs in
  // with "neha@..." shouldn't produce a login failure.
  const { rows } = await query<UserRow>(
    `SELECT id, first_name, last_name, email, role, department, role_type, designation, status, password_hash, must_reset_password, ${CAN_VIEW_CAMPAIGNS_SQL}
     FROM users WHERE LOWER(email) = LOWER($1)`,
    [email]
  );
  const user = rows[0];

  // Same generic error whether the email doesn't exist or the password is
  // wrong — never reveal which one it was, that's a user-enumeration leak.
  if (!user || user.status !== "ACTIVE") {
    throw ApiError.unauthorized("Invalid email or password");
  }

  const isValid = await verifyPassword(password, user.password_hash);
  if (!isValid) {
    throw ApiError.unauthorized("Invalid email or password");
  }

  if (loginOtp.isLoginOtpEnabled() && !(await loginOtp.isTrustedDevice(user.id, trustedDeviceToken))) {
    const challengeId = await loginOtp.startChallenge(user, userAgent);
    return { otpRequired: true, challengeId, maskedEmail: loginOtp.maskEmail(user.email) };
  }

  const { accessToken, refreshToken } = await issueTokenPair(user);
  await recordLogin(user.id, "PASSWORD", userAgent);
  return { otpRequired: false, auth: { accessToken, refreshToken, user: await toPublicUser(user) } };
}

/**
 * Second half of a password login: the emailed code was right. Optionally
 * trusts this device for 30 days (returns the token for its cookie).
 */
export async function completeOtpLogin(
  challengeId: string,
  code: string,
  trustThisDevice: boolean,
  userAgent: string | undefined
): Promise<{ auth: AuthResult; trustedDeviceToken: string | null }> {
  const userId = await loginOtp.verifyChallenge(challengeId, code);
  const { rows } = await query<UserRow>(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [userId]);
  const user = rows[0];
  // Deactivated in the minutes between password and code.
  if (!user || user.status !== "ACTIVE") throw ApiError.unauthorized("Invalid email or password");

  const { accessToken, refreshToken } = await issueTokenPair(user);
  const trustedDeviceToken = trustThisDevice ? await loginOtp.trustDevice(user.id, userAgent) : null;
  await recordLogin(user.id, "PASSWORD", userAgent);
  return { auth: { accessToken, refreshToken, user: await toPublicUser(user) }, trustedDeviceToken };
}

// "Sign in with Google". The browser (Google Identity Services) hands us a
// Google-signed ID token; we verify it with Google's keys, then log in the
// matching EXISTING Taskezy user exactly like a password login. Rules:
//  - only verified @<GOOGLE_SIGNIN_ALLOWED_DOMAIN> Google accounts;
//  - only an existing ACTIVE user whose login email or company email is
//    that Google email (no self sign-up), or who already linked this
//    Google account earlier (users.google_sub, migration 034);
//  - the temporary-password reset is skipped: Google already proved who
//    they are (they can still change their password from the app).
const googleClient = new OAuth2Client();

const USER_COLUMNS = `id, first_name, last_name, email, role, department, role_type, designation, status, password_hash, must_reset_password, ${CAN_VIEW_CAMPAIGNS_SQL}`;

export async function loginWithGoogle(credential: string, userAgent: string | undefined): Promise<AuthResult> {
  if (!env.GOOGLE_SIGNIN_CLIENT_ID) {
    throw ApiError.badRequest("Google sign-in is not set up yet.");
  }

  let payload;
  try {
    const ticket = await googleClient.verifyIdToken({ idToken: credential, audience: env.GOOGLE_SIGNIN_CLIENT_ID });
    payload = ticket.getPayload();
  } catch (err) {
    logger.warn({ err }, "Google sign-in: ID token verification failed");
    throw ApiError.unauthorized("Google sign-in failed. Please try again.");
  }
  if (!payload?.sub || !payload.email || payload.email_verified !== true) {
    throw ApiError.unauthorized("Google sign-in failed. Please try again.");
  }

  const domain = env.GOOGLE_SIGNIN_ALLOWED_DOMAIN.toLowerCase();
  const googleEmail = payload.email.toLowerCase();
  // `hd` is only present for Workspace accounts — together with the email
  // suffix this rules out a personal Gmail that merely looks similar.
  if (payload.hd?.toLowerCase() !== domain || !googleEmail.endsWith(`@${domain}`)) {
    throw ApiError.forbidden(`Please use your @${domain} Google account.`);
  }

  const { rows } = await query<UserRow & { google_sub: string | null; match: number }>(
    `SELECT ${USER_COLUMNS}, google_sub,
            CASE WHEN google_sub = $1 THEN 0 WHEN LOWER(email) = $2 THEN 1 ELSE 2 END AS match
     FROM users
     WHERE google_sub = $1 OR LOWER(email) = $2 OR LOWER(company_email) = $2
     ORDER BY match`,
    [payload.sub, googleEmail]
  );
  const best = rows[0];
  if (!best) {
    throw ApiError.forbidden(`No Taskezy account is linked to ${googleEmail}. Please ask your admin.`);
  }
  // Two different users matching only by email would make the pick a guess.
  if (best.match > 0 && rows.filter(r => r.match === best.match).length > 1) {
    logger.warn({ googleEmail }, "Google sign-in: email matches more than one user");
    throw ApiError.forbidden(`More than one Taskezy account uses ${googleEmail}. Please ask your admin.`);
  }
  if (best.google_sub && best.google_sub !== payload.sub) {
    throw ApiError.forbidden("This Taskezy account is linked to a different Google account.");
  }
  if (best.status !== "ACTIVE") {
    throw ApiError.forbidden("Your Taskezy account is inactive. Please ask your admin.");
  }

  if (!best.google_sub) {
    await query(`UPDATE users SET google_sub = $1, updated_at = now() WHERE id = $2 AND google_sub IS NULL`, [payload.sub, best.id]);
    logger.info({ userId: best.id }, "Google sign-in: linked Google account to user");
  }

  // Google already proved who they are, so the temporary-password reset is
  // dropped for good — otherwise a later page reload (refresh reads the flag
  // from the DB) would lock this Google session behind a reset form that
  // needs a password they never typed.
  if (best.must_reset_password) {
    await query(`UPDATE users SET must_reset_password = false WHERE id = $1`, [best.id]);
  }

  const { google_sub: _googleSub, match: _match, ...user } = best;
  const signedIn = { ...user, must_reset_password: false };
  const { accessToken, refreshToken } = await issueTokenPair(signedIn);
  await recordLogin(signedIn.id, "GOOGLE", userAgent);
  return { accessToken, refreshToken, user: await toPublicUser(signedIn) };
}

// How long after a token's rotation a reuse of that same (now-revoked)
// token is still treated as a benign race rather than theft — see the
// grace-window branch in refresh() below. Long enough to absorb two
// near-simultaneous legitimate requests sharing one refresh token (two
// open tabs, or a burst of parallel API calls — e.g. loadAllRealData's
// ~14 concurrent fetches — that all hit a 401 together and race to
// refresh before the frontend's own in-tab de-dupe can apply); short
// enough that an attacker replaying a genuinely stolen token any
// meaningful time later still trips full family revocation below.
const REUSE_GRACE_MS = 10_000;

async function userForRefresh(userId: string): Promise<UserRow> {
  const { rows } = await query<UserRow>(
    `SELECT id, first_name, last_name, email, role, department, role_type, designation, status, password_hash, must_reset_password, ${CAN_VIEW_CAMPAIGNS_SQL}
     FROM users WHERE id = $1`,
    [userId]
  );
  const user = rows[0];
  if (!user || user.status !== "ACTIVE") {
    throw ApiError.unauthorized("Account is no longer active");
  }
  return user;
}

export async function refresh(refreshToken: string): Promise<AuthResult> {
  const tokenHash = hashRefreshToken(refreshToken);

  // Atomic check-and-claim, not a SELECT followed by a separate UPDATE: the
  // old two-step version let two concurrent requests with the same token
  // both pass the validity check before either had revoked it, each then
  // minting its own new token pair from the same original (a classic
  // check-then-act race). Collapsing it into one UPDATE closes that —
  // Postgres row-locks the statement, so of two concurrent callers, only
  // the first can ever match `revoked_at IS NULL`; the second gets zero
  // rows back here, full stop, no window for both to succeed.
  const { rows: claimed } = await query<{ id: string; user_id: string; family_id: string }>(
    `UPDATE refresh_tokens
     SET revoked_at = now()
     WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()
     RETURNING id, user_id, family_id`,
    [tokenHash]
  );
  const claim = claimed[0];

  if (!claim) {
    // Didn't claim it. Could be a forged/garbage token, an expired one, or —
    // the interesting case — a token that WAS valid but has already been
    // rotated past. That last case is a replay, but replay alone doesn't
    // prove theft: the atomic claim above means losing that race is the
    // *expected* outcome for the second of two near-simultaneous
    // legitimate requests sharing one refresh token, not just a stolen-
    // token scenario. Telling them apart: a genuine thief's replay happens
    // whenever they get around to using the token they captured — no
    // reason it'd land within milliseconds of the legitimate rotation. A
    // same-client race always does. So a reuse spotted within
    // REUSE_GRACE_MS of the token's own revocation is treated as that
    // benign race — the loser just gets its own fresh pair on the same
    // family, same as if it had won — while a reuse any later than that
    // still gets the full family revocation: the strongest signal
    // available that this token was stolen and used by someone other than
    // whoever is holding it now. Revoking the whole family forces both the
    // thief and the legitimate client to re-authenticate, since rejecting
    // only the replay would leave a real thief in control of their own
    // already-rotated session.
    const { rows: existing } = await query<{ user_id: string; family_id: string; revoked_at: string }>(
      `SELECT user_id, family_id, revoked_at FROM refresh_tokens WHERE token_hash = $1 AND revoked_at IS NOT NULL`,
      [tokenHash]
    );
    const prior = existing[0];
    if (prior && Date.now() - new Date(prior.revoked_at).getTime() <= REUSE_GRACE_MS) {
      const user = await userForRefresh(prior.user_id);
      const { accessToken, refreshToken: newRefreshToken } = await issueTokenPair(user, prior.family_id);
      return { accessToken, refreshToken: newRefreshToken, user: await toPublicUser(user) };
    }
    // Lost-save case: the app got a new token, but Android killed it (it
    // does this during phone calls) before the WebView wrote the new cookie
    // to disk, so it came back with the one before. Tell-tale: nothing in
    // the family was used after this token — its successor is still active
    // and unused (a family already revoked as stolen has none, so stays dead).
    // If anything was used after it (outside the race window above), that's
    // a real replay and falls through to the family revocation below.
    if (prior) {
      const { rows: lostSave } = await query<{ ok: boolean }>(
        `SELECT
           (SELECT expires_at FROM refresh_tokens WHERE token_hash = $2) > now()
           AND EXISTS (
             SELECT 1 FROM refresh_tokens t
             WHERE t.family_id = $1 AND t.revoked_at IS NULL AND t.expires_at > now()
           )
           AND NOT EXISTS (
             SELECT 1 FROM refresh_tokens t
             WHERE t.family_id = $1
               AND t.revoked_at > (SELECT revoked_at FROM refresh_tokens WHERE token_hash = $2)
               AND t.revoked_at < now() - $3 * interval '1 millisecond'
           ) AS ok`,
        [prior.family_id, tokenHash, REUSE_GRACE_MS]
      );
      if (lostSave[0]?.ok) {
        const user = await userForRefresh(prior.user_id);
        await query(
          `UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL`,
          [prior.family_id]
        );
        const { accessToken, refreshToken: newRefreshToken } = await issueTokenPair(user, prior.family_id);
        logger.info({ familyId: prior.family_id }, "Refresh with previous token after an unsaved rotation — session kept");
        return { accessToken, refreshToken: newRefreshToken, user: await toPublicUser(user) };
      }
    }
    if (prior) {
      await query(
        `UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL`,
        [prior.family_id]
      );
      logger.warn(
        { familyId: prior.family_id },
        "Refresh token reuse detected — revoked every active token in the session family"
      );
    }
    throw ApiError.unauthorized("Invalid or expired refresh token");
  }

  const user = await userForRefresh(claim.user_id);
  const { accessToken, refreshToken: newRefreshToken } = await issueTokenPair(user, claim.family_id);
  return { accessToken, refreshToken: newRefreshToken, user: await toPublicUser(user) };
}

export async function logout(refreshToken: string): Promise<void> {
  await query(`UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`, [
    hashRefreshToken(refreshToken)
  ]);
}

// Self-service completion of the forced-password-reset flow: the user is
// already authenticated (they just logged in with their current/temp
// password), so this re-verifies that current password rather than trusting
// the access token alone — the same "prove you know the old one" requirement
// any password-change form has. Clears must_reset_password so the gate
// doesn't reappear on next login. Returns a fresh token pair: the caller's
// current access token may still carry mustResetPassword, which requireAuth
// would keep refusing until it expired.
export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string
): Promise<{ accessToken: string; refreshToken: string }> {
  const { rows } = await query<UserRow>(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [userId]);
  const user = rows[0];
  if (!user) throw ApiError.notFound("User not found");

  const isValid = await verifyPassword(currentPassword, user.password_hash);
  if (!isValid) throw ApiError.unauthorized("Current password is incorrect");

  const passwordHash = await hashPassword(newPassword);
  await query(`UPDATE users SET password_hash = $1, must_reset_password = false WHERE id = $2`, [
    passwordHash,
    userId
  ]);
  return issueTokenPair({ ...user, must_reset_password: false });
}

export async function getProfile(userId: string): Promise<PublicUser> {
  const { rows } = await query<UserRow>(
    `SELECT id, first_name, last_name, email, role, department, role_type, designation, status, password_hash, must_reset_password, ${CAN_VIEW_CAMPAIGNS_SQL}
     FROM users WHERE id = $1`,
    [userId]
  );
  const user = rows[0];
  if (!user) throw ApiError.notFound("User not found");
  return await toPublicUser(user);
}
