import { LinkFromPath, SessionId, formatStatements, formatTrailers } from "@prddd/contract";
import type {
  BriefRange,
  BriefSpecSection,
  BriefTask,
  HumanGate,
  TaskId,
  Trace,
  TraceStatement,
  TraceTask,
} from "@prddd/contract";
import { Array, MutableHashMap, Number, Option, Order, Record, Schema, String, pipe } from "effect";

import { sectionsOf } from "./sections.ts";
import { TaskIdOrder } from "./stacks.ts";

export type { BriefRange, BriefSpecSection, BriefTask };

/** What `briefOf` reads besides the trace. */
export interface BriefOptions {
  /** What goes before the viewer path: `http://localhost:4310`, or `""` for the path alone. */
  readonly base: string;
  /** The number of lines in `spec.md`. */
  readonly specLines: number;
  /** The text of `.prddd/brief.md`, or `null` when there is none. */
  readonly steps: string | null;
}

/**
 * The line range of every spec section with an ID in `markdown`, by ID. A range starts at the
 * section's heading and ends on the line before the next heading of any level, or at line
 * `specLines` for the last heading, so a parent's range does not repeat its children's. Headings in
 * a code fence are not headings, as `sectionsOf` reads them.
 */
export const specRangesOf = (
  markdown: string,
  specLines: number,
): Record.ReadonlyRecord<string, BriefRange> => {
  // A CRLF file keeps a \r on each heading line, which the heading matcher does not skip. The line
  // numbers are the same either way.
  const sections = sectionsOf(String.replaceAll("\r\n", "\n")(markdown));
  const headings = Array.sort(
    Array.map(sections, ({ line }) => line),
    Order.Number,
  );
  return Record.fromEntries(
    Array.getSomes(
      Array.map(sections, (section) =>
        Option.map(Option.fromUndefinedOr(section.id), (id): readonly [string, BriefRange] => [
          id,
          {
            end: Option.match(
              Array.findFirst(headings, (line) => line > section.line),
              {
                onNone: () => Number.max(section.line, specLines),
                onSome: (next) => next - 1,
              },
            ),
            start: section.line,
          },
        ]),
      ),
    ),
  );
};

/**
 * The root of the stack a task is on, as `stacksOf` places it: a task whose `parent` is `null`,
 * names no task or is itself; in a cycle of parents, the task with the lowest id. It walks up by
 * parent links one at a time, so a chain of any length is fine.
 */
const stackRootOf = (
  byId: Record.ReadonlyRecord<string, Pick<TraceTask, "id" | "parent">>,
  task: TaskId,
): TaskId => {
  const seen = MutableHashMap.empty<TaskId, number>();
  const path: Array<TaskId> = [];
  let at = task;
  // loop: walks up the parent links to a root or back into the path, however long the chain is.
  for (;;) {
    MutableHashMap.set(seen, at, path.length);
    path.push(at);
    const above = pipe(
      Record.get(byId, at),
      Option.flatMapNullishOr(({ parent }) => parent),
      Option.filter((next) => next !== at && Record.has(byId, next)),
    );
    if (Option.isNone(above)) return at;
    const back = MutableHashMap.get(seen, above.value);
    if (Option.isSome(back)) {
      return Option.getOrElse(
        Array.head(Array.sort(Array.drop(path, back.value), TaskIdOrder)),
        () => at,
      );
    }
    at = above.value;
  }
};

/** The trailers' own lines, without `Prddd-Session`: the orchestrator adds it. */
const trailerLinesOf = (task: Pick<TraceTask, "id" | "specSections">): ReadonlyArray<string> =>
  Array.filter(
    String.split(
      formatTrailers({
        sections: task.specSections,
        // formatTrailers always writes a session; its line is dropped below.
        sessionId: SessionId.make("s_000000"),
        taskId: task.id,
      }),
      "\n",
    ),
    (line) => !String.startsWith("Prddd-Session:")(line),
  );

const NO_STATEMENT = "Done when: no statement names this task.";
const NONE_PROVED_HERE =
  "Done when: none of these statements is proved by this task's spec sections; its spec section's tests are what it must pass.";
const SERVES = "Serves (proved by other spec sections):";

/**
 * Whether one of `task`'s spec sections has a test that proves `statement`. A test ID is its
 * section's ID, `#` and `t` and a number. A statement no test proves yet is not left to later
 * tasks: nothing says another task will prove it, so it stays with the task that carries it.
 */
