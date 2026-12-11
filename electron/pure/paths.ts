import { existsSync, lstatSync, realpathSync, unlinkSync } from "node:fs";
import path from "node:path";

// Removes a symlink or junction at link, never what it points to. Returns "" when no link is left there (a real folder
// or nothing counts), else why it is still there. rmSync throws EISDIR on a Windows junction; unlinkSync removes it.
export function removeLink(link: string): string {
  const isLink = () => {
    try {
      return lstatSync(link).isSymbolicLink();
    } catch {
      return false;
    }
  };
  if (!isLink()) return "";
  try {
    unlinkSync(link);
  } catch (e) {
    return `The link ${link} could not be removed: ${(e as Error).message}`;
  }
  return isLink() ? `The link ${link} is still there after removing it.` : "";
}

// Where a path lands after shortcuts. A file that does not exist yet keeps its name under the nearest real parent,
// so creating notes\new.txt through a link is judged by where that link points.
function landed(target: string): string {
  let cur = path.resolve(target);
  const rest: string[] = [];
  while (!existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    rest.push(path.basename(cur));
    cur = parent;
  }
  try {
    cur = realpathSync(cur);
  } catch {
    /* gone between the exists check and the resolve */
  }
  return rest.length ? path.join(cur, ...rest.reverse()) : cur;
}

// True when target is root, or a file inside it, after links and junctions are followed.
export function staysInside(root: string, target: string, allowRoot = true): boolean {
  if (!root || !target) return false;
  const rel = path.relative(landed(root), landed(target));
  if (rel === "") return allowRoot;
  // A folder named "..x" is inside; only ".." itself or "../" leaves.
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

// True when target is inside one of the roots (links followed). Empty roots never match.
export function insideAny(roots: Array<string | null | undefined>, target: string, allowRoot = false): boolean {
  return roots.some((r) => Boolean(r) && staysInside(r as string, target, allowRoot));
}

// A rename onto an existing name is refused, except a change of letter case only, and only where names ignore case.
export function renameClashes(from: string, to: string, exists: boolean, platform: string = process.platform): boolean {
  if (!exists) return false;
  return !(platform === "win32" && from.toLowerCase() === to.toLowerCase());
}
