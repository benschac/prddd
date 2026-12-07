import {
  Document,
  DocumentView,
  PlanRecord,
  PublicTrace,
  SharedTrace,
} from "@prddd/contract/hosted";
import { PrdSectionId, type TraceTask } from "@prddd/contract";
import { HtmlScene } from "@effect/ui/html/testing";
import { it } from "@effect/vitest";
import { expect } from "vitest";
import { Array, Effect, Option, Record, Result, Schema, String, Struct } from "effect";

import { Viewer } from "../../src/app.ts";
import { stackBoxesOf } from "../../src/boxes.ts";
import { demoTrace } from "../../src/demo.ts";
import { DocumentsMessage } from "../../src/hosted/directory.ts";
import { LoadDocLinks } from "../../src/hosted/docLinksUpdate.ts";
import { LoadThreads } from "../../src/hosted/discussionUpdate.ts";
import { LoadDocument, documentsMessage } from "../../src/hosted/documents.ts";
import { HostedMessage } from "../../src/hosted/message.ts";
import { KNOWN_WAYS } from "../../src/hosted/model.ts";
import {
  PlanSnapshot,
  PlanSourceMessage,
  planSnapshotOf,
  type PlanFacts,
} from "../../src/hosted/plan.ts";
import { LoadPlanSource, planSourceMessage } from "../../src/hosted/planSource.ts";
import { LoadMe, RememberWorkspace } from "../../src/hosted/update.ts";
import { ScrollPrdSection } from "../../src/update.ts";
import { Message, hostedMessage } from "../../src/message.ts";
import { statusWordOf } from "../../src/reader.ts";
import { urlFromString } from "../../src/url.ts";
import { CODE_NOT_AVAILABLE } from "../../src/view/detailView.ts";
import { KeepOutlineCurrent } from "../../src/view/outlineView.ts";
import {
  byRole,
  chainScrolled,
  containing,
  data,
  detailDividerRunning,
  focusedHeading,
  inside,
  prdScrolledTo,
  readerMountedAt,
} from "../fixtures.ts";
import {
  PERSONAL,
  docLinksLoaded,
  documentOf,
  inHostedBuild,
  meOf,
  signedIn,
  signedOut,
  threadsLoaded,
} from "./support.ts";

// The plan of a hosted PRD in the reader, a shortcut ahead of spec.hosted-launch.whole-plan.reader:
// a PRD whose plan route answers with a snapshot is drawn as `prd serve` draws a checkout, with no
// code, which the hosted app has no source for yet.

const DOCUMENT = "doc_cccccccccccc";
const PATH = `/w/${PERSONAL.id}/d/${DOCUMENT}-plan`;
const MARKDOWN = demoTrace.prd.markdown;
const HASH = String.repeat(64)("a");

/** The tasks the stacks pane draws a chip for while every finished trunk is folded. */
const CHIPS = Array.flatMap(stackBoxesOf(demoTrace.tasks, {}), (box) => Record.keys(box.cells));

/** A task of the demo plan with a chip and commits, so code the hosted app cannot show. */
const COMMITTED: TraceTask = Option.getOrThrow(
  Array.findFirst(
    demoTrace.tasks,
    (task) => Array.isReadonlyArrayNonEmpty(task.commits) && Array.contains(CHIPS, task.id),
  ),
);

/** The PRD as `GET /api/documents/:id` answers, with or without a plan, at `visibility`. */
const viewOf = (hasPlan: boolean, visibility: "private" | "public" = "private", access = "edit") =>
  Schema.decodeUnknownSync(DocumentView)(
    Struct.assign(Schema.encodeSync(Document)(documentOf(DOCUMENT, "Plan")), {
      access,
      hasPlan,
      markdown: MARKDOWN,
      visibility,
    }),
  );

const RECORD = Schema.decodeSync(PlanRecord)({
  documentId: DOCUMENT,
  id: "plan_aaaaaaaaaaaa",
  manifestHash: HASH,
  source: { prdHash: null, prdRevision: null, specRevision: null },
  uploadedAt: "2026-11-20T10:00:00.000Z",
  uploadedBy: { name: "Ada", principal: { kind: "user", userId: "u_ada" } },
});

/** The demo plan as a reader who may see history is sent it. */
const SHARED = PlanSnapshot.Shared({
  trace: Schema.decodeSync(SharedTrace)(Schema.encodeSync(SharedTrace)(demoTrace)),
});

/** The demo plan in its public form, as `publicTraceOf` sends it to a signed-out reader. */
const PUBLIC = PlanSnapshot.Public({
  trace: Schema.decodeSync(PublicTrace)(
    Schema.encodeSync(PublicTrace)(
      Struct.evolve(demoTrace, {
        tasks: Array.map((task) =>
          Struct.assign(task, {
            commitCount: Array.length(task.commits),
            gate: { reasons: [], required: task.gate.required },
            humanGate: { reasons: [], required: task.humanGate.required },
          }),
        ),
      }),
    ),
  ),
});

/** The plan's facts, with `snapshot` as what the plan route sent. */
const factsWith = (maybeSnapshot: Option.Option<PlanSnapshot>): PlanFacts => ({
  approvals: [],
  maybeSnapshot,
  numbers: {},
  record: RECORD,
});

const planLoaded = (maybeSnapshot: Option.Option<PlanSnapshot>) =>
  planSourceMessage(
    PlanSourceMessage.SettledLoadPlanSource({
      document: DOCUMENT,
      result: Result.succeed(factsWith(maybeSnapshot)),
    }),
  );

const FIRST_SECTION = Option.getOrThrow(Array.head(demoTrace.prd.sections)).id;

