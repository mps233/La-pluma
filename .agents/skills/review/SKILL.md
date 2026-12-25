---
name: review
description: >-
  Automated multi-angle code review workflow for La Pluma diffs and PRs.
  Audits correctness, safety/security, design/motion compliance, mobile performance,
  and test coverage against docs/PRODUCT.md, docs/DESIGN.md, docs/SECURITY.md, and AGENTS.md.
---

# La Pluma Automated Code Review Workflow

Use this skill to perform a rigorous, repeatable automated review of the current working tree diff, staged changes, or a branch/PR diff before shipping.

## 1. Run Static & Boundary Checks First

Verify that no secrets, `data/`, `.env*`, or unrequested `.github/` edits appear in `git status` / `git diff`, and run the relevant checks from `AGENTS.md`:

```bash
(cd go && test -z "$(gofmt -l .)" && go vet ./... && go test ./...)
npm run lint --prefix client
(cd client && ./node_modules/.bin/tsc --noEmit)
NODE_OPTIONS=--no-experimental-webstorage npm run test --prefix client -- \
  src/services/apiBoundary.test.ts \
  src/styles/themeColorBoundary.test.ts \
  src/styles/tokenLayerBoundary.test.ts \
  src/styles/designGuardBoundary.test.ts \
  src/styles/controlGeometryBoundary.test.ts \
  src/styles/shellMotionBoundary.test.ts
```

Never modify `.github/` or commit/push unless explicitly requested.

## 2. Review Rubric (Inspect Actual `git diff`)

Read the full diff and check every changed file against these 5 lenses (for large diffs across Go + Client + iOS, fan out read-only `research` subagents by lens):

1. **Correctness & State Sync (`docs/PRODUCT.md`)**
   - Are run status, step progress, and recent history sourced from one canonical state model?
   - Are concurrency primitives, timers, observers, and React effects cleaned up properly (no stale closures, stuck optimistic states, or leaked listeners)?
   - Are edge cases handled (empty lists, disconnected devices, offline backend, rapid double-taps, race conditions)?
2. **Safety & Security (`AGENTS.md`, `docs/SECURITY.md`)**
   - Zero accidental combat triggers, sanity consumption, notifications, MAA updates, or config deletions.
   - Zero secrets, tokens, or `data/` files exposed.
   - Untrusted inputs validated (path traversal, parser bounds, auth/ownership checks).
3. **Design & Motion Compliance (`docs/DESIGN.md`)**
   - No card-inside-card nesting, no noisy dividers over flat tinted surfaces, no badges blocking primary visual gauges.
   - Consistent alignment across variable-length labels; clean hover vs selected separation; zero layout jump on initial load.
   - Strictly tokenized CSS (passes all 6 boundary suites); honors `prefers-reduced-motion: reduce`.
4. **Mobile & WebKit Performance**
   - No `box-shadow` + `overflow: hidden` + `backdrop-filter` combined on the same iOS WebKit popup element.
   - `touch-action: none` on `tabs`/`segments` tracks; no continuous idle rAF loops or full-page rescans during scroll/lens animations.
5. **Verification & Tests**
   - Every bug fix or behavior change has a regression test or explicit verification command proving it works.

## 3. Output Format

Report findings sorted by severity (**Critical / High / Medium / Low**), referencing exact `file://` links with line numbers, explaining the concrete failure mode, and proposing the minimal fix. If no issues are found, state explicitly what was verified and any residual risks.
