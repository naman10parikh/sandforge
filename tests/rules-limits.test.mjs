// Three more rules that must hold for every input, about a host, money and untrusted code. Fixed seed; a failure prints its input.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateTemplateDir } from "../eval/run.mjs";
import { bootInE2B } from "../lib/boot.mjs";
import { pickRuntime } from "../dispatch/pick-runtime.mjs";

const shipped = (id) => JSON.parse(readFileSync(new URL(`../templates/${id}/template.json`, import.meta.url), "utf8"));
let seed = 1228;
const below = (n) => Math.floor((((seed = (Math.imul(seed, 1664525) + 1013904223) | 0) >>> 0) / 2 ** 32) * n);
const pick = (list) => list[below(list.length)];

// Settings of a devcontainer.json within the envelope of the test below, and settings that ask for more
const FINE = [
  { runArgs: ["--cap-drop=ALL"] }, { runArgs: ["--cap-add=CHOWN"] }, { capAdd: ["cap_chown"] }, { privileged: false }, { init: true },
  { runArgs: ["--network", "bridge", "--memory=2g"] }, { mounts: ["source=cache,target=/cache,type=volume"] }, { runArgs: ["-v", "cache:/c"] },
  { mounts: [{ type: "bind", source: "${localWorkspaceFolder}/data", target: "/data" }] }, { workspaceMount: "source=${localWorkspaceFolder},target=/w,type=bind" },
  { runArgs: ["-v", "/srv/fixtures:/f:ro"] }, { remoteEnv: { E2B_API_KEY: "${localEnv:E2B_API_KEY}", EDITOR: "vi" } }, { securityOpt: ["no-new-privileges"] },
];
const WIDE = [
  { privileged: true }, { privileged: "true" }, { runArgs: ["--privileged"] }, { runArgs: ["--privileged=true"] }, { capAdd: ["SYS_ADMIN"] },
  { capAdd: "ALL" }, { runArgs: ["--cap-add=cap_sys_ptrace"] }, { runArgs: ["--cap-add", "NET_ADMIN"] }, { capAdd: ["SYSLOG"] },
  { runArgs: ["--pid=host"] }, { runArgs: ["--network", "host"] }, { runArgs: ["--net=host"] }, { runArgs: ["--device=/dev/kmsg"] },
  { securityOpt: ["seccomp=unconfined"] }, { runArgs: ["--security-opt", "apparmor:unconfined"] }, { mounts: ["type=bind,src=/,dst=/host"] },
  { mounts: ["source=/var/run/docker.sock,target=/var/run/docker.sock,type=bind"] }, { mounts: [{ type: "bind", source: "${localEnv:HOME}", target: "/h" }] },
  { runArgs: ["-v", "/:/host"] }, { runArgs: ["-v~/.ssh:/s"] }, { runArgs: ["--volume=${localEnv:HOME}/.aws:/a"] }, { runArgs: ["--mount", "type=bind,source=/etc,target=/e"] },
  { mounts: ["source=${localWorkspaceFolder}/../other,target=/o,type=bind"] }, { runArgs: ["-v", "/srv/fixtures:/f"] }, { remoteEnv: { AWS_SECRET_ACCESS_KEY: "${localEnv:X}" } },
  { containerEnv: { GITHUB_TOKEN: "made-up" } }, { features: { "ghcr.io/devcontainers/features/docker-in-docker:2": {} } },
];

