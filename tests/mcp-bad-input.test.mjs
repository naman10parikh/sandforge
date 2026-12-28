import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const server = fileURLToPath(new URL("../mcp/server.mjs", import.meta.url));
const env = { ...process.env, SANDFORGE_LOG: join(mkdtempSync(join(tmpdir(), "sandforge-mcp-")), "runs.jsonl") };
const ping = { jsonrpc: "2.0", id: 9, method: "ping" };
const answers = (messages, cwd) => {
  const r = spawnSync(process.execPath, [server], { encoding: "utf8", env, cwd, input: messages.map((m) => JSON.stringify(m)).join("\n") + "\n", maxBuffer: 2 ** 26 });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim().split("\n").map((l) => JSON.parse(l));
};
const idsAnswered = (...messages) => answers(messages).map((a) => a.id);

test("the MCP server survives a use case that is not a string", () => {
  const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "sandforge_dispatch", arguments: { useCase: 5 } } };
  assert.deepEqual(idsAnswered(call, ping), [1, 9]);
});

test("the MCP server survives a null message", () => {
  assert.deepEqual(idsAnswered(null, ping), [null, 9]);
});

test("a line that is no request gets -32600, an unknown tool or method an error, a notification nothing", () => {
  const rpc = (fields) => ({ jsonrpc: "2.0", ...fields });
  const sent = [
    null, 12, [], {}, rpc({ id: {}, method: "ping" }), rpc({ id: 1, method: { toString: 1 } }),
    rpc({ id: 2, method: "tools/call" }),
    rpc({ id: 3, method: "tools/call", params: { name: "toString" } }),
    rpc({ id: 4, method: "tools/call", params: { name: { toString: 1 } } }),
    rpc({ id: 5, method: "toString" }),
    rpc({ method: "notifications/cancelled", params: { requestId: 5 } }),
    rpc({ id: 6, method: "tools/list" }),
  ];
  const none = [null, -32600];
  assert.deepEqual(answers(sent).map((a) => [a.id, a.error?.code]), [none, none, none, none, none, none, [2, -32601], [3, -32601], [4, -32601], [5, -32601], [6, undefined]]);
});

test("a long number comes back as the id it was sent as", () => {
  for (const id of ["9007199254740993", "-12345678901234567890", "1.0", "0.12345678901234567890"]) {
    const line = `{"params":{"id":7,"x":[{"id":8}],"y":"\\"id\\":9"}, "id" : ${id} ,"jsonrpc":"2.0","method":"ping"}`;
    const { stdout } = spawnSync(process.execPath, [server], { input: line, encoding: "utf8", env });
    assert.ok(stdout.startsWith(`{"jsonrpc":"2.0","id":${id},"result":`), stdout);
  }
});

test("a request is one line, also when its text holds U+2028 and U+2029 or is longer than one chunk", () => {
  const id = "a\u{2028}b\u{2029}c" + "日".repeat(50000); // the answer repeats it
  const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "sandforge_get_template", arguments: { id } } };
  assert.ok(JSON.stringify(call).includes("\u{2028}")); // sent as it is, not escaped
  const [answer] = answers([call]);
  assert.equal(answer.id, 1);
  assert.ok(JSON.parse(answer.result.content[0].text).error.includes(id));
});

test("no answer is lost when the client closes its input and reads late", async () => {
  const child = spawn(process.execPath, [server], { env });
  child.stdin.end(Array.from({ length: 400 }, (_, i) => JSON.stringify({ jsonrpc: "2.0", id: i, method: "tools/list" })).join("\n"));
  await new Promise((later) => setTimeout(later, 500)); // the pipe is full by now, so most answers still wait in the server
  let out = "";
  for await (const chunk of child.stdout.setEncoding("utf8")) out += chunk;
  assert.equal(out.trim().split("\n").length, 400);
});

test("a plan is the shipped template's, also where the server runs beside a folder of the same name", () => {
  const cwd = mkdtempSync(join(tmpdir(), "sandforge-mcp-"));
  mkdirSync(join(cwd, "e2b-default"));
  writeFileSync(join(cwd, "e2b-default", "template.json"), "{}");
  const [answer] = answers([{ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "sandforge_plan", arguments: { id: "e2b-default" } } }], cwd);
  assert.equal(JSON.parse(answer.result.content[0].text).options?.allowInternetAccess, false);
});
