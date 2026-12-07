import { Option, Schema } from "effect";

// The `Prddd-Patch` header of the hosted patch route (`spec.hosted-launch.public-code-from-github.patch-route`).
// The viewer reads the header through `PatchState`; `prd serve` sends none, which reads as `complete`.

/** The response header that names what the route found. */
export const PATCH_HEADER = "Prddd-Patch";

/** The values of the `Prddd-Patch` header. */
export const PatchState = Schema.Literals([
  "complete",
  "truncated",
  "oversized",
  "missing",
  "rate-limited",
  "unavailable",
  "not-public",
  "not-shared",
  "not-github",
  "not-configured",
]);
export type PatchState = typeof PatchState.Type;

/** The two states of a patch that is kept: any other answer is not stored. */
export const StoredPatchState = Schema.Literals(["complete", "truncated"]);
export type StoredPatchState = typeof StoredPatchState.Type;

const decodeState = Schema.decodeUnknownOption(PatchState);

/**
 * The state a response's `Prddd-Patch` header names. No header is `complete`, which is what the local
 * route answers; a header with a value that is not a state is none.
 */
export const patchStateOf = (header: Option.Option<string>): Option.Option<PatchState> =>
  Option.match(header, {
    onNone: () => Option.some<PatchState>("complete"),
    onSome: decodeState,
  });
