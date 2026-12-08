import {
  Document,
  DocumentView,
  PlanRecord,
  PublicTrace,
  RoomMessage,
  SharedTrace,
} from "@prddd/contract/hosted";
import { PrdSectionId, SectionId, type TaskStatus, type TraceTask } from "@prddd/contract";
import { Subscription } from "@effect/ui";
import { HtmlScene } from "@effect/ui/html/testing";
import { it } from "@effect/vitest";
import { expect } from "vitest";
import { Array, DateTime, Effect, Option, Record, Result, Schema, String, Struct } from "effect";

import { Viewer } from "../../src/app.ts";
import { stackBoxesOf } from "../../src/boxes.ts";
import { demoTrace } from "../../src/demo.ts";
import { DocumentsMessage } from "../../src/hosted/directory.ts";
import { LoadDocLinks } from "../../src/hosted/docLinksUpdate.ts";
import { LoadThreads } from "../../src/hosted/discussionUpdate.ts";
import { LoadDocument, documentsMessage } from "../../src/hosted/documents.ts";
import { LoadRoomState, liveMessage } from "../../src/hosted/live.ts";
import { LiveMessage, RoomState } from "../../src/hosted/liveModel.ts";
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
import { cardsOf, statusWordOf } from "../../src/reader.ts";
import { ledgerOf } from "../../src/reading.ts";
import { urlFromString } from "../../src/url.ts";
import { CODE_NOT_AVAILABLE } from "../../src/codeAccess.ts";
import { SCREEN_ATTRIBUTE } from "../../src/public-article.ts";
import { KeepOutlineCurrent } from "../../src/view/outlineView.ts";
import {
  attr,
  both,
  byRole,
  chainScrolled,
  containing,
  data,
  detailDividerRunning,
  focusedHeading,
  inside,
  type ViewerSteps,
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
    // A PRD with a plan waits for it, so its reader is drawn once, when the plan is answered for.
    if (!view.hasPlan) s.pipe(prdScrolledTo(FIRST_SECTION));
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
      // Until the plan is answered for, the server's article stays: nothing is drawn as a screen,
      // so the PRD is never drawn alone and then laid out again as the plan.
      s.expect(attr(SCREEN_ATTRIBUTE)).toBeAbsent();
      s.expect(data("unplanned")).toBeAbsent();
      s.expect(data("loading")).toHaveText("Loading the PRD...");
      s.resolve(LoadPlanSource.make({ document: DOCUMENT }), planLoaded(Option.some(PUBLIC)));
      s.expect(data("screen", "reader")).toHaveAttribute("data-planned", "");
      showsThePlan(s);
      s.expect(data("detail-code-note", "unavailable")).toHaveText(CODE_NOT_AVAILABLE);
    }),
  ),
);

