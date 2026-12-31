import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import { z } from "zod";
import { loadAgentSdk } from "./claudeBinary";
import { setToolServers } from "./claude";
import { opsTriage } from "./opsTriage";
import { describeImage } from "./imageVision";
import { generateImage } from "./imageGen";
import { showCanvas } from "./canvas";
import { recall, startRecall } from "./recall";
import { startMemoryBrain } from "./memoryBrain";
import { startLearner } from "./trainModel";
import { gpuStatus, releaseGpu, reserveGpu, startGpuLedger } from "./gpuLedger";
import { teamView } from "./team";
import { askLayout } from "./main/layout";
import { removeResource, saveLoginFromChat, saveResource } from "./credentials";
import { LAYOUT_PANELS, type LayoutRequest } from "./pure/layout";
import { renderCanvas, renderLayout } from "./canvasRender";
import { briefFor } from "./contentBrief";
import { noteMade } from "./trainingSet";
import { CONTENT_FORMATS, IMAGE_STYLES, layoutPrompt, withKit, type ImageStyle } from "./pureFeatures";

// The ops desk tool, available to every chat. It runs ONE read-only git or gh status command and hands the
// output to the local Ollama model for a short triage summary, so busywork (build status, repo state) is
// done cheaply/locally instead of the cloud agent looping on the same queries.

let started = false;

