// Content briefs: what the content_brief tool hands the agent before it makes a post image, carousel, comic,
// infographic, one-pager or diagram, and the checks run on what it drew. Everything here is pure; the files
// (house style, look history) are read in electron/contentBrief.ts and the render is electron/canvasRender.ts.

type Rand = () => number;

// ---- Formats ----------------------------------------------------------------------------------------------

export const FORMATS = {
  "post-image": { w: 1200, h: 1200, kind: "svg", structure: "One picture carrying one idea, readable at thumbnail size. At most one short caption." },
  "link-image": { w: 1200, h: 627, kind: "svg", structure: "A wide banner: the subject on one side, empty space or a short headline on the other. Keep important parts out of the outer 5%." },
  carousel: {
    w: 1080,
    h: 1350,
    kind: "html",
    structure:
      "5 to 10 pages, each a <section class=\"page\" style=\"width:1080px;height:1350px\">. Page 1 is the hook: one bold claim or question that makes people swipe. Then one idea per page (a big number or short headline, one supporting line, one visual), in an order that builds. The last page is the ask or the takeaway. Same margins, type sizes and colors on every page, and a small page number. Add <style>@page{size:1080px 1350px;margin:0}</style> so the PDF export has one page per slide.",
  },
  comic: {
    w: 1080,
    h: 1350,
    kind: "svg",
    structure:
      "2 to 4 panels with gutters, read top to bottom or left to right. A named main character with a clear emotion, a problem and its payoff (before/after works well) or a joke, a human reacting, and props that carry the story. A short caption per panel. For more than 4 panels use html with one <section class=\"page\"> per page.",
  },
  infographic: {
    w: 1080,
    h: 1920,
    kind: "html",
    structure:
      "Read top to bottom: a headline with the one number that matters, then 3 to 5 sections, each with a short label, one figure or small chart and one line of text, then the source. Size shows importance: the headline number is the biggest thing on the page. Height can grow to fit; width stays.",
  },
  "one-pager": { w: 816, h: 1056, kind: "html", structure: "One printed page (US Letter at 96 dpi): title, a two-line summary, 3 or 4 short sections with headings, one diagram or table, and a next step. Add <style>@page{size:letter;margin:0}</style>." },
  diagram: { w: 1200, h: 800, kind: "svg", structure: "Boxes and arrows with real names, following the DIAGRAM RULES in show_canvas. No random look, no decoration." },
} as const;

export type ContentFormat = keyof typeof FORMATS;
export const CONTENT_FORMATS = Object.keys(FORMATS) as [ContentFormat, ...ContentFormat[]];

// ---- Looks ------------------------------------------------------------------------------------------------

// Models collapse onto their most typical picture (arXiv 2510.01171), so the variety has to come from real
// randomness in code, not from asking the model to "be creative".
export const LOOKS = {
  medium: [
    "risograph print: two or three flat ink layers, slight misregistration, visible grain",
    "layered paper cut-out with real paper shadows between layers",
    "linocut / woodblock: bold carved shapes, rough edges, limited inks",
    "Bauhaus geometric poster: circles, squares and triangles only",
    "Memphis-style 1980s pattern play: squiggles, confetti shapes, bold outlines",
    "mid-century modern illustration: textured flat shapes, offset color, 1960s print feel",
    "single-weight continuous line art with a few spot-color fills",
    "Swiss International Style poster: strict grid, huge simple shapes, lots of white space",
    "collage of cut photos and flat color shapes (draw the cut pieces as flat shapes in SVG)",
    "soft claymation / plasticine figures with fingerprints and rounded forms",
    "low-poly faceted 3D with flat-shaded triangles",
    "watercolor washes with loose ink outlines",
    "isometric pixel art with a visible pixel grid",
    "clean editorial vector: believable proportions, soft gradients, one accent color",
  ],
  composition: [
    "extreme close-up on one telling detail; the rest is implied",
    "a tiny subject in a vast empty space",
    "top-down flat lay, everything arranged on a surface",
    "worm's-eye view looking up; the subject towers",
    "cutaway cross-section showing the inside of something",
    "one centered emblem with strict symmetry",
    "strong diagonal with motion and overlap",
    "frame within a frame (a window, screen, doorway or mirror)",
    "split in two halves that contrast",
    "a repeating pattern of identical things with one odd one out",
  ],
  light: [
    "flat, no shading at all; shape and color do the work",
    "low golden-hour sun with long hard shadows",
    "one hard spotlight in darkness",
    "soft overcast light, gentle and quiet",
    "backlit silhouettes with a bright rim",
    "high-key bright morning",
    "night scene lit by one warm light source",
  ],
  twist: [
    "fusion: merge two objects into one new thing",
    "replacement: swap one part of a familiar object or scene for the idea",
    "juxtaposition: two things side by side that comment on each other",
    "scale shift: make something huge or tiny to say what matters",
    "unexpected setting: put the subject somewhere it does not belong",
    "show the consequence or result instead of the thing itself",
    "visual pun on a common phrase about the subject",
  ],
  scheme: ["monochrome", "analogous", "complementary", "split-complementary", "triadic"],
  ground: ["paper", "dark", "tinted"],
} as const;