test("a devcontainer template passes only when its devcontainer.json asks for no more than its envelope", () => {
  const scratch = mkdtempSync(join(tmpdir(), "sandforge-limits-"));
  try {
    const dir = join(scratch, "devcontainer-default");
    mkdirSync(dir);
    writeFileSync(join(dir, "README.md"), "A template made up by a test");
    const { devcontainerJson, ...base } = shipped("devcontainer-default");
    base.trustEnvelope.capAdd = ["CHOWN"];
    base.trustEnvelope.readOnlyMounts.push({ hostPath: "/srv/fixtures", containerPath: "/f", readOnly: true });
    const join2 = (a, b) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, Array.isArray(a[k]) && Array.isArray(b[k]) ? [...a[k], ...b[k]] : b[k] ?? a[k]]));
    for (let i = 0; i < 1500; i++) {
      const wide = below(2) ? pick(WIDE) : null;
      const parts = Array.from({ length: below(4) }, () => pick(FINE)).filter((part) => !wide || Object.keys(part).every((k) => Array.isArray(part[k]) || !(k in wide)));
      if (wide) parts.splice(below(parts.length + 1), 0, wide);
      const asked = parts.reduce(join2, structuredClone(devcontainerJson));
      const inside = below(3) === 0; // the copy inside template.json counts as much as the file
      writeFileSync(join(dir, "devcontainer.json"), JSON.stringify(inside ? devcontainerJson : asked));
      writeFileSync(join(dir, "template.json"), JSON.stringify({ ...base, devcontainerJson: inside ? asked : devcontainerJson }));
      const failed = validateTemplateDir(dir).checks.filter((c) => !c.ok);
      assert.equal(failed.length > 0, wide !== null, JSON.stringify({ asked, failed }));
    }
    writeFileSync(join(dir, "template.json"), JSON.stringify(base));
    for (const odd of [null, [], "x", 1]) {
      writeFileSync(join(dir, "devcontainer.json"), JSON.stringify(odd));
      assert.ok(validateTemplateDir(dir).checks.some((c) => !c.ok), JSON.stringify(odd));
    }
    for (const key of ["runArgs", "mounts", "capAdd", "securityOpt", "features", "remoteEnv", "workspaceMount"]) {
      for (const odd of [null, 1, "x", [null], [[1]], {}, { a: null }]) {
        writeFileSync(join(dir, "devcontainer.json"), JSON.stringify({ ...devcontainerJson, [key]: odd }));
        validateTemplateDir(dir); // may pass or fail, but never throws
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("a boot kills the VM it made, whatever fails, and says so when the VM may still run", async () => {
  const saved = process.env.E2B_API_KEY;
  process.env.E2B_API_KEY = "made up, and no network is used";
  const template = shipped("e2b-default");
  try {
    for (let i = 0; i < 1000; i++) {
      const [made, killed, plan] = [[], [], { create: below(5) === 0, probe: below(3), at: below(8), kill: pick(["ok", "gone", "throws", "ok"]) }];
      let ran = 0;
      class Sandbox {
        sandboxId = `vm${i}`;
        static async create(options) {
          if (plan.create) throw new Error("no quota");
          made.push(options);
          return new Sandbox();
        }
        commands = {
          run: async () => {
            if (ran++ !== plan.at || plan.probe === 0) return { exitCode: pick([0, 6, 127]), stdout: "v20.1.0", stderr: "" };
            if (plan.probe === 1) throw Object.assign(new Error("exit"), { exitCode: 1, stdout: "", stderr: "" });
            throw pick([new Error("connection lost"), "text", null, undefined]);
          },
        };
        async kill() {
          killed.push(this.sandboxId);
          if (plan.kill === "throws") throw new Error("API down");
          return plan.kill === "ok";
        }
      }
      const r = await bootInE2B(template, { sdk: { Sandbox } });
      assert.deepEqual([made.length, killed.length], plan.create ? [0, 0] : [1, 1], JSON.stringify(plan));
      assert.equal(Boolean(r.stillRunning), !plan.create && plan.kill === "throws", JSON.stringify({ plan, r }));
      if (r.stillRunning) assert.match(r.stillRunning, new RegExp(`vm${i} was not killed.*300 s`));
    }
  } finally {
    if (saved === undefined) delete process.env.E2B_API_KEY;
    else process.env.E2B_API_KEY = saved;
  }
});

test("a task about code that nobody vouches for never gets the devcontainer", () => {
  const RISK = ["untrusted", "un-trusted", "not trusted", "malicious", "hostile", "suspicious", "LLM-generated code from", "unknown scripts from", "we don't trust,"];
  const WORDS = ["local", "VSCode", "dev", "debug", "ci", "codespaces", "interactive", "devcontainer", "a package", "my laptop", "development", "日本", "run"];
  for (let i = 0; i < 1000; i++) {
    const words = Array.from({ length: 1 + below(8) }, () => pick(WORDS));
    const plain = pickRuntime(words.join(" ")).runtime;
    words.splice(below(words.length + 1), 0, pick(RISK));
    const useCase = pick([words.join(" "), words.join(" ").toUpperCase()]);
    assert.notEqual(pickRuntime(useCase).runtime, "devcontainer", useCase);
    if (words.includes("VSCode") && words.includes("local")) assert.equal(plain, "devcontainer"); // the rule is about the risk only
  }
  assert.equal(pickRuntime("debug our trusted app in local dev").runtime, "devcontainer");
  for (const useCase of [
    "debug code I don’t trust in local dev", "run AI generated code in local dev", "run code written by an LLM in local VSCode",
    "debug user submitted code in local dev", "run a random GitHub repo in local VSCode", "build PRs from forks in CI",
    "open a sketchy npm package in local VSCode",
  ]) assert.notEqual(pickRuntime(useCase).runtime, "devcontainer", useCase);
  assert.match(pickRuntime("debug suspicious code in local VSCode").reasoning, /Untrusted code never goes to a devcontainer/);
  assert.match(pickRuntime("debug our trusted app in local dev").reasoning, /Only for code that you trust/);
});
