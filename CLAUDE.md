@AGENTS.md

# Sandforge — Operating Handbook

> One repo = one sandbox/infra meta-harness. Sandforge owns the trust envelope.
> See `identity/SOUL.md` for full identity and `AGENTS.md` for the tools and the structure.

## What this is

The sandbox/infra employee. Callers across the Energy fleet use these templates to run code safely.

## The eval gate (NON-NEGOTIABLE)

`npm test && npm run eval` must exit 0 before any commit. This is the hard gate.
If it is red, fix it before any other work proceeds. In Claude Code a PreToolUse hook in
`.claude/settings.json` (`hooks/template-guard.mjs`) blocks a `git commit` while any template fails. It does not run the tests or the golden cases, so run the full gate yourself.

## Claude Code specifics

- `.mcp.json` loads the published server through npx (safe for anyone who installs the plugin).
  `claude --mcp-config .mcp.dev.json` adds this checkout's own server, `sandforge-dev`. Test a change with its tools.
- `E2B_API_KEY` may already be in your shell. `npm test` never boots a sandbox; a live boot needs
  `sandforge boot <id>` or `SANDFORGE_LIVE_E2B=1 npm test`. Boot once, by hand, only when a template changed.
- Never set a model in a sub-agent or a setting; sub-agents run on the session's model.

## Operating principles

1. **Additive only.** Never delete templates or schema fields. Deprecated templates move to
   `templates/archive/`. Old schema versions are versioned, not overwritten.
2. **Surgical changes.** Touch only what the request requires. Match existing style.
3. **Trust escalation.** Any change that widens the trust envelope (`AGENTS.md`, What not to do) requires:
   - A `trust-gate-v{N}.md` doc in `templates/{name}/`
   - Human DRI review before merging
4. **Claim → work → close.** Every code change traces to a `[ ]` item in the maintainer's work queue (kept outside the public repository).
   Claim it, work it, close it with evidence (test and eval output). If you cannot see that queue, the request you were given is the item: do not invent one, and stop when it is done.
5. **Declare what the VM shows.** Tool versions and compute in an e2b template come from a boot,
   not from memory. Lessons go to `identity/LEARNINGS.md`.

## Commit convention

`feat(templates):` · `feat(eval):` · `feat(identity):` · `docs:` · `fix:` ·
`chore:` — so Git snap-back works per surface area. Keep the Co-Authored-By trailer your tool adds.
Push a branch and open a pull request; a person reviews every change before it is merged (`CONTRIBUTING.md`).

## Adding a new template

1. `mkdir templates/{name}`
2. Copy `templates/e2b-default/template.json` as a starting point
3. Set `id`, `runtime`, `description`, and trust envelope appropriately
4. Add a `README.md` (copy from an existing template and adapt)
5. If `runtime=devcontainer`, add a `devcontainer.json`
6. Run `npm test && npm run eval`. Both must exit 0; `node eval/run.mjs` alone is not the full gate
7. If `runtime=e2b`, run `node bin/sandforge.mjs plan {name}`, then boot it once (the `sandbox-boot` skill)
8. Commit: `feat(templates): add {name} template`

## Deprecating a template

1. Move the entire directory to `templates/archive/{name}/` (create `templates/archive/` the first time)
2. Then set `status: "deprecated"` in the moved `template.json`. Before the move, the edit hook reports that status as a failure
3. Add a deprecation note to `README.md` with date + replacement
4. Run `npm test && npm run eval`. The validator skips archived templates, but the tests, the golden cases and
   `dispatch/pick-runtime.mjs` name the shipped templates, so update those too if you archive one
5. Document it in the maintainer's work queue (kept outside the public repository)

## Upstream sync

When the upstream `INFRA-STACK.md` changes (it is in the separate Energy repository, not here; if you cannot open it, skip this section and say so):
1. Read the diff carefully
2. Update affected templates (additive only)
3. Record the sync date in the maintainer's work queue (kept outside the public repository)
4. Run `npm test && npm run eval`. Both must exit 0

The nightly `.github/workflows/improve.yml` watches the other upstream, the E2B SDK
(`scripts/sdk-drift.mjs`), and opens an issue when a release may break the boot.

## Reuse (don't rebuild)

- E2B SDK: the `e2b` package (an optional dependency, loaded only by `lib/boot.mjs`)
- devcontainer spec: `https://containers.dev/implementors/json_reference/`
- Trust patterns: see `identity/MEMORY.md` §Trust envelope invariants
