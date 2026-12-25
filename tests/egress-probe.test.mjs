import { test } from "node:test";
import assert from "node:assert/strict";
import { judge } from "../lib/boot.mjs";

const probe = { name: "egress closed (example.com)", kind: "egress-closed" };
const tmpl = { trustEnvelope: { allowNetworkEgress: false, allowedEgressDomains: [], secretSlots: [] } };

test("egress is closed only when the request was tried and did not get out", () => {
  // What bootInE2B records when the SDK throws without an exit code
  assert.equal(judge(probe, { exitCode: -1, stderr: "no answer in 20 s" }, tmpl).ok, false);
  // curl reached the host but could not verify its certificate
  assert.equal(judge(probe, { exitCode: 60, stdout: "/usr/bin/curl", stderr: "curl: (60) SSL certificate problem" }, tmpl).ok, false);
  // The same missing certificates, seen by wget (5) and by a curl without its certificate file (77)
  assert.equal(judge(probe, { exitCode: 5, stderr: "" }, tmpl).ok, false);
  assert.equal(judge(probe, { exitCode: 77, stdout: "/usr/bin/curl", stderr: "" }, tmpl).ok, false);
  // Still blocked: curl's timeout and a failed DNS lookup
  assert.equal(judge(probe, { exitCode: 28, stderr: "" }, tmpl).ok, true);
  assert.equal(judge(probe, { exitCode: 6, stderr: "" }, tmpl).ok, true);
});
