import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../bin/sandforge.mjs", import.meta.url));

test("validate --json logs a fail when it finds no templates", () => {
  const scratch = mkdtempSync(join(tmpdir(), "sandforge-validate-"));
  const empty = join(scratch, "empty");
  mkdirSync(empty);
  const log = join(scratch, "runs.jsonl");
  const r = spawnSync(process.execPath, [cli, "validate", empty, "--json"], { encoding: "utf8", env: { ...process.env, SANDFORGE_LOG: log } });
  assert.equal(r.status, 1);
  assert.equal(JSON.parse(readFileSync(log, "utf8").trim()).result, "fail");
});
