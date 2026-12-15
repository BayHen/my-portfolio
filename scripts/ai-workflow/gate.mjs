// Claude -> Codex quality gate. Core file: repository specifics live in project.json.
//   node scripts/ai-workflow/gate.mjs run --brief <file> [--mode qa|review] [--tier low|medium|high|xhigh] [--all] [--new-task]
//   node scripts/ai-workflow/gate.mjs hook        (Claude Code Stop hook, JSON on stdin)
// Exit: 0 pass, 1 changes required, 2 unauthorized edits, 3 Codex unavailable/failed (not verified),
//       4 usage, busy or recursive call, 5 retry limit or no progress.
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Windows searches the current directory first: resolve git from absolute PATH entries only.
const GIT =
  (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter((d) => path.isAbsolute(d))
    .map((d) => path.join(d, process.platform === "win32" ? "git.exe" : "git"))
    .find((f) => fs.existsSync(f)) ?? "/usr/bin/git";

const git = (cwd, ...args) => {
  const r = spawnSync(GIT, args, { cwd, encoding: "utf8", maxBuffer: 32e6 });
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${r.stderr}`);
  return r.stdout;
};

const commonDir = (cwd) => path.resolve(cwd, git(cwd, "rev-parse", "--git-common-dir").trim());

function open(cwd) {
  const root = path.resolve(git(cwd, "rev-parse", "--show-toplevel").trim());
  let file = path.join(root, "scripts/ai-workflow/project.json");
  // A worktree of a repository whose adapter is not committed yet uses the main checkout's.
  if (!fs.existsSync(file)) file = path.join(path.dirname(commonDir(root)), "scripts/ai-workflow/project.json");
  const config = JSON.parse(fs.readFileSync(file));
  const work = path.join(root, ".ai-workflow");
  return { root, config, work };
}

// One policy for credential files: never opened, listed or diffed.
const SECRET = /(^|\/)(\.env(\.(?!example$)[^/]*)?|[^/]*\.(env|key|pem|p12|pfx)|[^/]*(credential|secret)s?[^/]*\.(json|ya?ml|txt|toml)|id_(rsa|ed25519)|\.npmrc)$/i;

const HEAD = Symbol("HEAD"); // invisible to Object.keys, so never listed as a file

/** Changed and untracked files with content hashes. */
function snapshot(root) {
  const tokens = git(root, "status", "--porcelain=v1", "-z", "-uall").split("\0").filter(Boolean);
  const files = { [HEAD]: git(root, "rev-parse", "HEAD").trim() };
  const add = (file) => {
    if (file.startsWith(".ai-workflow/") || file.endsWith("/")) return; // "/" = nested worktree or repo
    const full = path.join(root, file);
    const stat = fs.lstatSync(full, { throwIfNoEntry: false });
    files[file] = stat?.isSymbolicLink()
      ? `link:${fs.readlinkSync(full)}`
      : !stat?.isFile()
        ? "absent"
        : SECRET.test(file)
          ? `secret:${stat.size}:${stat.mtimeMs}` // change detection without reading it
          : createHash("sha256").update(fs.readFileSync(full)).digest("hex");
  };
  for (let i = 0; i < tokens.length; i++) {
    const [index, tree] = tokens[i];
    const file = tokens[i].slice(3);
    add(file);
    if (index !== " " && index !== "?" && tree !== " ")
      files[file] += `|staged:${git(root, "ls-files", "-s", "--", file)}`;
    if (/[RC]/.test(index)) add(tokens[++i]); // -z puts the rename source in the next token
  }
  return files;
}

const matches = (patterns, file) => (patterns ?? []).some((p) => new RegExp(p).test(file));
const relevant = (config, files) =>
  Object.keys(files).filter((f) => !matches(config.ignore, f) && !SECRET.test(f)).sort();
const fingerprint = (config, files) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        files[HEAD],
        ...Object.keys(files)
          .filter((f) => f !== HEAD && !matches(config.ignore, f))
          .sort()
          .map((f) => [f, files[f]]),
      ]),
    )
    .digest("hex");

const readState = (work) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(work, "state.json")));
  } catch {
    return {};
  }
};
const writeState = (work, state) => {
  fs.mkdirSync(work, { recursive: true });
  if (fs.lstatSync(work).isSymbolicLink()) throw new Error(".ai-workflow must not be a link");
  const tmp = path.join(work, `state-${randomUUID()}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { flag: "wx" });
  fs.renameSync(tmp, path.join(work, "state.json"));
};

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
};
const lockOwner = (work) => {
  try {
    const pid = Number(fs.readFileSync(path.join(work, "lock"), "utf8"));
    return pid && alive(pid) ? pid : null;
  } catch {
    return null;
  }
};
function lock(work) {
  const file = path.join(work, "lock");
  if (fs.lstatSync(work, { throwIfNoEntry: false })?.isSymbolicLink()) return false;
  fs.mkdirSync(work, { recursive: true });
  if (!lockOwner(work)) fs.rmSync(file, { force: true }); // stale lock from a crashed run
  try {
    fs.writeFileSync(file, String(process.pid), { flag: "wx" });
  } catch {
    return false;
  }
  process.on("exit", () => {
    if (lockOwner(work) === process.pid) fs.rmSync(file, { force: true });
  });
  return true;
}

