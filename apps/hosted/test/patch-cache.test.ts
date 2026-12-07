import { Sha } from "@prddd/contract";
import { expect, it } from "@effect/vitest";
import { reset } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { Array, DateTime, Effect, Option, Schema } from "effect";
import { HostedEnv } from "../src/env.ts";
import { PatchCache, patchKey } from "../src/github/cache.ts";
import type { PatchResult } from "../src/github/client.ts";

const sha = Schema.decodeSync(Sha)("0123456789abcdef0123456789abcdef01234567");
const other = Schema.decodeSync(Sha)("fedcba9876543210fedcba9876543210fedcba98");

/** Runs `effect` over an empty bucket, with the cache the Worker builds from its bindings. */
const run = <A, E>(effect: Effect.Effect<A, E, PatchCache>) =>
  Effect.promise(() => reset()).pipe(
    Effect.andThen(effect),
    Effect.provide(PatchCache.layer),
    Effect.provideService(HostedEnv, env),
  );

const unkept: ReadonlyArray<PatchResult> = [
  { _tag: "Oversized" },
  { _tag: "Missing" },
  { _tag: "RateLimited", until: DateTime.makeUnsafe(0) },
  { _tag: "Unavailable", status: Option.some(502) },
  { _tag: "Unavailable", status: Option.none() },
];

it.effect("a complete patch is stored at patches/github/<repo id>/<sha> and read back", () =>
  run(
    Effect.gen(function* () {
      const cache = yield* PatchCache;
      const patch = "\u{FEFF}commit abc\n\nbody é\n";
      const stored = yield* cache.store(7, sha, { _tag: "Complete", patch });
      const object = yield* Effect.promise(() => env.BLOBS.head(`patches/github/7/${sha}`));
      const read = yield* cache.read(7, sha);
      expect(stored).toBe(true);
      expect(object?.customMetadata).toEqual({ state: "complete" });
      expect(read).toEqual(Option.some({ state: "complete", patch }));
    }),
  ),
);

it.effect("a truncated patch keeps its state", () =>
  run(
    Effect.gen(function* () {
      const cache = yield* PatchCache;
      yield* cache.store(7, sha, { _tag: "Truncated", patch: "part" });
      const read = yield* cache.read(7, sha);
      expect(read).toEqual(Option.some({ state: "truncated", patch: "part" }));
    }),
  ),
);

it.effect("every other result is not stored", () =>
  run(
    Effect.gen(function* () {
      const cache = yield* PatchCache;
      const stored = yield* Effect.forEach(unkept, (result) => cache.store(7, sha, result));
      const object = yield* Effect.promise(() => env.BLOBS.head(patchKey(7, sha)));
      const read = yield* cache.read(7, sha);
      expect(stored).toEqual(Array.map(unkept, () => false));
      expect(object).toBeNull();
      expect(read).toEqual(Option.none());
    }),
  ),
);

it.effect("a commit of another repository or another sha is a miss", () =>
  run(
    Effect.gen(function* () {
      const cache = yield* PatchCache;
      yield* cache.store(7, sha, { _tag: "Complete", patch: "p" });
      const otherRepo = yield* cache.read(8, sha);
      const otherSha = yield* cache.read(7, other);
      expect(otherRepo).toEqual(Option.none());
      expect(otherSha).toEqual(Option.none());
    }),
  ),
);

it.effect("a stored patch is never refreshed: a second store of the key changes nothing", () =>
  run(
    Effect.gen(function* () {
      const cache = yield* PatchCache;
      yield* cache.store(7, sha, { _tag: "Truncated", patch: "first" });
      const again = yield* cache.store(7, sha, { _tag: "Complete", patch: "second" });
      const read = yield* cache.read(7, sha);
      expect(again).toBe(false);
      expect(read).toEqual(Option.some({ state: "truncated", patch: "first" }));
    }),
  ),
);

it.effect("an object whose metadata names no stored state is a miss", () =>
  run(
    Effect.gen(function* () {
      const cache = yield* PatchCache;
      yield* Effect.promise(() =>
        env.BLOBS.put(patchKey(7, sha), "x", { customMetadata: { state: "oversized" } }),
      );
      const read = yield* cache.read(7, sha);
      expect(read).toEqual(Option.none());
    }),
  ),
);
