import { expect, it } from "@effect/vitest";
import { Result, Schema, String } from "effect";

import { Backfill, BackfillJson } from "../src/index.ts";

const decode = Schema.decodeUnknownResult(Backfill);
const sha = String.repeat(40)("a");

it("a backfill keyed by full shas decodes", () => {
  expect(Result.getOrThrow(decode({ commits: { [sha]: "t1" }, version: 1 })).commits).toEqual({
    [sha]: "t1",
  });
});

it("a key that is not a full sha fails the decode instead of being dropped", () => {
  const short = String.slice(0, 7)(sha);
  const failed = decode({ commits: { [sha]: "t1", [short]: "t2" }, version: 1 });
  expect(Result.isFailure(failed)).toBe(true);
  expect(Result.isFailure(decode({ commits: { [`${sha}x`]: "t1" }, version: 1 }))).toBe(true);
});

it("a backfill's sessions are keyed by full shas, and a short key fails the decode", () => {
  const session = "s_abcdef1";
  const decoded = decode({ commits: { [sha]: "t1" }, sessions: { [sha]: session }, version: 1 });
  expect(Result.getOrThrow(decoded).sessions).toEqual({ [sha]: session });
  const short = String.slice(0, 7)(sha);
  expect(
    Result.isFailure(decode({ commits: {}, sessions: { [short]: session }, version: 1 })),
  ).toBe(true);
});

it.prop("a backfill round-trips through its JSON", [Backfill], ([backfill]) => {
  const text = Schema.encodeSync(BackfillJson)(backfill);
  expect(Schema.decodeSync(BackfillJson)(text)).toEqual(backfill);
});
