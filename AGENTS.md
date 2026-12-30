<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->


## Workflow rules
- Multi-agent work across terminals (Claude Code + Codex): use Orca orchestration.
- Plan execution inside one session: use superpowers native execution, not subagent-driven.
- Do not create git worktrees; Orca manages them.
- For stress-testing plans, use /grilling instead of superpowers brainstorming.

## Regressions stay fixed (owner, 2026-12-29)
- Every bug the owner reports gets an id in `docs/bugs.md` before it is fixed.
- A fix counts only with a test in `tests/regressions/`, one file per id, named after it (`BUG-075-…`). It replays the situation from a recording between public places only, never a home, a workplace or a searched address (`scripts/record-search.mjs`).
- Before merging, revert the fix on a copy and run that test: it must fail. Say so in the PR.
- Never delete, skip, loosen or rewrite the expectations of a test in `tests/regressions/`, or of a test `docs/bugs.md` names as guarding a bug. If a decision changes what one expects, only the roadmap retires or rewrites it, and records why in `docs/bugs.md`.
- A layout fix gets a test too: a static check of the CSS or the component, or the iPhone check list in `docs/bugs.md`.
