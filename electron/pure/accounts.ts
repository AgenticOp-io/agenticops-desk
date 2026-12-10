// Named Claude Code accounts: "" is the default (~/.claude); others live in their own config dir.
export const validAccountName = (n: unknown): n is string => typeof n === "string" && /^[A-Za-z0-9][\w-]{0,31}$/.test(n);

// Email and org from `claude auth status` JSON or the oauthAccount block of the config file. Never returns tokens.
export function accountInfo(raw: string): { email: string; org: string } {
  let j: any = null;
  try {
    j = JSON.parse(raw);
  } catch {
    /* not JSON */
  }
  const a = j?.oauthAccount ?? j ?? {};
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  return { email: s(a.email) || s(a.emailAddress), org: s(a.orgName) || s(a.organizationName) };
}
