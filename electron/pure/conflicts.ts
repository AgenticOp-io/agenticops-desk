// Merge-conflict markers (merge and diff3 style) <-> blocks the user can pick from.
export type Segment =
  | { type: "text"; text: string }
  | { type: "conflict"; ours: string; theirs: string; base: string | null; oursLabel: string; theirsLabel: string };
export type Choice = "ours" | "theirs" | "both";

export function parseConflicts(text: string): Segment[] {
  const lines = text.split("\n");
  const segs: Segment[] = [];
  let buf: string[] = [];
  const flush = () => { if (buf.length) segs.push({ type: "text", text: buf.join("\n") + "\n" }); buf = []; };
  for (let i = 0; i < lines.length; i++) {
    const open = /^<{7}(?: (.*))?$/.exec(lines[i].replace(/\r$/, ""));
    if (!open) { buf.push(lines[i]); continue; }
    // Find the whole block first; a stray "<<<<<<<" with no ">>>>>>>" stays plain text.
    const ours: string[] = [], base: string[] = [], theirs: string[] = [];
    let part = ours, hasBase = false, j = i + 1, close: RegExpExecArray | null = null;
    for (; j < lines.length; j++) {
      const l = lines[j].replace(/\r$/, "");
      if (/^\|{7}( |$)/.test(l) && part === ours) { part = base; hasBase = true; continue; }
      if (/^={7}$/.test(l) && part !== theirs) { part = theirs; continue; }
      if ((close = /^>{7}(?: (.*))?$/.exec(l)) && part === theirs) break;
      close = null;
      part.push(lines[j]);
    }
    if (!close) { buf.push(lines[i]); continue; }
    flush();
    const join = (a: string[]) => (a.length ? a.join("\n") + "\n" : "");
    segs.push({ type: "conflict", ours: join(ours), theirs: join(theirs), base: hasBase ? join(base) : null, oursLabel: open[1] ?? "", theirsLabel: close[1] ?? "" });
    i = j;
  }
  // text was split on "\n", so the last element is the piece after the final newline.
  if (buf.length === 1 && buf[0] === "") buf = [];
  else if (buf.length) { segs.push({ type: "text", text: buf.join("\n") }); buf = []; }
  return segs;
}

// Resolves block n (counting conflicts only) into plain text.
export function resolveBlock(segs: Segment[], n: number, choice: Choice): Segment[] {
  let k = -1;
  const merged: Segment[] = [];
  for (const s of segs) {
    let next: Segment = s;
    if (s.type === "conflict" && ++k === n) next = { type: "text", text: choice === "ours" ? s.ours : choice === "theirs" ? s.theirs : s.ours + s.theirs };
    const last = merged[merged.length - 1];
    if (next.type === "text" && last?.type === "text") last.text += next.text;
    else merged.push(next.type === "text" ? { ...next } : next);
  }
  return merged;
}

// Back to file text; still-open conflicts are written out with their markers (diff3 keeps its base).
export function renderSegments(segs: Segment[]): string {
  return segs.map((s) => s.type === "text" ? s.text : `<<<<<<< ${s.oursLabel}\n${s.ours}${s.base !== null ? `||||||| base\n${s.base}` : ""}=======\n${s.theirs}>>>>>>> ${s.theirsLabel}\n`).join("");
}

export const countConflicts = (segs: Segment[]) => segs.filter((s) => s.type === "conflict").length;
