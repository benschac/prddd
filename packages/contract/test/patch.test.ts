import { expect, it } from "@effect/vitest";
import { Option, Schema } from "effect";
import { PatchState, patchStateOf, StoredPatchState } from "../src/hosted/index.ts";

it.prop("every state's header value reads back as that state", [PatchState], ([state]) => {
  expect(patchStateOf(Option.some(state))).toEqual(Option.some(state));
});

it.prop(
  "a header that is not a state reads as none",
  [Schema.String.check(Schema.isPattern(/^X-[a-z]+$/u))],
  ([value]) => {
    expect(patchStateOf(Option.some(value))).toEqual(Option.none());
  },
);

it("no header reads as complete, as the local route sends none", () => {
  expect(patchStateOf(Option.none())).toEqual(Option.some("complete"));
});

it.prop("a stored state is one of the states", [StoredPatchState], ([state]) => {
  expect(Schema.is(PatchState)(state)).toBe(true);
});

it("only complete and truncated are stored", () => {
  expect(Schema.is(StoredPatchState)("oversized")).toBe(false);
  expect(Schema.is(StoredPatchState)("complete")).toBe(true);
  expect(Schema.is(StoredPatchState)("truncated")).toBe(true);
});
