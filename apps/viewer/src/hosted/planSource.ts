import type { Trace } from "@prddd/contract";
import type { DocumentView } from "@prddd/contract/hosted";
import { Command, UiStruct } from "@effect/ui";
import { Array, Effect, Option, Record, Result, Schema } from "effect";
import { FetchHttpClient } from "effect/http";

import { HOSTED_CODE, LOCAL_CODE, type CodeAccess } from "../codeAccess.ts";
import { hostedMessage } from "../message.ts";
import { TraceData, loadedTraceOf, type Model } from "../model.ts";
import type { Return } from "../update.ts";
import { fetchApprovals, fetchPlan, fetchRevisions } from "./api.ts";
import { Opened } from "./directory.ts";
import { HostedMessage } from "./message.ts";
import type { HostedModel } from "./model.ts";
import { PlanSnapshot, PlanSource, PlanSourceMessage } from "./plan.ts";
import { planTraceOf } from "./prdTrace.ts";

// WHICH PRD REVISION A PLAN WAS MADE FROM (spec.hosted-launch.plan-source)
//
// The Commands and the update of the plan-source notice and the approvals of the task detail; `plan.ts`
// has the Model and Messages.

/** A fact of the plan's source, as the hosted Message that carries it. */
export const planSourceMessage = (message: PlanSourceMessage) =>
  hostedMessage(HostedMessage.PlanSource({ message }));

// COMMANDS

/**
 * Asks for the plan's record, the revisions of both kinds and the approvals. Only the record is
 * needed: a reader who may not open history gets no numbers and a reader of a room that sends
 * no approvals gets none, and the notice and the notes say what they can without them.
 */
export const LoadPlanSource = Command.make(
  "LoadPlanSource",
  { args: { document: Schema.String }, mode: "switch" },
  ({ document }) =>
    Effect.all(
      {
        approvals: Effect.orElseSucceed(fetchApprovals(document), () => []),
        prds: Effect.orElseSucceed(fetchRevisions(document, "prd"), () => []),
        plan: fetchPlan(document),
        specs: Effect.orElseSucceed(fetchRevisions(document, "spec"), () => []),
      },
      { concurrency: "unbounded" },
    ).pipe(
      Effect.map(({ approvals, plan, prds, specs }) => ({
        approvals,
        maybeSnapshot: plan.maybeSnapshot,
        numbers: Record.fromEntries(
          Array.map(Array.appendAll(prds, specs), (revision) => [revision.id, revision.number]),
        ),
        record: plan.record,
      })),
      Effect.result,
      Effect.map((result) =>
        planSourceMessage(PlanSourceMessage.SettledLoadPlanSource({ document, result })),
      ),
      Effect.provide(FetchHttpClient.layer),
    ),
);

// THE MODEL

const withPlanSource = (hosted: HostedModel, planSource: PlanSource): HostedModel =>
  UiStruct.evolve(hosted, { planSource: () => planSource });

/** The PRD the plan source is for, when it has asked for one. */
const documentOf = (planSource: PlanSource): Option.Option<string> =>
  PlanSource.match(planSource, {
    Failed: ({ document }) => Option.some(document),
    Idle: () => Option.none(),
    Loading: ({ document }) => Option.some(document),
    Shown: ({ document }) => Option.some(document),
  });

/** The PRD the reader shows, when it has a plan to ask about. */
const plannedOf = (hosted: HostedModel): Option.Option<DocumentView> =>
  Option.filter(
    Option.map(
      Option.liftPredicate(hosted.documents.opened, Opened.guards.Shown),
      ({ view }) => view,
    ),
    (view) => view.hasPlan,
  );

/**
 * After any update: the plan's facts are asked for when the reader shows a PRD that has a plan and
 * none are held for it, and dropped when it shows no such PRD. It reads the Model the update made,
 * so the screens that open a PRD do not call it. The planned reader's trace follows them.
 */
export const planSourceFollowed = (returned: Return): Return =>
  readerTraceFollowed(factsFollowed(returned));

const factsFollowed = (returned: Return): Return =>
  Option.match(returned.model.maybeHosted, {
    onNone: () => returned,
    onSome: (hosted) =>
      Option.match(plannedOf(hosted), {
        onNone: () =>
          PlanSource.guards.Idle(hosted.planSource)
            ? returned
            : UiStruct.evolve(returned, {
                model: (model) =>
                  UiStruct.evolve(model, {
                    maybeHosted: () => Option.some(withPlanSource(hosted, PlanSource.Idle())),
                  }),
              }),
        onSome: ({ id }) =>
          Option.contains(documentOf(hosted.planSource), id)
            ? returned
            : {
                commands: Array.append(
                  Option.getOrElse(Option.fromUndefinedOr(returned.commands), () => []),
                  LoadPlanSource.make({ document: id }),
                ),
                model: UiStruct.evolve(returned.model, {
                  maybeHosted: () =>
                    Option.some(
                      withPlanSource(hosted, PlanSource.Loading({ document: id, isRetry: false })),
                    ),
                }),
              },
      }),
  });

// THE MESSAGES

/** The facts of `document` asked for again. */
const retried = (model: Model, hosted: HostedModel, document: string): Return => ({
  commands: [LoadPlanSource.make({ document })],
  model: UiStruct.evolve(model, {
    maybeHosted: () =>
      Option.some(withPlanSource(hosted, PlanSource.Loading({ document, isRetry: true }))),
  }),
});

