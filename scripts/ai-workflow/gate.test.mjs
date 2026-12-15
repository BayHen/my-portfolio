// node --test scripts/ai-workflow/gate.test.mjs  (temporary repositories and a fake Codex)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const env = { ...process.env };
delete env.AI_WORKFLOW_ACTIVE; // the gate runs these tests as one of its own checks
delete env.CLAUDE_PROJECT_DIR; // the hook must resolve the temporary repository

function repo(overrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gate-"));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  const config = {
    rules: [],
    maxRounds: 2,
    codexTimeoutMinutes: 1,
    ignore: ["^docs/"],
    testPaths: ["^tests/"],
    routing: { tiers: { low: {}, medium: {}, high: {} }, highRisk: ["auth"], lowRisk: ["\\.md$"] },
    checks: [{ name: "check", when: "^src/", run: 'node -e "process.exit(require(\'fs\').existsSync(\'broken\')?1:0)"' }],
    ...overrides,
  };
  write("scripts/ai-workflow/project.json", JSON.stringify(config));
  write(".gitignore", ".ai-workflow/\nfake.mjs\nbrief.md\nbroken\nfake-timeout-watchdog\n");
  write("brief.md", "task");
  write("src/tracked.js", "const value = 'before';\n");
  // Fake Codex: behaviour comes from environment variables.
  write(
    "fake.mjs",
    `import fs from "node:fs";
const out = process.argv[process.argv.indexOf("-o") + 1];
if (process.env.FAKE_EXPECT_PROMPT) {
  const prompt = fs.readFileSync(0, "utf8").split(/\\r?\\n/);
  for (const line of JSON.parse(process.env.FAKE_EXPECT_PROMPT)) {
    if (!prompt.includes(line)) throw new Error("Missing prompt line: " + line);
  }
}
if (process.env.FAKE_CHECK_REVIEW_ENV && (process.env.FIREBASE_SERVICE_ACCOUNT || process.env.FIREBASE_PRIVATE_KEY)) {
  throw new Error("Firebase credentials reached the reviewer environment");
}
if (process.env.FAKE_EDIT) { fs.mkdirSync("tests", { recursive: true }); fs.writeFileSync(process.env.FAKE_EDIT, "x"); }
if (process.env.FAKE_HANG) {
  setTimeout(() => fs.writeFileSync("fake-timeout-watchdog", "gate did not terminate Codex"), 5000);
}
else if (process.env.FAKE_CRASH) process.exit(1);
else fs.writeFileSync(out, process.env.FAKE_RESULT ?? ("QA: PASS\\nREVIEW: " + (process.env.FAKE_REVIEW ?? "APPROVED") + "\\n"));
`,
  );
  for (const args of [["init", "-q"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base"]])
    assert.equal(spawnSync("git", args, { cwd: root }).status, 0);
  write("src/a.js", "1");
  const gate = (args, extra = {}, input) =>
    spawnSync(process.execPath, [path.join(here, "gate.mjs"), ...args], {
      cwd: root,
      encoding: "utf8",
      input,
      env: { ...env, CODEX_BIN: path.join(root, "fake.mjs"), ...extra },
    });
  return { root, write, gate, run: (extra, ...more) => gate(["run", "--brief", "brief.md", ...more], extra) };
}

test("passes, and the hook then allows Claude to stop", () => {
  const r = repo();
  assert.match(r.gate(["hook"], {}, "{}").stdout, /"decision":"block"/);
  assert.match(r.gate(["hook"], {}, "{}").stdout, /NOT passed/); // blocks only once per state
  const out = r.run();
  assert.equal(out.status, 0, out.stdout);
  assert.equal(r.gate(["hook"], {}, "{}").stdout, "");
  r.write("src/a.js", "2");
  assert.match(r.gate(["hook"], {}, "{}").stdout, /"decision":"block"/);
});

test("does not block again when Claude is already continuing from a Stop hook", () => {
  const r = repo();
  assert.match(r.gate(["hook"], {}, '{"stop_hook_active":false}').stdout, /"decision":"block"/);
  r.write("src/a.js", "changed during the continuation");
  assert.doesNotMatch(r.gate(["hook"], {}, '{"stop_hook_active":true}').stdout, /"decision":"block"/);
});

test("the Stop hook asks Claude to wait for an active gate on unapproved changes", () => {
  const r = repo();
  r.write(".ai-workflow/lock", String(process.pid));
  const out = r.gate(["hook"], {}, '{"session_id":"active-gate","stop_hook_active":false}');

  assert.match(out.stdout, /"decision":"block"/);
  assert.match(JSON.parse(out.stdout).reason, /wait/i);
});

test("requires fresh approval when staged content changes under an unchanged working file", () => {
  const r = repo();
  const stage = () => {
    const result = spawnSync("git", ["add", "--", "src/tracked.js"], { cwd: r.root, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  };

  r.write("src/tracked.js", "const value = 'first staged version';\n");
  stage();
  r.write("src/tracked.js", "const value = 'working version';\n");
  assert.equal(r.run().status, 0);

  r.write("src/tracked.js", "const value = 'second staged version';\n");
  stage();
  r.write("src/tracked.js", "const value = 'working version';\n");
  const out = r.gate(["hook"], {}, '{"session_id":"stage-change"}');
  assert.match(out.stdout, /"decision":"block"/);
});

test("requires fresh approval when the same local changes are carried to a different HEAD", () => {
  const r = repo();
  assert.equal(r.run().status, 0);

  r.write("src/tracked.js", "const value = 'new base';\n");
  const commit = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "new base"], {
    cwd: r.root,
    encoding: "utf8",
  });
  assert.equal(commit.status, 0, commit.stderr);

  const out = r.gate(["hook"], {}, '{"session_id":"new-base"}');
  assert.match(out.stdout, /"decision":"block"/);
});

test("checks the Claude project when the Stop event comes from another directory", () => {
  const r = repo();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "gate-other-cwd-"));
  const out = r.gate(["hook"], { CLAUDE_PROJECT_DIR: r.root }, JSON.stringify({ cwd: outside }));
  assert.match(out.stdout, /"decision":"block"/);
});

