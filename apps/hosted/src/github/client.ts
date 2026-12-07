import { D1Client } from "@effect/sql-d1";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { githubCredentials } from "../config.ts";
import { HostedEnv } from "../env.ts";
import { type RateLimited, withBudget } from "./budget.ts";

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
  }
>()("@prddd/hosted/GitHubCode") {
  static readonly layer = Layer.effect(
    GitHubCode,
    Effect.gen(function* () {
      const env = yield* HostedEnv;
      const http = yield* HttpClient.HttpClient;
      const sql = yield* D1Client.D1Client;
      const credentials = githubCredentials(env);
      return GitHubCode.of({
        request: Effect.fn("GitHubCode.request")(function* ({ path, accept }) {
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
            const request = HttpClientRequest.basicAuth(unsigned, clientId, clientSecret);
            // The transport's error and the response both carry the request, headers included, so the
            // error is not passed on and the response is handed back with the unsigned request.
            const response = yield* http
              .execute(request)
              .pipe(
                Effect.mapError(
                  () => new GitHubFailed({ message: "GitHub could not be reached." }),
                ),
              );
            return yield* Option.match(HttpClientResponse.toWeb(response), {
              onNone: () =>
                Effect.fail(new GitHubFailed({ message: "GitHub's answer was unreadable." })),
              onSome: (web) => Effect.succeed(HttpClientResponse.fromWeb(unsigned, web)),
            });
          });
          // The budget is read before `send` runs: a spent budget sends nothing.
          return yield* withBudget(send).pipe(Effect.provideService(D1Client.D1Client, sql));
        }),
      });
    }),
  );
}
