import { env } from "cloudflare:workers";
import { expect, it } from "@effect/vitest";
import { Array, Effect, Layer, Option, Record, Redacted, Ref, Struct } from "effect";
import { Headers, HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";
import { githubCredentials } from "../src/config.ts";
import { HostedEnv } from "../src/env.ts";
import { GitHubCode, GitHubFailed, NotConfigured } from "../src/github/client.ts";
import { repoOf } from "../src/github/visibility.ts";
import notFound from "./fixtures/github/not-found.json" with { type: "json" };
import privateRepo from "./fixtures/github/repo-private.json" with { type: "json" };
import publicRepo from "./fixtures/github/repo-public.json" with { type: "json" };
import { migrate } from "./hosted-fixture.ts";

interface Sent {
  readonly url: string;
  readonly headers: Readonly<Record<string, Option.Option<string>>>;
}

/** A stub GitHub that answers each path from a recorded fixture and records what it was asked. */
const stubGitHub = (answers: Readonly<Record<string, readonly [number, unknown]>>) => {
  const sent = Ref.makeUnsafe<ReadonlyArray<Sent>>([]);
  const client = HttpClient.make((request) =>
    Effect.gen(function* () {
      yield* Ref.update(
        sent,
        Array.append({
          url: request.url,
          headers: Record.fromIterableWith(
            ["authorization", "accept", "x-github-api-version", "user-agent"],
            (name) => [name, Headers.get(request.headers, name)],
          ),
        }),
      );
      const [status, body] = answers[new URL(request.url).pathname] ?? [500, {}];
      return HttpClientResponse.fromWeb(request, Response.json(body, { status }));
    }),
  );
  return { sent, client };
};

const configured = { GITHUB_CLIENT_ID: "client-id", GITHUB_CLIENT_SECRET: "client-secret" };

const services = (stub: ReturnType<typeof stubGitHub>, settings: typeof configured) => {
  const bindings = HostedEnv.layer(Struct.assign(env, settings));
  return Layer.mergeAll(
    bindings,
    GitHubCode.layer.pipe(
      Layer.provide(Layer.merge(bindings, Layer.succeed(HttpClient.HttpClient, stub.client))),
    ),
  );
};

const answers = {
  "/repos/octocat/hello-world": [200, publicRepo],
  "/repos/octocat/secret-plans": [200, privateRepo],
  "/repos/octocat/hidden": [404, notFound],
  "/repos/octocat/flaky": [503, {}],
} as const;

const fresh = Effect.promise(() => env.DB.prepare("delete from github_repos").run());

it.effect("asks about a repository once within five minutes and again after", () =>
  Effect.gen(function* () {
    yield* migrate;
    yield* fresh;
    const stub = stubGitHub(answers);
    yield* Effect.gen(function* () {
      const first = yield* repoOf("octocat", "hello-world");
      expect(first.public).toBe(true);
      expect(first.repoId).toEqual(Option.some(1296269));
      yield* TestClock.adjust("299 seconds");
      yield* repoOf("octocat", "Hello-World");
      const within = yield* Ref.get(stub.sent);
      expect(within).toHaveLength(1);
      yield* TestClock.adjust("2 seconds");
      yield* repoOf("octocat", "hello-world");
      const after = yield* Ref.get(stub.sent);
      expect(after).toHaveLength(2);
    }).pipe(Effect.provide(services(stub, configured)));
  }),
);

it.effect("signs each request with the OAuth app and names no one", () =>
  Effect.gen(function* () {
    yield* migrate;
    yield* fresh;
    const stub = stubGitHub(answers);
    yield* repoOf("octocat", "hello-world").pipe(Effect.provide(services(stub, configured)));
    const [only] = yield* Ref.get(stub.sent);
    expect(only?.url).toBe("https://api.github.com/repos/octocat/hello-world");
    expect(only?.headers).toEqual({
      authorization: Option.some(`Basic ${btoa("client-id:client-secret")}`),
      accept: Option.some("application/vnd.github+json"),
      "x-github-api-version": Option.some("2022-11-28"),
      "user-agent": Option.some("prddd"),
    });
  }),
);

it.effect("hands back a response that does not carry the credentials", () =>
  Effect.gen(function* () {
    const stub = stubGitHub(answers);
    const github = yield* GitHubCode.pipe(Effect.provide(services(stub, configured)));
    const response = yield* github.request({
      path: "/repos/octocat/hello-world",
      accept: "application/vnd.github+json",
    });
    expect(Headers.get(response.request.headers, "authorization")).toEqual(Option.none());
    expect(response.status).toBe(200);
  }),
);

it.effect("keeps a private repository and one GitHub will not show as not public", () =>
  Effect.gen(function* () {
    yield* migrate;
    yield* fresh;
    const stub = stubGitHub(answers);
    yield* Effect.gen(function* () {
      const hidden = yield* repoOf("octocat", "secret-plans");
      expect(hidden.public).toBe(false);
      expect(hidden.repoId).toEqual(Option.some(2468013));
      const missing = yield* repoOf("octocat", "hidden");
      expect(missing.public).toBe(false);
      expect(missing.repoId).toEqual(Option.none());
      const stored = yield* Effect.promise(() =>
        env.DB.prepare("select repo, repo_id, public from github_repos order by repo").all(),
      );
      expect(stored.results).toEqual([
        { repo: "hidden", repo_id: null, public: 0 },
        { repo: "secret-plans", repo_id: 2468013, public: 0 },
      ]);
    }).pipe(Effect.provide(services(stub, configured)));
  }),
);

it.effect("stores nothing when GitHub gives an answer that says nothing about visibility", () =>
  Effect.gen(function* () {
    yield* migrate;
    yield* fresh;
    const stub = stubGitHub(answers);
    const failure = yield* repoOf("octocat", "flaky").pipe(
      Effect.flip,
      Effect.provide(services(stub, configured)),
    );
    expect(failure).toBeInstanceOf(GitHubFailed);
    const stored = yield* Effect.promise(() => env.DB.prepare("select * from github_repos").all());
    expect(stored.results).toEqual([]);
  }),
);

it.effect("answers every call NotConfigured, and sends nothing, without an OAuth app", () =>
  Effect.gen(function* () {
    yield* migrate;
    yield* fresh;
    yield* Effect.forEach(
      [
        { GITHUB_CLIENT_ID: "", GITHUB_CLIENT_SECRET: "" },
        { GITHUB_CLIENT_ID: "client-id", GITHUB_CLIENT_SECRET: "  " },
        { GITHUB_CLIENT_ID: "local-only-id", GITHUB_CLIENT_SECRET: "local-only-secret" },
        { GITHUB_CLIENT_ID: "local-only-id", GITHUB_CLIENT_SECRET: "client-secret" },
      ],
      (settings) =>
        Effect.gen(function* () {
          const stub = stubGitHub(answers);
          yield* Effect.gen(function* () {
            const github = yield* GitHubCode;
            const raw = yield* Effect.flip(github.request({ path: "/rate_limit", accept: "*/*" }));
            expect(raw).toBeInstanceOf(NotConfigured);
            const repo = yield* Effect.flip(repoOf("octocat", "hello-world"));
            expect(repo).toBeInstanceOf(NotConfigured);
          }).pipe(Effect.provide(services(stub, settings)));
          const sent = yield* Ref.get(stub.sent);
          expect(sent).toEqual([]);
        }),
    );
  }),
);

it("holds the OAuth app's secret as Redacted", () => {
  const found = githubCredentials(configured);
  expect(Option.isSome(found)).toBe(true);
  expect(Redacted.isRedacted(Option.getOrThrow(found).clientSecret)).toBe(true);
  expect(Redacted.isRedacted(Option.getOrThrow(found).clientId)).toBe(true);
  expect(Redacted.value(Option.getOrThrow(found).clientSecret)).toBe("client-secret");
});
