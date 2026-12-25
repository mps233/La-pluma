---
name: autonomy-loop
description: >-
  Outcome-driven, end-to-end engineering loop for ambitious La Pluma tasks
  (large refactors, measurable performance optimization, full-repo test/fuzz hardening,
  and cross-platform Go+Web+iOS delivery). Focuses on measurable targets, autonomous
  verify/review iteration, and escalating only on genuine architectural or safety decisions.
---

# La Pluma Outcome-Driven Autonomy Loop

Use this workflow when tackling **hard, end-to-end goals** rather than single-line patches (aligned with `docs/PRODUCT.md`, `docs/DESIGN.md`, `docs/SECURITY.md`, and `AGENTS.md`).

## Operating Protocol

1. **Define Measurable Success Criteria First**
   - Convert vague requests into concrete, verifiable numbers or invariants before editing:
     - Performance: e.g., Go benchmark ns/op & allocs/op, mobile frame time / zero idle rAF, initial route jump = `0px`.
     - Reliability: e.g., `0` lint warnings, `0` tsc errors, `100%` tests passing across Go/Client/Swift, `0` fuzz crashes across `N` seconds.
     - Parity: e.g., identical status model & controls across Web desktop, Mobile PWA, macOS tray, and `LaPlumaCore`.
2. **Read Principles Before Designing**
   - Check `docs/PRODUCT.md`, `docs/DESIGN.md`, and `docs/SECURITY.md` so architectural choices match repository standards without asking trivial questions.
3. **Execute End-to-End with Tight Feedback Loops**
   - Measure baseline → implement cleanly (reusing existing shared modules rather than duplicating) → run `./scripts/verify.sh` → re-measure against target → repeat until every metric passes.
   - For broad codebase audits or multi-lens reviews, fan out read-only `research` subagents in parallel instead of doing slow serial sweeps.
4. **Self-Review Before Handing Back**
   - Run `./scripts/review-check.sh` and apply the `review` skill rubric on your own diff before declaring completion.
   - If UI changed, visually verify desktop + mobile dark/light via `ego-browser`.
5. **Only Escalate When Genuinely Needed**
   - Pause and ask the user ONLY for:
     - Irreversible architectural trade-offs or product UX choices not covered by `docs/PRODUCT.md` / `docs/DESIGN.md`;
     - Any action gated by `AGENTS.md` / `docs/SECURITY.md` (real combat, sanity consumption, notifications, MAA updates, `.github/` edits, git commits/pushes).

## Ready-to-Use High-Leverage Goal Prompts for La Pluma

- **Full-Repo Quality & Fuzz Hardening**: *"Run `./scripts/weekly-chores.sh`, triage every fuzz crash, flaky test, dead code path, or boundary violation across Go/Client/Swift, fix them with regression tests, and verify `./scripts/verify.sh --all` passes."*
- **Measurable Performance Sprint**: *"Profile the slowest Go benchmarks and client hot paths (bundle/render/scroll), optimize allocations and frame latency with before/after numbers, and verify zero visual or test regressions."*
- **Cross-Platform Feature Delivery**: *"Design and implement `<feature>` end-to-end across Go backend, Web/PWA client, and `LaPlumaCore` Swift package, reuse existing state/UI primitives, run `./scripts/verify.sh --all` and `./scripts/review-check.sh`, and only ask me on major UX/architecture trade-offs."*
- **Multi-User Isolation & Device Pool**: *"Design and implement per-run device preview authorization (`scrcpy`/WebRTC scoped to run owner or admin) with unit/integration tests covering unauthorized access rejection and clean handoff."*
