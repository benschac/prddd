import type { TraceTask } from "@prddd/contract";
import { Array, Option } from "effect";

// WHAT THE READER CAN DO WITH A PLAN'S CODE
//
// `prd serve` reads the checkout: every commit opens in the code view and every event names who
// wrote it. The hosted app has no source for patches yet, and the public form of a plan carries
// a count of each task's commits and no actors (`spec.hosted-launch.visibility`).

/** A task's commit count, as a plan that carries counts in place of commits has it. */
export interface CommitCount {
  readonly commitCount: number;
  readonly id: string;
}

/** What the reader can show of a plan's code and events beyond its trace. */
export interface CodeAccess {
  /** Each task's commit count, for a plan that carries counts in place of commits. */
  readonly counted: ReadonlyArray<CommitCount>;
  /** Whether a task's events name who wrote them. */
  readonly isActorKnown: boolean;
  /** A source for patches and sessions: commits open in the code view. */
  readonly isCodeAvailable: boolean;
}

/** No counts: each task's commits are in the trace. */
export const NO_COUNTS: ReadonlyArray<CommitCount> = [];

/** The checkout's code, under `prd serve` and in the demo. */
export const LOCAL_CODE: CodeAccess = {
  counted: NO_COUNTS,
  isActorKnown: true,
  isCodeAvailable: true,
};

/** A plan on the hosted app with its commits and events whole: nothing opens its code yet. */
export const HOSTED_CODE: CodeAccess = {
  counted: NO_COUNTS,
  isActorKnown: true,
  isCodeAvailable: false,
};

/** How many commits a task has: the count the plan carries for it, else its commits. */
export const commitCountOf = (counted: ReadonlyArray<CommitCount>, task: TraceTask): number =>
  Option.match(
    Array.findFirst(counted, ({ id }) => id === task.id),
    {
      onNone: () => Array.length(task.commits),
      onSome: ({ commitCount }) => commitCount,
    },
  );

/** What the reader says of a task's code where there is no source for its patches. */
export const CODE_NOT_AVAILABLE = "The code is not available on the hosted app yet.";