type Attr = keyof typeof LOOKS;
const ATTRS = Object.keys(LOOKS) as Attr[];

export type Look = Record<Attr, string> & { hue: number; palette: string };
// value -> [likes, dislikes]
export type Taste = Record<string, [number, number]>;

// -- Palettes by math: OKLCH hues at harmony angles, lightness solved for contrast against the ground. --

function oklch(L: number, C: number, hDeg: number): { hex: string; lum: number } {
  const h = (hDeg * Math.PI) / 180;
  // Colors outside sRGB lose chroma until they fit, so the hue and lightness asked for survive.
  for (let c = C; ; c *= 0.9) {
    const a = c * Math.cos(h), b = c * Math.sin(h);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
    if (c > 0.002 && rgb.some((v) => v < -0.0005 || v > 1.0005)) continue;
    const lin = rgb.map((v) => Math.min(1, Math.max(0, v)));
    const hex = lin.map((v) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)).toString(16).padStart(2, "0")).join("");
    return { hex: `#${hex}`, lum: 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2] };
  }
}

export const contrast = (lumA: number, lumB: number) => (Math.max(lumA, lumB) + 0.05) / (Math.min(lumA, lumB) + 0.05);

// The lightness nearest the ground that still reaches the contrast target: contrast only grows as a color
// moves away from the ground, so a binary search finds it.
function solve(C: number, hue: number, groundL: number, groundLum: number, target: number): string {
  const end = groundL > 0.5 ? 0 : 1;
  let near = groundL, far = end;
  for (let i = 0; i < 24; i++) {
    const mid = (near + far) / 2;
    if (contrast(oklch(mid, C, hue).lum, groundLum) >= target) far = mid;
    else near = mid;
  }
  return oklch(far, C, hue).hex;
}

const OFFSETS: Record<string, number[]> = { monochrome: [], analogous: [30, -30], complementary: [180], "split-complementary": [150, 210], triadic: [120, 240] };
const GROUNDS: Record<string, [number, number]> = { paper: [0.96, 0.015], dark: [0.2, 0.03], tinted: [0.88, 0.06] };

// Background, text and accents. Text reaches 7:1 on the background and every accent 3:1, whatever the hue.
export function palette(hue: number, scheme: string, ground: string): { background: string; ink: string; accents: string[]; text: string } {
  const [gl, gc] = GROUNDS[ground] ?? GROUNDS.paper;
  const bg = oklch(gl, gc, hue);
  const ink = solve(0.03, hue, gl, bg.lum, 10.5);
  const accents = [0, ...(OFFSETS[scheme] ?? [])].map((d) => solve(0.17, (hue + d + 360) % 360, gl, bg.lum, 3.2));
  if (scheme === "monochrome") accents.push(solve(0.08, hue, gl, bg.lum, 4.6));
  return { background: bg.hex, ink, accents, text: `background ${bg.hex}, text ${ink}, accents ${accents.join(", ")} (${scheme} on a ${ground} ground; tints and shades of these are fine)` };
}

