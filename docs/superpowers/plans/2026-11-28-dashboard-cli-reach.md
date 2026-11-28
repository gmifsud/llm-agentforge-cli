# Dashboard reach: the set of execution plans

> **For agentic workers:** Do not implement this file. It is the order and the dependencies. Implement one linked plan at a time, and only after this set has been reviewed.

**Goal:** Bring the solidified command-line jobs onto the dashboard screens that already exist, without a second writer and without a worktree scan on every catalogue refresh.

**Spec:** `docs/superpowers/specs/2026-11-28-dashboard-cli-reach-design.md`

```yaml
plan:
  objective: "The dashboard shows and applies the same wiring, Nodus library, explain, set suggestion, home-folder link and tidy as the command line."
  phases:
    - name: "Read-only project truth"
      tasks:
        - id: wiring
          description: "Wiring kind, summary, fix button and on-demand worktrees"
          plan: docs/superpowers/plans/2026-11-28-dashboard-wiring.md
          dependencies: []
          estimated_time: "1d"
          priority: high
        - id: nodus
          description: "Catalogue uses planAdaptation, same as the command line"
          plan: docs/superpowers/plans/2026-11-28-dashboard-nodus.md
          dependencies: []
          estimated_time: "0.5d"
          priority: high
    - name: "Read-only answers"
      tasks:
        - id: explain
          description: "Explain one skill for one agent in one project"
          plan: docs/superpowers/plans/2026-11-28-dashboard-explain.md
          dependencies: [wiring]
          estimated_time: "0.5d"
          priority: high
        - id: suggest
          description: "Set editor fills from suggestSet; save stays set.save"
          plan: docs/superpowers/plans/2026-11-28-dashboard-set-suggest.md
          dependencies: [nodus]
          estimated_time: "0.5d"
          priority: medium
    - name: "Writes outside one project"
      tasks:
        - id: user-tidy
          description: "user.link, tidy.apply and tidy.undo through the review sheet"
          plan: docs/superpowers/plans/2026-11-28-dashboard-user-tidy.md
          dependencies: []
          estimated_time: "1.5d"
          priority: medium

  critical_path: [wiring, explain]

  risks:
    - description: "inspectRepo on catalogue refresh walks every worktree of every project."
      mitigation: "Worktrees are a separate GET, called when a project panel opens. The wiring plan tests that refresh does not call git worktree list."
    - description: "The catalogue and the command line disagree about Nodus skills until plan 2."
      mitigation: "Set suggest ships after that plan. Explain calls explainSkill, which already adapts, so it does not wait."
    - description: "tidy.apply across drives copies then removes, and a partial failure leaves both copies."
      mitigation: "The preview says so. Apply re-plans from disk. Undo stays the recovery. The page never sets includeEdited."
    - description: "A fix button offers a write the review sheet cannot do, or offers --no-preserve."
      mitigation: "wiring-fix.ts returns no button for an unknown argv and for any argv containing --no-preserve. The test table pins that."

  success_criteria:
    - "doctor and the project panel name the same wiring kind for the fixture's vault link and its other link."
    - "A catalogue refresh does not call git worktree list."
    - "A Nodus skill that needs a capability is not a library winner in the catalogue."
    - "Explain returns reaches false and lostAt delivery for a skill the vault-only link does not hold."
    - "Suggest fills editor rules and writes nothing until set.save is applied."
    - "user.link refuses to be given a replace-the-folder flag because the kind has no such argument."
    - "tidy.apply preview writes nothing, and undo puts back what apply moved."
```

Ship them in the order above. `wiring` and `nodus` may be written in parallel. `user-tidy` is last even though nothing else imports it: it is the only plan that writes the home folder and every worktree.
