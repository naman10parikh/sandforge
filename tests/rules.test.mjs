// Rules that must hold for every input, each tried on made-up ones. The seed is fixed, so a failure repeats, and it prints its input.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inspect } from "node:util";
import { loadSchema, validateTemplateDir } from "../eval/run.mjs";
import { judge, toE2BOptions } from "../lib/boot.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "sandforge-rules-"));
const base = JSON.parse(readFileSync(join(root, "templates/e2b-default/template.json"), "utf8"));

let seed = 28;
const below = (n) => {
  seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
  return Math.floor(((seed >>> 0) / 2 ** 32) * n);
};
const pick = (list) => list[below(list.length)];
const some = (make, most) => Array.from({ length: below(most + 1) }, make);
const text = () => some(() => pick(["", " ", "a", "Z9", "-", "é", "Жук", "日本", "😀", "\u{2028}", "\u{2029}", "\t", "\"", "\\", "x".repeat(3000)]), 4).join("");
const ODD = [null, true, 0, -1, 0.5, 1e300, "", "😀", [], [null], {}, { toString: 1 }];
const must = (holds, input) => {
  if (!holds) assert.fail("broken by " + inspect(input, { depth: 9, breakLength: Infinity }).replace(/[^ -~]/gu, (c) => "\\u{" + c.codePointAt(0).toString(16) + "}"));
};

test("a template passes only when the README's rules allow it, whatever JSON its file holds", () => {
  const dir = join(scratch, "e2b-default");
  mkdirSync(dir);
  writeFileSync(join(dir, "README.md"), "A template made up by a test");
  const schema = loadSchema();
  const change = (section, fields, may) => [{ ...base, [section]: { ...base[section], ...fields } }, may];
  // Each returns what the file holds and whether that may pass
  const makers = [
    () => {
      const name = pick(["SYS_ADMIN", "NET_ADMIN", "SYS_PTRACE", "SYS_MODULE", "DAC_READ_SEARCH", "ALL"]);
      const cap = pick(["", " ", "\n", "\u{a0}", "CHOWN,"]) + pick(["", "CAP_"]) + name + pick(["", " ", "\t", ", KILL"]);
      return change("trustEnvelope", { capAdd: [below(2) ? cap : cap.toLowerCase()] }, false);
    },
    () => change("trustEnvelope", { capAdd: some(() => pick(["CHOWN", "cap_kill", "NET_BIND_SERVICE", "SYSLOG"]), 4) }, true),
    () => {
      const named = some(() => pick(["pypi.org", "*.example.com", "1.1.1.1", "10.0.0.0/8", "bücher.example"]), 3);
      const all = below(2) ? [pick(["", " ", "*", "0.0.0.0/0", "::/0"])] : [];
      const open = { allowNetworkEgress: true, allowedEgressDomains: [...named, ...all], notes: "The build downloads its packages." };
      return change("trustEnvelope", open, named.length > 0 && all.length === 0);
    },
    () => {
      const timeoutSeconds = pick([0, -1, 0.5, 1, 1.5, below(200000), 86400, 86401, 1e300]);
      return change("compute", { timeoutSeconds }, timeoutSeconds >= 1 && timeoutSeconds <= 86400);
    },
    () => change(pick(["compute", "trustEnvelope"]), { [pick(["gpu", "constructor", "toString", "__proto__", text() + "!"])]: 1 }, false),
    () => change("trustEnvelope", { [pick(["capAdd", "allowedEgressDomains", "secretSlots"])]: [pick(ODD.filter((x) => typeof x !== "string"))] }, false),
    () => [pick(ODD), false],
  ];
  const check = ([holds, may]) => {
    writeFileSync(join(dir, "template.json"), JSON.stringify(holds));
    let passed = "a crash";
    try {
      passed = validateTemplateDir(dir, schema).checks.every((c) => c.ok);
    } catch {} // Intentionally silent: "a crash" is no verdict, so the next line fails
    must(passed === may, { passed, holds });
    if (may) must(toE2BOptions(holds).allowInternetAccess === false || toE2BOptions(holds).network?.denyOut.includes("0.0.0.0/0"), holds);
  };
  for (const field of schema.required) for (const value of ODD) check([{ ...base, [field]: value }, false]);
  for (let i = 0; i < 1200; i++) check(pick(makers)());
});

