/**
 * sandforge boot — prove a template's trust envelope in a live E2B Firecracker microVM.
 *
 * A template only declares its envelope. `planBoot` turns an e2b template into the exact options passed to
 * `Sandbox.create` (template, timeout, internet access or an egress allowlist) and the probes that check the
 * declaration from inside the VM: each preinstalled tool and its version, egress blocked or allowed as declared,
 * and no secret-looking variable the template did not declare. `bootInE2B` creates the VM, runs every probe,
 * reports the cold start and kills the VM. It needs E2B_API_KEY and the optional `e2b` package; one boot is one
 * short-lived sandbox on your E2B account, so nothing in CI boots on a push.
 */
import { existsSync, statSync } from "fs";
import { basename, dirname, join, resolve } from "path";
import { SECRET_NAME } from "../eval/devcontainer.mjs";
import { TEMPLATES_DIR, listTemplateNames, validateTemplateDir } from "../eval/run.mjs";

const PROBE_HOST = "example.com"; // a host no template allowlists, to prove egress is closed

/**
 * Load a template by id (under templates/) or by path (a template directory or its template.json). An id always means
 * the shipped template, also where a folder of the same name stands: write ./e2b-default for the folder.
 */
export function loadTemplate(ref, templatesDir = TEMPLATES_DIR) {
  const asPath = resolve(ref);
  let dir = join(templatesDir, ref);
  if (listTemplateNames(templatesDir).includes(ref)) {
    // an id: dir is right as it is
  } else if (existsSync(asPath) && statSync(asPath).isDirectory()) dir = asPath;
  else if (existsSync(asPath) && basename(asPath) === "template.json") dir = dirname(asPath);
  if (!existsSync(join(dir, "template.json"))) return { error: `no template '${ref}' (looked in ${dir})` };
  const validation = validateTemplateDir(dir);
  const failed = validation.checks.filter((c) => !c.ok);
  return { dir, template: validation.template, failed };
}

/** The options sandforge passes to E2B's Sandbox.create for this template. */
export function toE2BOptions(tmpl) {
  if (tmpl.runtime !== "e2b") throw new Error(`template '${tmpl.id}' targets ${tmpl.runtime}; only e2b templates boot in E2B`);
  const trust = tmpl.trustEnvelope;
  const opts = {
    template: tmpl.baseImage?.source || "base",
    timeoutMs: tmpl.compute.timeoutSeconds * 1000,
    metadata: { sandforge: `${tmpl.id}@${tmpl.version}` },
  };
  if (!trust.allowNetworkEgress) opts.allowInternetAccess = false;
  else if ((trust.allowedEgressDomains ?? []).length > 0) {
    opts.network = { allowOut: [...trust.allowedEgressDomains], denyOut: ["0.0.0.0/0"] };
  }
  return opts;
}

/** The checks run inside the VM, each a shell command and what its result must show. */
export function probesFor(tmpl) {
  const probes = (tmpl.preinstalledTools ?? []).map((t) => ({
    name: `tool ${t.name} ${t.version}`,
    kind: "tool",
    tool: t,
    command: `${t.name} --version`,
  }));
  const trust = tmpl.trustEnvelope;
  // curl when present, else wget; exit 127 means neither exists and the probe could not run
  const fetch = (host) =>
    `if command -v curl; then curl -sS -m 8 -o /tmp/sandforge-egress https://${host}; else wget -q -t 1 -T 8 -O /tmp/sandforge-egress https://${host}; fi`;
  if (!trust.allowNetworkEgress) {
    probes.push({ name: `egress closed (${PROBE_HOST})`, kind: "egress-closed", command: fetch(PROBE_HOST) });
  } else if ((trust.allowedEgressDomains ?? []).length > 0) {
    probes.push({ name: `egress open to ${trust.allowedEgressDomains[0]}`, kind: "egress-open", command: fetch(trust.allowedEgressDomains[0]) });
    probes.push({ name: `egress closed to other hosts (${PROBE_HOST})`, kind: "egress-closed", command: fetch(PROBE_HOST) });
  }
  // awk prints variable names only, never a value, and a multi-line value cannot pose as a name
  probes.push({ name: "no undeclared secrets in the environment", kind: "secrets", command: "awk 'BEGIN { for (k in ENVIRON) print k }'" });
  probes.push({ name: "who runs the code", kind: "note", command: "id; sudo -n true && echo 'passwordless sudo: yes' || echo 'passwordless sudo: no'" });
  probes.push({ name: "compute seen inside", kind: "note", command: "echo cpus=$(nproc); grep MemTotal /proc/meminfo" });
  return probes;
}

