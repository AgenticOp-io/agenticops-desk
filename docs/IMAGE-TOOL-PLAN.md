# Content creation plan

Goal: any chat can make finished content (a post image, comic, infographic, carousel, one-pager, diagram,
short report) from a short request, using the tools the app already has: the Canvas (`show_canvas`: HTML, SVG,
Markdown, export to PDF/PNG), `generate_image`, `describe_image`, `art_brief`, memory and `recall`. It must
match the request, look different each time, and improve with feedback, with or without a paid image key.

## What is wrong today

1. **The agent works blind.** It writes HTML or SVG and never sees the result, so overlaps, wrong counts and
   clipped text reach the user.
2. **The tools only know "an image".** There is no notion of a format (carousel, infographic, comic), its
   size, or its structure, so every request becomes one landscape illustration.
3. **Content is invented, not sourced.** Numbers and labels are made up instead of taken from the project.
4. **Variety has no memory** and learns nothing from "I like it better" or "not even close".
5. **Every piece starts from zero**: no shared type scale, textures or parts, and no saved house style.
6. **No working image model** on a computer without a paid key.

## Steps (in order; each one ships on its own)

- [x] **1. Render and look, for every Canvas.** `show_canvas` returns a PNG of what it rendered to the agent
  (reuse the `capturePage` export in `electron/main/windows.ts`; one PNG per page), plus checks run in the
  page: text that overlaps or leaves its box (`getBBox` / `getBoundingClientRect`), text under 14 px, contrast
  under 4.5:1, and counts by `data-role`. The agent fixes and redraws, at most 3 rounds, keeping the best.
  *Source: IntroSVG, Render-in-the-Loop, Crafter, ReLook, DeepPresenter (reflection only works when it is
  grounded in the real render).*
- [x] **2. `content_brief` replaces `art_brief`.** Input: the request and an optional format. Output:
  - *Format spec* from a table in `electron/pure/imagePrompt.ts`: post image (1200x1200), landscape/link
    (1200x627), carousel (1080x1350 pages, slide 1 is the hook, one idea per slide, last slide is the ask,
    exported as PDF), comic (panels, before/after), infographic (one headline number, 3-5 sections, top-down
    reading order), one-pager, diagram (existing rules).
  - *Checklist* of required subjects, counts and exact words, ticked one line at a time against the PNG.
  - *Look* (medium, palette, composition, light), as today.
  `REVISION_RULES` gains a "change" list and a "preserve" list, repeated on every revision.
  *Source: M3 (planner checklist), Paper2Poster (plan the whole, then refine panel by panel), OpenAI image
  guide (the preserve list stops small edits from degrading the piece).*
- [x] **3. Multi-page Canvas.** An HTML canvas with several `<section class="page">` blocks renders, checks
  and exports as pages (PDF for carousels, one PNG per page). Needed by carousels and comics.
- [x] **4. Facts first.** The brief tells the agent to collect the facts before drawing: the project's README
  and `docs/FEATURES.md`, memory, and `recall`. Every number, name and claim in the piece comes from that list
  or from the user; nothing is invented. The reply lists the sources used.
- [x] **5. House style per project.** A `house-style.md` memory note in the project scope (colors, fonts,
  tone, logo path, things the user rejected). `content_brief` reads it; the agent updates it when the user
  states a lasting preference ("more professional, less whimsical"). Random look is drawn only inside it.
- [x] **6. Variety that remembers and learns** (pure functions; history in `userData`).
  - *Novelty:* draw 8 candidate looks, keep the one farthest (count of differing attributes) from the last
    10 of this project.
  - *Taste:* each attribute value keeps a like/dislike count; picks are weighted by a draw from
    Beta(likes+1, dislikes+1) (Thompson sampling). `content_brief` takes `lastVerdict: "liked" | "disliked"`.
  - *Palettes by math:* a generator in OKLCH (random base hue, hue-angle harmony, lightness solved by binary
    search for contrast) replaces the 10 fixed palettes.
  *Source: QDHF, Wander, APOHF (Thompson sampling on preference feedback), APPO (binary feedback is enough).*
- [x] **7. Design kit.** `show_canvas` injects a shared block when a canvas references it: a type scale and
  spacing grid as CSS variables, plus SVG `<defs>` for paper grain (`feTurbulence`), soft shadow, halftone,
  hatching, and `<symbol>`s for parts that keep being redrawn (robot, person, desk, monitor, chart frames).
- [x] **8. Image models.**
  - (a) Done, not yet tried against the live service (no key): Cloudflare Workers AI
    (`@cf/black-forest-labs/flux-1-schnell`) runs for any added AI whose address is
    `https://api.cloudflare.com/client/v4/accounts/<account id>/ai/v1` (`electron/imageGen.ts`).
  - (b) Done: paint, then letter. The model paints the scene with no text; exact captions go over it as Canvas text.
  - (c) Tried 2026-12-29, not built: stable-diffusion.cpp with Z-Image Turbo. There is no Windows ARM64 build; the
    x64 Vulkan build starts under emulation and finds the Adreno GPU, but with 6.2 GB of model files it did not
    reach a first step in 4 minutes on a 24 GB Snapdragon X and left about 0.3 GB of memory free. Revisit when a
    native ARM64 build exists or on a PC with a discrete GPU.

## Not doing

- Video, audio, or posting to social networks.
- MAP-Elites archives, CLIP embeddings or a Vendi-score metric: those diversity scores agree with people only
  about 65% of the time; the user's own like/dislike is the better signal at this scale.
- Training or fine-tuning anything.

## Check

Tests in `electron/pureFeatures.test.ts`: every format has a size and a structure; the novelty pick never
repeats the last look; a liked value is drawn more often than a disliked one over 1,000 draws; every generated
palette passes 4.5:1; the overlap check flags two stacked text boxes. By hand, on a copy with its own
`userData`: one carousel, one comic and one infographic made from a one-line request each.