const provedHere = (
  task: Pick<TraceTask, "specSections">,
  statement: Pick<TraceStatement, "provedBy">,
): boolean =>
  Array.isReadonlyArrayEmpty(statement.provedBy) ||
  Array.some(task.specSections, (section) =>
    Array.some(statement.provedBy, String.startsWith(`${section}#`)),
  );

/** The statements a task carries, split into the lists `doneWhen` and `serves` print. */
const statementTextsOf = (
  task: Pick<TraceTask, "specSections" | "statements">,
  trace: Pick<Trace, "prd">,
): { readonly doneWhen: string; readonly serves: string | null } => {
  const carried = Array.filter(trace.prd.statements, ({ id }) =>
    Array.contains(task.statements, id),
  );
  const here = Array.filter(carried, (statement) => provedHere(task, statement));
  const later = Array.filter(carried, (statement) => !provedHere(task, statement));
  const textOf = (own: ReadonlyArray<TraceStatement>, heading: string) =>
    formatStatements({ statements: Array.map(own, ({ id }) => id) }, trace, {
      heading,
      order: "document",
    });
  return {
    doneWhen: Array.isReadonlyArrayEmpty(carried)
      ? NO_STATEMENT
      : Array.isReadonlyArrayEmpty(here)
        ? NONE_PROVED_HERE
        : textOf(here, "Done when:"),
    serves: Array.isReadonlyArrayEmpty(later) ? null : textOf(later, SERVES),
  };
};

/** The tasks other than `self` that have not landed and build `section`, in `TaskIdOrder`. */
const alsoBuiltByOf = (
  tasks: ReadonlyArray<Pick<TraceTask, "id" | "specSections" | "status">>,
  self: TaskId,
  section: string,
): ReadonlyArray<TaskId> =>
  Array.sort(
    Array.map(
      Array.filter(
        tasks,
        (other) =>
          other.id !== self &&
          other.status !== "landed" &&
          Array.contains(other.specSections, section),
      ),
      ({ id }) => id,
    ),
    TaskIdOrder,
  );

/**
 * The part of the brief for each of `ids`, in that order: an ID the trace does not have is
 * skipped. `ids` comes from `briefTasksOf`.
 *
 * A task's `onBranch` is its parent's branch, or the trace's base branch. `waitsFor` names the
 * tasks it needs on other stacks that have not landed; a task it needs on its own stack is built
 * under it, so it is not waited for.
 */
export const briefDataOf = (
  trace: Pick<Trace, "baseBranch" | "prd" | "spec" | "tasks">,
  ids: ReadonlyArray<TaskId>,
  options: Pick<BriefOptions, "base" | "specLines">,
): ReadonlyArray<BriefTask> => {
  const ranges = specRangesOf(trace.spec.markdown, options.specLines);
  const byId = Record.fromIterableWith(trace.tasks, (task) => [task.id, task]);
  const roots = MutableHashMap.empty<TaskId, TaskId>();
  const rootOf = (task: TaskId): TaskId =>
    Option.getOrElse(MutableHashMap.get(roots, task), () => {
      const root = stackRootOf(byId, task);
      MutableHashMap.set(roots, task, root);
      return root;
    });
  const sameStack = (a: TaskId, b: TaskId) => rootOf(a) === rootOf(b);
  return Array.getSomes(
    Array.map(ids, (id) =>
      Option.map(Record.get(byId, id), (task): BriefTask => {
        const { doneWhen, serves } = statementTextsOf(task, trace);
        return {
          branch: task.branch,
          doneWhen,
          files: task.files,
          gate: task.gate,
          id: task.id,
          model: task.model,
          onBranch: pipe(
            Option.fromNullOr(task.parent),
            Option.flatMap((parent) => Record.get(byId, parent)),
            Option.match({ onNone: () => trace.baseBranch, onSome: ({ branch }) => branch }),
          ),
          reasoning: task.reasoning,
          serves,
          specSections: Array.map(task.specSections, (section) => ({
            alsoBuiltBy: alsoBuiltByOf(trace.tasks, task.id, section),
            id: section,
            path: trace.spec.path,
            range: Option.getOrNull(Record.get(ranges, section)),
          })),
          title: task.title,
          trailers: trailerLinesOf(task),
          viewer: `${options.base}${Schema.encodeSync(LinkFromPath)([{ id: task.id, kind: "task" }])}`,
          waitsFor: Array.sort(
            Array.filter(
              Array.dedupe(task.dependsOn),
              (need) =>
                !sameStack(task.id, need) &&
                Option.exists(Record.get(byId, need), ({ status }) => status !== "landed"),
            ),
            TaskIdOrder,
          ),
        };
      }),
    ),
  );
};

