import type { Sha } from "@prddd/contract";
import { StoredPatchState } from "@prddd/contract/hosted";
import { Context, Effect, Layer, Match, Option, Predicate, Schema } from "effect";
import { BlobFailure } from "../blobs.ts";
import { HostedEnv } from "../env.ts";
import type { PatchResult } from "./client.ts";

/** A patch that was kept, and whether GitHub gave all of it. */
export interface CachedPatch {
  readonly state: StoredPatchState;
  readonly patch: string;
}

/** The R2 key of a commit's patch. */
export const patchKey = (repoId: number, sha: Sha): string => `patches/github/${repoId}/${sha}`;

const decodeState = Schema.decodeUnknownOption(StoredPatchState);

const utf8 = new TextDecoder("utf-8", { fatal: false, ignoreBOM: true });

const detailOf = (cause: unknown): string => (Predicate.isError(cause) ? cause.message : "unknown");

/** What a result is kept as: only a `Complete` or a `Truncated` patch is. */
const storable = Match.type<PatchResult>().pipe(
  Match.tag("Complete", ({ patch }) => Option.some<CachedPatch>({ state: "complete", patch })),
  Match.tag("Truncated", ({ patch }) => Option.some<CachedPatch>({ state: "truncated", patch })),
  Match.orElse(() => Option.none<CachedPatch>()),
);

/**
 * Keeps the patch of a public commit in R2, with its state in the object's metadata. A commit's patch
 * never changes, so a stored patch is never refreshed. The caller checks that the repository is still
 * public before every read.
 */
export class PatchCache extends Context.Service<
  PatchCache,
  {
    /** The stored patch, or none when there is none or its metadata names no stored state. */
    readonly read: (
      repoId: number,
      sha: Sha,
    ) => Effect.Effect<Option.Option<CachedPatch>, BlobFailure>;
    /** Stores a `Complete` or `Truncated` result and answers true. Any other result, and a key already stored, is left alone: false. */
    readonly store: (
      repoId: number,
      sha: Sha,
      result: PatchResult,
    ) => Effect.Effect<boolean, BlobFailure>;
  }
>()("@prddd/hosted/PatchCache") {
  /** The cache over an R2 bucket. */
  static readonly layerOf = (bucket: R2Bucket) =>
    Layer.succeed(
      PatchCache,
      PatchCache.of({
        read: Effect.fn("PatchCache.read")(function* (repoId, sha) {
          const key = patchKey(repoId, sha);
          const object = yield* Effect.tryPromise({
            try: () => bucket.get(key),
            catch: (cause) => new BlobFailure({ detail: detailOf(cause), key, operation: "get" }),
          });
          if (Predicate.isNull(object)) {
            return Option.none();
          }
          const state = decodeState(object.customMetadata?.state);
          if (Option.isNone(state)) {
            return Option.none();
          }
          const patch = yield* Effect.tryPromise({
            // `text()` drops a leading byte order mark, which can be part of a patch.
            try: () => object.arrayBuffer().then((buffer) => utf8.decode(buffer)),
            catch: (cause) => new BlobFailure({ detail: detailOf(cause), key, operation: "get" }),
          });
          return Option.some<CachedPatch>({ state: state.value, patch });
        }),
        store: Effect.fn("PatchCache.store")(function* (repoId, sha, result) {
          const kept = storable(result);
          if (Option.isNone(kept)) {
            return false;
          }
          const key = patchKey(repoId, sha);
          const put = yield* Effect.tryPromise({
            try: () =>
              bucket.put(key, new TextEncoder().encode(kept.value.patch), {
                customMetadata: { state: kept.value.state },
                // A stored patch is never refreshed: put only where no object is.
                onlyIf: { etagDoesNotMatch: "*" },
              }),
            catch: (cause) => new BlobFailure({ detail: detailOf(cause), key, operation: "put" }),
          });
          return Predicate.isNotNull(put);
        }),
      }),
    );

  /** The cache over the Worker's `BLOBS` bucket. */
  static readonly layer = Layer.unwrap(
    Effect.map(Effect.service(HostedEnv), (env) => PatchCache.layerOf(env.BLOBS)),
  );
}