// -- Taste: Thompson sampling. Each value's appeal is Beta(likes+1, dislikes+1); draw from each, take the top. --

// For whole-number parameters a Beta(a, b) draw is the a-th smallest of a+b-1 uniform draws.
function beta(a: number, b: number, r: Rand): number {
  const u = Array.from({ length: a + b - 1 }, r).sort((x, y) => x - y);
  return u[a - 1];
}

function prefer(attr: Attr, taste: Taste, r: Rand): string {
  let best = "", top = -1;
  for (const v of LOOKS[attr]) {
    const [likes, dislikes] = taste[v] ?? [0, 0];
    const score = beta(Math.min(likes, 30) + 1, Math.min(dislikes, 30) + 1, r);
    if (score > top) [best, top] = [v, score];
  }
  return best;
}

function draw(taste: Taste, r: Rand): Look {
  const look = Object.fromEntries(ATTRS.map((a) => [a, prefer(a, taste, r)])) as Record<Attr, string>;
  const hue = Math.floor(r() * 360);
  return { ...look, hue, palette: palette(hue, look.scheme, look.ground).text };
}

// How many of a look's parts differ; hues closer than 30 degrees count as the same.
const differ = (a: Look, b: Look) => ATTRS.filter((k) => a[k] !== b[k]).length + (Math.min(Math.abs(a.hue - b.hue), 360 - Math.abs(a.hue - b.hue)) >= 30 ? 1 : 0);

// -- Novelty: of 8 candidate looks, keep the one farthest from its nearest recent look. --
export function pickLook(history: Look[], taste: Taste = {}, r: Rand = Math.random): Look {
  const recent = history.slice(-10);
  let best = draw(taste, r), far = Math.min(...recent.map((h) => differ(best, h)));
  for (let i = 1; i < 8 && recent.length; i++) {
    const c = draw(taste, r);
    const d = Math.min(...recent.map((h) => differ(c, h)));
    if (d > far) [best, far] = [c, d];
  }
  return best;
}

export function rateLook(taste: Taste, look: Look, liked: boolean): Taste {
  const next = { ...taste };
  for (const a of ATTRS) {
    const [l, d] = next[look[a]] ?? [0, 0];
    next[look[a]] = liked ? [l + 1, d] : [l, d + 1];
  }
  return next;
}

// ---- The brief --------------------------------------------------------------------------------------------

// Words and counts the user spelled out are exact requirements; pull them out so they can't be skimmed past.
export function exactAsks(request: string): string[] {
  const quoted = [...request.matchAll(/"([^"\n]{2,80})"|“([^”\n]{2,80})”/g)].map((m) => `the exact words "${m[1] ?? m[2]}"`);
  const counts = [...request.matchAll(/\b(\d{1,4}|two|three|four|five|six|seven|eight|nine|ten|twelve)\s+([a-z][a-z-]{2,}(?:\s+[a-z][a-z-]{2,})?)/gi)].map((m) => `exactly ${m[1].toLowerCase()} ${m[2].toLowerCase()}`);
  return [...new Set([...quoted, ...counts])].slice(0, 12);
}

export type BriefInput = { request: string; format: ContentFormat; look: Look; houseStyle: string; houseStylePath: string };