/** The PRD opened by Ada, signed in, or by a visitor with no account; the server answers with `view`. */
const opened = (view: DocumentView, isSignedIn = true) =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(Viewer, {
      maybeUrl: urlFromString(`https://prddd.test${PATH}`),
    });
    if (isSignedIn) {
      s.resolve(LoadMe, signedIn(meOf([PERSONAL])));
      s.resolve(
        RememberWorkspace.make({ id: PERSONAL.id }),
        hostedMessage(HostedMessage.CompletedRememberWorkspace()),
      );
    } else {
      s.resolve(LoadMe, signedOut(KNOWN_WAYS));
    }
    s.resolve(
      LoadDocument.make({ document: DOCUMENT }),
      documentsMessage(
        DocumentsMessage.SettledLoadDocument({ document: DOCUMENT, result: Result.succeed(view) }),
      ),
    );
    s.resolve(LoadDocLinks.make({ document: DOCUMENT }), docLinksLoaded(DOCUMENT));
    s.resolve(LoadThreads.make({ document: DOCUMENT }), threadsLoaded(DOCUMENT));
    s.pipe(prdScrolledTo(FIRST_SECTION));
    return s;
  });

/** The planned reader's stacks and spec, and the committed task's status in its detail. */
const showsThePlan = (s: HtmlScene.Steps<typeof Viewer>) => {
  s.expect(data("unplanned")).toBeAbsent();
  s.expect(byRole("heading", { name: "Connect implementation" })).toBeAbsent();
  // The reader opens as `prd serve`'s does, on the PRD with its outline.
  s.expectMount(KeepOutlineCurrent()).pipe(prdScrolledTo(FIRST_SECTION));
  s.click(byRole("button", { name: "View stacks" }));
  // The PRD pane keeps its place across the layouts.
  s.resolve(
    ScrollPrdSection.make({ id: PrdSectionId.make(FIRST_SECTION) }),
    Message.CompletedScrollPrdSection(),
  );
  s.pipe(readerMountedAt(FIRST_SECTION));
  s.expect(byRole("region", { name: "PRD" })).toExist();
  s.expect(byRole("region", { name: "Spec" })).toExist();
  s.expect(byRole("region", { name: "Stacks" })).toExist();
  s.expect(inside(data("stacks-pane"), data("task", COMMITTED.id))).toExist();
  s.click(inside(data("stacks-pane"), data("task", COMMITTED.id)));
  s.pipe(focusedHeading, detailDividerRunning, chainScrolled);
  s.expect(data("detail-id", COMMITTED.id)).toExist();
  s.expect(data("detail-part", "facts")).toHaveText(containing(statusWordOf(COMMITTED.status)));
  return s;
};

it.effect(
  "a PRD whose plan route sends the shared trace shows its spec, its stacks and each task's status",
  () =>
    inHostedBuild(
      Effect.gen(function* () {
        const s = yield* opened(viewOf(true));
        s.resolve(LoadPlanSource.make({ document: DOCUMENT }), planLoaded(Option.some(SHARED)));
        showsThePlan(s);
      }),
    ),
);

it.effect("signed out, a public PRD's plan in its public form shows the same, with no code", () =>
  inHostedBuild(
    Effect.gen(function* () {
      const s = yield* opened(viewOf(true, "public", "read"), false);
      s.resolve(LoadPlanSource.make({ document: DOCUMENT }), planLoaded(Option.some(PUBLIC)));
      showsThePlan(s);
      s.expect(data("detail-code-note", "unavailable")).toHaveText(CODE_NOT_AVAILABLE);
    }),
  ),
);

it.effect(
  "a PRD with no plan, or whose snapshot cannot be read, is the PRD alone with the card",
  () =>
    inHostedBuild(
      Effect.gen(function* () {
        const none = yield* opened(viewOf(false));
        none.expect(data("unplanned")).toExist();
        none.expect(byRole("heading", { name: "Connect implementation" })).toExist();
        none.expect(byRole("region", { name: "Spec" })).toBeAbsent();
        const unread = yield* opened(viewOf(true));
        unread.resolve(LoadPlanSource.make({ document: DOCUMENT }), planLoaded(Option.none()));
        unread.expect(data("unplanned")).toExist();
        unread.expect(byRole("region", { name: "Spec" })).toBeAbsent();
      }),
    ),
);

it.effect("opening a task's code says the hosted app has none yet, and asks for no patch", () =>
  inHostedBuild(
    Effect.gen(function* () {
      const s = yield* opened(viewOf(true));
      s.resolve(LoadPlanSource.make({ document: DOCUMENT }), planLoaded(Option.some(SHARED)));
      showsThePlan(s);
      s.expect(data("detail-code-note", "unavailable")).toHaveText(CODE_NOT_AVAILABLE);
      s.expect(byRole("button", { name: "Open in code view" })).toBeAbsent();
      // The commits are listed by subject, and none opens the code view.
      s.expect(data("detail-commit")).toHaveCount(Array.length(COMMITTED.commits));
      s.expect(inside(data("detail-part", "commits"), byRole("button"))).toBeAbsent();
      // No patch or session is asked for: nothing is left running or pending.
      s.expectExact();
    }),
  ),
);

it("the plan route's snapshot is read as the shared trace, else as its public form, else not at all", () => {
  const sharedJson = Schema.encodeSync(SharedTrace)(SHARED.trace);
  const publicJson = Schema.encodeSync(PublicTrace)(PUBLIC.trace);
  expect(Option.exists(planSnapshotOf(sharedJson), PlanSnapshot.guards.Shared)).toBe(true);
  expect(Option.exists(planSnapshotOf(publicJson), PlanSnapshot.guards.Public)).toBe(true);
  expect(planSnapshotOf({})).toEqual(Option.none());
});