function findCodex() {
  if (process.env.CODEX_BIN) return fs.existsSync(process.env.CODEX_BIN) ? process.env.CODEX_BIN : null;
  const exe = process.platform === "win32" ? "codex.exe" : "codex";
  const home = os.homedir();
  const extensions = path.join(home, ".vscode/extensions");
  const list = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).map((d) => path.join(dir, d)) : []);
  const candidates = [
    ...(process.env.PATH ?? "").split(path.delimiter).map((d) => path.join(d, exe)),
    ...list(extensions)
      .filter((d) => path.basename(d).startsWith("openai.chatgpt-"))
      .sort()
      .reverse()
      .flatMap((d) => list(path.join(d, "bin")).map((b) => path.join(b, exe))),
    ...list(path.join(home, "AppData/Local/OpenAI/Codex/bin")).map((d) => path.join(d, exe)),
  ];
  return candidates.find((c) => fs.existsSync(c)) ?? null;
}

/** Route by risk of the changed paths; drop model/effort the installed Codex does not list. */
function route(config, files, forced) {
  const routing = config.routing;
  const tier =
    forced ??
    (files.some((f) => matches(routing.highRisk, f))
      ? "high"
      : files.every((f) => matches(routing.lowRisk, f))
        ? "low"
        : "medium");
  let { model, effort } = routing.tiers[tier] ?? {};
  let note = "";
  try {
    const home = process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex");
    const { models } = JSON.parse(fs.readFileSync(path.join(home, "models_cache.json")));
    const found = models.find((m) => m.slug === model);
    if (model && !found) [note, model] = [`model ${model} not installed, using Codex default`, undefined];
    if (found && !found.supported_reasoning_levels.some((l) => l.effort === effort)) effort = undefined;
  } catch {
    note = "model list unavailable, support not verified";
  }
  return { tier, model, effort, note };
}

function killTree(child) {
  try {
    const taskkill = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
    if (process.platform === "win32")
      spawnSync(taskkill, ["/pid", String(child.pid), "/T", "/F"], { timeout: 10000 });
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    // already gone
  }
  child.kill("SIGKILL"); // fallback when the tree kill is denied
}

/** Run with output to a file (no pipes a grandchild could hold open) and a hard deadline. */
function execute(command, args, { logFile, timeoutMs, input = "", ...options }) {
  const log = fs.openSync(logFile, "w");
  const child = spawn(command, args, {
    ...options,
    stdio: ["pipe", log, log],
    detached: process.platform !== "win32",
  });
  child.stdin.on("error", () => {});
  child.stdin.end(input);
  return new Promise((resolve) => {
    let timedOut = false;
    let grace;
    const done = (code) => {
      clearTimeout(timer);
      clearTimeout(grace);
      resolve({ code, timedOut });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
      grace = setTimeout(done, 10000, -1);
    }, timeoutMs);
    child.on("error", () => done(-1));
    child.on("close", done);
  }).finally(() => fs.closeSync(log));
}

const tail = (text, lines = 40) => text.trim().split("\n").slice(-lines).join("\n");

// Checks execute candidate code (including Codex's tests): do not hand them credentials.
const safeEnv = (keep) =>
  Object.fromEntries(
    Object.entries(process.env).filter(([k]) => keep?.test(k) || !/TOKEN|SECRET|PASSWORD|API_?KEY|PRIVATE_?KEY|SERVICE_?ACCOUNT|CREDENTIAL|DATABASE_URL/i.test(k)),
  );

// Frameworks load .env.local themselves but never override a variable that is already set:
// blank every documented name so checks cannot pick up the owner's real values.
function blankedEnv(root, config) {
  const names = (config.blankEnvFrom ?? []).flatMap((file) =>
    [...fs.readFileSync(path.join(root, file), "utf8").matchAll(/^([A-Za-z_]\w*)=/gm)].map((m) => m[1]),
  );
  return Object.fromEntries(names.map((name) => [name, ""]));
}