/**
 * The plan of `document` asked for again, for a reader that shows it: the room said its trace
 * changed. The facts held stay shown until the new ones arrive.
 */
export const planRefreshed = (hosted: HostedModel, document: string) =>
  Option.exists(plannedOf(hosted), ({ id }) => id === document)
    ? {
        commands: [LoadPlanSource.make({ document })],
        hosted: PlanSource.guards.Shown(hosted.planSource)
          ? hosted
          : withPlanSource(
              hosted,
              PlanSource.Loading({
                document,
                isRetry: !PlanSource.guards.Loading(hosted.planSource) || hosted.planSource.isRetry,
              }),
            ),
      }
    : { commands: [], hosted };

/**
 * What a Message of the plan's source does. An answer for a PRD that is not the one asked for leaves
 * the Model alone. An answer for the PRD shown replaces the facts held, and the trace is drawn again
 * from its snapshot; a refresh that failed keeps the facts it would have replaced.
 */
export const planSourceUpdated = (
  model: Model,
  hosted: HostedModel,
  message: PlanSourceMessage,
): Return =>
  PlanSourceMessage.match(message, {
    ClickedRetryPlanSource: () =>
      PlanSource.guards.Failed(hosted.planSource)
        ? retried(model, hosted, hosted.planSource.document)
        : { model },
    SettledLoadPlanSource: ({ document, result }) =>
      Option.contains(documentOf(hosted.planSource), document) &&
      !PlanSource.guards.Failed(hosted.planSource)
        ? {
            model: UiStruct.evolve(model, {
              maybeHosted: () =>
                Option.some(
                  withPlanSource(
                    hosted,
                    Result.match(result, {
                      onFailure: (error) =>
                        PlanSource.guards.Shown(hosted.planSource)
                          ? hosted.planSource
                          : PlanSource.Failed({ document, error }),
                      onSuccess: (facts) => PlanSource.Shown({ document, facts }),
                    }),
                  ),
                ),
              // `readerTraceFollowed` draws the new snapshot after this update.
              trace: (trace) => (Result.isSuccess(result) ? TraceData.Loading() : trace),
            }),
          }
        : { model },
  });

// THE PLANNED READER'S TRACE
//
// A shortcut ahead of `spec.hosted-launch.whole-plan.reader`: the trace the reader's update and
// view read is `Model.trace`, as under `prd serve`. It holds the plan of the PRD the reader shows,
// once its snapshot has arrived, and is `Loading` otherwise, so the reader draws that PRD alone.

/** The PRD the reader shows with the snapshot of its plan, once both are here. */
const snapshotShownOf = (hosted: HostedModel) =>
  Option.flatMap(Option.liftPredicate(hosted.documents.opened, Opened.guards.Shown), (shown) =>
    Option.map(
      Option.flatMap(
        Option.filter(
          Option.liftPredicate(hosted.planSource, PlanSource.guards.Shown),
          ({ document }) => document === shown.view.id,
        ),
        ({ facts }) => facts.maybeSnapshot,
      ),
      (snapshot) => ({ shown, snapshot }),
    ),
  );

/** The text the planned trace's PRD has: the snapshot's own when it is the hosted PRD's, else the hosted PRD as shown. */
const prdTextOf = (snapshot: PlanSnapshot, markdown: string, shown: Trace): string =>
  PlanSnapshot.guards.Shared(snapshot) && snapshot.trace.prd.markdown === markdown
    ? markdown
    : shown.prd.markdown;

/**
 * The trace to hold: none while no plan is here, and the plan once it is. A trace built for the
 * same snapshot and PRD text is kept, so the reader is not drawn again for an update that changed
 * neither.
 */
const readerTraceOf = (model: Model, hosted: HostedModel): TraceData =>
  Option.match(snapshotShownOf(hosted), {
    onNone: () => (TraceData.guards.Loading(model.trace) ? model.trace : TraceData.Loading()),
    onSome: ({ shown, snapshot }) =>
      Option.exists(
        loadedTraceOf(model.trace),
        (held) =>
          held.spec === snapshot.trace.spec &&
          held.prd.markdown === prdTextOf(snapshot, shown.view.markdown, shown.trace),
      )
        ? model.trace
        : TraceData.Success({ data: planTraceOf(shown.trace, shown.view.markdown, snapshot) }),
  });

/**
 * What the reader can show of the plan's code: nothing opens on the hosted app yet, and a public
 * plan counts each task's commits and names no one who wrote its events.
 */
export const codeAccessOf = (model: Model): CodeAccess =>
  Option.match(model.maybeHosted, {
    onNone: () => LOCAL_CODE,
    onSome: (hosted) =>
      Option.match(snapshotShownOf(hosted), {
        onNone: () => HOSTED_CODE,
        onSome: ({ snapshot }) =>
          PlanSnapshot.match(snapshot, {
            Public: ({ trace }) => ({
              counted: trace.tasks,
              isActorKnown: false,
              isCodeAvailable: false,
            }),
            Shared: () => HOSTED_CODE,
          }),
      }),
  });

const readerTraceFollowed = (returned: Return): Return =>
  Option.match(returned.model.maybeHosted, {
    onNone: () => returned,
    onSome: (hosted) => {
      const trace = readerTraceOf(returned.model, hosted);
      return trace === returned.model.trace
        ? returned
        : UiStruct.evolve(returned, {
            model: (model) => UiStruct.evolve(model, { trace: () => trace }),
          });
    },
  });