test("passes the task, changed paths and actual patch to Codex", () => {
  const r = repo();
  r.write("src/tracked.js", "const value = 'after';\n");
  const expected = ["task", "- src/a.js", "-const value = 'before';", "+const value = 'after';"];
  const out = r.run({ FAKE_EXPECT_PROMPT: JSON.stringify(expected) });
  assert.equal(out.status, 0, out.stdout);
});

test("rejects findings, detects no progress, then stops at the retry limit", () => {
  const r = repo();
  const bad = { FAKE_REVIEW: "CHANGES REQUIRED" };
  assert.equal(r.run(bad).status, 1);
  assert.equal(r.run(bad).status, 5); // unchanged tree
  r.write("src/a.js", "2");
  assert.equal(r.run(bad).status, 1);
  r.write("src/a.js", "3");
  assert.equal(r.run().status, 5);
  assert.equal(r.run({}, "--new-task").status, 0);
});

test("a failing check rejects an approved review, a fix is accepted", () => {
  const r = repo();
  r.write("broken", "");
  assert.equal(r.run().status, 1);
  fs.rmSync(path.join(r.root, "broken"));
  r.write("src/a.js", "fixed");
  assert.equal(r.run().status, 0);
});

test("invalidates earlier approval when a full check fails on the same tree", () => {
  const r = repo({
    checks: [{ name: "extra check", when: "^other/", run: 'node -e "process.exit(1)"' }],
  });
  assert.equal(r.run().status, 0);
  const out = r.run({}, "--all");
  assert.equal(out.status, 1, out.stdout);
  assert.match(out.stdout, /FAIL\s+extra check/);
  assert.match(r.gate(["hook"], {}, '{"session_id":"full-check"}').stdout, /"decision":"block"/);
});

test("runs checks selected by tests that Codex adds", () => {
  const r = repo({ checks: [{ name: "test check", when: "^tests/", run: 'node -e "process.exit(1)"' }] });
  const out = r.run({ FAKE_EDIT: "tests/new.test.js" });
  assert.equal(out.status, 1, out.stdout);
  assert.match(out.stdout, /FAIL\s+test check/);
});

test("keeps Firebase service account credentials out of project checks", () => {
  const r = repo({
    checks: [{
      name: "isolated environment",
      when: "^src/",
      run: 'node -e "process.exit(process.env.FIREBASE_SERVICE_ACCOUNT === undefined ? 0 : 1)"',
    }],
  });

  const out = r.run({ FIREBASE_SERVICE_ACCOUNT: "synthetic-service-account" });

  assert.equal(out.status, 0, out.stdout);
  assert.match(out.stdout, /PASS\s+isolated environment/);
});

test("keeps Firebase credentials out of the Codex reviewer environment", () => {
  const out = repo().run({
    FAKE_CHECK_REVIEW_ENV: "1",
    FIREBASE_SERVICE_ACCOUNT: "synthetic-service-account",
    FIREBASE_PRIVATE_KEY: "synthetic-private-key",
  });

  assert.equal(out.status, 0, out.stdout);
});

test("withholds approval when the worktree changes during a project check", () => {
  const r = repo({
    checks: [{
      name: "rewrites a changed file",
      when: "^src/",
      run: 'node -e "require(\'fs\').writeFileSync(\'src/a.js\', \'updated\')"',
    }],
  });
  const out = r.run();
  assert.notEqual(out.status, 0, out.stdout);
  assert.equal(fs.readFileSync(path.join(r.root, "src/a.js"), "utf8"), "updated");
});