export function contentBrief(o: BriefInput): string {
  const f = FORMATS[o.format];
  const asks = exactAsks(o.request);
  const art = o.format !== "diagram";
  return [
    `Content brief: ${o.format}, ${f.w}x${f.h}, drawn with show_canvas as ${f.kind} (or generate_image for a painted picture when a provider has a key).`,
    `Structure: ${f.structure}`,
    "",
    o.houseStyle
      ? `House style (what this user has already asked for; it wins over the look below):\n${o.houseStyle}`
      : `House style: none saved yet. When the user states a lasting preference (tone, colors, fonts, things to avoid), write it to ${o.houseStylePath} as a short memory note, so it never has to be said twice.`,
    ...(art
      ? [
          "",
          "Look (drawn to differ from this project's recent pieces; follow it instead of your usual look):",
          `- Medium: ${o.look.medium}`,
          `- Palette: ${o.look.palette}`,
          `- Composition: ${o.look.composition}`,
          `- Light: ${o.look.light}`,
          `- Optional twist: ${o.look.twist}`,
        ]
      : []),
    "",
    "Process:",
    "1. FACTS FIRST. Before drawing, collect what the piece will say: read the project's README and feature docs, the memory notes, and use recall for earlier decisions. Every number, name, date and claim in the piece comes from those or from the user. Never invent a metric, a quote or a product detail; if a fact is missing, leave it out or ask.",
    `2. CHECKLIST. Write a numbered list of everything the user asked to see: each subject, each count, each exact word.${asks.length ? ` Found in the request: ${asks.join("; ")}.` : ""} These are required and must stay recognizable; the look changes how they are drawn, never whether they appear.`,
    art
      ? "3. IDEA. Give it a point, not just a scene: who it is for, the one thing they should remember, and a story, contrast or surprise that carries it. Write 3 different ways to show it and pick the one that reads in two seconds and is least like earlier pieces in this chat. Use the twist only if every checklist item stays recognizable."
      : "3. Pick the few boxes that matter and the order to read them in.",
    `4. DRAW. Put data-role="name" on every repeated thing in the checklist (data-role="worker" on each of eight workers) so it can be counted. The design kit is added when you reference it: type sizes var(--kit-1) to var(--kit-7), spacing var(--kit-gap), filters url(#kit-grain) and url(#kit-shadow), fills url(#kit-halftone) and url(#kit-hatch), and <use href="#kit-robot|kit-person|kit-desk|kit-monitor" color="..."> figures to start from and dress up.`,
    `5. LOOK. show_canvas returns a picture of what you drew plus measured problems (text that overlaps, is cut off, too small or too faint, and the count of each data-role). Tick the checklist against the picture one line at a time. Fix what fails and show it again, at most 3 rounds; if a round got worse, go back to the better one.${art ? " For a painted picture of a scene with counts, pass that checked SVG to generate_image as layout: the model paints over it and keeps your positions and counts." : ""}`,
    "6. TELL the user in a line or two which idea you picked and which sources the facts came from, so they can ask for another draw.",
  ].join("\n");
}

// Feedback on a piece is a revision, not a new draw: a fresh random look throws away what the user liked.
export const REVISION_RULES = [
  "REVISING AFTER FEEDBACK: start from the previous piece and keep its look.",
  "1. Write two lists. CHANGE: the feedback as concrete edits. PRESERVE: everything the user did not criticize (story, characters, captions, layout, palette). Repeat both lists on every later revision, so small fixes don't slowly wear the piece down.",
  "2. Edit only the CHANGE list. Also fix any mistake you know about (wrong counts, overlaps).",
  "3. Translate vague words: 'more professional' / 'less whimsical' / 'corporate' = believable proportions, calm expressions (no spiral or googly eyes), no slapstick props, a muted palette (slate, white, one accent), a clean sans-serif (Segoe UI/Inter) in sentence or title case, tidy alignment, real numbers instead of jokes. 'More fun' / 'more creative' = the opposite. 'Busy' = fewer props and more empty space. 'Boring' / 'basic' = more depth, detail, light and story. 'Darker' / 'brighter' = the mood and palette only.",
  "4. Words the user names (labels, numbers, captions, characters) are exact requirements. Count them in the picture show_canvas returns.",
  "5. If the feedback is a lasting preference and not about this piece only, add it to the house style note.",
  "6. Tell the user in one line what changed and what you kept.",
].join("\n");

// ---- Checks on the rendered page ---------------------------------------------------------------------------

