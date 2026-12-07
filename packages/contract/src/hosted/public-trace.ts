import { Schema } from "effect";
import { StatusEvent } from "../events.ts";
import { HumanGate } from "../manifest.ts";
import { Trace, TraceTask } from "../trace.ts";

// What an anonymous reader of a public PRD may see of its plan (`spec.hosted-launch.visibility`).
// Each schema below is an allow-list: the hosted server's `publicTraceOf` encodes through them, and
// encoding drops every key a schema does not declare, so a field added to the trace later stays
// private until it is listed here. Code, agent transcripts and repository access are never part of
// a public PRD. The viewer decodes the plan a signed-out reader is sent with `PublicTrace`.

const task = TraceTask.fields;

/** The one gate reason that names no file: a `path:` reason would publish a path in the repository. */
export const PublicGateReason = Schema.Literal("tag:human");

/** A gate as a public reader sees it: whether it waits for a human, without its `path:` reasons. */
export const PublicGate = Schema.Struct({
  reasons: Schema.Array(PublicGateReason),
  required: HumanGate.fields.required,
});
export type PublicGate = typeof PublicGate.Type;

/** A task's event without its `detail`, and without its `actor`, which can name a person. */
export const PublicEvent = Schema.Struct({
  model: StatusEvent.fields.model,
  reasoning: StatusEvent.fields.reasoning,
  status: StatusEvent.fields.status,
  taskId: StatusEvent.fields.taskId,
  ts: StatusEvent.fields.ts,
});
export type PublicEvent = typeof PublicEvent.Type;

/**
 * A task with its status, model and reasoning, its place in the stacks (`branch`, `parent`,
 * `dependsOn`) and the sections it builds. Its commits are only a count, so their sessions stay out
 * with them; its files and worktree are left out.
 */
export const PublicTask = Schema.Struct({
  branch: task.branch,
  /** How many commits the task has; the commits themselves are not public. */
  commitCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  dependsOn: task.dependsOn,
  events: Schema.Array(PublicEvent),
  gate: PublicGate,
  humanGate: PublicGate,
  id: task.id,
  model: task.model,
  parent: task.parent,
  prdSections: task.prdSections,
  reasoning: task.reasoning,
  specSections: task.specSections,
  status: task.status,
  title: task.title,
});
export type PublicTask = typeof PublicTask.Type;

/** A plan's trace as anonymous readers of a public PRD get it: the spec, each section's status and the tasks. */
export const PublicTrace = Schema.Struct({
  feature: Trace.fields.feature,
  sections: Trace.fields.sections,
  spec: Trace.fields.spec,
  tasks: Schema.Array(PublicTask),
});
export type PublicTrace = typeof PublicTrace.Type;
