# prddd

prddd turns a markdown PRD into a spec and a stack of branches for agents to
build. Each PRD section traces to its commits and the agent session that wrote
them, so anyone reading the PRD can follow a requirement to the code that
implements it. The trace works locally too: session logs are redacted and kept
in the checkout's `.prddd/prddd.db`, and `prd serve` opens the session behind
any commit, with no hosted account.

- **Hosted:** [prddd.com](https://prddd.com) is a shared workspace where people
  write and discuss PRDs, share them publicly or privately, and follow agent
  progress. No checkout or Cloudflare account needed.
- **Local:** the `prd` CLI plans a PRD in a Git checkout, tracks the stack
  agents build from it, and serves a viewer that links each section to its
  tasks, diffs and sessions.

[VISION.md](VISION.md) says what prddd is for and what it is not.
[AGENTS.md](AGENTS.md) says how work on this repository is done and checked.
prddd is built with prddd: its own PRD is [.prddd/prd.md](.prddd/prd.md) and its
spec is [.prddd/spec.md](.prddd/spec.md).

## Contents

- [How it works](#how-it-works)
- [Quick start](#quick-start)
- [The CLI](#the-cli)
- [What lives in `.prddd/`](#what-lives-in-prddd)
- [Repository map](#repository-map)
- [Architecture](#architecture)
- [Development](#development)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [License](#license)

## How it works

1. **Write the PRD.** `.prddd/prd.md` holds the goal, the requirements someone
   can verify and what is out of scope. Every heading and list item gets a
   stable section ID such as `{#prd.viewer.stacks}`; `prd ids` assigns them.
2. **Plan.** `prd plan` asks a planner model (the Claude CLI by default, or
   the Codex CLI or an API provider) to draft "done when" statements, then a
   spec, then a stack of tasks. A person reviews twice: the spec against the
   PRD, then the tasks, their files, dependencies and gates. The result is
   `spec.md`, `spec.json` and `manifest.json`.
3. **Judge.** A decision model checks the plan: does each task match its
   sections, is it the right size, is it one feature. `prd lint` checks
   coverage, IDs, stacks and gates without a model.
4. **Build.** An orchestrator (yours; prddd is not one) starts ready tasks on
   their branches. It appends `running`, `done`, `failed` and
   `blocked_on_human` events to `events.jsonl`, and every commit carries
   `Prddd-Task` and `Prddd-Section` trailers.
5. **Gate.** Tasks that touch risky paths, such as migrations, stop at
   `blocked_on_human` until a person runs `prd approve`.
6. **Trace.** `prd status` derives each task's state from Git and the events.
   A task lands when the target branch reaches one of its commits. `prd serve`
   opens the viewer, where a PRD section reaches its diff and its session in
   two clicks.
7. **Share.** `prd connect` links a checkout to a hosted PRD and syncs the PRD,
   spec, plan and events both ways, so the team can follow progress on the web.

## Quick start

Requirements: Node 24 or later and pnpm 11 (the version is pinned in
`package.json`'s `packageManager`). The CLI is not published to npm yet;
run it from a checkout.

```sh
pnpm install          # also installs the commit hooks
pnpm prd --help       # the CLI, run from source
pnpm dev              # the checkout viewer, the presence server and the hosted app
pnpm check            # every check: types, lint, format, tests, build
```

To plan a PRD in another repository, run `prd init` there, write
`.prddd/prd.md`, then `prd plan`. [Getting started](apps/docs/pages/01-getting-started.md)
walks through it.

## The CLI

`packages/cli` builds the `prd` command. Run `pnpm prd <command> --help` for
the flags of each.

| Command           | What it does                                                                             |
| ----------------- | ---------------------------------------------------------------------------------------- |
| `init`            | Create `.prddd/` with a PRD template, an events log, a config and the agent files        |
| `doctor`          | Check Git, the project configuration, the planner and the agent files                    |
| `ids`             | Assign missing section IDs in `prd.md` and `spec.md` and number statements               |
| `plan`            | Write `spec.md` and `manifest.json` from `prd.md`, asking for a decision after each step |
| `judge`           | Judge the spec and manifest again and write `judgments.json`                             |
| `label`, `labels` | Record a person's answer to a judged question, and work with those labels                |
| `lint`            | Check the plan's section IDs, coverage, stacks and gates                                 |
| `status`          | Print each stack with its tasks' status, then the warnings (`--json` for orchestrators)  |
| `brief`           | Print the prompt an agent starts the named tasks from                                    |
| `approve`         | Record a person's approval of a task waiting at a gate                                   |
| `note`            | Add a note or a review finding anchored to a section, task, file or line, or resolve one |
| `link`            | Print a viewer link to a section, task, commit, file or line                             |
| `session`         | Store and allocate redacted agent session logs and their usage                           |
| `stats`           | Report task outcomes, attempts, cost and routing decisions                               |
| `serve`           | Serve the viewer, the trace API and presence                                             |
| `watch`           | Watch the run in the terminal, read-only                                                 |
| `connect`         | Connect this repository to a hosted PRD and sync it (`prd connect sync --watch`)         |
| `mcp`             | Serve the same operations to an MCP client over stdio                                    |
| `admin`           | Back up and restore a hosted deployment                                                  |

Agents can use the CLI from a shell or through `prd mcp --repo <path>`. The
[agent guide](apps/docs/pages/10-agents.md) and the
[CLI skill](packages/cli/skill/prddd/SKILL.md) cover both.

## What lives in `.prddd/`

One plan per repository, kept in the main checkout and shared by its worktrees.

| File             | Holds                                                                           | Committed |
| ---------------- | ------------------------------------------------------------------------------- | --------- |
| `prd.md`         | The PRD, written by people                                                      | yes       |
| `spec.md`        | The technical spec, generated and editable                                      | yes       |
| `spec.json`      | The spec's index: each section and the PRD sections it implements               | yes       |
| `manifest.json`  | The plan: tasks with their branch, parent, dependencies, spec sections and gate | yes       |
| `judgments.json` | The decision model's verdicts on spec sections, tasks and the stack             | yes       |
| `events.jsonl`   | Append-only status events from the orchestrator                                 | yes       |
| `config.json`    | Settings: gate paths, planner, judge, verify command, task categories           | yes       |
| `connect.json`   | The hosted PRD this checkout is connected to                                    | optional  |
| `prddd.db`       | SQLite: session logs, usage, notes, planning decisions, the operation journal   | no        |
| `runs/`          | One folder per planning run, with each call's prompt and reply                  | no        |

The manifest is the plan only: status, commits and sessions are derived from
Git, the events and `prddd.db` each time. The file formats are documented in
[the PRD file](apps/docs/pages/15-prd-file.md), [the spec file](apps/docs/pages/16-spec-file.md)
and [the trace database](apps/docs/pages/17-trace-database.md).

## Repository map

A pnpm workspace run with Turborepo. Nearly all of it is
[Effect](https://effect.website) code.

### Packages

| Package                                  | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`packages/contract`](packages/contract) | The Effect Schemas every other package shares: section IDs, manifest, events, trailers, trace, sessions, config, judgments, links, and the hosted API (`@prddd/contract/hosted`). Also publishes JSON Schema (`schema/`) and a plain JavaScript entry, `@prddd/contract/js`, that orchestrators use to find the workspace, read the manifest and append events.                                                                                         |
| [`packages/core`](packages/core)         | Pure logic with no IO: parsing sections and IDs, gates, stack order, lint, status derivation and rollup, conflict prediction, redaction, judging questions, briefs, stack diagrams, and the XState machines (task, room, refinement, plan prompts). Jobs that need disk, Git or a model are `Context.Service` ports declared here. Import by subpath, e.g. `@prddd/core/sections`.                                                                      |
| [`packages/cli`](packages/cli)           | The `prd` command and everything that runs on the user's machine. Implements core's ports: Git through `git` subprocesses, the trace store on SQLite, the planner and judge on `effect/ai`, redaction from `.env*`. Two composition roots: `src/main.ts` (the CLI) and `src/serve.ts` (the viewer, trace API and `/presence` WebSocket). Also the MCP server (`src/mcp/`), the terminal view (`src/watch/`) and the hosted client behind `prd connect`. |

### Apps

| App                          | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`apps/viewer`](apps/viewer) | The browser UI, one [Effect UI](https://github.com/Effect-TS/ui) component with a Schema Model, fact-named Messages, one `update` and one `view`. It has two builds: the checkout reader that `prd serve` hosts (PRD, spec, stacks, diffs, sessions, cost, notes, search, command menu) and the hosted workspace (`src/hosted/`: directory, editor, discussion, history, sharing, settings). [EFFECT-UI.md](apps/viewer/EFFECT-UI.md) has its conventions. |
| [`apps/hosted`](apps/hosted) | The hosted app behind prddd.com, declared in [`alchemy.run.ts`](apps/hosted/alchemy.run.ts). One Cloudflare Worker (`src/worker.ts`) serves the HTTP API (`src/http/`), sign-in, invitations, billing and the viewer's hosted build. D1 holds accounts, workspaces, membership and the PRD directory (`src/d1/`); each PRD is a Durable Object room (`src/room/`) that owns its revisions, discussion, plan and events; R2 holds large bodies.             |
| [`apps/docs`](apps/docs)     | The user documentation. Markdown pages in [`pages/`](apps/docs/pages) plus the contract's generated API reference, built with Vite and staged into the viewer under `/docs`.                                                                                                                                                                                                                                                                               |
| [`apps/site`](apps/site)     | A small Alchemy stack for the Cloudflare AI Gateway the planner's API calls go through, for logs and spend.                                                                                                                                                                                                                                                                                                                                                |

Dependencies point one way: `contract` ← `core` ← `cli`, `viewer`, `hosted`.
`contract` and `core` take plain values and do no IO; lint rules refuse Node,
platform, SQL, AI and transport imports there.

### Scripts and tooling

| Path                                                                                         | What it is                                                                                         |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| [`scripts/gate`](scripts/gate)                                                               | `pnpm check`: runs every check and records which commits passed                                    |
| [`scripts/guard`](scripts/guard)                                                             | The policy that stops agents skipping hooks; run by Claude Code before every shell command         |
| [`scripts/trailers`](scripts/trailers)                                                       | The `commit-msg` hook that requires `Prddd-Task` and `Prddd-Section` trailers on a task's branch   |
| [`scripts/tasks`](scripts/tasks)                                                             | `pnpm tasks`: every unfinished task as claimed, ready or blocked, from the manifest, PRs and board |
| [`scripts/land`](scripts/land)                                                               | `pnpm land`: whether a stack of PRs can land on `main` with one fast-forward push                  |
| [`scripts/dev-hosted`](scripts/dev-hosted)                                                   | `pnpm dev:hosted`: runs the hosted stack locally and seeds it                                      |
| [`scripts/demo-trace`](scripts/demo-trace)                                                   | `pnpm demo-trace`: rebuilds the sample trace the docs and viewer tests use                         |
| [`scripts/effect-api`](scripts/effect-api), [`scripts/agent-sources`](scripts/agent-sources) | Refresh the Effect and XState indexes agents search                                                |
| [`lint/`](lint)                                                                              | An oxlint plugin that steers code toward Effect's core modules                                     |
| [`docs/`](docs)                                                                              | Design notes for contributors, such as [reading the state machines](docs/state-machines.md)        |
| `.agent_sources/`                                                                            | Indexed upstream docs and source (Effect, XState, Effect UI, ratstack) for agents; see AGENTS.md   |
| `.claude/`, `.agents/`                                                                       | Claude Code settings, hooks and project skills                                                     |

## Architecture

**Ports inside, adapters outside.** `contract` defines the data, `core`
decides what it means, and the CLI and the Worker do the IO. A lifecycle is an
XState 6 machine built with `@xstate/effect`, whose context and events are the
contract's Schemas, so one set of types covers files, machines and the viewer.
A task moves through `pending`, `running`, `blocked_on_human`, `done` and
`landed`; [reading the state machines](docs/state-machines.md) maps every
workflow to its transition rules.

**Locally**, the CLI reads `.prddd/` from the main checkout, Git for branches,
commits and trailers, and `prddd.db` for sessions and notes, and derives the
trace the viewer shows. `prd serve` also runs a presence room, so people and
agents reading the same checkout see each other.

**Hosted**, one Worker serves every workspace. D1 holds the directory; each PRD
has a Durable Object with its own SQLite history, discussion and event log,
and pushes live updates to readers over WebSockets. `prd connect sync` carries
a checkout's PRD, spec, plan and events into that room. The whole stack is
declared once in Alchemy, which deploys it and runs it locally in workerd.

**Stack:** TypeScript on Node 24, Effect 4 (Schema, services, `effect/cli`,
`effect/ai`, SQL), XState 6, Effect UI, Cloudflare Workers, D1, Durable
Objects and R2, Alchemy, Vitest with `@effect/vitest`, oxlint and oxfmt,
Turborepo, lefthook and Graphite.

## Development

| Command                        | What it does                                                                 |
| ------------------------------ | ---------------------------------------------------------------------------- |
| `pnpm dev`                     | The checkout viewer and presence server, beside the hosted app               |
| `pnpm dev:hosted`              | The hosted app alone (`--reset` wipes its data)                              |
| `pnpm prd <command>`           | The CLI from source                                                          |
| `pnpm check`                   | Every check: types, lint, format, tests, the docs build and the index checks |
| `pnpm check:commit`            | What the `pre-commit` hook runs: types, lint and formatting                  |
| `pnpm check:watch`             | The commit checks on every save                                              |
| `pnpm fix`                     | Apply oxlint fixes and format with oxfmt                                     |
| `pnpm --filter <package> test` | One package's tests                                                          |
| `pnpm tasks`                   | Which planned tasks are claimed, ready or blocked                            |
| `pnpm land --branch <top>`     | Whether a stack can land on `main`                                           |

GitHub Actions does not run on pull requests. Each push to `main` runs
`pnpm check`'s tasks and deploys the hosted app and the site.

### Running the hosted app locally

`pnpm dev` starts the hosted app on your machine, beside the checkout viewer:
the Worker, its database and bucket, and the hosted viewer. `pnpm dev:hosted`
starts the hosted app alone. Neither needs a Cloudflare account, a deploy or a
secret. Run one of them, not both: one checkout runs one stack, and a second
start stops with "prddd hosted is already running here" and the address to open.

Once the stack answers, the terminal prints its address and the people to sign
in as. Under `pnpm dev` each line starts with `@prddd/hosted:dev:`.

```text
prddd hosted, running locally
  open     http://localhost:<port>
  worker   http://localhost:<port>
  data     .prddd-dev/hosted   (pnpm dev:hosted --reset starts from nothing)
  sign in as
    owner   owner@prddd.test
    member  member@prddd.test
    guest   guest@prddd.test
  Enter an address on the sign-in screen. Its link is printed here.
```

#### Signing in as a seeded person

1. Open the address on the `open` line. Each worktree has its own port.
2. Enter one of the three addresses on the sign-in screen. The screen says it
   sent a link, but a local stack sends no email.
3. The terminal running the stack prints the email instead, as one line. Search
   it for `mail to`:
   `mail to member@prddd.test · Sign in to prddd · http://localhost:<port>/…`
4. Open that link in the same browser. It works once and expires in five
   minutes; ask for another if it has.

The first start seeds a workspace, Acme, with two PRDs. Each has three
revisions and a comment thread.

| Address             | Who they are                                                         |
| ------------------- | -------------------------------------------------------------------- |
| `owner@prddd.test`  | Owns Acme. Created both PRDs.                                        |
| `member@prddd.test` | A member of Acme. Sees both PRDs.                                    |
| `guest@prddd.test`  | Invited to Roadmap only, and may comment. Launch plan is not listed. |

Roadmap is public and Launch plan is private. To be two people at once, use a
second browser profile or a private window.

#### GitHub and Google sign-in

Email is the only way in until you add your own OAuth app. Put its credentials
in `apps/hosted/.env.local`, which git ignores:

```sh
GITHUB_CLIENT_ID=...
GITHUB_CLIENT_SECRET=...
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
```

A provider is offered only when both of its values are set. Restart the stack;
it prints the callback address to register with each provider,
`http://localhost:<port>/api/auth/callback/<provider>`. The port is the
worktree's, so register the one your stack prints.

#### Starting over

The data stays in `.prddd-dev/hosted/` between runs. Stop the stack with
Ctrl-C and run `pnpm dev:hosted --reset` to delete it and seed again.

## Documentation

The user guide lives in [apps/docs/pages](apps/docs/pages):

| Page                                                                                                                                             | Covers                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| [Getting started](apps/docs/pages/01-getting-started.md)                                                                                         | `prd init`, a first plan, lint and status               |
| [Section IDs](apps/docs/pages/02-section-ids.md)                                                                                                 | How PRD and spec sections are named and kept stable     |
| [Planning](apps/docs/pages/03-planning.md)                                                                                                       | Planners, the two reviews, planning again and in parts  |
| [Judging](apps/docs/pages/04-judging.md)                                                                                                         | The decision model's questions, verdicts and labels     |
| [Human gates](apps/docs/pages/05-human-gates.md)                                                                                                 | Which tasks wait for approval and how to approve        |
| [Cost](apps/docs/pages/06-cost.md)                                                                                                               | Attempts, usage and cost per verified task              |
| [Conflicts](apps/docs/pages/07-conflicts.md)                                                                                                     | Predicting conflicts and ordering tasks around them     |
| [Orchestrator](apps/docs/pages/08-orchestrator.md)                                                                                               | Writing an orchestrator adapter                         |
| [Viewer](apps/docs/pages/09-viewer.md)                                                                                                           | The viewer and deep links                               |
| [Agents](apps/docs/pages/10-agents.md)                                                                                                           | Using prddd from an agent, over the CLI or MCP          |
| [Hosted workspace](apps/docs/pages/11-hosted-getting-started.md)                                                                                 | Workspaces, sharing, and connecting a checkout          |
| [Self-hosting](apps/docs/pages/12-self-hosting.md)                                                                                               | Deploying the hosted app to your own Cloudflare account |
| [Backup and restore](apps/docs/pages/13-backup-and-restore.md)                                                                                   | `prd admin` for a hosted deployment                     |
| [Support](apps/docs/pages/14-support.md)                                                                                                         | Where to get help                                       |
| [PRD file](apps/docs/pages/15-prd-file.md), [spec file](apps/docs/pages/16-spec-file.md), [trace database](apps/docs/pages/17-trace-database.md) | The formats under `.prddd/`                             |

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md). In short:
work is planned in `.prddd/`, each task is built on its own stacked branch,
commits carry the task's trailers, `pnpm check` passes at the top of the
stack, a second model reviews each pull request, and the owner reviews before
`pnpm land` fast-forwards `main`. Contributors sign the
[Contributor License Agreement](CLA.md) once, from their first pull request.
Using prddd does not require a CLA.

## License

Copyright (c) 2026 Benjamin Schachter.

prddd is licensed under the Functional Source License, version 1.1, with
Apache 2.0 as its future license (SPDX: `FSL-1.1-ALv2`). The full text is in
[LICENSE](LICENSE). The source is public, but the FSL is not an open source
license: for two years it withholds one use, competing with prddd.

- **Commercial and internal use are permitted.** Individuals and companies may
  run, change and redistribute prddd for any purpose except a competing use,
  including inside a business on proprietary projects. Changing prddd does not
  oblige you to publish anything.
- **A competing use is not permitted.** You may not make prddd available to
  others in a commercial product or service that substitutes for prddd, that
  substitutes for another product or service the maintainer offered with it
  when that version of prddd was made available, such as a hosted prddd, or
  that offers the same or substantially similar functionality.
- **Each version becomes Apache 2.0.** Two years after a version is made
  available, you may use it under the Apache License, version 2.0, with no
  restriction on competing use.
- **Redistributing prddd keeps its terms.** A copy or a modified version you
  pass on comes with the license, or a link to it, and prddd's copyright
  notices.
- **What you build with prddd is yours.** prddd's license covers prddd's own
  code. The PRDs, specs, manifests, branches and code you write or generate
  with prddd are not put under the FSL because prddd helped make them. The FSL
  reaches your work only where it contains or is a modified version of prddd's
  code.
- **Other licensing.** If the FSL does not fit your use, for example a
  competing product or hosted service, a commercial license may be available.
  Contact the maintainer, [benschac on GitHub](https://github.com/benschac).
- **Earlier versions.** The versions published from 2026-11-25 until this
  license took effect on 2026-11-29 were offered under `AGPL-3.0-only`. Copies
  of those versions stay available under it; later versions are not offered under
  the AGPL.

Third-party code in this repository keeps its own license; see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
[LICENSING.md](LICENSING.md) records the licensing plan, the audit and the
decisions still open. This summary is not legal advice and does not change the
license: [LICENSE](LICENSE) governs.
