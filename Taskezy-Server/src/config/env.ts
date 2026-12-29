import "dotenv/config";
import { createPrivateKey } from "crypto";
import { z } from "zod";

function isP256PrivateKey(pem: string): boolean {
  try {
    const key = createPrivateKey(pem);
    return key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === "prime256v1";
  } catch {
    return false;
  }
}

// Fail fast at boot if config is missing/malformed — never discover a missing
// secret from a runtime crash under real traffic.
const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),

  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  DB_POOL_MAX: z.coerce.number().int().positive().default(10),
  DB_IDLE_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
  DB_CONNECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),

  JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
  JWT_REFRESH_SECRET: z.string().min(32, "JWT_REFRESH_SECRET must be at least 32 characters"),
  JWT_ACCESS_EXPIRES_IN: z.string().default("15m"),
  JWT_REFRESH_EXPIRES_IN: z.string().default("7d"),

  CORS_ALLOWED_ORIGINS: z.string().default(""),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),

  // Meta (Facebook/Instagram) Lead Ads real-time integration — see src/modules/meta.
  META_APP_ID: z.string().min(1, "META_APP_ID is required"),
  META_APP_SECRET: z.string().min(1, "META_APP_SECRET is required"),
  META_WEBHOOK_VERIFY_TOKEN: z.string().min(1, "META_WEBHOOK_VERIFY_TOKEN is required"),
  META_OAUTH_REDIRECT_URI: z.string().url("META_OAUTH_REDIRECT_URI must be a full URL, e.g. https://api.taskezy.in/api/v1/meta/callback"),
  META_GRAPH_API_VERSION: z.string().default("v25.0"),
  // 32 raw bytes, base64-encoded — generate with:
  //   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
  TOKEN_ENCRYPTION_KEY: z.string().min(1, "TOKEN_ENCRYPTION_KEY is required"),
  // Where to send the admin's browser back to after the OAuth callback finishes, e.g. https://taskezy.in/dashboard/settings
  FRONTEND_URL: z.string().url("FRONTEND_URL is required"),

  // Google Ads real campaign spend sync — see src/modules/google-ads. Unlike
  // Meta, this is one server-level credential (Manager/MCC account model),
  // not per-connection OAuth — a single refresh token covers every linked
  // client ad account.
  GOOGLE_ADS_CLIENT_ID: z.string().min(1, "GOOGLE_ADS_CLIENT_ID is required"),
  GOOGLE_ADS_CLIENT_SECRET: z.string().min(1, "GOOGLE_ADS_CLIENT_SECRET is required"),
  GOOGLE_ADS_DEVELOPER_TOKEN: z.string().min(1, "GOOGLE_ADS_DEVELOPER_TOKEN is required"),
  GOOGLE_ADS_REFRESH_TOKEN: z.string().min(1, "GOOGLE_ADS_REFRESH_TOKEN is required"),
  // The Manager (MCC) account's Customer ID, digits only, e.g. 3349503286
  GOOGLE_ADS_LOGIN_CUSTOMER_ID: z.string().regex(/^\d+$/, "GOOGLE_ADS_LOGIN_CUSTOMER_ID must be digits only, no dashes"),
  GOOGLE_ADS_API_VERSION: z.string().default("v25"), // v18 is sunset — see google-ads-client.ts

  // Google Ads lead-form sheet import (see src/modules/sheet-import) — a
  // static shared secret the Apps Script sends as `Authorization: Bearer
  // <key>`. Generate with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  SHEET_IMPORT_API_KEY: z.string().min(16, "SHEET_IMPORT_API_KEY must be at least 16 characters"),

  // Optional: Firebase service-account JSON, base64-encoded. Without it, push is disabled and the server still starts.
  FIREBASE_SERVICE_ACCOUNT_B64: z.string().min(1).optional(),
  // "Sign in with Google" (POST /auth/google). The Web OAuth client ID from
  // Google Cloud (not a secret). Unset = Google sign-in is switched off.
  GOOGLE_SIGNIN_CLIENT_ID: z.string().min(1).optional(),
  // Only Google accounts from this Workspace domain may sign in.
  GOOGLE_SIGNIN_ALLOWED_DOMAIN: z.string().min(1).default("realhubb.in"),

  // Outgoing email (login OTP codes) through Google Workspace SMTP.
  // SMTP_PASS is the mailbox's 16-letter Google *App password* (no spaces),
  // never its normal login password. Unset = email sending is switched off.
  SMTP_HOST: z.string().min(1).default("smtp.gmail.com"),
  SMTP_PORT: z.coerce.number().int().positive().default(465),
  SMTP_USER: z.string().email().optional(),
  SMTP_PASS: z.string().min(1).optional(),

  // HRMS is Dastak (hrms.taskezy.in), opened from the sidebar without a second
  // sign-in: this server signs a one-time pass for it (modules/hrms).
  // HRMS_PASS_PRIVATE_KEY is an ES256 (P-256) private key, the PEM file in
  // base64 on one line; Dastak holds the matching public key. Unset = no
  // passes, and Dastak asks for its own email code. Who may open HRMS is
  // Dastak's answer when HRMS_API_URL and HRMS_NOTIFY_KEY are set (Dastak ADR
  // 0052); otherwise the HRMS_EMAILS list.
  HRMS_PASS_PRIVATE_KEY: z
    .string()
    .min(1)
    .optional()
    .refine(key => key === undefined || isP256PrivateKey(Buffer.from(key, "base64").toString("utf8")), {
      message: "HRMS_PASS_PRIVATE_KEY must be an ES256 (P-256) private key in PEM, base64-encoded"
    }),
  HRMS_EMAILS: z.string().default(""),
  // Dastak's address (https://hrms.taskezy.in), asked who may open HRMS with
  // HRMS_NOTIFY_KEY. Unset = the HRMS_EMAILS list decides instead.
  HRMS_API_URL: z.string().url().optional(),
  // Dastak's server sends its alerts (leave decided, payslip sent, a request
  // waiting…) to POST /api/v1/hrms/notifications with this key, so they reach
  // the bell and the phones here too. Unset = that endpoint is off.
  HRMS_NOTIFY_KEY: z.string().min(32, "HRMS_NOTIFY_KEY must be at least 32 characters").optional(),

  // IANA timezone that defines the business calendar day (attendance dates,
  // "today" in reports and alerts). The servers and database run in UTC.
  BUSINESS_TIMEZONE: z
    .string()
    .default("Asia/Kolkata")
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, "BUSINESS_TIMEZONE must be a valid IANA timezone, e.g. Asia/Kolkata")
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error("Invalid environment configuration:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = {
  ...parsed.data,
  isProduction: parsed.data.NODE_ENV === "production",
  corsAllowedOrigins: parsed.data.CORS_ALLOWED_ORIGINS.split(",").map(s => s.trim()).filter(Boolean)
};