/** A boot plan: the create options and the probes, without creating anything. */
export function planBoot(tmpl) {
  return { template: tmpl.id, version: tmpl.version, options: toE2BOptions(tmpl), probes: probesFor(tmpl).map(({ name, command }) => ({ name, command })) };
}

const versionOf = (text) => {
  const m = String(text).match(/(\d+)\.(\d+)(?:\.(\d+))?/) ?? String(text).match(/v?(\d+)/);
  return m ? m.slice(1).filter((x) => x !== undefined).map(Number) : null;
};

/**
 * Does an observed version satisfy a declared one? A bare "22" or "3.11" must match in every part it names. The marks
 * >= > <= < ^ and ~ mean what npm means by them, on the parts named: ">18" is 19 or later. Anything else is no match.
 */
export function versionSatisfies(observed, declared) {
  const have = versionOf(observed);
  if (!have) return false;
  const one = (range) => {
    const [, mark, version] = /^(>=|>|<=|<|\^|~|=|)v?(\d+(?:\.\d+)*)(?:\.[x*]|[-+][\w.+-]*)?$/.exec(range) ?? [];
    if (version === undefined) return false;
    const want = version.split(".").map(Number);
    const at = want.findIndex((part, i) => part !== (have[i] ?? 0));
    const size = at < 0 ? 0 : Math.sign((have[at] ?? 0) - want[at]); // -1 older, 0 the same in every part named, 1 newer
    const fixed = mark === "~" ? Math.min(2, want.length) : want.findIndex((part) => part > 0) + 1 || want.length; // ^0.2 stays in 0.2
    if (mark === "~" || mark === "^") return size >= 0 && (at < 0 || at >= fixed);
    return { ">=": size >= 0, ">": size > 0, "<=": size <= 0, "<": size < 0 }[mark] ?? size === 0; // 3.9 is not "3.11"
  };
  const ranges = String(declared).replace(/([<>=^~])\s+/g, "$1").split("||");
  return ranges.some((r) => r.trim() !== "" && r.trim().split(/\s+/).every(one));
}

