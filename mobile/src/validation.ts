// Form checks copied from the website's frontend/src/lib/validation.ts so the
// app accepts and rejects exactly what the website does.

export function normalizeIndianMobile(raw: string): string | null {
  const compact = raw.trim().replace(/[\s\-().]/g, "");
  if (!/^\+?\d+$/.test(compact)) return null;
  let digits = compact.replace(/^\+/, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

export function normalizeForeignPhone(raw: string): string | null {
  const m = raw.trim().replace(/[\s\-().]/g, "").match(/^(?:\+|00)([1-9]\d{7,14})$/);
  return m && !m[1].startsWith("91") ? `+${m[1]}` : null;
}

export function normalizeLeadPhone(raw: string): string | null {
  return normalizeIndianMobile(raw) ?? normalizeForeignPhone(raw);
}

export function validateLeadPhone(raw: string, { required = false, label = "Phone number" } = {}): string | null {
  const value = raw.trim();
  if (!value) return required ? `${label} is required.` : null;
  if (/[a-z]/i.test(value)) return `${label} can only contain digits.`;
  if (!normalizeLeadPhone(value)) return "Enter a valid 10-digit mobile number, or a foreign number starting with + and its country code.";
  return null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PERSON_NAME_RE = /^[\p{L}][\p{L}\p{M} .'-]*$/u;

export function validateEmail(raw: string, { required = false, label = "Email" } = {}): string | null {
  const value = raw.trim();
  if (!value) return required ? `${label} is required.` : null;
  if (value.length > 254 || !EMAIL_RE.test(value)) return "Enter a valid email address, e.g. name@example.com.";
  return null;
}

export function validatePersonName(raw: string, { required = true, label = "Name", min = 2, max = 100 } = {}): string | null {
  const value = raw.trim();
  if (!value) return required ? `${label} is required.` : null;
  if (value.length < min) return `${label} must be at least ${min} characters.`;
  if (value.length > max) return `${label} must be at most ${max} characters.`;
  if (!PERSON_NAME_RE.test(value)) return `${label} can only contain letters, spaces, dots, apostrophes and hyphens.`;
  return null;
}

/** Keeps only what a phone number can contain while typing. */
export function sanitizePhoneInput(raw: string): string {
  return raw.replace(/[^\d+\s-]/g, "").slice(0, 16);
}
