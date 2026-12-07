# prddd — Vision

## What it is

prddd is a shared workspace for building from PRDs. People write and discuss
intent, turn it into a spec and a stack of branches for agents to build, and
share progress. Each PRD section traces to its commits and the agent session
that wrote them. A PRD is useful before it has code or a generated plan.

The PRD is where a team stays in sync on a feature. An engineering manager sees
who contributed what and where someone needs help. Product sees which agreed
behaviour is done and which decision is holding up the rest. A business
teammate reads the same update in the language of the feature, without a
checkout or an agent chat.

## Who it is for

Teams building with agents: engineers running agent-heavy, stacked-diff
workflows, and the product managers and business collaborators working beside
them. RinkSide is the dogfood project, and prddd is built with prddd.
Hosted signup at [prddd.com](https://prddd.com) is the primary experience, with
the source public and self-hosting available for people who want to operate it.

## What has to work first

A team finishes one real feature together in a shared workspace. A teammate
signs in, joins the team workspace, finds the feature's PRD and returns to the
same private room by link. The room holds the agreed requirements, the
discussion and the progress reported from the connected repository. An
engineer opens the PRD, acts on the next task or decision and sees the result
there.

Around that: workspaces and PRDs with GitHub-style addresses, members and
guests with whole-document permissions, agents with their own revocable
credentials, public and private PRDs, comments, PRD-to-PRD links, and basic
revision history and restore. The PRD's Hosted launch section defines the
release gates.

`prd plan` remains the implementation path: one command turns a PRD into a
spec and a stack I'd approve, with every task linked to a PRD section and the
risky ones gated.

## Presence, from the first step

prddd is multiplayer. A participant can be a human or an agent. Launch includes
presence, durable discussion and live agent progress. Basic document saves
detect conflicts and preserve drafts. Simultaneous text editing and automatic
offline merging can follow without blocking useful collaboration.

## Code and sessions stay with the team

A reader follows a requirement to the diff that built it and the session that
wrote it. Locally that needs nothing hosted: sessions are redacted and kept in
the checkout's `.prddd/prddd.db`, and `prd serve` opens them beside the code.

On the hosted PRD, code shows only to readers its code-sharing permission
allows. A public repository's code is read from GitHub. A private repository's
diff comes from a teammate's running `prd connect`, passes through to the
reader and is never stored, cached or logged. prddd needs no access to the
repository, and a team can check that claim against the public source rather
than take it on trust.

Model API keys come from the user's own environment and are never stored.
Redaction keeps them out of session logs.

## What it is not

- Not a rich block editor; basic markdown editing is enough for launch.
- Not an orchestrator. It wraps the one a team already has.
- Not a task manager.
- No agent chat, agent-to-agent inbox or cloud-hosted agent execution in v1.
  Agents run on their own machines and report into the workspace.
- No section-level or revision-specific sharing in v1. Guests receive access
  to whole PRDs; comments inherit the document's visibility.
- No Google Docs-style visual history or simultaneous text editing in v1.
- Small features skip it.

## How I'll know it's working

- I start real RinkSide features from a PRD, not the terminal.
- Midway through a feature, a second engineer picks up work or reviews a
  blocked task from the PRD without asking the first for a recap.
- A product or business teammate gives a status update and names the next
  decision from the PRD alone.
- The team chooses the PRD again for its next feature.
- Any PRD section reaches its diff and its session in two clicks or fewer.
- Migrations always stop for my approval.
- Someone else runs it on their own repo.
- Someone signs up without a checkout, shares their own PRD and gets feedback.
- A guest can read one invited PRD without seeing other private workspace data.
- I build a prddd feature with prddd: its own PRD, spec and stack go through
  `prd plan`, and its PRD is the public front page of prddd.com.

## Stack and deploy

The primary product is a hosted Cloudflare application, provisioned with
Alchemy and live at prddd.com. Effect supplies the core, policy services and
CLI; Effect UI supplies the workspace and reader. Shared D1 holds accounts,
membership and the PRD directory; each PRD's Durable Object owns its
revisions, discussion and events, with R2 for large bodies. The demo
build retires: prddd.com's front page becomes prddd's own public PRD, synced
from `main` by CI.

The CLI and local viewer connect repositories and agents to the workspace and
remain useful independently. A supported self-hosted team deployment uses the
same product and permission model in the operator's own Cloudflare account.
Later, a workspace's data could live in the customer's own Cloudflare account
while prddd.com keeps sign-in and the screens.

Alchemy Domain (`@alchemy.run/domain`) is something we are very interested in:
it models a domain as commands, aggregates and events, and builds each piece as
its own layer. We intend to use it to assemble our infrastructure.

People using the managed service need no deployment or Cloudflare account.
Local previews and tunnels remain development options, not the hosted signup
experience or a substitute for authenticated team access.

## State machines

A task's lifecycle is the core machine: `pending`, `running`,
`blocked_on_human`, `failed`, `done`, `landed`, and `stale` in v2. Gate
approval, an orchestrator run, the room and the v2 rebase flow are machines
too.

Machines use XState v6 beta with `@xstate/effect`. Machine context and events
are defined as Effect Schema, the same schemas the contract package exports. One
set of types covers files, machines and the viewer.

Schemas cross into XState as Standard Schema. `@xstate/effect` does that
conversion, so a machine takes the contract's Effect Schemas directly.

## Verification and testing

- **TLA+** for the parts where concurrency can go wrong: no child task starts
  before its gated parent is approved, statuses always converge, and a rebase
  only touches the affected chain.
- **Property-based tests:** section IDs round-trip, `ids` is idempotent, and
  status derivation gives the same result whatever order events arrive in.
- **Model-based tests:** generated from the task machine.
- **Mutation testing:** on gate detection, status derivation and redaction,
  since those are the parts where a silent bug costs you.

## Repo and builds

A public, source-available monorepo, run with Turborepo:

- `contract`: the shared Effect Schemas
- `core`: pure logic and the machines
- `cli`: the `prd` command and the local server
- `viewer`: the reader and the hosted workspace
- `hosted`: the Cloudflare app behind prddd.com
- `docs` and `site`
- `adapters` (Claude subagents, Pi), still to come
