# Planning

Run `prd plan` after editing the PRD. The first review covers the spec. The second covers tasks, dependencies, ordering, and gates. For a narrower run, pass a heading or list-item ID from your PRD.

```sh
prd plan prd.export
prd plan --dry-run
```

The dry run plans in memory and prints totals. It can still invoke the configured planner. To stop after the spec, use `prd plan --spec`. The `--yes` option accepts both reviews, so use it only when the person responsible for the plan has explicitly authorized accepting both.

Set the planner source in `.prddd/config.json`. A CLI source uses your configured Claude or Codex executable. An API source uses the configured provider and its credentials. The flags `--source`, `--provider`, and `--model` override settings for one run.

Tell the planner about your project with `planner.context`: a list of files, each from the repository root, that it reads before writing the spec and drafting tasks. Use it for the files that say what you build with and where code goes, such as `AGENTS.md` or your framework's agent docs. Without them, the planner takes the stack from the PRD alone.

```json
{
  "version": 1,
  "planner": { "context": ["AGENTS.md", ".one/docs/README.md"] }
}
```

Every file must exist when `prd plan` calls the model, and a path cannot start with `/` or `~` or contain `..`, because the files are sent to the planner's model.

When planning again, review new coverage and the updated stack diagram in `.prddd/spec.md`. Existing tasks keep their identities. To explicitly rebuild the spec and plan from scratch, use `prd plan --respec` while all tasks are still pending. Regenerate diagrams from the plan when the dependency graph changes.
