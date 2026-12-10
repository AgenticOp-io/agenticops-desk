import { bucketOfLogin, groupByLogin, loginForRemote } from "../electron/loginSelect";
import type { Login } from "./GitLogins";
import { samePath, type SideRow } from "./appLib";
import type { UiPrefs } from "./prefs";
import { olderChats, projectForChat, sidebarHidesChat } from "./sideChats";
import type { CursorChat, CursorProject, Team } from "./vite-env";

export type Group = {
  key: string;
  name: string;
  path: string;
  slug: string;
  exists: boolean;
  projectId?: string;
  lastChatAt: number;
  lastUsedAt: number;
  github: boolean;
  remote?: string;
  chats: CursorChat[];
};

// The sidebar's project list: projects with their chats, ordered and filtered by the search.
export function buildGroups({ projects, chats, q, bodyHits, prefs, team }: {
  projects: CursorProject[];
  chats: CursorChat[];
  q: string;
  bodyHits: string[];
  prefs: Pick<UiPrefs, "chatOrder" | "projectOrder">;
  team: Pick<Team, "managers">;
}): Group[] {
  const map = new Map<string, Group>();
  const put = (key: string, extra: Partial<Group>) => {
    const cur = map.get(key) ?? {
      key,
      name: extra.name ?? "Project",
      path: extra.path ?? "",
      slug: extra.slug ?? "",
      exists: extra.exists ?? false,
      lastChatAt: extra.lastChatAt ?? 0,
      lastUsedAt: extra.lastUsedAt ?? 0,
      github: extra.github ?? false,
      chats: [],
    };
    Object.assign(cur, extra);
    map.set(key, cur);
    return cur;
  };
  for (const p of projects) {
    const key = (p.path || p.id || p.slug).toLowerCase();
    put(key, {
      key,
      projectId: p.id,
      name: p.name,
      path: p.path,
      slug: p.slug,
      exists: p.exists,
      github: /github\.com/i.test(p.remote ?? ""),
      remote: p.remote,
      lastChatAt: p.lastChatAt ?? 0,
      lastUsedAt: p.lastUsedAt ?? p.lastChatAt ?? 0,
    });
  }
  for (const c of chats) {
    const owner = projectForChat(projects, c);
    const ownerKey = owner ? (owner.path || owner.id || owner.slug).toLowerCase() : "";
    const slugKey = c.slug.toLowerCase() || c.id;
    const g =
      (ownerKey && map.get(ownerKey)) ||
      put(slugKey, {
        key: slugKey,
        name: c.projectPath || c.projectId ? c.projectName : "No project",
        path: c.projectPath || "",
        slug: c.slug,
        exists: Boolean(c.projectPath),
        lastUsedAt: c.updatedAt,
      });
    g.chats.push(c);
    g.lastChatAt = Math.max(g.lastChatAt, c.updatedAt);
    g.lastUsedAt = Math.max(g.lastUsedAt, c.lastUsedAt ?? c.updatedAt);
  }
  for (const g of map.values()) {
    const ord = prefs.chatOrder[g.key];
    // The manager chat stays pinned to the top of its project; its workers and every other chat stay dynamic.
    const managerFirst = (a: CursorChat, b: CursorChat) => Number(team.managers.includes(b.id)) - Number(team.managers.includes(a.id));
    if (ord?.length) {
      const rank = new Map(ord.map((id, i) => [id, i]));
      g.chats.sort(
        (a, b) =>
          managerFirst(a, b) ||
          Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
          (rank.get(a.id) ?? 9999) - (rank.get(b.id) ?? 9999) ||
          b.updatedAt - a.updatedAt,
      );
    } else {
      g.chats.sort((a, b) => managerFirst(a, b) || Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updatedAt - a.updatedAt);
    }
  }
  // Two checkouts with the same folder name stay separate, and the parent folder tells them apart.
  const nameCount = new Map<string, number>();
  for (const g of map.values()) nameCount.set(g.name, (nameCount.get(g.name) ?? 0) + 1);
  for (const g of map.values()) {
    if ((nameCount.get(g.name) ?? 0) < 2 || !g.path) continue;
    const parent = g.path.split(/[\\/]/).filter(Boolean).at(-2);
    if (parent) g.name = `${g.name} · ${parent}`;
  }
  let list = [...map.values()];
  if (q) {
    list = list
      .map((g) => {
        const projectHit =
          g.name.toLowerCase().includes(q) || g.path.toLowerCase().includes(q);
        return {
          ...g,
          chats: projectHit
            ? g.chats
            : g.chats.filter((c) => c.title.toLowerCase().includes(q) || bodyHits.includes(c.id)),
        };
      })
      .filter((g) => g.chats.length > 0 || g.name.toLowerCase().includes(q));
    list.sort((a, b) => b.lastUsedAt - a.lastUsedAt || a.name.localeCompare(b.name));
    return list;
  }
  if (!list.length) return list;
  if (prefs.projectOrder.length) {
    const rank = new Map(prefs.projectOrder.map((k, i) => [k, i]));
    list.sort(
      (a, b) =>
        (rank.get(a.key) ?? 9999) - (rank.get(b.key) ?? 9999) ||
        b.lastUsedAt - a.lastUsedAt ||
        a.name.localeCompare(b.name),
    );
  } else {
    list.sort((a, b) => b.lastUsedAt - a.lastUsedAt || a.name.localeCompare(b.name));
  }
  return list;
}

