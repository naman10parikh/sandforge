import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

const commit = (project) =>
  spawnSync(process.execPath, [join(root, "hooks/template-guard.mjs")], {
    encoding: "utf8",
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "git commit -m wip" } }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: project },
  });

test("the commit gate blocks a template that lost its trustEnvelope", () => {
  const project = mkdtempSync(join(tmpdir(), "sandforge-gate-"));
  const good = join(project, "templates", "e2b-default");
  cpSync(join(root, "templates", "e2b-default"), good, { recursive: true });
  assert.equal(commit(project).status, 0);

  const bad = join(project, "templates", "typo");
  cpSync(good, bad, { recursive: true });
  const { trustEnvelope, ...rest } = JSON.parse(readFileSync(join(good, "template.json"), "utf8"));
  writeFileSync(join(bad, "template.json"), JSON.stringify({ ...rest, id: "typo", trustEnvelop: trustEnvelope }));
  const r = commit(project);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /missing required field "trustEnvelope"/);
});

test("a templates folder that is not sandforge's is left alone", () => {
  const project = mkdtempSync(join(tmpdir(), "sandforge-gate-"));
  mkdirSync(join(project, "templates", "web"), { recursive: true });
  writeFileSync(join(project, "templates", "web", "template.json"), "{\"name\": \"a cookiecutter file\"}");
  assert.equal(commit(project).status, 0);
});
