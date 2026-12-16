---
name: ael
description: Use when working in a repository with an `.ael/` spec, authoring one for an existing codebase, or starting a spec-first project.
---

- **Steady state (`.ael/` is committed):** Orient with `ael map`. Before editing a file, run `ael contract <file>` and obey its boundaries, locked symbols, and verifiers (`ael inspect <id>`, `ael history <id>`). Run `ael check` after editing. If the user asks you to change a committed `.ael/` and hooks block with `model/readonly-spec`, stop and ask them to restart the session with `AEL_ARCHITECT=1` (or to accept the change with `git -c ael.architect=true commit`). Never pass `ael check --yes` yourself.
- **Existing code (brownfield onboarding):** Read `ael doc onboarding` first. Follow its meet-in-the-middle reflexion loop: form a top-down hypothesis → gather bounded facts with `ael scan` → run `ael init` if `.ael/kcl.mod` is missing and write an ownership-only draft → iterate with `ael reconcile` → add intent-backed `forbids` and deepen by risk (R0–R4) → verify with `ael check --strict --depth` and `ael lock`.
- **New project (greenfield, spec-first):** Run `ael init` if `.ael/kcl.mod` is missing, author `.ael/system.k` before code, verify with `ael check`, and add `impl.Bind` as code lands.

Use `ael doc` for the offline reference (`onboarding`, `authoring`, `workflow`, `schema`, `<Kind>`, `rules`, `languages`).

<!-- ael-managed-skill: a14b044534065896 -->
