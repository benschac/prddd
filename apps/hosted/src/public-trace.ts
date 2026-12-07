import {
  PublicGateReason,
  PublicTrace,
  type PublicGate,
  type SharedTrace,
} from "@prddd/contract/hosted";
import type { GateReason, HumanGate, Trace } from "@prddd/contract";
import { Array, Effect, Schema, Struct } from "effect";

// What an anonymous reader of a public PRD may see of its plan (`spec.hosted-launch.visibility`).
// `PublicTrace`, in the contract, is the allow-list: `publicTraceOf` encodes through it, and
// encoding drops every key it does not declare.

const isPublicGateReason = Schema.is(PublicGateReason);

const publicGateOf = (gate: HumanGate): PublicGate => ({
  reasons: Array.filter(gate.reasons, (reason: GateReason) => isPublicGateReason(reason)),
  required: gate.required,
});

const encodePublicTrace = Schema.encodeEffect(PublicTrace);

/**
 * The public form of `trace`, encoded through `PublicTrace`, which leaves out every key it does not
 * declare. A trace that decoded as a `Trace` always encodes, so a failure here is a defect.
 */
export const publicTraceOf = (
  trace: Trace | typeof SharedTrace.Type,
): Effect.Effect<typeof PublicTrace.Encoded> =>
  encodePublicTrace(
    Struct.evolve(trace, {
      tasks: Array.map((traced) =>
        Struct.assign(traced, {
          commitCount: Array.length(traced.commits),
          gate: publicGateOf(traced.gate),
          humanGate: publicGateOf(traced.humanGate),
        }),
      ),
    }),
  ).pipe(Effect.orDie);