export type TextBox = {
  t: string;
  x: number;
  y: number;
  w: number;
  h: number;
  px: number;
  // The page or picture the text must stay inside, the nearest text it sits within (or -1), whether its own
  // box cuts it off, and its color and background when both are plain colors.
  frame: [number, number, number, number];
  inside: number;
  cut: boolean;
  fg?: [number, number, number];
  bg?: [number, number, number];
};
export type PageRect = { x: number; y: number; w: number; h: number };
export type CanvasProbe = { w: number; h: number; svg?: [number, number]; pages: PageRect[]; texts: TextBox[]; roles: Record<string, number> };

// Runs in the rendered page. It only measures; canvasIssues decides what is wrong, so that part is testable.
export const CANVAS_PROBE_JS = `(() => {
  const sx = scrollX, sy = scrollY;
  const box = (el) => { const r = el.getBoundingClientRect(); return [r.left + sx, r.top + sy, r.width, r.height]; };
  const rgb = (s) => { const m = /rgba?\\(([\\d.]+)[, ]+([\\d.]+)[, ]+([\\d.]+)(?:[,/ ]+([\\d.]+))?/.exec(s || ""); return m && (m[4] === undefined || +m[4] >= 0.95) ? [+m[1], +m[2], +m[3]] : null; };
  const els = [];
  for (const el of document.querySelectorAll("body *")) {
    const inSvg = el.namespaceURI === "http://www.w3.org/2000/svg";
    if (inSvg ? el.tagName.toLowerCase() === "text" : [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) els.push(el);
  }
  const texts = [];
  for (const el of els.slice(0, 600)) {
    const [x, y, w, h] = box(el);
    const t = (el.textContent || "").trim().replace(/\\s+/g, " ");
    if (!t || w < 1 || h < 1) continue;
    const cs = getComputedStyle(el), inSvg = Boolean(el.ownerSVGElement);
    const scale = inSvg && el.getScreenCTM() ? Math.hypot(el.getScreenCTM().a, el.getScreenCTM().b) : 1;
    const frameEl = el.closest(".page") || el.ownerSVGElement?.closest(".page") || (inSvg ? el.ownerSVGElement : null);
    const out = { t: t.slice(0, 40), x, y, w, h, px: parseFloat(cs.fontSize) * scale, frame: frameEl ? box(frameEl) : [0, 0, document.documentElement.scrollWidth, document.documentElement.scrollHeight], inside: els.findIndex((o) => o !== el && o.contains(el)), cut: !inSvg && cs.overflow !== "visible" && (el.scrollWidth > el.clientWidth + 2 || el.scrollHeight > el.clientHeight + 2) };
    if (!inSvg) {
      const fg = rgb(cs.color);
      let bg = null;
      for (let p = el; p && !bg; p = p.parentElement) { const ps = getComputedStyle(p); if (ps.backgroundImage !== "none") break; bg = rgb(ps.backgroundColor); if (!bg && /rgba?\\(/.test(ps.backgroundColor) && !/, 0\\)$|\\/ 0\\)$/.test(ps.backgroundColor)) break; }
      if (fg && bg) { out.fg = fg; out.bg = bg; }
    }
    texts.push(out);
  }
  const roles = {};
  for (const el of document.querySelectorAll("[data-role]")) { const k = el.getAttribute("data-role"); if (el.closest("defs, symbol")) continue; roles[k] = (roles[k] || 0) + 1; }
  const svg = document.querySelector("body > svg");
  const vb = svg && svg.viewBox && svg.viewBox.baseVal;
  return {
    w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight,
    svg: vb && vb.width > 0 && vb.height > 0 ? [vb.width, vb.height] : undefined,
    pages: [...document.querySelectorAll(".page")].map(box).filter((b) => b[2] > 1 && b[3] > 1).map(([x, y, w, h]) => ({ x, y, w, h })),
    texts, roles,
  };
})()`;

