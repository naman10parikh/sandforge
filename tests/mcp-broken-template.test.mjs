import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

test("a template folder with no template.json gives an error answer, and the MCP server keeps going", () => {
  const copy = mkdtempSync(join(tmpdir(), "sandforge-mcp-"));
  for (const p of ["package.json", "mcp", "eval", "dispatch", "lib", "templates", "observability/append-run.mjs"]) {
    cpSync(join(root, p), join(copy, p), { recursive: true });
  }
  mkdirSync(join(copy, "templates", "new-one"));
  const lines = [
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "sandforge_list_templates", arguments: {} } },
    { jsonrpc: "2.0", id: 2, method: "ping" },
  ];
  const r = spawnSync(process.execPath, [join(copy, "mcp/server.mjs")], {
    encoding: "utf8",
    input: lines.map((l) => JSON.stringify(l)).join("\n") + "\n",
    env: { ...process.env, SANDFORGE_LOG: join(copy, "runs.jsonl") },
    cwd: copy,
  });
  assert.equal(r.status, 0, r.stderr);
  const out = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(out.map((o) => o.id), [1, 2]);
  assert.equal(out[0].result.isError, true);
  assert.match(out[0].result.content[0].text, /sandforge_list_templates failed/);
});