// A canvas cannot load outside files, and no agent can type a megabyte of base64, so an <img src> or
// <image href> that holds a local picture's full path is swapped for the picture itself.
function inlineImages(content: string): string {
  return content.replace(/(<ima?ge?\b[^>]*?\b(?:src|href)=)(["'])((?:[A-Za-z]:[\\/]|\/)[^"']+\.(png|jpe?g|webp))\2/gi, (whole, pre, q, file, ext) => {
    try {
      const mime = /jpe?g/i.test(ext) ? "jpeg" : ext.toLowerCase();
      return `${pre}${q}data:image/${mime};base64,${fs.readFileSync(file).toString("base64")}${q}`;
    } catch {
      return whole; // a missing file shows as a broken picture, which the render check reports
    }
  });
}

export function initOpsTools() {
  if (started) return;
  started = true;
  startGpuLedger();
  startRecall();
  startMemoryBrain();
  startLearner();
  setToolServers(async (chatId, _signal, cwd) => {
    const { tool, createSdkMcpServer } = await loadAgentSdk();
    const op = tool(
      "ops_triage",
      "Run one read-only git or gh status command locally and get a short local-model summary of what it shows. Use this instead of repeating shell checks for build/CI/repo status.",
      {
        command: z.string().min(1).max(400).describe("A single read-only command: e.g. 'git status', 'gh run list --limit 3', or 'gh release list'."),
      },
      async (args) => {
        const r = await opsTriage(args.command, cwd);
        if (!r.ok) return { content: [{ type: "text", text: r.raw }], isError: true };
        return {
          content: [
            {
              type: "text",
              text: r.summary ? `${r.summary}\n\n---\n${r.raw}` : r.raw,
            },
          ],
        };
      },
    );
    const img = tool(
      "describe_image",
      "Describe an attached image (screenshot, diagram, photo) as text, so you can act on it even on a text-only model. Local vision first, cloud fallback.",
      {
        mediaType: z.string().describe("Image MIME type, e.g. image/png"),
        data: z.string().describe("Base64 image data"),
      },
      async (args) => {
        const text = await describeImage({ mediaType: args.mediaType, data: args.data });
        if (!text) return { content: [{ type: "text", text: "The image could not be described (no local vision model and no Claude key)." }], isError: true };
        return { content: [{ type: "text", text: `Image description:\n${text}` }] };
      },
    );
    const gen = tool(
      "generate_image",
      "Create a real rendered image (illustration, photo, social post art, hero image) with an image model: OpenAI, Google Gemini, xAI or Cloudflare Workers AI, whichever has a key in Settings. Try this first when the user wants a picture, artwork or a post image; if no provider has a key or all fail, draw it with show_canvas instead (its CONTENT rules). For a first draft, call content_brief and build the prompt from the look it gives; for a revision after feedback, call content_brief with the feedback, reuse the previous prompt with only the requested changes, and pass the previous image as the reference. Write the prompt like an art director: the subject and what it is doing, the composition and camera angle, the setting, lighting, materials, color palette and mood, in 3 to 6 concrete sentences. Image models misspell words: say 'no text', then put the image on the Canvas (html with <img src='the file path'>; the app embeds the file) and lay exact captions and labels over it as real text. Pick a style preset, and pass a reference image path to match an existing logo or look. Returns the saved file path; show it to the user with show_canvas (html with <img src='the file path'>; the app embeds the file) and copy it into the project only if it belongs there.",
      {
        prompt: z.string().min(1).max(4000),
        size: z.enum(["1024x1024", "1536x1024", "1024x1536"]).optional().describe("1536x1024 for LinkedIn and banners, 1024x1536 for phone stories"),
        style: z.enum(Object.keys(IMAGE_STYLES) as [ImageStyle, ...ImageStyle[]]).optional().describe("Art direction preset added to the prompt"),
        reference: z.string().optional().describe("Absolute path of a .png/.jpg/.webp to match or edit (not sent to xAI)"),
        layout: z.string().max(2_000_000).optional().describe("For a scene with counts (people, robots, objects): an SVG layout sketch you drew with data-role on every counted thing, at the picture's aspect ratio. It is rendered, its counts go into the prompt, and the model paints over it, so positions and counts come from your drawing. Check the sketch with show_canvas first. Not with reference."),
      },
      async (args) => {
        let { prompt, reference } = args;
        if (args.layout) {
          if (reference) return { content: [{ type: "text", text: "Pass layout or reference, not both." }], isError: true };
          try {
            const l = await renderLayout(withKit("svg", args.layout));
            reference = path.join(app.getPath("temp"), `desk-layout-${Date.now()}.png`);
            fs.writeFileSync(reference, l.png);
            prompt = layoutPrompt(prompt, l.roles);
          } catch (e) {
            return { content: [{ type: "text", text: `The layout could not be rendered: ${e instanceof Error ? e.message : String(e)}` }], isError: true };
          }
        }
        const r = await generateImage(prompt, args.size, args.style, reference);
        if (args.layout && reference) fs.rmSync(reference, { force: true });
        if (!r.ok) return { content: [{ type: "text", text: r.error }], isError: true };
        await noteMade(r.path, args.prompt, r.provider).catch(() => undefined);
        return { content: [{ type: "text", text: `Image saved to ${r.path} (made with ${r.provider})` }] };
      },
    );
    const brief = tool(
      "content_brief",
      "Call this FIRST whenever the user asks you to make content: an image, illustration or post art, a carousel, a comic, an infographic, a one-pager, or a diagram for sharing. It returns the format's size and structure, this project's house style, a look chosen to differ from the project's recent pieces and to lean toward what the user liked, and the steps to follow (facts first, a checklist, draw, look at the render, fix). When the user reacts to a piece you made, call it again with their words in feedback, and verdict liked or disliked if they said how they felt: it returns revision rules instead of a new look. Skip it for a quick technical diagram or report inside a coding task.",
      {
        request: z.string().min(1).max(4000).describe("What the user asked for, in their words."),
        format: z.enum(CONTENT_FORMATS).optional().describe("post-image (square, the default), link-image (wide banner), carousel (swipeable pages, exported as PDF), comic, infographic, one-pager or diagram."),
        feedback: z.string().max(4000).optional().describe("The user's feedback on the piece you just made. Leave out for a new piece."),
        verdict: z.enum(["liked", "disliked"]).optional().describe("How the user felt about the last piece, when they said so."),
      },
      async (args) => {
        try {
          return { content: [{ type: "text", text: await briefFor(cwd, args) }] };
        } catch (e) {
          return { content: [{ type: "text", text: `The brief could not be made: ${e instanceof Error ? e.message : String(e)}` }], isError: true };
        }
      },
    );
    const canvas = tool(
      "show_canvas",
      "Show a document to the user in this chat's Canvas window: a report, network or architecture diagram, chart, table, or one-page summary. It is saved with the chat, and the user can export it as PDF, PNG, HTML, SVG or Markdown. KEEP IT SIMPLE UNLESS ASKED: only make a canvas when the user asks for one or a picture explains something better than a few lines of text would; never add one as decoration. Draw the simplest thing that answers the question: one diagram with the few boxes that matter, not an infographic, dashboard, feature cards, icons, gradients, shadows or extra sections. Go bigger or more detailed only when the user asks for it (e.g. 'infographic', 'all the features', 'detailed'). Use html for reports (a full page with inline CSS; inline SVG for diagrams and charts; scripts and outside files do not load, but an <img src> holding the full path of a .png, .jpg or .webp file on this computer is embedded for you), svg for a single diagram, markdown for plain text documents. PICTURES OVER PROSE, BUT REAL TECHNICAL CONTENT: draw boxes and arrows, not paragraphs, yet every box must carry real information: the file or module name, the function, protocol, port, data file or key it uses (e.g. 'claude.ts: loadAgentSdk()', 'HTTPS, pinned cert'). A diagram with only generic labels ('Desk', 'Agent') is too vague; do not do that. DIAGRAM RULES (readability matters more than completeness): use kind svg with a viewBox (about 1200x800) and no width/height, so it scales to the window. Draw boxes and arrows, not paragraphs: a bold title line per box plus up to 4 short detail lines (file, function, protocol, data), arrow labels of 1 to 4 words, no sentences. Font size 18 or more for box titles, 14 or more for detail lines and arrow labels; never shrink text to fit, split the diagram instead. At most about 16 boxes per diagram; for more detail make a second diagram, not smaller text. Lay out left to right or top to bottom, boxes at least 160x60 with 40+ gaps, no crossing arrows where avoidable, arrowheads via a marker, white text on dark fills or dark text on light fills, a few colors with a one-line legend. Put step lists in a short numbered legend inside the SVG, not in tables. Calling it again replaces what is shown. YOU SEE THE RESULT: for html and svg this returns a picture of the rendered canvas (one per page) and measured problems: text that overlaps, is cut off, too small or too faint, and counts by data-role. Look at it and fix what is wrong before telling the user it is done; never say you have not seen it. PAGES: in html, each <section class=\"page\" style=\"width:..px;height:..px\"> is one page of a carousel or comic; pages are checked one by one, the PDF export gives one page each (set @page size to match) and the PNG export one image each. CONTENT (an illustration, post image, carousel, comic or infographic): call content_brief first and follow it; then the diagram rules and 'keep it simple' do not apply: make it look finished, not like clip art. A clear focal point, shapes with real silhouettes rather than plain boxes and circles, deliberate negative space, one light direction, and words only where the brief or the user wants them. Draw in the medium the brief gives (risograph = flat ink layers with filter=\"url(#kit-grain)\" and slight offsets; paper cut-out = stacked shapes with filter=\"url(#kit-shadow)\"). A painted picture from generate_image goes in as <img src='its file path'> with real text laid over it.",
      {
        title: z.string().min(1).max(120),
        kind: z.enum(["html", "svg", "markdown"]),
        content: z.string().min(1).max(2_000_000),
      },
      async (args) => {
        const doc = { chatId, ...args, content: withKit(args.kind, args.kind === "markdown" ? args.content : inlineImages(args.content)) };
        await showCanvas(doc);
        const shown = { type: "text" as const, text: `Shown in Canvas: ${args.title}` };
        try {
          const r = await renderCanvas(doc);
          if (!r) return { content: [shown] };
          return { content: [{ type: "text" as const, text: `${shown.text}\n${r.report}` }, ...r.images.map((b) => ({ type: "image" as const, data: b.toString("base64"), mimeType: "image/jpeg" }))] };
        } catch (e) {
          return { content: [{ type: "text" as const, text: `${shown.text}\nThe render could not be checked (${e instanceof Error ? e.message : String(e)}), so tell the user you have not seen it.` }] };
        }
      },
    );
    const mem = tool(
      "recall",
      "Search every past chat on this computer (all projects and worktrees, AgenticOps Desk/Claude Code and Cursor) for earlier requests, decisions, fixes, errors, commands and results. Returns the best-matching user/assistant exchanges with their date and transcript path. Use it FIRST whenever the user refers to earlier work you do not have in context ('that bug', 'like last time', 'continue', 'did we fix X'), after a restart, or before re-deriving something that was likely settled before; it is far cheaper than reading or grepping transcripts. Ask with specific words: file names, function names, error text, feature names.",
      {
        query: z.string().min(2).max(500).describe("What to look for, with the specific names or error text you expect to appear."),
        limit: z.number().int().min(1).max(15).optional().describe("How many exchanges to return (default 6)."),
      },
      async (args) => {
        try {
          return { content: [{ type: "text", text: await recall(args.query, args.limit) }] };
        } catch (e) {
          return { content: [{ type: "text", text: `Recall failed: ${e instanceof Error ? e.message : String(e)}` }], isError: true };
        }
      },
    );
    const login = tool(
      "save_login",
      "Save a password, token, PAT or SSH private key the user gave you in this chat as an encrypted saved login, so later commands and chats can use it by name without anyone seeing the value. Pass the {{SECRET_n}} placeholder you were shown as secret; it is filled in on the user's computer. It never replaces an existing login.",
      {
        name: z.string().min(1).max(64).describe("Short name: letters, digits, - and _, e.g. github-work or core-router."),
        kind: z.enum(["password", "token", "ssh-key"]),
        secret: z.string().min(1).max(20_000).describe("The placeholder, e.g. works."),
        username: z.string().max(200).optional(),
        host: z.string().max(200).optional().describe("Where it is used, e.g. github.com or 10.0.0.1."),
        passphrase: z.string().max(2000).optional().describe("An SSH key's passphrase placeholder, if it has one."),
      },
      async (args) => {
        const r = await saveLoginFromChat(args);
        return { content: [{ type: "text", text: r.note }], isError: !r.ok };
      },
    );
    const saveRes = tool(
      "save_resource",
      "Record something the user has in their encrypted resource list, which every new chat is shown: an account, cloud project, server, VM, GPU, API key location, login or free allowance. Call it in the same turn you learn of one, without being asked, and again under the same name to correct it. Never put a password, token or key in details: save that with save_login first and pass the login's name as login.",
      {
        name: z.string().min(1).max(80).describe("Short name, e.g. Google Cloud or build-server."),
        details: z.string().min(1).max(1500).describe("What it is, how to reach it (command, host, account, project), what it costs, and what you checked."),
        login: z.string().max(64).optional().describe("Name of the saved login that holds its password, token or key, if it has one."),
      },
      async (args) => {
        const r = saveResource(args);
        return { content: [{ type: "text" as const, text: r.note }], isError: !r.ok };
      },
    );
    const removeRes = tool(
      "remove_resource",
      "Remove an entry from the user's resource list when the thing is gone (a deleted VM, a closed account). Its saved login, if any, stays.",
      { name: z.string().min(1).max(80) },
      async (args) => {
        const r = removeResource(args.name);
        return { content: [{ type: "text" as const, text: r.note }], isError: !r.ok };
      },
    );
    const target = z.string().min(1).max(100).describe('"local" for this computer\'s GPU, or a GPU machine\'s host name such as "agenticop-gpu".');
    const text = (r: { ok: boolean; text: string }) => ({ content: [{ type: "text" as const, text: r.text }], isError: !r.ok });
    const role = () => {
      const t = teamView();
      return t.workers[chatId] ? "worker" : t.managers.includes(chatId) ? "manager" : "chat";
    };
    const gpuRes = tool(
      "gpu_reserve",
      "Reserve GPU memory before you run anything that uses a GPU (training, a local model, CUDA jobs), on this computer or a GPU machine. Refused when it is over the per-worker limit or the GPU is full; then wait and ask again, do not run the job anyway. Your reservation ends with your run; call gpu_release as soon as the GPU work is done.",
      { target, mb: z.number().int().min(1).max(1_048_576).describe("GPU memory needed, in MB.") },
      async (args) => text(await reserveGpu(chatId, role(), args.target, args.mb)),
    );
    const gpuRel = tool("gpu_release", "Give back the GPU memory you reserved with gpu_reserve.", { target }, async (args) => {
      releaseGpu(chatId, args.target);
      return text({ ok: true, text: `Released your GPU reservation on ${args.target}.` });
    });
    const gpuStat = tool("gpu_status", "Show every known GPU: its memory, how much is reserved, and by whom.", {}, async () => text({ ok: true, text: gpuStatus() }));
    // Layout: what the user does with the mouse in the sidebar and windows. Only when the user asks for it.
    const only = "Change the desk's layout only when the user asks you to.";
    const layoutView = tool(
      "desk_layout",
      "Read the desk's current layout as JSON: open project and chat, every project (key, projectId, path, expanded, hidden, archived) with its chats (id, title, pinned, hidden, running), which panels and windows are open, theme and font sizes. Read it before desk_chat, desk_project or desk_panel, and use the ids and keys it gives.",
      {},
      async () => text(await askLayout({ action: "view" })),
    );
    const layoutChat = tool(
      "desk_chat",
      `Change a chat in the desk's sidebar, the way the user would with the mouse. ${only} open: show it. new: a new chat in the open project (open_project first to pick one). rename (title). pin/hide (on). move: to another project (targetId = its projectId). reorder: put it before targetId (a chat in the same project). branch: copy it into a new chat. delete: the user is asked to confirm and may say no.`,
      {
        action: z.enum(["open", "new", "rename", "pin", "hide", "move", "reorder", "branch", "delete"]),
        chatId: z.string().max(200).optional(),
        targetId: z.string().max(200).optional(),
        title: z.string().max(200).optional(),
        on: z.boolean().optional(),
      },
      async ({ action, ...rest }) => text(await askLayout({ action: action === "new" ? "new_chat" : `${action}_chat`, ...rest } as LayoutRequest)),
    );
    const layoutProject = tool(
      "desk_project",
      `Change a project in the desk's sidebar, the way the user would with the mouse. ${only} projectKey is the key from desk_layout. open: switch to it and its last chat. add: add the folder at path as a project. expand/hide/archive (on). reorder: put it before targetId (another project key). trash: move its folder to the Recycle Bin; the user sees what would be lost and must confirm.`,
      {
        action: z.enum(["open", "add", "expand", "hide", "archive", "reorder", "trash"]),
        projectKey: z.string().max(1000).optional(),
        targetId: z.string().max(1000).optional(),
        path: z.string().max(1000).optional(),
        on: z.boolean().optional(),
      },
      async ({ action, ...rest }) => text(await askLayout({ action: `${action}_project`, ...rest } as LayoutRequest)),
    );
    const layoutPanel = tool(
      "desk_panel",
      `Show or hide the desk's panels and windows, open a file, filter the sidebar or change the look. ${only} show: panel + on. terminal/git/preview/notes/rules are tabs under the chat; *_window are their own windows; project_terminal is the project's terminal window; canvas and code only open; settings takes an optional section in text (e.g. "plugins", "models", "projects"); *_section fold the sidebar's archive, hidden and other-folders rows. open_file: path of a file inside a project, shown in the Code window. filter: text in the sidebar search ("" clears it). view: theme, windowFont (12-28), itemFont (10-22), popOut (panels that get their own window: chats, inbox, status, help, settings).`,
      {
        action: z.enum(["show", "open_file", "filter", "view"]),
        panel: z.enum(LAYOUT_PANELS).optional(),
        on: z.boolean().optional(),
        path: z.string().max(1000).optional(),
        text: z.string().max(200).optional(),
        theme: z.enum(["dark", "light"]).optional(),
        windowFont: z.number().int().optional(),
        itemFont: z.number().int().optional(),
        popOut: z.array(z.string()).max(10).optional(),
      },
      async ({ action, ...rest }) =>
        text(await askLayout({ action: action === "show" ? "show_panel" : action === "view" ? "set_view" : action, ...rest } as LayoutRequest)),
    );
    return {
      servers: { ops: createSdkMcpServer({ name: "ops", version: "1.0.0", tools: [op, img, brief, gen, canvas, mem, login, saveRes, removeRes, gpuRes, gpuRel, gpuStat, layoutView, layoutChat, layoutProject, layoutPanel] }) },
      allowed: ["mcp__ops__ops_triage", "mcp__ops__describe_image", "mcp__ops__content_brief", "mcp__ops__generate_image","mcp__ops__show_canvas", "mcp__ops__recall", "mcp__ops__gpu_reserve", "mcp__ops__gpu_release", "mcp__ops__gpu_status", "mcp__ops__desk_layout", "mcp__ops__desk_chat", "mcp__ops__desk_project", "mcp__ops__desk_panel"],
    };
  });
}