test("audits Codex edits", () => {
  assert.equal(repo().run({ FAKE_EDIT: "tests/new.test.js" }).status, 0);
  const out = repo().run({ FAKE_EDIT: "src/a.js" });
  assert.equal(out.status, 2, out.stdout);
  assert.equal(repo().run({ FAKE_EDIT: "tests/x" }, "--mode", "review").status, 2);
});

test("does not approve a final response with conflicting verdicts", () => {
  const r = repo();
  const out = r.run({ FAKE_RESULT: "QA: PASS\nREVIEW: CHANGES REQUIRED\nREVIEW: APPROVED\n" });
  assert.notEqual(out.status, 0, out.stdout);
});

test("rejects a blocking finding on the contract's Findings line", () => {
  const r = repo();
  const result = [
    "QA: PASS",
    "REVIEW: APPROVED",
    "Tests added/modified: none",
    "Commands executed: node --test -> PASS",
    "Findings: [P2] src/a.js:1 - A required behavior is missing",
    "Skipped/blocked validation: none",
  ].join("\n");
  const out = r.run({ FAKE_RESULT: result });
  assert.notEqual(out.status, 0, out.stdout);
});

test("failure, timeout and missing Codex are never approvals", () => {
  assert.equal(repo().run({ FAKE_CRASH: "1" }).status, 3);
  const hung = repo({ codexTimeoutMinutes: 0.02 });
  const timeout = hung.run({ FAKE_HANG: "1" });
  assert.equal(timeout.status, 3, timeout.stdout);
  const missing = repo().run({ CODEX_BIN: path.join(os.tmpdir(), "no-such-codex") });
  assert.equal(missing.status, 3);
  assert.match(missing.stdout, /MANUAL HANDOFF/);
  assert.equal(fs.existsSync(path.join(hung.root, "fake-timeout-watchdog")), false, timeout.stdout);
});

test("offers a manual handoff when the Codex process fails", () => {
  const out = repo().run({ FAKE_CRASH: "1" });
  assert.equal(out.status, 3, out.stdout);
  assert.match(out.stdout, /MANUAL HANDOFF/);
});

test("allows an unchanged tree to be verified after Codex reports NOT VERIFIED", () => {
  const r = repo();
  const unverified = r.run({
    FAKE_RESULT: "QA: NOT VERIFIED\nREVIEW: NOT VERIFIED\n",
  });
  const retry = r.run();

  assert.deepEqual(
    [unverified.status, retry.status],
    [3, 0],
    `${unverified.stdout}\n${retry.stdout}`,
  );
});

test("counts missing Codex attempts toward the retry limit", () => {
  const r = repo({ maxRounds: 1 });
  const missing = { CODEX_BIN: path.join(r.root, "no-such-codex") };
  const first = r.run(missing);
  assert.equal(first.status, 3, first.stdout);
  assert.match(first.stdout, /MANUAL HANDOFF/);
  const second = r.run(missing);
  assert.equal(second.status, 5, second.stdout);
});

test("refuses recursion and concurrent runs, recovers a stale lock", () => {
  const r = repo();
  assert.equal(r.run({ AI_WORKFLOW_ACTIVE: "1" }).status, 4);
  r.write(".ai-workflow/lock", String(process.pid));
  assert.equal(r.run().status, 4);
  r.write(".ai-workflow/lock", "999999999");
  assert.equal(r.run().status, 0);
});

test("refuses a linked workflow directory before creating gate artifacts", () => {
  const r = repo();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "gate-artifacts-"));
  fs.symlinkSync(outside, path.join(r.root, ".ai-workflow"), process.platform === "win32" ? "junction" : "dir");

  const out = r.run();
  assert.notEqual(out.status, 0, out.stdout);
  assert.deepEqual(fs.readdirSync(outside), []);
});

test("init is non-destructive and repeatable", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "init-"));
  fs.mkdirSync(path.join(root, ".git"));
  fs.writeFileSync(path.join(root, "AGENTS.md"), "mine");
  fs.writeFileSync(path.join(root, "package.json"), '{"scripts":{"lint":"x"}}');
  const init = () => spawnSync(process.execPath, [path.join(here, "init.mjs"), root], { encoding: "utf8" });
  assert.equal(init().status, 0);
  const config = fs.readFileSync(path.join(root, "scripts/ai-workflow/project.json"), "utf8");
  const second = init();
  assert.equal(second.status, 0);
  assert.doesNotMatch(second.stdout, /created|updated/);
  assert.equal(fs.readFileSync(path.join(root, "AGENTS.md"), "utf8"), "mine");
  assert.equal(JSON.parse(config).checks[0].run, "npm run lint");
  assert.equal(fs.readFileSync(path.join(root, ".gitignore"), "utf8"), ".ai-workflow/\n");
});

