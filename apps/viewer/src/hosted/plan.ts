import { GateApproval, PlanViewRecord, PublicTrace, SharedTrace } from "@prddd/contract/hosted";
import { UiSchema } from "@effect/ui";
import { Option, Schema } from "effect";

// THE MODEL AND MESSAGES OF A PLAN'S SOURCE (spec.hosted-launch.plan-source)
//
// `HostedModel.planSource` is one field and `HostedMessage.PlanSource` one case, so this screen
// shares nothing else with the others. Its Commands and update are in `planSource.ts`, its views
// in `view/planSourceView.ts`.

/**
 * The plan's latest snapshot, as `GET /api/documents/:id/plan` sends it: the shared trace to a
 * reader who may see the PRD's history, its public form to anyone else.
 */
export const PlanSnapshot = UiSchema.TaggedEnum({
  Public: { trace: Schema.toType(PublicTrace) },
  Shared: { trace: Schema.toType(SharedTrace) },
});
export type PlanSnapshot = typeof PlanSnapshot.Type;

const decodeShared = Schema.decodeUnknownOption(SharedTrace);
const decodePublic = Schema.decodeUnknownOption(PublicTrace);

/** The snapshot a reply holds, as the shared trace or else its public form; none when it is neither. */
export const planSnapshotOf = (snapshot: unknown): Option.Option<PlanSnapshot> =>
  Option.orElse(
    Option.map(decodeShared(snapshot), (trace) => PlanSnapshot.Shared({ trace })),
    () => Option.map(decodePublic(snapshot), (trace) => PlanSnapshot.Public({ trace })),
  );

/** What the notice, the approvals and the planned reader are drawn from, once the plan's facts have arrived. */
export const PlanFacts = Schema.Struct({
  /** The latest approvals the room holds, each with the revisions it was made against. */
  approvals: Schema.Array(Schema.toType(GateApproval)),
  /** Each revision of the PRD and the spec by its ID, to its number. A reader who may not see history has none. */
  numbers: Schema.Record(Schema.String, Schema.Int),
  /** The plan's snapshot; none when the reply held none the viewer can read. */
  maybeSnapshot: Schema.Option(PlanSnapshot),
  record: Schema.toType(PlanViewRecord),
});
export type PlanFacts = typeof PlanFacts.Type;

/** The plan's source as it loads, for the PRD the reader shows. */
export const PlanSource = UiSchema.TaggedEnum({
  Failed: { document: Schema.String, error: Schema.String },
  Idle: {},
  /** `isRetry`: asked again after an answer was drawn, so the reader stays on the page meanwhile. */
  Loading: { document: Schema.String, isRetry: Schema.Boolean },
  Shown: { document: Schema.String, facts: PlanFacts },
});
export type PlanSource = typeof PlanSource.Type;

/** A hosted build that has asked for no plan. */
export const NO_PLAN_SOURCE: PlanSource = PlanSource.Idle();

/** What happens to the plan's source, named as a fact. */
export const PlanSourceMessage = UiSchema.TaggedEnum({
  /** "Try again" under the notice that says the plan could not be checked. */
  ClickedRetryPlanSource: {},
  /** The plan record, the revisions and the approvals of a PRD, or why the record did not arrive. */
  SettledLoadPlanSource: {
    document: Schema.String,
    result: Schema.Result(PlanFacts, Schema.String),
  },
});
export type PlanSourceMessage = typeof PlanSourceMessage.Type;