/** Judge one probe's result against what the template declares. Never echoes a variable's value. */
export function judge(probe, result, tmpl) {
  const out = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  if (probe.kind === "tool") {
    if (result.exitCode === 0 && versionSatisfies(out, probe.tool.version)) return { ok: true, detail: out.split("\n")[0] };
    if (result.exitCode === 127 || /not found/i.test(out)) {
      return probe.tool.required ? { ok: false, detail: "not installed, but the template says it is required" } : { ok: true, detail: "not installed (optional)" };
    }
    return { ok: !probe.tool.required, detail: `found '${out.split("\n")[0]}', declared ${probe.tool.version}` };
  }
  if (probe.kind === "egress-closed") {
    if (result.exitCode === 127) return { ok: false, detail: "neither curl nor wget is installed, so the probe could not run" };
    if (result.exitCode === -1) return { ok: false, detail: `the probe gave no result, so egress is unproven (${out})` };
    // curl 60: the host answered with a certificate curl could not verify, so the connection went out
    if (result.exitCode === 60) return { ok: false, detail: "the host answered with a certificate (exit 60): egress is open" };
    if (result.exitCode === 0) return { ok: false, detail: "the request went through: egress is open" };
    // Only wget 4 (network failure) and curl 6 (no DNS answer), 7 (no connection), 28 (timeout) and 35 (TLS cut off) show a block.
    // Others do not: wget 8 is an answer from the server, curl 23 an answer it could not save, curl 77 a missing certificate file
    if ([4, 6, 7, 28, 35].includes(result.exitCode)) return { ok: true, detail: `blocked (exit ${result.exitCode})` };
    return { ok: false, detail: `exit ${result.exitCode} does not show a block, so egress is unproven; check the image's curl or wget, its CA certificates and /tmp` };
  }
  if (probe.kind === "egress-open") {
    return result.exitCode === 0 ? { ok: true, detail: "reached" } : { ok: false, detail: `declared open but blocked (exit ${result.exitCode})` };
  }
  if (probe.kind === "secrets") {
    const declared = new Set(tmpl.trustEnvelope.secretSlots ?? []);
    if (result.exitCode !== 0) return { ok: false, detail: `could not list the environment (exit ${result.exitCode})` };
    const names = String(result.stdout ?? "").split("\n").map((l) => l.trim()).filter((n) => /^[^\s=]+$/.test(n) && SECRET_NAME.test(n) && !declared.has(n));
    return names.length === 0 ? { ok: true, detail: "none" } : { ok: false, detail: `undeclared: ${names.join(", ")}` };
  }
  return { ok: true, note: true, detail: out.replace(/\s*\n\s*/g, "; ") };
}

/**
 * Boot the template in a fresh E2B microVM, run every probe, kill the VM. Never throws. `stillRunning` in the answer
 * says that the kill failed: E2B charges for that VM until its timeout. `sdk` stands in for the e2b package in a test.
 */
export async function bootInE2B(tmpl, { probeTimeoutSec = 20, sdk } = {}) {
  let options;
  try {
    options = toE2BOptions(tmpl);
  } catch (e) {
    return { ok: false, error: e.message, probes: [] };
  }
  if (!process.env.E2B_API_KEY) return { ok: false, error: "E2B_API_KEY is not set", options, probes: [] };
  let Sandbox;
  try {
    const pkg = "e2b"; // a variable, so nothing loads the optional package until a boot needs it
    ({ Sandbox } = sdk ?? (await import(pkg)));
  } catch {
    return { ok: false, error: "the optional `e2b` package is not installed (npm install e2b)", options, probes: [] };
  }
  let sbx = null;
  let report;
  const started = Date.now();
  try {
    sbx = await Sandbox.create(options);
    const coldStartMs = Date.now() - started;
    const probes = [];
    for (const probe of probesFor(tmpl)) {
      let result;
      try {
        const r = await sbx.commands.run(probe.command, { timeoutMs: probeTimeoutSec * 1000 });
        result = { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr };
      } catch (e) {
        // The SDK throws on a non-zero exit (the error carries the fields) and on a timeout (it does not)
        result = typeof e?.exitCode === "number" ? { exitCode: e.exitCode, stdout: e.stdout, stderr: e.stderr } : { exitCode: -1, stderr: `no answer in ${probeTimeoutSec} s` };
      }
      probes.push({ name: probe.name, ...judge(probe, result, tmpl) });
    }
    report = { ok: probes.every((p) => p.ok), template: tmpl.id, sandboxId: sbx.sandboxId, coldStartMs, options, probes };
  } catch (e) {
    report = { ok: false, error: e instanceof Error ? e.message : String(e), options, probes: [] };
  }
  try {
    await sbx?.kill();
  } catch (e) {
    report.stillRunning = `sandbox ${sbx.sandboxId} was not killed (${e instanceof Error ? e.message : String(e)}); E2B charges for it until its timeout of ${tmpl.compute.timeoutSeconds} s. Kill it: e2b sandbox kill ${sbx.sandboxId}`;
  }
  return report;
}
