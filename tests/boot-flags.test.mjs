import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "sandforge-flags-"));
// No key, so this test can never create a sandbox
const env = { ...process.env, SANDFORGE_LOG: join(scratch, "runs.jsonl") };
delete env.E2B_API_KEY;
const cli = (...args) => spawnSync(process.execPath, [join(root, "bin/sandforge.mjs"), ...args], { encoding: "utf8", env, cwd: scratch });

test("boot with --help prints the help, and boot with an unknown flag refuses, before any boot", () => {
  for (const flag of ["--help", "-h"]) {
    const r = cli("boot", "e2b-default", flag);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Usage:/);
    assert.doesNotMatch(r.stdout, /Booting/);
  }
  const dry = cli("boot", "e2b-default", "--dry-run");
  assert.equal(dry.status, 2);
  assert.match(dry.stderr, /Unknown option for boot: --dry-run/);
  // --json is known, so this gets as far as the missing key
  assert.match(cli("boot", "e2b-default", "--json").stdout, /E2B_API_KEY is not set/);
});
