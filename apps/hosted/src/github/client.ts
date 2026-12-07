import { D1Client } from "@effect/sql-d1";
import { Array, Context, Effect, Layer, Match, Option, Schema, String } from "effect";
import { Headers, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { githubCredentials } from "../config.ts";
import { HostedEnv } from "../env.ts";
import { closedUntil, type RateLimited, withBudget } from "./budget.ts";
import { filesInDiff, GitHubCommit, showPatchOf } from "./show-patch.ts";

/** The one host the Worker asks about code. */
const GITHUB_API = "https://api.github.com";
const GITHUB_API_VERSION = "2022-11-28";

/** No GitHub OAuth app is configured, so no request was sent. */
export class NotConfigured extends Schema.TaggedError<
  NotConfigured,
  { readonly brand: unique symbol }
>()("NotConfigured", { message: Schema.String }) {}

/** GitHub did not answer, or answered something the client cannot use. The message holds no request or header. */
export class GitHubFailed extends Schema.TaggedError<
  GitHubFailed,
  { readonly brand: unique symbol }
>()("GitHubFailed", { message: Schema.String }) {}

/** A `GET` of `path` (it starts with `/`) whose answer is in the media type `accept`. */
export interface GitHubRequest {
  readonly path: string;
  readonly accept: string;
}

const Complete = Schema.TaggedStruct("Complete", { patch: Schema.String });
const Truncated = Schema.TaggedStruct("Truncated", { patch: Schema.String });
const Oversized = Schema.TaggedStruct("Oversized", {});
const Missing = Schema.TaggedStruct("Missing", {});
const Limited = Schema.TaggedStruct("RateLimited", { until: Schema.DateTimeUtc });
const Unavailable = Schema.TaggedStruct("Unavailable", { status: Schema.Option(Schema.Finite) });

/**
 * What `patchOf` found. `Truncated` holds the patch as far as GitHub gave it, `Unavailable` the status of the
 * answer that failed, none when there was no answer. No result holds a request, a header or a body.
 */
export const PatchResult = Schema.Union([
  Complete,
  Truncated,
  Oversized,
  Missing,
  Limited,
  Unavailable,
]).pipe(Schema.toTaggedUnion("_tag"));
export type PatchResult = typeof PatchResult.Type;

/** An answer that ends `patchOf` with its result, so nothing more is asked. */
class Settled extends Schema.TaggedError<Settled, { readonly brand: unique symbol }>()("Settled", {
  result: PatchResult,
}) {}

/** GitHub lists at most 300 files on a page of a commit, and 3000 in all. */
const FILES_PER_PAGE = 300;
const MAX_FILE_PAGES = 10;
const JSON_ACCEPT = "application/vnd.github+json";
const DIFF_ACCEPT = "application/vnd.github.diff";

const FilesPage = Schema.Struct({ files: GitHubCommit.fields.files });

/** GitHub's words for a diff that is too large to give. */
const namesSize = (text: string) =>
  Array.some(["too_large", "too large", "maximum number"], (words) =>
    String.includes(words)(String.toLowerCase(text)),
  );

const hasNextPage = (response: HttpClientResponse.HttpClientResponse) =>
  Option.exists(Headers.get(response.headers, "link"), String.includes('rel="next"'));

/** A `403` or `429` may be GitHub's limit, which the budget has recorded by the time the answer is here. */
const mayBeLimit = (response: HttpClientResponse.HttpClientResponse) =>
  response.status === 403 || response.status === 429;

const unavailable = (status: Option.Option<number>) =>
  new Settled({ result: Unavailable.make({ status }) });

/** The one field of a GitHub error body that is read, and only to decide. */
const ErrorMessage = Schema.Struct({ message: Schema.String });

/** GitHub's `422` for a commit it does not have: "No commit found for SHA: ...". */
const namesNoCommit = (response: HttpClientResponse.HttpClientResponse) =>
  HttpClientResponse.schemaBodyJson(ErrorMessage)(response).pipe(
    Effect.map(({ message }) => String.includes("no commit found")(String.toLowerCase(message))),
    Effect.orElseSucceed(() => false),
  );

/**
 * The commit JSON, or its next page, did not come: `404`, or a `422` that says no commit was found,
 * means GitHub does not have the commit. Any other `422` (validation, spam) is `Unavailable`. The body is
 * read to decide and kept nowhere.
 */
const byCommitStatus = Effect.fn("byCommitStatus")(function* (
  response: HttpClientResponse.HttpClientResponse,
) {
  const missing =
    response.status === 404 || (response.status === 422 && (yield* namesNoCommit(response)));
  if (response.status !== 422) yield* Effect.ignore(response.text);
  return yield* missing
    ? new Settled({ result: Missing.make({}) })
    : unavailable(Option.some(response.status));
});

/** The diff did not come: `406`, or `422` that names the size, is a diff too large to give. */
const byDiffStatus = Effect.fn("byDiffStatus")(function* (
  response: HttpClientResponse.HttpClientResponse,
) {
  const text = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
  const result = Match.value(response.status).pipe(
    Match.when(406, () => Oversized.make({})),
    Match.when(422, () => (namesSize(text) ? Oversized.make({}) : Missing.make({}))),
    Match.when(404, () => Missing.make({})),
    Match.orElse((status) => Unavailable.make({ status: Option.some(status) })),
  );
  return yield* new Settled({ result });
});

/**
 * Asks GitHub for code. `request` is the only path to api.github.com: it signs with the OAuth app's
 * credentials, which stay inside it, and sends no request when there is no app. Every call passes
 * through the shared rate budget (`budget.ts`), so a spent budget is `RateLimited` and sends nothing.
 */
export class GitHubCode extends Context.Service<
  GitHubCode,
  {
    readonly request: (
      request: GitHubRequest,
    ) => Effect.Effect<
      HttpClientResponse.HttpClientResponse,
      NotConfigured | GitHubFailed | RateLimited
    >;
    /**
     * A commit's patch, as `git show --patch` writes it. Only a missing OAuth app is an error: a spent
     * budget and a failed answer are states of the result.
     */
    readonly patchOf: (
      owner: string,
      repo: string,
      sha: string,
    ) => Effect.Effect<PatchResult, NotConfigured>;
  }
>()("@prddd/hosted/GitHubCode") {
  static readonly layer = Layer.effect(
    GitHubCode,
    Effect.gen(function* () {
      const env = yield* HostedEnv;
      const http = yield* HttpClient.HttpClient;
      const sql = yield* D1Client.D1Client;
      const credentials = githubCredentials(env);
      const request = Effect.fn("GitHubCode.request")(function* ({ path, accept }: GitHubRequest) {
        const { clientId, clientSecret } = yield* Effect.fromOption(credentials).pipe(
          Effect.mapError(
            () => new NotConfigured({ message: "Code from GitHub is not configured." }),
          ),
        );
        const send = Effect.gen(function* () {
          // The header is built here and goes nowhere else: it is not stored, logged or returned.
          const unsigned = HttpClientRequest.get(GITHUB_API + path).pipe(
            HttpClientRequest.setHeaders({
              accept,
              "x-github-api-version": GITHUB_API_VERSION,
              "user-agent": "prddd",
            }),
          );
          const signed = HttpClientRequest.basicAuth(unsigned, clientId, clientSecret);
          // The transport's error and the response both carry the request, headers included, so the
          // error is not passed on and the response is handed back with the unsigned request.
          const response = yield* http
            .execute(signed)
            .pipe(
              Effect.mapError(() => new GitHubFailed({ message: "GitHub could not be reached." })),
            );
          return yield* Option.match(HttpClientResponse.toWeb(response), {
            onNone: () =>
              Effect.fail(new GitHubFailed({ message: "GitHub's answer was unreadable." })),
            onSome: (web) => Effect.succeed(HttpClientResponse.fromWeb(unsigned, web)),
          });
        });
        // The budget is read before `send` runs: a spent budget sends nothing.
        return yield* withBudget(send).pipe(Effect.provideService(D1Client.D1Client, sql));
      });
      /** An answer that is a limit GitHub has just reported ends the patch as `RateLimited`, with the budget's time. */
      const refuseIfLimited = (response: HttpClientResponse.HttpClientResponse) =>
        mayBeLimit(response)
          ? closedUntil().pipe(
              Effect.provideService(D1Client.D1Client, sql),
              Effect.flatMap(
                Option.match({
                  onNone: () => Effect.void,
                  onSome: (until) => Effect.fail(new Settled({ result: Limited.make({ until }) })),
                }),
              ),
            )
          : Effect.void;
      /** The files GitHub lists on `page` and the pages after it, as a count. */
      const filesFrom = (
        path: string,
        page: number,
        listed: number,
      ): Effect.Effect<
        { readonly listed: number; readonly cut: boolean },
        Settled | NotConfigured | GitHubFailed | RateLimited
      > =>
        Effect.gen(function* () {
          const response = yield* request({
            path: `${path}?per_page=${FILES_PER_PAGE}&page=${page}`,
            accept: JSON_ACCEPT,
          });
          if (response.status !== 200) {
            yield* refuseIfLimited(response);
            return yield* byCommitStatus(response);
          }
          const body = yield* HttpClientResponse.schemaBodyJson(FilesPage)(response).pipe(
            Effect.mapError(() => unavailable(Option.some(response.status))),
          );
          const total = listed + Array.length(body.files);
          if (!hasNextPage(response)) return { listed: total, cut: false };
          return page >= MAX_FILE_PAGES
            ? { listed: total, cut: true }
            : yield* filesFrom(path, page + 1, total);
        });
      const patchOf = Effect.fn("GitHubCode.patchOf")(function* (
        owner: string,
        repo: string,
        sha: string,
      ) {
        const path = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(sha)}`;
        const first = yield* request({
          path: `${path}?per_page=${FILES_PER_PAGE}&page=1`,
          accept: JSON_ACCEPT,
        });
        if (first.status !== 200) {
          yield* refuseIfLimited(first);
          return yield* byCommitStatus(first);
        }
        const commit = yield* HttpClientResponse.schemaBodyJson(GitHubCommit)(first).pipe(
          Effect.mapError(() => unavailable(Option.some(first.status))),
        );
        const listed = Array.length(commit.files);
        const files = hasNextPage(first)
          ? yield* filesFrom(path, 2, listed)
          : { listed, cut: false };
        const answer = yield* request({ path, accept: DIFF_ACCEPT });
        const diff =
          answer.status === 200
            ? yield* answer.text.pipe(
                Effect.mapError(() => unavailable(Option.some(answer.status))),
              )
            : yield* refuseIfLimited(answer).pipe(Effect.andThen(byDiffStatus(answer)));
        const patch = showPatchOf(commit, diff);
        // GitHub lists no more than 3000 files, so a list that long may have been cut where it ends.
        return files.cut ||
          files.listed >= FILES_PER_PAGE * MAX_FILE_PAGES ||
          filesInDiff(diff) < files.listed
          ? Truncated.make({ patch })
          : Complete.make({ patch });
      });
      return GitHubCode.of({
        request,
        patchOf: (owner, repo, sha) =>
          patchOf(owner, repo, sha).pipe(
            Effect.catchTags({
              Settled: (settled) => Effect.succeed(settled.result),
              RateLimited: ({ until }) => Effect.succeed(Limited.make({ until })),
              GitHubFailed: () => Effect.succeed(Unavailable.make({ status: Option.none() })),
            }),
          ),
      });
    }),
  );
}
