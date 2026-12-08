import { View } from "@effect/ui";
import { expect, it } from "@effect/vitest";
import { Option } from "effect";

import { memoView } from "../../src/effect-ui/memo.ts";

const labelView = (_h: undefined, _first: object, maybeLabel: Option.Option<string>) =>
  View.text(Option.getOrElse(maybeLabel, () => ""));

it("gives back the node it built while each Option it is given holds an equal value", () => {
  const first = {};
  const built = memoView(undefined, labelView, first, Option.some("a"));
  expect(memoView(undefined, labelView, first, Option.some("a"))).toBe(built);
  expect(memoView(undefined, labelView, first, Option.some("b"))).not.toBe(built);
  expect(memoView(undefined, labelView, first, Option.none())).not.toBe(built);
});

const countView = (_h: undefined, _first: object, value: { readonly n: number }) =>
  View.text(`${value.n}`);

it("compares any other argument by reference", () => {
  const first = {};
  const built = memoView(undefined, countView, first, { n: 1 });
  expect(memoView(undefined, countView, first, { n: 1 })).not.toBe(built);
});