/** `t1`, `t1 and t2`, `t1, t2 and t3`. */
const listOf = (ids: ReadonlyArray<string>): string =>
  Array.matchRight(ids, {
    onEmpty: () => "",
    onNonEmpty: (init, last) =>
      Array.isReadonlyArrayEmpty(init) ? last : `${Array.join(init, ", ")} and ${last}`,
  });

const bullets = (lines: ReadonlyArray<string>): string =>
  Array.join(
    Array.map(lines, (line) => `- ${line}`),
    "\n",
  );

/** `Gate: needs a person's approval (path:**\/migrations/**)`, with the reasons the gate gives. */
const gateLine = ({ reasons }: HumanGate): string =>
  Array.isReadonlyArrayEmpty(reasons)
    ? "Gate: needs a person's approval"
    : `Gate: needs a person's approval (${Array.join(reasons, ", ")})`;

/** A spec section with its line range, and the tasks that build it too on the line below. */
const sectionLine = ({ alsoBuiltBy, id, path, range }: BriefSpecSection): string => {
  const where = Option.match(Option.fromNullOr(range), {
    onNone: () => id,
    onSome: ({ end, start }) => `${id} · ${path} lines ${start}–${end}`,
  });
  return Array.isReadonlyArrayEmpty(alsoBuiltBy)
    ? where
    : `${where}\n  Also built by ${Array.join(alsoBuiltBy, ", ")}: build only what this task's title names.`;
};

/** One task's part of the brief, as the spec lays it out. */
export const formatBriefTask = (task: BriefTask): string => {
  const waits = Array.isReadonlyArrayEmpty(task.waitsFor)
    ? ""
    : ` once ${listOf(task.waitsFor)} ${Array.isReadonlyArrayEmpty(Array.drop(task.waitsFor, 1)) ? "has" : "have"} landed`;
  return Array.join(
    Array.getSomes([
      Option.some(`## ${task.id} · ${task.title}`),
      Option.some(
        bullets(
          Array.getSomes([
            Option.some(`Branch: ${task.branch}, on ${task.onBranch}${waits}`),
            Option.some(`Model: ${task.model}, ${task.reasoning} reasoning`),
            Option.liftPredicate(gateLine(task.gate), () => task.gate.required),
            Option.some(`Viewer: ${task.viewer}`),
          ]),
        ),
      ),
      Option.some(task.doneWhen),
      Option.fromNullOr(task.serves),
      Option.some(`Spec sections:\n${bullets(Array.map(task.specSections, sectionLine))}`),
      Option.some(
        Array.isReadonlyArrayEmpty(task.files)
          ? "Files the plan expects: none."
          : `Files the plan expects:\n${bullets(task.files)}`,
      ),
      Option.some(`End every commit with:\n${Array.join(task.trailers, "\n")}`),
    ]),
    "\n\n",
  );
};

/**
 * The brief `prd brief` prints (see `spec.cli.prd-brief`): one part per task of `ids`, in that
 * order, blank-line separated. With `steps`, a `---` line follows after a blank line and then
 * the steps as they are, with nothing added before or after them. Without, it ends with the last
 * task's trailers and no newline.
 */
export const briefOf = (
  trace: Pick<Trace, "baseBranch" | "prd" | "spec" | "tasks">,
  ids: ReadonlyArray<TaskId>,
  options: BriefOptions,
): string => briefMarkdownOf(briefDataOf(trace, ids, options), options.steps);

/**
 * The markdown of a brief from the data `briefDataOf` already gave, for a caller that needs both:
 * `briefOf` is this over `briefDataOf`, so the two are the same text.
 */
export const briefMarkdownOf = (tasks: ReadonlyArray<BriefTask>, steps: string | null): string => {
  const plan = Array.join(Array.map(tasks, formatBriefTask), "\n\n");
  return Option.match(Option.fromNullOr(steps), {
    onNone: () => plan,
    onSome: (text) => `${plan}\n\n---\n\n${text}`,
  });
};