async function runChecks(root, work, config, files, all) {
  const results = [];
  const logFile = path.join(work, "check.log");
  for (const check of config.checks) {
    if (!all && !files.some((f) => matches([check.when], f))) continue;
    const { code, timedOut } = await execute(check.run, [], {
      cwd: path.join(root, check.cwd ?? "."),
      shell: true,
      logFile,
      timeoutMs: (config.checkTimeoutMinutes ?? 10) * 60000,
      env: { ...safeEnv(), ...blankedEnv(root, config), ...check.env, AI_WORKFLOW_ACTIVE: "1" },
    });
    const ok = code === 0 && !timedOut;
    results.push({ name: check.name, ok });
    console.log(`${ok ? "PASS" : "FAIL"}  ${check.name}: ${check.run}${timedOut ? " (timed out)" : ""}`);
    if (!ok) console.log(tail(fs.readFileSync(logFile, "utf8")));
  }
  return results;
}

const contract = (mode, config) => `
---
## Gate contract (fixed by scripts/ai-workflow/gate.mjs)
You are Codex, the independent reviewer and test engineer for this repository. Claude Code wrote the change and owns every production fix. The owner authorized this non-interactive invocation.
${
  mode === "review"
    ? "Mode: review (read-only). Do not create, modify or delete any file."
    : `Mode: qa. You may create or modify ONLY files matching: ${config.testPaths.join(" , ")}. Every other file is off limits; report the defect instead.`
}
- Follow AGENTS.md. Work as a single agent. Review the actual diff and callers, not the summary. Cover correctness, security, accessibility, performance and regressions.
- Never weaken, skip or delete assertions to obtain a pass.
- Run targeted tests for the changed code. Disable caches (pytest -p no:cacheprovider, ruff --no-cache). Do NOT run builds or browser end-to-end tests: the gate runs them after you with its own evidence.
- No git write commands, no deployment, no network mutations, no reading .env or credential files.
- APPROVED requires no open P0/P1/P2 finding. Report only commands you actually executed.
Project rules:
${config.rules.map((r) => `- ${r}`).join("\n")}
Answer in concise English exactly in this structure:
QA: PASS | FAIL | NOT VERIFIED
REVIEW: APPROVED | CHANGES REQUIRED | NOT VERIFIED
Tests added/modified: <paths or none>
Commands executed: <command> -> PASS/FAIL (key output)
Findings: [P0|P1|P2|P3] <path>:<line> - <issue>; impact; correction (or none)
Skipped/blocked validation: <items or none>
`;

/** The single verdict for a key; conflicting lines count as none. */
function verdict(text, key) {
  const found = new Set([...text.matchAll(new RegExp(`^\\W*${key}:\\W*(.+?)\\W*$`, "gm"))].map((m) => m[1]));
  return found.size === 1 ? [...found][0] : undefined;
}

function patch(root, files) {
  if (!files.length) return "";
  const text = git(root, "--literal-pathspecs", "diff", "HEAD", "--no-ext-diff", "--no-textconv", "--", ...files);
  return text.length > 60000 ? `${text.slice(0, 60000)}\n[truncated: run git diff for the rest]` : text;
}