// The sidebar's flat row list (projects, chats, and the fold-away rows between them).
export function buildSideRows({ visibleGroups, groups, gitLogins, chats, q, prefs, hiddenChatSet, hiddenProjectSet, runningByChat, workspace, activeChat, otherOpen, archiveOpen, olderOpen, hiddenOpen, team, archivedKeys }: {
  visibleGroups: Group[];
  groups: Group[];
  gitLogins: { logins: Login[]; pins: Record<string, string>; owners: Record<string, string> };
  chats: CursorChat[];
  q: string;
  prefs: Pick<UiPrefs, "expanded" | "chatArchiveDays">;
  hiddenChatSet: Set<string>;
  hiddenProjectSet: Set<string>;
  runningByChat: Record<string, boolean>;
  workspace: string;
  activeChat: CursorChat | null;
  otherOpen: boolean;
  archiveOpen: boolean;
  olderOpen: Set<string>;
  hiddenOpen: boolean;
  team: Pick<Team, "managers">;
  archivedKeys: Set<string>;
}): SideRow[] {
  // A hidden chat left alone for the chosen days (Settings > Chats & projects; 0 = never) moves from the shared hidden list to its project's archive.
  const isHiddenStale = (c: { updatedAt: number; lastUsedAt?: number }) =>
    prefs.chatArchiveDays > 0 && Date.now() - (c.lastUsedAt ?? c.updatedAt) > prefs.chatArchiveDays * 86_400_000;
  const rows: SideRow[] = [];
  const pushGroup = (g: Group) => {
    const current = samePath(g.path, workspace);
    const opened = Boolean(q) || Boolean(prefs.expanded[g.key]);
    const liveChats = g.chats.filter((c) => !sidebarHidesChat(hiddenChatSet.has(c.id), hiddenProjectSet.has(g.key), Boolean(q)));
    // A closed project is one row, so a long list of folders is easy to scan. An open one shows its recent chats,
    // and the rest fold under "older chats". A search shows every match.
    const older = q
      ? new Set<string>()
      : olderChats(liveChats, prefs.chatArchiveDays, Date.now(), (c) => Boolean(runningByChat[c.id]) || c.id === activeChat?.id || team.managers.includes(c.id));
    rows.push({ kind: "project", id: `p:${g.key}`, group: g });
    if (opened) {
      for (const c of liveChats) if (!older.has(c.id)) rows.push({ kind: "chat", id: `c:${g.key}:${c.id}`, group: g, chat: c });
      if (older.size) {
        const open = olderOpen.has(g.key);
        rows.push({ kind: "other", id: `older:${g.key}`, count: older.size, open });
        if (open) for (const c of liveChats) if (older.has(c.id)) rows.push({ kind: "chat", id: `c:${g.key}:${c.id}`, group: g, chat: c });
      }
    }
    if (opened && !q) {
      const stored = g.chats.filter((c) => hiddenChatSet.has(c.id) && isHiddenStale(c));
      if (stored.length) {
        const id = `harch:${g.key}`;
        const open = olderOpen.has(id);
        rows.push({ kind: "other", id, count: stored.length, open });
        if (open) for (const c of stored) rows.push({ kind: "chat", id: `c:${g.key}:${c.id}`, group: g, chat: c });
      }
    }
    if (liveChats.length === 0 && (opened || current)) rows.push({ kind: "note", id: `empty:${g.key}`, text: "No chats yet" });
  };
  // A search shows every match. Otherwise GitHub projects and any project that still has chats stay in the list.
  const inUse = (g: Group) =>
    samePath(g.path, workspace) || g.chats.some((c) => runningByChat[c.id] || c.id === activeChat?.id);
  const archived = q ? [] : visibleGroups.filter((g) => archivedKeys.has(g.key));
  const primary = q
    ? visibleGroups
    : visibleGroups.filter(
        (g) => !archivedKeys.has(g.key) && (g.github || g.chats.some((c) => !hiddenChatSet.has(c.id)) || inUse(g)),
      );
  const rest = q ? [] : visibleGroups.filter((g) => !primary.includes(g) && !archived.includes(g));
  // Several logins: projects are grouped under their login, Local last. One login or none: the list looks as before.
  const buckets = groupByLogin(primary, (g) => bucketOfLogin(g.remote ? loginForRemote(g.remote, gitLogins.logins, gitLogins.pins, gitLogins.owners) : null));
  for (const b of buckets) {
    if (buckets.length > 1) rows.push({ kind: "login", id: `login:${b.key}`, label: b.label });
    for (const g of b.items) pushGroup(g);
  }
  if (rest.length) {
    rows.push({ kind: "other", id: "other-folders", count: rest.length, open: otherOpen });
    if (otherOpen) for (const g of rest) pushGroup(g);
  }
  // Always there outside a search, even empty: it is also where a project is dragged to archive it.
  if (!q) {
    rows.push({ kind: "other", id: "archive", count: archived.length, open: archiveOpen });
    if (archiveOpen) for (const g of archived) pushGroup(g);
    const buried = chats
      .filter((c) => {
        const host = groups.find((g) => g.chats.some((x) => x.id === c.id));
        if (host && !hiddenProjectSet.has(host.key) && hiddenChatSet.has(c.id) && isHiddenStale(c)) return false;
        return sidebarHidesChat(hiddenChatSet.has(c.id), Boolean(host && hiddenProjectSet.has(host.key)), false);
      })
      .sort((a, b) => (b.lastUsedAt ?? b.updatedAt) - (a.lastUsedAt ?? a.updatedAt));
    if (buried.length) rows.push({ kind: "other", id: "hidden", count: buried.length, open: hiddenOpen });
    if (buried.length && hiddenOpen) {
      for (const c of buried) {
        const g = groups.find((g) => g.chats.some((x) => x.id === c.id));
        if (g) rows.push({ kind: "chat", id: `h:${c.id}`, group: g, chat: c });
      }
    }
  }
  return rows;
}