test("a boot probe passes only on proof", () => {
  const size = (v) => [...v, 0, 0].slice(0, 3).reduce((n, part) => n * 1000 + part, 0);
  for (let i = 0; i < 1000; i++) {
    // The curl and wget manuals: only wget 4 and curl 6, 7, 28 and 35 are a request that was tried and got nowhere
    const result = { exitCode: pick([below(256), below(100), 4, 6, 7, 28, 35, -1, -below(300), 0.5, NaN, undefined]), stdout: text(), stderr: text() };
    must(judge({ kind: "egress-closed" }, result, base).ok === [4, 6, 7, 28, 35].includes(result.exitCode), result);

    const secrets = some(() => pick(["", "my-api-", "db.", "É_", "1", "AWS_"]) + pick(["KEY", "token", "PassWord", "SECRET"]) + pick(["", "_ID", ".old", "-2"]), 4);
    const secretSlots = secrets.filter(() => below(3) === 0);
    const left = secrets.filter((name) => !secretSlots.includes(name)).join(", ");
    const stdout = [...some(() => pick(["HOME", "PATH", "", "my-app.dir", "É"]), 4), ...secrets, pick(["", "MY_TOKEN=a value, never repeated"])].join("\n");
    must(judge({ kind: "secrets" }, { exitCode: 0, stdout }, { trustEnvelope: { secretSlots } }).detail === (left ? "undeclared: " + left : "none"), { stdout, secretSlots });

    const have = [below(4), below(40), below(4)];
    const want = have.map((n) => Math.max(0, n + pick([0, 0, 0, 1, -1]))).slice(0, 1 + below(3));
    const atLeast = pick(["", ">=", ">= "]);
    const tool = { name: "x", version: atLeast + want.join("."), required: true };
    const output = pick(["", "v", "git version ", "Python "]) + have.join(".") + pick(["", "\n", "-rc.1", " (日本)"]);
    must(judge({ kind: "tool", tool }, { exitCode: 0, stdout: output }, base).ok === (atLeast ? size(have) >= size(want) : want.every((part, k) => part === have[k])), { output, tool });
  }
});

test("every MCP request gets one answer under its own id, a notification none, any other line an error, and the server reads on", () => {
  const [lines, due] = [[], []]; // what is sent, and the answers due, in order
  const send = (line, id, kind) => lines.push(line) && kind && due.push({ line, id, kind });
  const rpc = (fields) => JSON.stringify({ jsonrpc: "2.0", ...fields });
  const tools = ["validate", "dispatch", "list_templates", "get_template", "plan"].map((n) => "sandforge_" + n);
  const makers = [
    (id) => send(rpc({ id, method: pick(["ping", "tools/list", "initialize"]), params: pick(ODD) }), id, "result"),
    (id) => send(rpc({ id, method: "tools/call", params: { name: pick(tools), arguments: pick([...ODD, { id: pick(ODD) }, { useCase: text() }]) } }), id, "result"),
    (id) => send(rpc({ id, method: "tools/call", params: pick([undefined, ...ODD, { name: pick([...ODD, "toString", text()]) }]) }), id, "error"),
    (id) => send(rpc({ id, method: pick(["toString", "", text() + "!"]) }), id, "error"),
    () => send(rpc({ method: pick(["notifications/cancelled", "tools/call", text()]), params: pick(ODD) })),
    () => send(JSON.stringify(pick([...ODD, [{ id: 1, method: "ping" }]])), null, -32600),
    (id) => send(rpc(pick([{ id }, { id, method: pick([null, 7, { toString: 1 }]) }, { id: pick([null, true, {}]), method: "ping" }])), null, -32600),
    (id) => send(rpc({ id, method: "ping" }).slice(0, -1 - below(30)), null, -32700),
    () => send(pick(["", " ", "\t", "\r"])),
  ];
  for (let i = 1; i <= 1200; i++) pick(makers)(pick([i, -i, i + 0.5, i + text()]));
  send(rpc({ id: "the last line, with no newline", method: "ping" }), "the last line, with no newline", "result");
  const options = { encoding: "utf8", input: lines.join("\n"), cwd: scratch, maxBuffer: 2 ** 28, env: { ...process.env, SANDFORGE_LOG: join(scratch, "runs.jsonl") } };
  const r = spawnSync(process.execPath, [join(root, "mcp/server.mjs")], options);
  const got = r.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l));
  due.forEach((d, i) => must(got[i]?.id === d.id && (d.kind in got[i] || got[i].error?.code === d.kind), { ...d, got: got[i], stderr: r.stderr }));
  assert.deepEqual([got.length, r.status], [due.length, 0]);
});