// The brief is sent to Codex and the gate command is pre-approved: accept scratch files only.
function isBrief(file, work) {
  if (!file || !fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return false;
  const real = fs.realpathSync.native(file);
  const inside = (dir) => fs.existsSync(dir) && real.startsWith(fs.realpathSync.native(dir) + path.sep);
  return (inside(work) || inside(os.tmpdir())) && !SECRET.test(real.replaceAll("\\", "/"));
}

async function run(argv) {
  if (process.env.AI_WORKFLOW_ACTIVE) return fail(4, "Refused: recursive gate invocation.");
  const flag = (name) => argv.includes(name);
  const value = (name) => (flag(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const briefFile = value("--brief");
  const mode = value("--mode") ?? "qa";
  const usage = "Usage: gate.mjs run --brief <file in .ai-workflow or temp> [--mode qa|review] [--tier ...] [--all] [--new-task]";
  if (!["qa", "review"].includes(mode)) return fail(4, usage);
  const forced = value("--tier");
  const { root, config, work } = open(process.cwd());
  if (!isBrief(briefFile, work)) return fail(4, usage);
  if (forced && !config.routing.tiers[forced]) return fail(4, `Unknown tier: ${forced}`);
  if (!lock(work)) return fail(4, `Refused: a gate run is active (pid ${lockOwner(work)}) or .ai-workflow is a link.`);

  const before = snapshot(root);
  const files = relevant(config, before);
  if (!files.length) return fail(0, "Nothing to review: no relevant changes.");

  const state = readState(work);
  if (flag("--new-task") || state.passed)
    Object.assign(state, { rounds: 0, failures: 0, last: undefined, passed: false });
  const print = fingerprint(config, before);
  if (state.last === print) return fail(5, "STOP: no changes since the last failed run (no progress).");
  if ((state.rounds ?? 0) >= config.maxRounds)
    return fail(5, `STOP: retry limit (${config.maxRounds} rounds) reached. Report CHANGES REQUIRED.`);
  if ((state.failures ?? 0) >= config.maxRounds)
    return fail(5, `STOP: Codex failed ${state.failures} times. Report NOT VERIFIED.`);

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = (suffix) => path.join(work, `${stamp}-${suffix}`);
  const prompt = `${fs.readFileSync(briefFile, "utf8")}

## Changed files (working tree vs HEAD ${git(root, "rev-parse", "--short", "HEAD").trim()})
${files.map((f) => `- ${f}${before[f] === "absent" ? " (deleted)" : ""}`).join("\n")}

## Tracked diff (untracked files are listed above; read them yourself)
${patch(root, files)}
${contract(mode, config)}`;
  fs.writeFileSync(file("prompt.md"), prompt);

  const notVerified = (reason) => {
    writeState(work, { ...state, passed: false, approved: undefined, failures: (state.failures ?? 0) + 1 });
    console.log("QA: NOT VERIFIED\nREVIEW: NOT VERIFIED");
    return fail(3, `${reason} This is never an approval.\nMANUAL HANDOFF: give ${file("prompt.md")} to Codex.`);
  };
  const bin = findCodex();
  if (!bin) return notVerified("Codex CLI not found (set CODEX_BIN).");
  const { tier, model, effort, note } = route(config, files, forced);
  const args = ["exec", "--ignore-user-config", "--ephemeral", "--color", "never"];
  args.push("-s", mode === "review" ? "read-only" : "workspace-write", "-C", root, "-o", file("result.md"));
  if (process.platform === "win32") args.push("-c", "windows.sandbox=elevated");
  if (model) args.push("-m", model);
  if (effort) args.push("-c", `model_reasoning_effort=${effort}`);
  args.push("-");
  console.log(`Codex ${mode} run: tier=${tier} requested model=${model ?? "default"} effort=${effort ?? "default"} ${note}`);

  const script = /\.[cm]?js$/.test(bin); // test double
  const { code, timedOut } = await execute(script ? process.execPath : bin, script ? [bin, ...args] : args, {
    cwd: root,
    // Codex keeps only its own authentication; FAKE_ drives the test double.
    env: { ...safeEnv(script ? /^(OPENAI|CODEX|FAKE)_/ : /^(OPENAI|CODEX)_/), AI_WORKFLOW_ACTIVE: "1" },
    input: prompt,
    logFile: file("codex.log"),
    timeoutMs: config.codexTimeoutMinutes * 60000,
  });
  const log = fs.readFileSync(file("codex.log"), "utf8");
  console.log(`CLI reported: ${log.match(/^model: .+$/m)?.[0] ?? "model not reported"}, ${log.match(/^reasoning effort: .+$/m)?.[0] ?? "effort not reported"}`);
  console.log(`Log: ${file("codex.log")}`);

  // shortcut: the audit sees only git-visible files; use an isolated worktree if Codex must be distrusted.
  const after = snapshot(root);
  const touched = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((f) => before[f] !== after[f]);
  const violations = touched.filter((f) => mode === "review" || !matches(config.testPaths, f));
  console.log(`Files changed during the Codex run: ${touched.join(", ") || "none"}`);
  if (violations.length) {
    // Checks are skipped on purpose: unreviewed edits must not be executed. Nothing is reverted.
    writeState(work, { ...state, passed: false, approved: undefined });
    return fail(2, `UNAUTHORIZED CHANGES: ${violations.join(", ")}. Inspect and restore only Codex's edits.`);
  }

  if (before[HEAD] !== after[HEAD]) return notVerified("HEAD changed during the review.");

  if (timedOut || code !== 0 || !fs.existsSync(file("result.md"))) {
    console.log(tail(log, 15));
    return notVerified(`Codex ${timedOut ? "timed out" : `failed (exit ${code})`}.`);
  }
  const result = fs.readFileSync(file("result.md"), "utf8");
  console.log(`\n${result.trim()}\n`);
  const qa = verdict(result, "QA");
  const review = verdict(result, "REVIEW");
  if (!qa || !review) return notVerified("Verdict lines missing or conflicting.");
  // Codex could not verify (without rejecting anything): retryable on the same tree.
  if (qa !== "FAIL" && review !== "CHANGES REQUIRED" && [qa, review].includes("NOT VERIFIED"))
    return notVerified("Codex reported NOT VERIFIED.");

  const blocking = /^\s*(Findings:)?\s*[-*]?\s*\[P[0-2]\]/m.test(result);
  let passed = qa === "PASS" && review === "APPROVED" && !blocking;
  const reviewed = fingerprint(config, after);
  if (passed) {
    console.log("== Quality gate");
    // Selected from the audited tree, so tests Codex added are executed too.
    const results = await runChecks(root, work, config, relevant(config, after), flag("--all"));
    passed = results.every((c) => c.ok);
  }
  const final = fingerprint(config, snapshot(root));
  if (passed && final !== reviewed) {
    console.log("FAIL  files changed while the checks ran; the reviewed tree is not the current one.");
    passed = false;
  }
  writeState(work, {
    rounds: (state.rounds ?? 0) + 1,
    failures: 0,
    passed,
    approved: passed ? final : undefined,
    last: passed ? undefined : final,
    result: file("result.md"),
  });
  return fail(passed ? 0 : 1, `GATE: ${passed ? "PASS" : "FAIL"} (round ${(state.rounds ?? 0) + 1}/${config.maxRounds})`);
}

/** Block Claude from finishing once per unapproved working-tree state. */
function hook() {
  if (process.env.AI_WORKFLOW_ACTIVE) return;
  const input = JSON.parse(fs.readFileSync(0, "utf8") || "{}");
  const project = process.env.CLAUDE_PROJECT_DIR ?? input.cwd ?? process.cwd();
  // CLAUDE_PROJECT_DIR stays put when Claude enters a worktree: check that worktree too.
  // Any other directory in the event is ignored.
  const targets = [open(project)];
  try {
    if (input.cwd && commonDir(input.cwd) === commonDir(project)) {
      const current = open(input.cwd);
      if (current.root !== targets[0].root) targets.unshift(current);
    }
  } catch {
    // not a git directory
  }
  const outputs = targets.map((target) => check(target, input)).filter(Boolean);
  // One response must name every pending checkout: all of them are now marked as asked.
  const blocking = outputs.filter((o) => o.decision);
  const output = blocking.length
    ? { decision: "block", reason: blocking.map((o) => o.reason).join("\n") }
    : outputs[0];
  if (output) console.log(JSON.stringify(output));
}

/** Hook answer for one checkout, or undefined when nothing needs saying. */
function check({ root, config, work }, input) {
  const files = snapshot(root);
  if (!relevant(config, files).length) return;
  const state = readState(work);
  const print = fingerprint(config, files);
  if (print === state.approved) return;
  const running = !!lockOwner(work);
  // A separate key: after a running gate finishes and fails, Claude is still asked to act on it.
  const asked = `${running ? "running:" : ""}${input.session_id}:${print}`;
  const exhausted = !running && !state.passed && state.rounds >= config.maxRounds;
  if (input.stop_hook_active || state.prompted === asked || exhausted)
    return { systemMessage: `Quality gate has NOT passed for the current changes in ${root}.` };
  writeState(work, { ...state, prompted: asked });
  if (running)
    return {
      decision: "block",
      reason:
        `The quality gate for ${root} is still running, so these changes are not approved yet. ` +
        "Do not report completion: wait for its notification, then report its real result.",
    };
  return {
    decision: "block",
    reason:
      `Uncommitted changes in ${root} have not passed the Codex quality gate. Use the codex-qa skill there now ` +
      `(run inside that directory: node "${fileURLToPath(import.meta.url)}" run --brief <file>). ` +
      "If you changed nothing for this request, or the user declined the gate, say so and stop.",
  };
}

function fail(code, message) {
  console.log(message);
  process.exitCode = code;
}

const [command, ...rest] = process.argv.slice(2);
if (command === "run") await run(rest);
else if (command === "hook") {
  try {
    hook();
  } catch (e) {
    console.log(JSON.stringify({ systemMessage: `Quality gate hook error: ${e.message}` }));
  }
} else fail(4, "Usage: gate.mjs <run|hook>");
