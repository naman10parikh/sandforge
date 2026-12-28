import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const guard = fileURLToPath(new URL("../hooks/template-guard.mjs", import.meta.url));

test("the commit gate sees a git commit behind git's global options", () => {
  const project = mkdtempSync(join(tmpdir(), "sandforge-gate-"));
  const dir = join(project, "templates", "bad");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "template.json"), JSON.stringify({ id: "bad", trustEnvelope: {} }));
  const status = (command) =>
    spawnSync(process.execPath, [guard], {
      encoding: "utf8",
      input: JSON.stringify({ tool_name: "Bash", tool_input: { command } }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: project },
    }).status;
  for (const command of [
    "git commit -m wip",
    "git -C /some/dir commit -m wip",
    "git -c user.name=bot commit -m wip",
    "git -c user.name=\"A Bot\" -c user.email=bot@example.com commit -m wip",
    "git --no-pager commit -m wip",
    "git -C \"my dir\" commit -m wip",
    "git --work-tree . commit -m wip",
    "git --git-dir .git --work-tree \"my dir\" commit -m wip",
  ]) assert.equal(status(command), 2, command);
  for (const command of ["git status", "git --work-tree . log", "git --no-pager log -3", "git -c user.name=\"Pre commit\" log"]) assert.equal(status(command), 0, command);
});
