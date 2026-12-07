import { slugOfTitle } from "@prddd/core/document-title";
import type { Section, Trace, TraceSection, TraceTask } from "@prddd/contract";
import { Slug, StatusEvent, TaskUsage } from "@prddd/contract";
import {
  PublicEvent,
  type PublicTask,
  type PublicTrace,
  type SharedTrace,
} from "@prddd/contract/hosted";
import { assignSectionIds } from "@prddd/core/section-ids";
import { sectionsOf } from "@prddd/core/sections";
import { Array, Option, Schema, String, Struct, pipe } from "effect";

import { PlanSnapshot } from "./plan.ts";

// A hosted PRD with no plan, as the reader reads it: a Trace with the PRD and nothing else. The
// hosted build never shows the demo's plan (spec.hosted-launch.workspace-screens).

const decodeSlug = Schema.decodeUnknownOption(Slug);

export { slugOfTitle };

/** A heading with an ID as the Trace lists it; a heading with none is not a section. */
const traceSectionOf = (section: Section): Option.Option<TraceSection> =>
  Option.map(Option.fromUndefinedOr(section.id), (id): TraceSection => ({
    human: section.human,
    id,
    keys: { context: [], defers: [], dependsOn: [], files: [], implements: [] },
    level: section.level,
    line: section.line,
    parent: Option.getOrNull(Option.fromUndefinedOr(section.parent)),
    summary: null,
    title: section.title,
  }));

/** Whether the first line with text is a level 1 heading, which is the document's title. */
export const startsWithTitle = (markdown: string): boolean =>
  pipe(
    String.split(markdown, "\n"),
    Array.findFirst((line) => String.isNonEmpty(String.trim(line))),
    Option.exists(String.startsWith("# ")),
  );

/**
 * The text the reader shows. The reader draws the text under a heading, so text that comes before
 * the first heading, or a document with no heading at all, is given the title of the PRD to sit under.
 */
const titled = (title: string, markdown: string): string =>
  startsWithTitle(markdown) ? markdown : `# ${title}\n\n${markdown}`;

/**
 * The Trace of a PRD that has no plan. A heading that has no `{#id}` gets one in what is shown (the
 * stored markdown is not changed), so every section can be opened and linked. The Trace holds no
 * spec, no task and no section status, so the reader draws no status line.
 */
export const prdTraceOf = (title: string, markdown: string): Trace => {
  const shown = assignSectionIds(titled(title, markdown), "prd").markdown;
  return {
    account: [],
    baseBranch: "main",
    feature: Option.getOrElse(decodeSlug(slugOfTitle(title)), () => Slug.make("prd")),
    judgments: [],
    notes: [],
    prd: {
      items: [],
      markdown: shown,
      path: "prd.md",
      sections: Array.getSomes(Array.map(sectionsOf(shown), traceSectionOf)),
      statements: [],
    },
    sections: [],
    spec: { items: [], markdown: "", path: "spec.md", sections: [], statements: [] },
    tasks: [],
    version: 1,
    warnings: [],
  };
};

// A HOSTED PRD WITH A PLAN
//
// A shortcut ahead of `spec.hosted-launch.whole-plan.reader`: the planned reader is drawn from the
// snapshot the plan route serves today. The snapshot leaves out what only the checkout knows (usage,
// attempts), and its public form leaves out more; each is given as none, never made up.

/** A task's usage when the snapshot carries none: no sessions and an unknown estimate. */
const NO_USAGE: TaskUsage = Schema.decodeSync(TaskUsage)({});

/** A shared task as the reader's task: the usage and attempts it does not carry are none. */
const sharedTaskOf = (task: (typeof SharedTrace.Type)["tasks"][number]): TraceTask =>
  Struct.assign(task, { attempts: [], terminal: false, usage: NO_USAGE, usageEvents: [] });

/**
 * A public task as the reader's task. Its commits are a count, and its files, worktree, events and
 * statements are not sent, so each is empty: the reader shows none of them, and no code.
 */
/**
 * A public event as the trace holds one: what it permits, decoded as an event that names no actor,
 * which the schema reads as the orchestrator's. The reader of a public plan shows no actor.
 */
const statusEventOf = (event: PublicEvent): Option.Option<StatusEvent> =>
  Schema.decodeOption(StatusEvent)(Schema.encodeSync(PublicEvent)(event));

const publicTaskOf = (task: PublicTask): TraceTask => ({
  attempts: [],
  branch: task.branch,
  canStart: false,
  commits: [],
  dependsOn: task.dependsOn,
  events: Array.getSomes(Array.map(task.events, statusEventOf)),
  files: [],
  gate: task.gate,
  humanGate: task.humanGate,
  id: task.id,
  model: task.model,
  orderedAfter: [],
  parent: task.parent,
  prdSections: task.prdSections,
  reasoning: task.reasoning,
  specSections: task.specSections,
  statements: [],
  status: task.status,
  terminal: false,
  title: task.title,
  usage: NO_USAGE,
  usageEvents: [],
  waitedOnBy: [],
  waiting: false,
  waitsOn: [],
  worktree: null,
});

/**
 * The PRD a shared snapshot is drawn with: its own, with its items and statements, while its text is
 * the hosted PRD's; else the hosted PRD, which the PRD pane always shows.
 */
const sharedPrdOf = (shared: typeof SharedTrace.Type, markdown: string, prd: Trace["prd"]) =>
  shared.prd.markdown === markdown ? shared.prd : prd;

/**
 * The trace of a shared snapshot, with `prd` as the PRD it is drawn with. Its judgments carry less
 * than the reader's (no side or history), so they are left out.
 */
const sharedTraceOf = (
  shared: typeof SharedTrace.Type,
  markdown: string,
  prd: Trace["prd"],
): Trace =>
  Struct.assign(shared, {
    account: [],
    judgments: [],
    prd: sharedPrdOf(shared, markdown, prd),
    tasks: Array.map(shared.tasks, sharedTaskOf),
  });

/**
 * The trace of a public snapshot over the hosted PRD's. It has no base branch, judgments, notes or
 * warnings to show.
 */
const publicTraceOf = (snapshot: PublicTrace, prdOnly: Trace): Trace =>
  Struct.assign(prdOnly, {
    baseBranch: "",
    feature: snapshot.feature,
    sections: snapshot.sections,
    spec: snapshot.spec,
    tasks: Array.map(snapshot.tasks, publicTaskOf),
  });

/**
 * The trace the planned reader shows for a hosted PRD: `prdOnly` is the PRD alone, as
 * `prdTraceOf` makes it from `markdown`, and the snapshot gives the spec, the stacks and the statuses.
 */
export const planTraceOf = (prdOnly: Trace, markdown: string, snapshot: PlanSnapshot): Trace =>
  PlanSnapshot.match(snapshot, {
    Public: ({ trace }) => publicTraceOf(trace, prdOnly),
    Shared: ({ trace }) => sharedTraceOf(trace, markdown, prdOnly.prd),
  });
