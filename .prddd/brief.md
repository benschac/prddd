## How to build these tasks in this repo

Build the tasks above in the order given. The plan's part above says what to build; these steps say how this repo works. AGENTS.md has the rest.

1. **Read only what you need.** Read the spec line ranges listed for each task, not `.prddd/spec.md` or `.prddd/manifest.json` whole. A done-when statement marked "DRAFT, nobody has agreed to this" is not settled: build toward it, and list each one you relied on in the pull request so the owner can confirm it.
2. **Claim the work.** Run `pnpm tasks`. If a board thread already claims any of these tasks, stop and say so. Otherwise post one thread for them all: `vercel board post prddd/work "Starting <first task> stack" --label tasks=<every task ID above> --label branch=<first branch> --as <your name>`.
3. **One worktree, one stack.** `git fetch origin`, then `git worktree add ../cairn-<first task> origin/main`. Each task's branch is the one the brief names, on top of the task before it; create them with `gt create` or `gt track`, never `gh pr create`. Do not use `git stash`.
4. **Write Effect code.** Follow AGENTS.md: the core modules instead of native methods, ports in `packages/contract` and `packages/core`, adapters outside. Run the scans in `.agent_sources/effect/checklist.md` over your diff before each commit.
5. **Tests that can fail.** Prefer a property (`it.prop` with contract schemas). Break the behaviour, watch the test fail, restore it. Run the tests your change touches; leave the full `pnpm check` to the owner.
6. **One commit per task,** ending with exactly the trailers listed for it above. Never pass `--no-verify`, never amend a pushed commit, never force push. When a hook refuses a commit, fix the cause.
7. **Gated tasks** are built like any other but land only after the owner runs `prd approve`. Say in the pull request which paths gate it.
8. **No secrets in the repo.** No token, secret or client ID in code or an env file. A new repository variable or secret goes into `.github/workflows/ci.yml` by name, with the others, and the pull request tells the owner to set it.
9. **Review by a second model.** On each branch run `codex review --base <the branch below it, or main> -c 'model="gpt-6.2-sol"' -c 'review_model="gpt-6.2-sol"' -c 'model_reasoning_effort="high"'`. Fix what breaks the task's spec sections, the Effect checklist or a test that cannot fail, then run it once more. Stop after the second round.
10. **Submit.** `gt submit --stack --publish --no-interactive`. Each pull request says what it builds, linked with `pnpm -s prd link <section> <task>` rather than a file path; the draft statements it relied on; and what the review found, what was fixed and what was left and why.
11. **Report.** Reply in your board thread with the pull request URLs, which tasks wait on `prd approve`, and anything you could not do, in a reply that starts "Stopping".
