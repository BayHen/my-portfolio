// Adopt the framework elsewhere: node scripts/ai-workflow/init.mjs <target-repo>
// Never overwrites a file; safe to run again.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const target = process.argv[2] && path.resolve(process.argv[2]);
if (!target || !fs.existsSync(path.join(target, ".git"))) {
  console.log("Usage: node init.mjs <git repository root>");
  process.exit(4);
}

const core = [
  "AGENTS.md",
  "CLAUDE.md",
  ".claude/settings.json",
  ".claude/agents/explorer.md",
  ".claude/agents/lightweight-developer.md",
  ".claude/agents/architect.md",
  ".claude/skills/codex-qa/SKILL.md",
  ".codex/config.toml",
  "scripts/ai-workflow/gate.mjs",
  "scripts/ai-workflow/gate.test.mjs",
  "scripts/ai-workflow/init.mjs",
];

const at = (...p) => path.join(target, ...p);
// Never write through a link that could leave the target repository.
const assertNoLinks = (file) => {
  let current = target;
  for (const part of file.split("/")) {
    current = path.join(current, part);
    if (fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
      console.log(`Refused: ${current} is a link.`);
      process.exit(4);
    }
  }
};
const create = (file, content) => {
  assertNoLinks(file);
  if (fs.existsSync(at(file))) return console.log(`kept     ${file}`);
  fs.mkdirSync(path.dirname(at(file)), { recursive: true });
  fs.writeFileSync(at(file), content, { flag: "wx" }); // never through a dangling link
  console.log(`created  ${file}`);
};

/** Project adapter guessed from package.json / pyproject.toml; the owner reviews it. */
function adapter() {
  const checks = [];
  const dirs = [".", "frontend", "backend", "web", "api"];
  for (const dir of dirs) {
    const when = dir === "." ? "." : `^${dir}/`;
    const label = (name) => (dir === "." ? name : `${dir} ${name}`);
    if (fs.existsSync(at(dir, "package.json"))) {
      const { scripts = {} } = JSON.parse(fs.readFileSync(at(dir, "package.json")));
      const manager = [["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"]].find(
        ([lockfile]) => fs.existsSync(at(dir, lockfile)) || fs.existsSync(at(lockfile)),
      )?.[1] ?? "npm";
      for (const name of ["format:check", "lint", "typecheck", "test", "build", "test:e2e"])
        if (scripts[name]) checks.push({ name: label(name), when, cwd: dir, run: `${manager} run ${name}` });
    }
    if (fs.existsSync(at(dir, "pyproject.toml"))) {
      checks.push({ name: label("ruff"), when, cwd: dir, run: "python -m ruff check --no-cache ." });
      checks.push({ name: label("pytest"), when, cwd: dir, run: "python -m pytest -q -p no:cacheprovider" });
    }
  }
  return {
    name: path.basename(target),
    stack: "TODO: describe",
    rules: ["English for code.", "Preserve existing architecture, conventions and branching."],
    sourceDirs: [],
    deploy: "Only with explicit owner authorization.",
    maxRounds: 4,
    codexTimeoutMinutes: 45,
    checkTimeoutMinutes: 10,
    ignore: ["^docs/", "(^|/)README\\.md$"],
    testPaths: ["(^|/)(tests?|e2e|__tests__)/", "\\.(test|spec)\\.[cm]?[jt]sx?$"],
    // No model ids here: Codex uses its default model until the owner sets tiers.
    routing: {
      tiers: { low: { effort: "low" }, medium: { effort: "medium" }, high: { effort: "high" }, xhigh: { effort: "xhigh" } },
      highRisk: ["auth", "migration", "^\\.claude/settings\\.json$", "^scripts/ai-workflow/gate\\.mjs$"],
      lowRisk: ["\\.(css|md|svg|png|jpg|webp)$"],
    },
    checks,
  };
}

function hasStopHook(settings) {
  try {
    return (JSON.parse(settings).hooks?.Stop ?? [])
      .flatMap((entry) => entry.hooks ?? [])
      .some((h) => /gate\.mjs\S*\s+hook\b/.test([h.command, ...(h.args ?? [])].join(" ")));
  } catch {
    return false;
  }
}

for (const file of core) {
  const existed = fs.existsSync(at(file));
  create(file, fs.readFileSync(path.join(source, file)));
  if (existed && file === "CLAUDE.md") console.log("         add these lines yourself: @AGENTS.md and @scripts/ai-workflow/project.json");
  if (existed && file === "AGENTS.md") console.log("         merge the shared policy into your AGENTS.md yourself");
  if (file === ".claude/settings.json" && !hasStopHook(fs.readFileSync(at(file), "utf8"))) {
    console.log("INCOMPLETE: your settings.json has no Stop hook; copy it from the source settings.json");
    process.exitCode = 1;
  }
}
create("scripts/ai-workflow/project.json", `${JSON.stringify(adapter(), null, 2)}\n`);

assertNoLinks(".gitignore");
const ignore = fs.existsSync(at(".gitignore")) ? fs.readFileSync(at(".gitignore"), "utf8") : "";
if (!/^\.ai-workflow\/$/m.test(ignore)) {
  fs.appendFileSync(at(".gitignore"), `${ignore && !ignore.endsWith("\n") ? "\n" : ""}.ai-workflow/\n`);
  console.log("updated  .gitignore");
}
