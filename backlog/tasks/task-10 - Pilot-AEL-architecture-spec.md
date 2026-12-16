---
id: TASK-10
title: Pilot AEL architecture spec
status: In Progress
assignee: []
created_date: "2026-12-16T04:42:24Z"
labels: []
dependencies: []
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Evaluate whether a machine-checked .ael/ spec catches real boundary and contract breaks in this repository at an acceptable maintenance cost.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [x] #1 ael check --strict --depth passes on the repository
- [x] #2 CI fails a pull request that breaks a declared service boundary or locked contract
- [ ] #3 CODEOWNERS assigns review for .ael/ and .github/; branch protection must require it after merge
- [x] #4 A written evaluation recommends keeping or dropping AEL

<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->

1. Run ael setup and draft ownership-only components
2. Reconcile against imports and add intent-backed forbids
3. Deepen the weather service by risk and lock
4. Add the CI gate and CODEOWNERS
5. Probe true and false errors and write the evaluation

<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->

Approach: ael setup, an ownership-only draft, ael reconcile, intent-backed forbids, then weather contracts at R2. `ael check --strict --depth` passes with 0 errors and 0 warnings in 0.05 s.

Boundaries: services couple only through the broker (broker tracing, and the per-node deployment that the README and docker-compose.yml intend), services never import server.ts or tooling, production never imports msw (README), and logger stays a leaf and never imports msw. Mutation probes caught 7 of 7 forbidden imports, including dynamic `import()` and `require()`.

Contracts: the weather Zod schemas, validateParams and getMoleculerConfig are signature-locked. The weather invariants are bound to the oracle file, three unit tests and the Playwright weather suite. Whole service-schema objects are not anchored: their signature is the whole body, so a log or comment edit then fails the strict check.

Limits: AEL does not see `ctx.call` or `broker.call`, so service-to-service calls through the broker are not checked. Test directories cannot be owned. Forbids are not transitive: an msw import in logger.ts passed until logger forbade msw itself, although services load the logger. The 5 second upstream timeout is not locked.

CI: `.github/workflows/ael.yml` runs `ael check --yes --strict` against the merge base and writes `ael diff` to the step summary. A local run of the script failed a follow-up PR with a forbidden import (exit 1) and a spec edit without `--yes` (exit 3). CODEOWNERS covers `/.ael/` and `/.github/`. AC #3 stays open until branch protection requires Code Owner review and the AEL job.

Files: `.ael/{kcl.mod,.gitignore,system.k,ael.lock}`, `.github/workflows/ael.yml`, `.github/CODEOWNERS`, `.agents/skills/ael/`, `.claude/skills/ael/`.

Evaluation: true errors were 7 of 7 forbidden imports, schema bound and nullability changes, a renamed bound test and an edited oracle file. False errors were whole-object anchors failing on log or comment edits, `tests/**` being unownable, and new ignore patterns reported as breaking in `ael diff`. `ael contract <file>` gives useful context: forbidden imports with reasons, locked symbols, errors, invariants and the tests to rerun. Maintenance is about 240 lines of KCL plus an `ael lock` and Code Owner review when an anchored schema or bound test changes.

Recommendation: keep AEL on a trial basis, limited to import boundaries and a few narrow anchors. Drop it if broker calls (`ctx.call`) are the coupling that matters, because AEL cannot check them.
<!-- SECTION:NOTES:END -->