const srgbLum = (c: [number, number, number]) => {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export function canvasIssues(p: CanvasProbe): string[] {
  const out: string[] = [];
  const q = (b: TextBox) => `"${b.t}"`;
  const related = (i: number, j: number) => {
    for (let k = p.texts[i].inside; k >= 0; k = p.texts[k].inside) if (k === j) return true;
    return false;
  };
  p.texts.forEach((a, i) => {
    const [fx, fy, fw, fh] = a.frame;
    if (a.x < fx - 2 || a.y < fy - 2 || a.x + a.w > fx + fw + 2 || a.y + a.h > fy + fh + 2) out.push(`${q(a)} runs outside its page or picture`);
    if (a.cut) out.push(`${q(a)} is cut off by its box`);
    if (a.px < 13.5) out.push(`${q(a)} is ${a.px.toFixed(0)}px, too small to read (use 14px or more)`);
    if (a.fg && a.bg) {
      const c = contrast(srgbLum(a.fg), srgbLum(a.bg));
      if (c < (a.px >= 24 ? 3 : 4.5)) out.push(`${q(a)} is too faint against its background (contrast ${c.toFixed(1)}:1)`);
    }
    for (let j = i + 1; j < p.texts.length; j++) {
      const b = p.texts[j];
      if (related(i, j) || related(j, i)) continue;
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (ox > 0 && oy > 0 && ox * oy > 0.2 * Math.min(a.w * a.h, b.w * b.h)) out.push(`${q(a)} overlaps ${q(b)}`);
    }
  });
  return out;
}

export function canvasReport(p: CanvasProbe, shown: number): string {
  const issues = canvasIssues(p);
  const roles = Object.entries(p.roles).map(([k, n]) => `${n} ${k}`);
  return [
    p.pages.length > 1 ? `${p.pages.length} pages${shown < p.pages.length ? ` (the first ${shown} are shown)` : ""}.` : "",
    roles.length ? `Counted by data-role: ${roles.join(", ")}.` : "",
    issues.length ? `Measured problems (fix these, then show it again):\n${issues.slice(0, 25).map((s) => `- ${s}`).join("\n")}${issues.length > 25 ? `\n- and ${issues.length - 25} more` : ""}` : "No measured layout problems.",
    "Look at the picture: check each thing the user asked for, one at a time, before you tell them it is done.",
  ].filter(Boolean).join("\n");
}

// ---- Design kit --------------------------------------------------------------------------------------------

const KIT_CSS = `<style id="kit-css">:root{--kit-1:14px;--kit-2:18px;--kit-3:24px;--kit-4:32px;--kit-5:48px;--kit-6:72px;--kit-7:112px;--kit-gap:8px}</style>`;
// Figures take their main color from the <use> element's color, so one symbol dresses many ways.
const KIT_DEFS = `<defs id="kit-defs">
<filter id="kit-grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -0.55 0.32" result="g"/><feComposite in="g" in2="SourceAlpha" operator="in" result="gm"/><feBlend in="SourceGraphic" in2="gm" mode="multiply"/></filter>
<filter id="kit-shadow" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="6" stdDeviation="7" flood-color="#000" flood-opacity="0.22"/></filter>
<pattern id="kit-halftone" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(30)"><circle cx="5" cy="5" r="2" fill="#000" opacity="0.22"/></pattern>
<pattern id="kit-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2" height="8" fill="#000" opacity="0.2"/></pattern>
<symbol id="kit-robot" viewBox="0 0 120 170"><rect x="57" y="2" width="6" height="16" rx="3" fill="currentColor"/><circle cx="60" cy="5" r="5" fill="currentColor"/><rect x="24" y="16" width="72" height="54" rx="16" fill="currentColor"/><rect x="33" y="30" width="54" height="24" rx="12" fill="#151a24"/><circle cx="48" cy="42" r="5" fill="#fff"/><circle cx="72" cy="42" r="5" fill="#fff"/><rect x="52" y="70" width="16" height="8" fill="#000" opacity="0.3"/><rect x="30" y="78" width="60" height="56" rx="12" fill="currentColor"/><rect x="42" y="90" width="36" height="20" rx="5" fill="#000" opacity="0.18"/><rect x="10" y="82" width="16" height="46" rx="8" fill="currentColor"/><rect x="94" y="82" width="16" height="46" rx="8" fill="currentColor"/><rect x="38" y="134" width="16" height="30" rx="6" fill="currentColor"/><rect x="66" y="134" width="16" height="30" rx="6" fill="currentColor"/><rect x="32" y="158" width="26" height="10" rx="5" fill="#000" opacity="0.35"/><rect x="62" y="158" width="26" height="10" rx="5" fill="#000" opacity="0.35"/></symbol>
<symbol id="kit-person" viewBox="0 0 120 170"><path d="M36 30a24 24 0 0 1 48 0v8H36z" fill="#2e2b28"/><circle cx="60" cy="36" r="20" fill="#e8b896"/><path d="M40 30a20 20 0 0 1 40 0q-20 -8 -40 0z" fill="#2e2b28"/><rect x="53" y="54" width="14" height="10" fill="#d9a380"/><path d="M26 82a22 22 0 0 1 22 -20h24a22 22 0 0 1 22 20v44H26z" fill="currentColor"/><rect x="12" y="78" width="16" height="50" rx="8" fill="currentColor"/><rect x="92" y="78" width="16" height="50" rx="8" fill="currentColor"/><circle cx="20" cy="132" r="8" fill="#e8b896"/><circle cx="100" cy="132" r="8" fill="#e8b896"/><rect x="34" y="126" width="22" height="38" rx="6" fill="#2b3142"/><rect x="64" y="126" width="22" height="38" rx="6" fill="#2b3142"/><rect x="30" y="158" width="28" height="10" rx="5" fill="#151a24"/><rect x="62" y="158" width="28" height="10" rx="5" fill="#151a24"/></symbol>
<symbol id="kit-desk" viewBox="0 0 220 110"><rect x="0" y="0" width="220" height="14" rx="4" fill="currentColor"/><rect x="0" y="10" width="220" height="5" fill="#000" opacity="0.2"/><rect x="14" y="14" width="10" height="96" fill="currentColor"/><rect x="196" y="14" width="10" height="96" fill="currentColor"/><rect x="130" y="14" width="66" height="58" rx="3" fill="currentColor"/><rect x="130" y="14" width="66" height="58" rx="3" fill="#000" opacity="0.14"/><rect x="152" y="38" width="22" height="5" rx="2" fill="#fff" opacity="0.6"/></symbol>
<symbol id="kit-monitor" viewBox="0 0 140 112"><rect x="0" y="0" width="140" height="88" rx="8" fill="currentColor"/><rect x="7" y="7" width="126" height="68" rx="3" fill="#151a24"/><rect x="16" y="18" width="46" height="5" rx="2" fill="#7fd1c2"/><rect x="16" y="30" width="78" height="5" rx="2" fill="#fff" opacity="0.55"/><rect x="26" y="42" width="56" height="5" rx="2" fill="#f2b84b"/><rect x="26" y="54" width="70" height="5" rx="2" fill="#fff" opacity="0.55"/><rect x="60" y="88" width="20" height="14" fill="currentColor"/><rect x="38" y="102" width="64" height="9" rx="4" fill="currentColor"/></symbol>
</defs>`;

// Adds the kit to a canvas that references it and doesn't carry it yet.
export function withKit(kind: "html" | "svg" | "markdown", content: string): string {
  if (kind === "markdown" || !/#kit-|var\(--kit-/.test(content) || content.includes('id="kit-defs"')) return content;
  if (kind === "svg") return content.replace(/<svg\b[^>]*>/i, (open) => `${open}${KIT_DEFS}`);
  return `${KIT_CSS}<svg width="0" height="0" style="position:absolute" aria-hidden="true">${KIT_DEFS}</svg>${content}`;
}