test("init reports incomplete adoption when settings refer to the gate without a Stop hook", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "init-"));
  fs.mkdirSync(path.join(root, ".git"));
  fs.mkdirSync(path.join(root, ".claude"));
  const settingsPath = path.join(root, ".claude", "settings.json");
  const settings = JSON.stringify({ permissions: { allow: ["Bash(node scripts/ai-workflow/gate.mjs run *)"] } });
  fs.writeFileSync(settingsPath, settings);

  const out = spawnSync(process.execPath, [path.join(here, "init.mjs"), root], { encoding: "utf8" });
  assert.equal(fs.readFileSync(settingsPath, "utf8"), settings);
  assert.notEqual(out.status, 0, out.stdout);
  assert.match(out.stdout, /INCOMPLETE/);
});

test("init reports incomplete adoption when a Stop hook does not invoke gate hook mode", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "init-"));
  fs.mkdirSync(path.join(root, ".git"));
  fs.mkdirSync(path.join(root, ".claude"));
  const settingsPath = path.join(root, ".claude", "settings.json");
  const settings = JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "node scripts/ai-workflow/gate.mjs" }] }] } });
  fs.writeFileSync(settingsPath, settings);

  const out = spawnSync(process.execPath, [path.join(here, "init.mjs"), root], { encoding: "utf8" });
  assert.equal(fs.readFileSync(settingsPath, "utf8"), settings);
  assert.notEqual(out.status, 0, out.stdout);
  assert.match(out.stdout, /INCOMPLETE/);
});

test("refuses a brief that is a secret file or lives outside scratch locations", () => {
  const r = repo();
  r.write(".env", "X=1");
  assert.equal(r.gate(["run", "--brief", ".env"]).status, 4);
  assert.equal(r.gate(["run", "--brief", path.join(here, "gate.mjs")]).status, 4);
});

test("does not approve when HEAD moves during the review", () => {
  const r = repo();
  r.write("fake.mjs", `import { spawnSync } from "node:child_process";
import fs from "node:fs";
spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "--allow-empty", "-qm", "moved"]);
fs.writeFileSync(process.argv[process.argv.indexOf("-o") + 1], "QA: PASS\\nREVIEW: APPROVED\\n");
`);
  const out = r.run();
  assert.equal(out.status, 3, out.stdout);
});

test("the hook checks the worktree Claude moved into, and nothing outside the repository", () => {
  const r = repo();
  fs.rmSync(path.join(r.root, "src/a.js"));
  const tree = path.join(r.root, ".claude/worktrees/w");
  assert.equal(spawnSync("git", ["worktree", "add", "-q", "-b", "w", tree], { cwd: r.root }).status, 0);
  const hook = (cwd, id) =>
    r.gate(["hook"], { CLAUDE_PROJECT_DIR: r.root }, JSON.stringify({ cwd, session_id: id })).stdout;
  assert.equal(hook(tree, "clean"), ""); // the nested worktree itself is not a change
  fs.mkdirSync(path.join(tree, "src"), { recursive: true });
  fs.writeFileSync(path.join(tree, "src/a.js"), "1");
  assert.match(hook(tree, "dirty"), /"decision":"block"/);
  assert.equal(hook(os.tmpdir(), "outside"), "");
});

test("the Stop hook reports both checkouts when both need approval", () => {
  const r = repo();
  const tree = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "gate-linked-")), "w");
  const added = spawnSync("git", ["worktree", "add", "-q", "-b", "w", tree], { cwd: r.root, encoding: "utf8" });
  assert.equal(added.status, 0, added.stderr);
  assert.equal(fs.existsSync(path.join(tree, "scripts/ai-workflow/gate.mjs")), false);
  fs.writeFileSync(path.join(tree, "src", "a.js"), "worktree change");

  const out = r.gate(["hook"], { CLAUDE_PROJECT_DIR: r.root }, JSON.stringify({ cwd: tree, session_id: "both" }));
  const response = JSON.parse(out.stdout);
  assert.equal(response.decision, "block");
  assert.ok(response.reason.includes(tree), response.reason);
  assert.ok(response.reason.includes(r.root), response.reason);
  assert.ok(response.reason.includes(`node "${path.join(here, "gate.mjs")}" run --brief`), response.reason);
});

test("blanks documented variables so dotenv files cannot supply real values to checks", () => {
  const r = repo({
    blankEnvFrom: ["example.env"],
    checks: [{ name: "blank", when: "^src/", run: 'node -e "process.exit(process.env.MAIL_KEY_NAME === \'\' ? 0 : 1)"' }],
  });
  r.write("example.env", "# comment\nMAIL_KEY_NAME=\n");
  const out = r.run();
  assert.equal(out.status, 0, out.stdout);
});