it.effect(
  "a planned PRD has the one top bar `prd serve` draws, with its actions and the account at the right",
  () =>
    inHostedBuild(
      Effect.gen(function* () {
        const s = yield* opened(viewOf(true));
        // The record names no revision: a plan made from a local draft says nothing of it.
        s.resolve(LoadPlanSource.make({ document: DOCUMENT }), planLoaded(Option.some(SHARED)));
        s.expectMount(KeepOutlineCurrent()).pipe(prdScrolledTo(FIRST_SECTION));
        s.expect(data("topbar")).toHaveCount(1);
        s.expect(inside(data("topbar"), data("feature"))).toHaveText(demoTrace.feature);
        s.expect(inside(data("topbar"), byRole("link", { name: "Edit" }))).toExist();
        s.expect(inside(data("topbar"), byRole("link", { name: "History" }))).toExist();
        s.expect(inside(data("topbar"), byRole("button", { name: "Share" }))).toExist();
        s.expect(inside(data("topbar"), data("user"))).toExist();
        s.expect(data("document-bar")).toBeAbsent();
        s.expect(byRole("link", { name: "Export" })).toBeAbsent();
        s.expect(data("plan-source")).toBeAbsent();

        const visitor = yield* opened(viewOf(true, "public", "read"), false);
        visitor.resolve(
          LoadPlanSource.make({ document: DOCUMENT }),
          planLoaded(Option.some(PUBLIC)),
        );
        visitor.expectMount(KeepOutlineCurrent()).pipe(prdScrolledTo(FIRST_SECTION));
        visitor.expect(data("topbar")).toHaveCount(1);
        visitor.expect(inside(data("topbar"), byRole("button", { name: "Sign in" }))).toExist();
        visitor.expect(byRole("link", { name: "History" })).toBeAbsent();
        visitor.expect(byRole("link", { name: "Export" })).toBeAbsent();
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
        unread.pipe(prdScrolledTo(FIRST_SECTION));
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

/** The socket of the PRD's room opened, and the room's state arrived. */
const socket = Subscription.keyOf("live", [DOCUMENT, 0]);

const roomOpened = (s: ViewerSteps) => {
  s.subscription(
    socket,
    liveMessage(LiveMessage.OpenedSocket({ connection: 0, document: DOCUMENT })),
  );
  s.resolve(
    LoadRoomState.make({ document: DOCUMENT }),
    liveMessage(
      LiveMessage.SettledLoadState({
        document: DOCUMENT,
        result: Result.succeed(Schema.decodeUnknownSync(RoomState)({ revisions: [], seq: 1 })),
      }),
    ),
  );
};

/** The room's word that a new trace of the plan was uploaded. */
const TRACE_CHANGED = Schema.decodeUnknownSync(RoomMessage)({ hash: HASH, seq: 2, type: "trace" });

/** A status other than the committed task's, which a new upload of the plan gives it. */
const NEW_STATUS: TaskStatus = COMMITTED.status === "failed" ? "landed" : "failed";

/** The demo plan with the committed task at `NEW_STATUS`, as the next upload sends it. */
const UPLOADED = PlanSnapshot.Shared({
  trace: Struct.evolve(SHARED.trace, {
    tasks: Array.map((task) =>
      task.id === COMMITTED.id ? Struct.assign(task, { status: NEW_STATUS }) : task,
    ),
  }),
});

it.effect("a new trace the room announces is asked for, and the reader shows its statuses", () =>
  inHostedBuild(
    Effect.gen(function* () {
      const s = yield* opened(viewOf(true));
      roomOpened(s);
      s.resolve(LoadPlanSource.make({ document: DOCUMENT }), planLoaded(Option.some(SHARED)));
      showsThePlan(s);
      s.subscription(
        socket,
        liveMessage(
          LiveMessage.ReceivedRoomMessage({
            connection: 0,
            document: DOCUMENT,
            message: TRACE_CHANGED,
          }),
        ),
      );
      // The plan held stays drawn while the new one is on its way.
      s.expect(data("detail-part", "facts")).toHaveText(containing(statusWordOf(COMMITTED.status)));
      s.resolve(LoadPlanSource.make({ document: DOCUMENT }), planLoaded(Option.some(UPLOADED)));
      s.expect(data("detail-part", "facts")).toHaveText(containing(statusWordOf(NEW_STATUS)));
    }),
  ),
);

it.effect("the hosted reader draws no control it cannot answer: no search and no Copy link", () =>
  inHostedBuild(
    Effect.gen(function* () {
      const s = yield* opened(viewOf(true));
      s.resolve(LoadPlanSource.make({ document: DOCUMENT }), planLoaded(Option.some(SHARED)));
      showsThePlan(s);
      s.expect(byRole("button", { name: "Search sections and tasks" })).toBeAbsent();
      // The checkout's addresses open nothing on the hosted app, so no pane or panel copies one.
      s.expect(data("copy-link")).toBeAbsent();
      s.expect(both(data("statement-id"), byRole("button"))).toBeAbsent();
    }),
  ),
);

it.effect("a hosted PRD with no plan draws no Copy link either", () =>
  inHostedBuild(
    Effect.gen(function* () {
      const s = yield* opened(viewOf(false));
      s.expect(data("unplanned")).toExist();
      s.expect(data("copy-link")).toBeAbsent();
    }),
  ),
);

it.effect("a PRD opened before its first plan shows the plan the room announces", () =>
  inHostedBuild(
    Effect.gen(function* () {
      const s = yield* opened(viewOf(false));
      roomOpened(s);
      s.expect(data("unplanned")).toExist();
      s.subscription(
        socket,
        liveMessage(
          LiveMessage.ReceivedRoomMessage({
            connection: 0,
            document: DOCUMENT,
            message: TRACE_CHANGED,
          }),
        ),
      );
      s.resolve(LoadPlanSource.make({ document: DOCUMENT }), planLoaded(Option.some(SHARED)));
      showsThePlan(s);
    }),
  ),
);

it.effect(
  "a passage selected in the hosted reader offers no link to copy, under a note or not",
  () =>
    inHostedBuild(
      Effect.gen(function* () {
        const s = yield* opened(viewOf(true));
        s.resolve(LoadPlanSource.make({ document: DOCUMENT }), planLoaded(Option.some(SHARED)));
        showsThePlan(s);
        // prd.goal is context, so its row is a coverage note; prd.prddd-mvp is a status line.
        s.subscription(
          "selection",
          Message.SelectedPassage({ quote: "stack manifest", section: SectionId.make("prd.goal") }),
        );
        s.expect(data("copy-passage")).toBeAbsent();
        s.subscription(
          "selection",
          Message.SelectedPassage({
            quote: "shared workspace",
            section: SectionId.make("prd.prddd-mvp"),
          }),
        );
        s.expect(data("copy-passage")).toBeAbsent();
      }),
    ),
);

/** A section of the demo PRD with a task that has commits among its evidence. */
const EVIDENCED = Option.getOrThrow(
  Array.findFirst(demoTrace.prd.sections, (section) =>
    Array.some(cardsOf(demoTrace, PrdSectionId.make(section.id)).cards, (card) =>
      Array.some(card.tasks, (task) => Array.isReadonlyArrayNonEmpty(task.commits)),
    ),
  ),
);

/** The outline's entries from the top down to `EVIDENCED`, each opening the next. */
const PATH_TO_EVIDENCED = Array.filter(
  Array.map(demoTrace.prd.sections, (section) => section.id),
  (id) => id !== FIRST_SECTION && String.startsWith(`${id}.`)(`${EVIDENCED.id}.`),
);

/** The reader moved to `EVIDENCED` through the outline. */
const atEvidenced = (s: ViewerSteps) => {
  s.expectMount(KeepOutlineCurrent()).pipe(prdScrolledTo(FIRST_SECTION));
  Array.forEach(PATH_TO_EVIDENCED, (id) => {
    s.click(data("outline-entry", id));
    s.resolve(
      ScrollPrdSection.make({ id: PrdSectionId.make(id) }),
      Message.CompletedScrollPrdSection(),
    );
  });
  s.expect(data("evidence-section", EVIDENCED.id)).toExist();
  return s;
};

const committedIn = (id: string) =>
  Array.filter(
    Array.flatMap(cardsOf(demoTrace, PrdSectionId.make(id)).cards, (card) => card.tasks),
    (task) => Array.isReadonlyArrayNonEmpty(task.commits),
  );

it.effect(
  "the evidence and the ledger count a task's commits and open no diff, from either form of the plan",
  () =>
    inHostedBuild(
      Effect.gen(function* () {
        const committed = committedIn(EVIDENCED.id);
        const first = Option.getOrThrow(Array.head(committed));
        yield* Effect.forEach([SHARED, PUBLIC], (snapshot) =>
          Effect.gen(function* () {
            const s = yield* opened(viewOf(true));
            s.resolve(
              LoadPlanSource.make({ document: DOCUMENT }),
              planLoaded(Option.some(snapshot)),
            );
            atEvidenced(s);
            s.expect(data("evidence-diff")).toBeAbsent();
            s.expect(data("evidence-commits")).toHaveCount(Array.length(committed));
            s.expect(data("evidence-commits", first.id)).toHaveText(
              `${Array.length(first.commits)} commit${Array.length(first.commits) === 1 ? "" : "s"}`,
            );
            const row = Option.getOrThrow(
              Array.findFirst(ledgerOf(demoTrace, PrdSectionId.make(EVIDENCED.id)).rows, (each) =>
                Array.some(each.tasks, (task) => task.id === first.id),
              ),
            );
            s.click(data("layout-button", "ledger"));
            s.click(inside(data("ledger-row", row.key), attr("aria-expanded")));
            s.expect(
              inside(
                data("ledger-detail", row.key),
                byRole("button", { name: containing("Open commit") }),
              ),
            ).toBeAbsent();
            // The shared form lists each commit, the public form counts them.
            const withCommits = Array.filter(row.tasks, (task) =>
              Array.isReadonlyArrayNonEmpty(task.commits),
            );
            if (PlanSnapshot.guards.Shared(snapshot)) {
              s.expect(inside(data("ledger-detail", row.key), data("ledger-commit"))).toHaveCount(
                Array.length(Array.flatMap(withCommits, (task) => task.commits)),
              );
            } else {
              s.expect(
                inside(data("ledger-detail", row.key), data("ledger-commit-count")),
              ).toHaveCount(Array.length(withCommits));
            }
          }),
        );
      }),
    ),
);

it.effect("a public plan keeps each task's events and commit count, and names no actor", () =>
  inHostedBuild(
    Effect.gen(function* () {
      const event = Option.getOrThrow(Array.head(COMMITTED.events));
      const s = yield* opened(viewOf(true, "public", "read"), false);
      s.resolve(LoadPlanSource.make({ document: DOCUMENT }), planLoaded(Option.some(PUBLIC)));
      showsThePlan(s);
      s.expect(inside(data("drawer-part", "events"), attr("data-index", "0"))).toHaveText(
        `${event.status} ${DateTime.formatIso(event.ts)}`,
      );
      s.expect(data("detail-commit-count", `${Array.length(COMMITTED.commits)}`)).toExist();
    }),
  ),
);

it.effect("with no dialog open, Escape is the reader's: it closes the panel, then the chain", () =>
  inHostedBuild(
    Effect.gen(function* () {
      const s = yield* opened(viewOf(true));
      s.resolve(LoadPlanSource.make({ document: DOCUMENT }), planLoaded(Option.some(SHARED)));
      showsThePlan(s);
      s.expect(data("chain", COMMITTED.id)).toExist();
      s.fireDocument("keydown", { key: "Escape" });
      s.expect(data("detail-id", COMMITTED.id)).toBeAbsent();
      s.fireDocument("keydown", { key: "Escape" });
      s.expect(data("chain")).toBeAbsent();
    }),
  ),
);
