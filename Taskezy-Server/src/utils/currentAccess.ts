import type { AccessTokenPayload } from "./tokens";

// An access token carries the role it was issued with and lasts 15 minutes,
// so someone who loses Admin would keep it until then. After a change, their
// older tokens are refused at once; the refresh that follows reads the
// database and gets the new access. Only tokens issued up to the change are
// refused, so a later edit made directly in the database can't lock them out.
// ponytail: in memory, so a server restart forgets it and an older token then
// lasts out its 15 minutes. Move to the users table if we run several servers.
type Access = Pick<AccessTokenPayload, "role" | "department" | "roleType">;
const changed = new Map<string, Access & { at: number }>();

export function noteAccessChange(userId: string, access: Access): void {
  changed.set(userId, { ...access, at: Math.floor(Date.now() / 1000) });
}

export function isOutdatedAccess(token: AccessTokenPayload): boolean {
  const now = changed.get(token.sub);
  if (!now || (token.iat ?? 0) > now.at) return false;
  return now.role !== token.role || now.department !== token.department || now.roleType !== token.roleType;
}
