import { SectionId, type PrdSectionId, type Trace, type TraceTask } from "@prddd/contract";
import type { Html } from "@effect/ui/html";
import { Array, Option } from "effect";

import { LOCAL_CODE, commitCountOf, type CodeAccess } from "../codeAccess.ts";
import { Message } from "../message.ts";
import { cardsOf, countsOf, coverageOf, statusWordOf } from "../reader.ts";
import { requirementTextOf } from "../reading.ts";
import { sectionStatusOf } from "../trace.ts";
import { dotView, gateView, labelView, tagView } from "../ui/marks.ts";
import { summaryContentOf } from "./specPaneView.ts";

const pluralOf = (count: number, word: string): string =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

/**
 * A task as evidence: a button that opens its detail (status, ID, title and gate), then one that
 * opens its whole diff in the code view while it has commits, or their count where there is no
 * code to open.
 */
const taskView = (h: Html.H<Message>, task: TraceTask, code: CodeAccess) =>
  h.li.class("evidence-task").children(
    h.button
      .attr("type", "button")
      .class("evidence-task-open")
      .attr("data-evidence-task", task.id)
      .attr("title", `${task.id} · ${task.title} · ${statusWordOf(task.status)}`)
      .on("click", Message.ClickedTask({ id: task.id }))
      .children(
        dotView(h, task.status),
        tagView(h, "task", task.id),
        h.span.class("evidence-task-title").children(task.title),
        task.gate.required && gateView(h),
      ),
    commitsNoteView(h, task, code),
  );

/** What follows a task: its status while it has no commit, else a way to its diff or their count. */
const commitsNoteView = (h: Html.H<Message>, task: TraceTask, code: CodeAccess) => {
  const count = commitCountOf(code.counted, task);
  return count === 0
    ? h.span.class("evidence-task-note").children(statusWordOf(task.status))
    : code.isCodeAvailable
      ? h.button
          .attr("type", "button")
          .class("evidence-diff")
          .attr("data-evidence-diff", task.id)
          .attr("aria-label", `Open the diff of ${task.id}`)
          .on("click", Message.ClickedOpenCode({ id: task.id, maybeSha: Option.none() }))
          .children(`${pluralOf(count, "commit")} · diff`)
      : h.span
          .class("evidence-task-note")
          .attr("data-evidence-commits", task.id)
          .children(pluralOf(count, "commit"));
};

/** One spec section that implements the section, with its summary and the tasks that build it. */
const specView = (
  h: Html.H<Message>,
  key: string,
  title: string,
  maybeSummary: Option.Option<string>,
  tasks: ReadonlyArray<TraceTask>,
  code: CodeAccess,
) => {
  const done = Array.length(
    Array.filter(tasks, (task) => task.status === "done" || task.status === "landed"),
  );
  return h.section
    .class("evidence-spec")
    .attr("data-evidence-spec", key)
    .children(
      h.header
        .class("evidence-spec-head")
        .children(
          h.h3.class("evidence-spec-title").children(summaryContentOf(h, title)),
          h.span.class("evidence-spec-count").children(`${done}/${Array.length(tasks)}`),
        ),
      Option.getOrUndefined(
        Option.map(maybeSummary, (summary) =>
          h.p.class("evidence-summary").children(summaryContentOf(h, summary)),
        ),
      ),
      Array.match(tasks, {
        onEmpty: () => h.p.class("evidence-note").children("No task builds this yet."),
        onNonEmpty: (some) =>
          h.ul.class("evidence-tasks").children(Array.map(some, (task) => taskView(h, task, code))),
      }),
    );
};

/** What the margin says of a section: its counts, or why the spec builds nothing for it. */
const evidenceBodyView = (h: Html.H<Message>, trace: Trace, id: PrdSectionId, code: CodeAccess) => {
  const counts = countsOf(trace, id);
  const { cards, strays } = cardsOf(trace, id);
  const maybeCoverage = Option.flatMap(sectionStatusOf(trace, SectionId.make(id)), coverageOf);
  const isEmpty = Array.isReadonlyArrayEmpty(cards) && Array.isReadonlyArrayEmpty(strays);
  return h.div.class("evidence-body").children(
    h.h2
      .class("evidence-title")
      .attr("data-evidence-section", id)
      .children(requirementTextOf(trace, id)),
    h.p
      .class("evidence-counts")
      .children(
        Option.getOrElse(maybeCoverage, () =>
          counts.tasks === 0
            ? "No task traces to this section yet."
            : `${counts.done} of ${counts.tasks} tasks done · ${pluralOf(counts.specs, "spec section")}`,
        ),
      ),
    isEmpty
      ? null
      : Array.appendAll(
          Array.map(cards, (card) =>
            specView(
              h,
              card.section.id,
              card.section.title,
              Option.fromNullOr(card.section.summary),
              card.tasks,
              code,
            ),
          ),
          Array.isReadonlyArrayEmpty(strays)
            ? []
            : [specView(h, "_", "Tasks without a spec section", Option.none(), strays, code)],
        ),
  );
};

/**
 * The first argument `h.lazy` keeps the evidence under. It keeps one node for each first argument,
 * and several slots show the trace, so each has its own.
 */
const EVIDENCE_SLOT = { slot: "evidence" } as const;

/** The margin's content, built again only when the trace, the section or what the code allows changes. */
const evidenceContentView = (
  h: Html.H<Message>,
  _slot: typeof EVIDENCE_SLOT,
  trace: Trace,
  current: PrdSectionId | undefined,
  isCodeAvailable: boolean,
  isActorKnown: boolean,
  counted: CodeAccess["counted"],
) =>
  Option.match(Option.fromUndefinedOr(current), {
    onNone: () =>
      h.p.class("evidence-note").children("Choose a section to see the work that implements it."),
    onSome: (id) => evidenceBodyView(h, trace, id, { counted, isActorKnown, isCodeAvailable }),
  });

/**
 * The margin beside the document: the work linked to the current section. Each spec section that
 * implements it, with its summary and the tasks that build it; each task opens its detail, and one
 * with commits opens its diff. A section the spec defers, treats as context or does not map says
 * so. At the foot, the way to the whole plan's stacks.
 */
export const evidenceView = (
  h: Html.H<Message>,
  trace: Trace,
  maybeCurrent: Option.Option<PrdSectionId>,
  code: CodeAccess = LOCAL_CODE,
) =>
  h.aside
    .class("evidence")
    .attr("aria-label", "Linked implementation")
    .attr("data-evidence", "")
    .children(
      labelView(h, "Linked implementation"),
      h.lazy(
        evidenceContentView,
        EVIDENCE_SLOT,
        trace,
        Option.getOrUndefined(maybeCurrent),
        code.isCodeAvailable,
        code.isActorKnown,
        code.counted,
      ),
      Array.isReadonlyArrayEmpty(trace.tasks)
        ? null
        : h.p.class("evidence-foot").children(
            h.button
              .attr("type", "button")
              .class("btn")
              .attr("data-view-stacks", "evidence")
              .on("click", Message.ClickedLayout({ layout: "stacks" }))
              .children("See it in the stacks"),
          ),
    );
