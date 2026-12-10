// Pull requests on Bitbucket Cloud and Azure DevOps through their REST APIs: remote parsing, requests, and row mapping.
// No Node imports and no tokens here; the caller adds the Authorization header.
export type PrRepo =
  | { kind: "bitbucket"; host: "bitbucket.org"; workspace: string; repo: string }
  | { kind: "azure"; host: "dev.azure.com"; org: string; project: string; repo: string };
export type PrRow = { number: number; title: string; branch: string; author: string; url: string };
export type PrRequest = { method: "GET" | "POST"; url: string; body?: unknown };

const seg = (s: string) => encodeURIComponent(decodeURIComponent(s));
const strip = (s: string) => s.trim().replace(/\/+$/, "").replace(/\.git$/i, "");

export function parsePrRepo(remote: string): PrRepo | null {
  const r = strip(remote);
  let m = /^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/(?:[^@/]+@)?|[\w.-]+@)bitbucket\.org[/:]([^/]+)\/([^/]+)$/i.exec(r);
  if (m) return { kind: "bitbucket", host: "bitbucket.org", workspace: m[1], repo: m[2] };
  // https://org@dev.azure.com/org/project/_git/repo, git@ssh.dev.azure.com:v3/org/project/repo
  m = /^(?:https?:\/\/(?:[^@/]+@)?dev\.azure\.com\/([^/]+)\/([^/]+)\/_git\/([^/]+)|(?:ssh:\/\/)?[\w.-]+@ssh\.dev\.azure\.com[:/]v3\/([^/]+)\/([^/]+)\/([^/]+))$/i.exec(r);
  if (m) return { kind: "azure", host: "dev.azure.com", org: m[1] ?? m[4], project: m[2] ?? m[5], repo: m[3] ?? m[6] };
  // https://org.visualstudio.com/[DefaultCollection/]project/_git/repo
  m = /^https?:\/\/(?:[^@/]+@)?([\w-]+)\.visualstudio\.com\/(?:DefaultCollection\/)?([^/]+)\/_git\/([^/]+)$/i.exec(r);
  return m ? { kind: "azure", host: "dev.azure.com", org: m[1], project: m[2], repo: m[3] } : null;
}

const base = (r: PrRepo) =>
  r.kind === "bitbucket"
    ? `https://api.bitbucket.org/2.0/repositories/${seg(r.workspace)}/${seg(r.repo)}/pullrequests`
    : `https://dev.azure.com/${seg(r.org)}/${seg(r.project)}/_apis/git/repositories/${seg(r.repo)}/pullrequests`;

export const listRequest = (r: PrRepo): PrRequest => ({ method: "GET", url: r.kind === "bitbucket" ? `${base(r)}?state=OPEN&pagelen=30` : `${base(r)}?searchCriteria.status=active&$top=30&api-version=7.1` });

// target: the branch to merge into; Bitbucket falls back to the repository's main branch when it is empty.
export function createRequest(r: PrRepo, p: { title: string; body: string; source: string; target: string }): PrRequest {
  if (r.kind === "bitbucket") {
    return { method: "POST", url: base(r), body: { title: p.title, description: p.body, source: { branch: { name: p.source } }, ...(p.target ? { destination: { branch: { name: p.target } } } : {}) } };
  }
  return { method: "POST", url: `${base(r)}?api-version=7.1`, body: { title: p.title, description: p.body, sourceRefName: `refs/heads/${p.source}`, targetRefName: `refs/heads/${p.target || "main"}` } };
}

export const webUrl = (r: PrRepo, id: number) =>
  r.kind === "bitbucket" ? `https://bitbucket.org/${seg(r.workspace)}/${seg(r.repo)}/pull-requests/${id}` : `https://dev.azure.com/${seg(r.org)}/${seg(r.project)}/_git/${seg(r.repo)}/pullrequest/${id}`;

export function mapPr(r: PrRepo, j: any): PrRow {
  return r.kind === "bitbucket"
    ? { number: j.id, title: String(j.title ?? ""), branch: j.source?.branch?.name ?? "", author: j.author?.display_name ?? "", url: j.links?.html?.href ?? webUrl(r, j.id) }
    : { number: j.pullRequestId, title: String(j.title ?? ""), branch: String(j.sourceRefName ?? "").replace(/^refs\/heads\//, ""), author: j.createdBy?.uniqueName ?? j.createdBy?.displayName ?? "", url: webUrl(r, j.pullRequestId) };
}

export function mapList(r: PrRepo, j: any): PrRow[] {
  const rows = r.kind === "bitbucket" ? j?.values : j?.value;
  return Array.isArray(rows) ? rows.map((x: any) => mapPr(r, x)) : [];
}

// Basic auth: Bitbucket wants username:app password, Azure DevOps wants an empty name with the personal access token.
export const basicAuth = (r: PrRepo["kind"], user: string, secret: string) => `Basic ${Buffer.from(`${r === "azure" ? "" : user}:${secret}`).toString("base64")}`;
