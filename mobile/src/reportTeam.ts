// The Reports Team filter (website components/reports/reportFilters.tsx
// reportTeamOptions): every salesperson by name, listed under their team
// ("Neha's team": Neha, then everyone reporting to her), so a report can be
// narrowed to a whole team (tick the heading) or to individual people.
// Values are user ids. Admins see every team plus "No team" (people with no
// manager); a Manager sees only their own team.
import type { ApiUserDirectoryEntry } from "./api";
import { isLeadAssignableUser } from "./dataCalling";
import { fullName } from "./directory";
import type { PickOption } from "./components/SearchSelect";

export function reportTeamOptions(users: ApiUserDirectoryEntry[], viewer: { isAdmin: boolean; userId?: string }): PickOption[] {
  const people = users.filter(isLeadAssignableUser);
  const byName = (a: ApiUserDirectoryEntry, b: ApiUserDirectoryEntry) => fullName(a).localeCompare(fullName(b));
  const allManagers = people.filter(u => u.role_type === "MANAGER").sort(byName);
  const managers = viewer.isAdmin ? allManagers : allManagers.filter(m => m.id === viewer.userId);
  const options: PickOption[] = [];
  for (const m of managers) {
    const group = `${fullName(m)}'s team`;
    options.push({ value: m.id, label: fullName(m), group });
    people.filter(u => u.manager_id === m.id && u.id !== m.id).sort(byName)
      .forEach(u => options.push({ value: u.id, label: fullName(u), group }));
  }
  if (viewer.isAdmin) {
    const managerIds = new Set(allManagers.map(m => m.id));
    people.filter(u => !managerIds.has(u.id) && (!u.manager_id || !managerIds.has(u.manager_id))).sort(byName)
      .forEach(u => options.push({ value: u.id, label: fullName(u), group: "No team" }));
  }
  return options;
}
