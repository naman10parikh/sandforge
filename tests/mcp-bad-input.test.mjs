import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const server = fileURLToPath(new URL("../mcp/server.mjs", import.meta.url));
const env = { ...process.env, SANDFORGE_LOG: join(mkdtempSync(join(tmpdir(), "sandforge-mcp-")), "runs.jsonl") };
const ping = { jsonrpc: "2.0", id: 9, method: "ping" };
const idsAnswered = (...messages) => {
  const r = spawnSync(process.execPath, [server], { encoding: "utf8", env, input: messages.map((m) => JSON.stringify(m)).join("\n") + "\n" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim().split("\n").map((l) => JSON.parse(l).id);
};

test("the MCP server survives a use case that is not a string", () => {
  const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "sandforge_dispatch", arguments: { useCase: 5 } } };
  assert.deepEqual(idsAnswered(call, ping), [1, 9]);
});

test("the MCP server survives a null message", () => {
  assert.deepEqual(idsAnswered(null, ping), [9]);
});
