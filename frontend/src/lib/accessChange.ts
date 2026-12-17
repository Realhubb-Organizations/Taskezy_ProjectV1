// When an admin changes someone's access (Admin, department, Manager/Member),
// the server refuses their old access token; the next refresh brings one with
// the new access. Comparing the two is how the app knows to sign them out and
// say what changed (AccessChangedNotice shows it, on the login page).
export interface AccessChange { from: string; to: string }
interface AccessClaims { sub: string; role: string; department: string | null; roleType: string | null }

const NOTICE_KEY = "taskezy_access_changed";
/** window event fired in this tab when a notice is saved; other tabs get the browser's "storage" event. */
export const ACCESS_CHANGED_EVENT = "taskezy:access-changed";

function claimsOf(token: string | null): AccessClaims | null {
  try {
    return JSON.parse(atob(token!.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return null;
  }
}

function accessLabel({ role, department, roleType }: AccessClaims): string {
  if (role === "ADMIN") return "Admin";
  if (role === "FINANCE") return "Finance Ops";
  if (department === "FINANCE") return "Finance";
  if (department === "MARKETING") return "Marketing";
  if (department === "HR") return "HR";
  if (department === "TECH") return "IT / Tech";
  return roleType === "MANAGER" ? "Sales Manager" : "Sales Agent";
}

/** What changed between two access tokens of the same person, or null if their access is the same. */
export function accessChangeBetween(oldToken: string | null, newToken: string | null): AccessChange | null {
  const before = claimsOf(oldToken);
  const after = claimsOf(newToken);
  if (!before || !after || before.sub !== after.sub) return null;
  const from = accessLabel(before);
  const to = accessLabel(after);
  return from === to ? null : { from, to };
}

export function saveAccessChange(change: AccessChange): void {
  window.localStorage.setItem(NOTICE_KEY, JSON.stringify(change));
  window.dispatchEvent(new Event(ACCESS_CHANGED_EVENT));
}

export function readAccessChange(): AccessChange | null {
  try {
    return JSON.parse(window.localStorage.getItem(NOTICE_KEY) || "null");
  } catch {
    return null;
  }
}

export function clearAccessChange(): void {
  window.localStorage.removeItem(NOTICE_KEY);
}

/** Runs `onChange` when a notice is saved, in this tab or another one. Returns the unsubscribe function. */
export function onAccessChange(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => { if (e.key === NOTICE_KEY && e.newValue) onChange(); };
  window.addEventListener(ACCESS_CHANGED_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(ACCESS_CHANGED_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}
