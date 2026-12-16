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
