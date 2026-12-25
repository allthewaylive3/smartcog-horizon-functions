# smartcog-horizon-functions: build instructions for Claude

- The plan is `claude/SmartCog_horizon_plan.md` in the SmartCog Agent Platform project. Follow it; say so
  when the code has to differ.
- Code rules follow `CODE_STRUCTURE_RULES.md` in `smartcog-chat-back`: named imports, zod at every edge, no
  abbreviations, and a plain-English comment above every function and step.
- Work through pull requests: a branch per change (`claude/<topic>`), the gates green, then a pull request.
  Eli reviews and merges. Never push to `main`.
- Gates: `pnpm check` (0 errors) and `pnpm test`.
- `@smartcog/shared` comes from `smartcog-chat-back` by exact commit. Never copy a contract here.
- Never put secrets in files. Never create or change anything on Eli's Cloudflare account.
- New packages need Eli's OK. Pin exact versions; pnpm refuses any published less than a day ago.
- Tests never reach a real model, a real site or a microphone.
- One directory for each subject, each with its own entrypoint. No public address, ever.
- A function keeps nothing between calls: what must be remembered is handed in by the agent and given back.
- Never take a price from a browser or a model. A function never throws: it answers `{ error }`.
- Every query that reads a company's rows takes its id.
- The database's tables belong to the dashboard in `smartcog-chat-back`. Never change one here.
- The legacy functions server (`assistant-functions`) is live. Never change it from here.
