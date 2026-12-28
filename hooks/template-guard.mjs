#!/usr/bin/env node
/**
 * template-guard — a Claude Code hook that keeps sandbox templates valid.
 *
 * PostToolUse (Write|Edit|MultiEdit): when the edited file is a sandforge template.json (it carries a
 *   trustEnvelope), validate it (schema, trust invariants, files). On failure, exit 2 so Claude sees why.
 *   The project's templates/archive/ is skipped, as the validator and the commit check skip it.
 * PreToolUse (Bash): when the command is a `git commit` and the project's templates/ folder holds a sandforge
 *   template, validate every folder in it, as the validator does. On failure, exit 2, which blocks the commit.
 *
 * The event arrives as JSON on stdin. Anything else exits 0 at once.
 */
import { existsSync, readFileSync } from "fs";
import { dirname, join, resolve, sep } from "path";
import { listTemplateNames, loadSchema, validateTemplateDir } from "../eval/run.mjs";

// git, then any global options, then commit. Some options take the next word as their value: -C <path>, --work-tree <path>
const TAKES_WORD = "(?:-[Cc]|--(?:git-dir|work-tree|namespace|config-env|attr-source))(?=\\s)";
const WORD = `(?:"[^"]*"|'[^']*'|\\\\.|[^\\s"'\\\\])+`;
const GIT_COMMIT = new RegExp(`\\bgit\\b(?:\\s+(?:${TAKES_WORD}\\s+${WORD}|(?!${TAKES_WORD})-\\S+))*\\s+commit\\b`);

const isSandforgeTemplate = (file) => {
  try {
    return readFileSync(file, "utf8").includes('"trustEnvelope"');
  } catch {
    return false; // unreadable or gone: not ours to judge
  }
};

const report = (results, why) => {
  const failed = results.flatMap((r) => r.checks.filter((c) => !c.ok).map((c) => `  ✗ ${r.name}: ${c.label}: ${c.reason}`));
  if (failed.length === 0) return 0;
  process.stderr.write(`sandforge template-guard: ${why}\n${failed.join("\n")}\nFix the template, then run: node eval/run.mjs\n`);
  return 2;
};

function main(raw) {
  let event;
  try {
    event = JSON.parse(raw || "{}");
  } catch {
    return 0; // not an event we understand
  }
  const tool = event.tool_name ?? "";
  const input = event.tool_input ?? {};
  const project = process.env.CLAUDE_PROJECT_DIR || event.cwd || process.cwd();

  if (["Write", "Edit", "MultiEdit"].includes(tool)) {
    const file = input.file_path ? resolve(project, input.file_path) : "";
    if (!file.endsWith("template.json") || !isSandforgeTemplate(file)) return 0;
    if (file.startsWith(resolve(project, "templates", "archive") + sep)) return 0; // deprecated on purpose
    return report([validateTemplateDir(dirname(file))], `${file} is not a valid sandbox template`);
  }

  if (tool === "Bash" && GIT_COMMIT.test(String(input.command ?? ""))) {
    const dir = join(project, "templates");
    if (!existsSync(dir)) return 0;
    const schema = loadSchema();
    const names = listTemplateNames(dir);
    if (!names.some((n) => isSandforgeTemplate(join(dir, n, "template.json")))) return 0; // another tool's templates/
    // Every folder, not only those with a trustEnvelope: a template that lost its envelope must block too
    const results = names.map((n) => validateTemplateDir(join(dir, n), schema));
    return report(results, "a template fails validation, so this commit is blocked");
  }
  return 0;
}

let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (raw += c));
process.stdin.on("end", () => process.exit(main(raw)));
