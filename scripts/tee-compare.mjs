// Runs commands unwrapped and through teeCommand in the real shells and compares stdout, stderr, exit code.
// Usage: node scripts/tee-compare.mjs <bash.exe> <pwsh.exe>
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { teeCommand } from "../electron/pure/termRuns.ts";

const [bash, pwsh] = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), "tee-"));

function run(shell, command, stdin = "") {
  const exe = shell === "Bash" ? bash : pwsh;
  const args = shell === "Bash" ? ["-c", command] : ["-NoProfile", "-NonInteractive", "-Command", command];
  return new Promise((res) => {
    const c = spawn(exe, args, { stdio: ["pipe", "pipe", "pipe"] });
    const out = [], err = [], samples = [];
    c.stdout.on("data", (d) => out.push(d));
    c.stderr.on("data", (d) => err.push(d));
    c.stdin.end(stdin);
    c.on("close", (code) => res({ code, out: Buffer.concat(out), err: Buffer.concat(err), samples }));
    c.samples = samples;
    run.last = c;
  });
}

const cases = [
  ["Bash", "exit3", "echo hi; echo err >&2; exit 3"],
  ["Bash", "no-newline", "printf 'a\\nlast'"],
  ["Bash", "loop5", "for i in 1 2 3 4 5; do echo line$i; sleep 1; done", true],
  ["Bash", "cat-stdin", "cat"],
  ["PowerShell", "native-stderr", "cmd /c 'echo out& echo err 1>&2& exit 2'; \"LEC=$LASTEXITCODE\"; exit $LASTEXITCODE"],
  ["PowerShell", "cmdlet-error", "Get-Item C:\\nope-nope; \"ok=$?\""],
  ["PowerShell", "cmdlet-error-exit", "Get-Item C:\\nope-nope; exit 7"],
  ["PowerShell", "multiline-error", "'x'\nGet-Item C:\\nope-nope\n\"ok=$?\""],
  ["PowerShell", "throw", "'a'; throw 'boom'"],
  ["PowerShell", "write-error-warn", "Write-Warning 'w'; Write-Error 'e'; Write-Host 'h'; 'o'"],
  ["PowerShell", "trailing-comment", "'a' # note"],
  ["PowerShell", "no-newline", "[Console]::Out.Write('a'); [Console]::Out.Write('last')"],
  ["PowerShell", "loop5", "1..5 | % { \"line$_\"; Start-Sleep 1 }", true],
  ["PowerShell", "stdin", "[Console]::In.ReadToEnd().Length"],
  ["PowerShell", "native-stdout-lec", "cmd /c 'echo x& exit 2'; $LASTEXITCODE"],
];

let bad = 0;
const rows = [];
for (const [shell, name, cmd, grow] of cases) {
  const log = join(dir, `${shell}-${name}.log`);
  const wrapped = teeCommand(shell, cmd, log);
  const a = await run(shell, cmd);
  if (wrapped === null) { rows.push([shell, name, "skipped (unwrapped)"]); continue; }
  const p = new Promise((r) => r());
  const t0 = Date.now();
  const sizes = [];
  const timer = grow ? setInterval(() => sizes.push(existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0), 1000) : null;
  const b = await run(shell, wrapped);
  if (timer) clearInterval(timer);
  await p;
  const logTxt = existsSync(log) ? readFileSync(log, "utf8") : "";
  const same = a.code === b.code && a.out.equals(b.out) && a.err.equals(b.err);
  if (!same) bad++;
  rows.push([shell, name, same ? "IDENTICAL" : "DIFF", `exit ${a.code}/${b.code}`, `out ${a.out.length}/${b.out.length}B`, `err ${a.err.length}/${b.err.length}B`, `log ${logTxt.length}B`, grow ? `growth ${sizes.join(",")}` : ""]);
  if (!same) console.log("DIFF", shell, name, JSON.stringify({ a: [a.out.toString(), a.err.toString()], b: [b.out.toString(), b.err.toString()] }));
}
for (const r of rows) console.log(r.join(" | "));
console.log(bad ? `${bad} DIFFERENCES` : "all identical");
process.exit(bad ? 1 : 0);
