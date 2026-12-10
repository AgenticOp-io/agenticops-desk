// Stage or unstage one hunk (or some of its lines) by building a patch for `git apply --cached [--reverse]`.
export type Hunk = { header: string; oldStart: number; newStart: number; lines: string[]; ctx: string };
export type ParsedDiff = { head: string[]; hunks: Hunk[]; refuse: string };

// Splits `git diff` output for ONE file. refuse is set for diffs a hunk patch cannot safely express.
export function parseFileDiff(diff: string): ParsedDiff {
  const lines = diff.replace(/\r?\n$/, "").split("\n");
  const head: string[] = [];
  const hunks: Hunk[] = [];
  let refuse = "";
  for (const l of lines) {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(l);
    if (m) hunks.push({ header: l, oldStart: +m[1], newStart: +m[2], ctx: m[3], lines: [] });
    else if (!hunks.length) {
      head.push(l);
      if (/^(new file mode|deleted file mode|rename from|Binary files|GIT binary patch)/.test(l)) refuse = "Hunk staging works on changes to existing text files. Stage new, deleted, renamed or binary files as a whole.";
    } else if (l.startsWith("\\")) refuse = "This change touches the end of the file (no newline at end of file). Stage the whole file instead.";
    else hunks[hunks.length - 1].lines.push(l);
  }
  if (!hunks.length && !refuse) refuse = "No changes to stage in this file.";
  return { head, hunks, refuse };
}

// lines: indexes into hunk.lines of the changed lines to include; omitted means the whole hunk.
// reverse: the patch will be applied with --reverse (unstaging), so the roles of + and - swap for unselected lines.
export function buildHunkPatch(parsed: ParsedDiff, hunkIndex: number, opts: { lines?: number[]; reverse?: boolean } = {}): { patch: string; error: string } {
  if (parsed.refuse) return { patch: "", error: parsed.refuse };
  const h = parsed.hunks[hunkIndex];
  if (!h) return { patch: "", error: "That change is no longer in the file. Refresh and try again." };
  const pick = opts.lines ? new Set(opts.lines) : null;
  const out: string[] = [];
  let anyChange = false;
  h.lines.forEach((l, i) => {
    const c = l[0];
    if (c !== "+" && c !== "-") return void out.push(l);
    if (!pick || pick.has(i)) { anyChange = true; return void out.push(l); }
    // Unselected: forward, a skipped "-" stays as context and a skipped "+" vanishes; reversed, the other way round.
    const keepAsContext = opts.reverse ? c === "+" : c === "-";
    if (keepAsContext) out.push(` ${l.slice(1)}`);
  });
  if (!anyChange) return { patch: "", error: "Select at least one changed line." };
  const oldN = out.filter((l) => l[0] !== "+").length;
  const newN = out.filter((l) => l[0] !== "-").length;
  // Line numbers shift once earlier hunks are skipped; git apply tolerates that, so the original starts are kept.
  const header = `@@ -${h.oldStart},${oldN} +${h.newStart},${newN} @@${h.ctx}`;
  return { patch: `${[...parsed.head, header, ...out].join("\n")}\n`, error: "" };
}
