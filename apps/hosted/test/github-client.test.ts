import { env } from "cloudflare:workers";
import { expect, it } from "@effect/vitest";
import {
  Array,
  Cause,
  DateTime,
  Effect,
  Layer,
  Logger,
  Match,
  MutableRef,
  Option,
  Predicate,
  Record,
  Redacted,
  Ref,
  String as Str,
  Struct,
} from "effect";
import { References } from "effect";
import { Headers, HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";
import { githubCredentials } from "../src/config.ts";
import { HostedEnv } from "../src/env.ts";
import { RateLimited } from "../src/github/budget.ts";
import { GitHubCode, GitHubFailed, NotConfigured, type PatchResult } from "../src/github/client.ts";
import { type GitHubCommit, showPatchOf } from "../src/github/show-patch.ts";
import { repoOf } from "../src/github/visibility.ts";
import diffTooLarge from "./fixtures/github/diff-too-large.json" with { type: "json" };
import forbidden from "./fixtures/github/forbidden.json" with { type: "json" };
import noCommit from "./fixtures/github/no-commit.json" with { type: "json" };
import notFound from "./fixtures/github/not-found.json" with { type: "json" };
import editCommit from "./fixtures/github/patch/edit.json" with { type: "json" };
import editDiff from "./fixtures/github/patch/edit.diff?raw";
import editShow from "./fixtures/github/patch/edit.show?raw";
import mergeCommit from "./fixtures/github/patch/merge.json" with { type: "json" };
import mergeDiff from "./fixtures/github/patch/merge.diff?raw";
import mergeShow from "./fixtures/github/patch/merge.show?raw";
import rootCommit from "./fixtures/github/patch/root.json" with { type: "json" };
import rootDiff from "./fixtures/github/patch/root.diff?raw";
import rootShow from "./fixtures/github/patch/root.show?raw";
import rateLimited from "./fixtures/github/rate-limited.json" with { type: "json" };
import privateRepo from "./fixtures/github/repo-private.json" with { type: "json" };
import publicRepo from "./fixtures/github/repo-public.json" with { type: "json" };
import secondaryLimit from "./fixtures/github/secondary-limit.json" with { type: "json" };
import validationFailed from "./fixtures/github/validation-failed.json" with { type: "json" };
import { migrate } from "./hosted-fixture.ts";

interface Sent {
  readonly url: string;
  readonly headers: Readonly<Record<string, Option.Option<string>>>;
}

const DIFF_ACCEPT = "application/vnd.github.diff";

/** What the stub says for a path: a status, a recorded body and, optionally, response headers. */
type Answer = readonly [status: number, body: unknown, headers?: Readonly<Record<string, string>>];

/** A stub GitHub that answers each path from a recorded fixture and records what it was asked. */
const stubGitHub = (answers: Readonly<Record<string, Answer>>) => {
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
      const { pathname, search } = new URL(request.url);
      const wanted = Headers.get(request.headers, "accept");
      // A diff and the commit's JSON share a path: the diff is asked for as `diff:<path>`, a page of files by its query.
      const keys = Array.appendAll(
        Option.toArray(
          Option.filter(Option.some(`diff:${pathname}`), () =>
            Option.contains(wanted, DIFF_ACCEPT),
          ),
        ),
        [pathname + search, pathname],
      );
      const [status, body, headers = {}] = Array.findFirst(keys, (key) =>
        Record.has(answers, key),
      ).pipe(
        Option.flatMap((key) => Record.get(answers, key)),
        Option.getOrElse((): Answer => [500, {}]),
      );
      return HttpClientResponse.fromWeb(
        request,
        Predicate.isString(body)
          ? new Response(body, { status, headers })
          : Response.json(body, { status, headers }),
      );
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

const fresh = Effect.promise(() =>
  env.DB.batch([
    env.DB.prepare("delete from github_repos"),
    env.DB.prepare("delete from github_budget"),
  ]),
);

it.effect("asks about a repository once within five minutes and again after", () =>
  Effect.gen(function* () {
    yield* migrate;
    yield* fresh;
    const stub = stubGitHub(answers);
    yield* Effect.gen(function* () {
      const first = yield* repoOf("octocat", "Hello-World");
      expect(first.public).toBe(true);
      expect(first.repoId).toEqual(Option.some(1296269));
      const [asked] = yield* Ref.get(stub.sent);
      expect(asked?.url).toBe("https://api.github.com/repos/octocat/hello-world");
      yield* TestClock.adjust("299 seconds");
      yield* repoOf("octocat", "hello-world");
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
    yield* migrate;
    yield* fresh;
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
    // The budget is closed, so a client that read it before the credentials would answer RateLimited.
    yield* TestClock.setTime(DateTime.toEpochMillis(start));
    yield* Effect.promise(() =>
      env.DB.prepare(
        "insert into github_budget (id, until) values (1, '2026-12-07T13:00:00.000Z')",
      ).run(),
    );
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

// The budget's tests start the clock at a fixed time, so a header's epoch seconds and the stored time are exact.
const start = DateTime.makeUnsafe("2026-12-07T12:00:00Z");
const epochSeconds = (plus: number) => String(DateTime.toEpochMillis(start) / 1000 + plus);
const budgetPath = "/repos/octocat/hello-world";
const ask = (github: typeof GitHubCode.Service) =>
  github.request({ path: budgetPath, accept: "application/vnd.github+json" });

const budgetRow = Effect.promise(() => env.DB.prepare("select id, until from github_budget").all());

/** Runs `steps` against a stub that answers `budgetPath` with `answer`, from `start`. */
const limitedBy = (answer: Answer) => {
  const stub = stubGitHub({ [budgetPath]: answer });
  return {
    stub,
    run: <A, E>(steps: (github: typeof GitHubCode.Service) => Effect.Effect<A, E>) =>
      Effect.gen(function* () {
        yield* migrate;
        yield* fresh;
        yield* TestClock.setTime(DateTime.toEpochMillis(start));
        return yield* GitHubCode.pipe(
          Effect.flatMap(steps),
          Effect.provide(services(stub, configured)),
        );
      }),
  };
};

const sentCount = (stub: ReturnType<typeof stubGitHub>) =>
  Effect.map(Ref.get(stub.sent), (sent) => sent.length);

it.effect("a 403 with no calls left sets the budget, and the next call sends nothing", () => {
  const limit = limitedBy([
    403,
    rateLimited,
    { "x-ratelimit-remaining": "0", "x-ratelimit-reset": epochSeconds(120) },
  ]);
  return limit.run((github) =>
    Effect.gen(function* () {
      const spent = yield* ask(github);
      expect(spent.status).toBe(403);
      const seen1 = yield* spent.json;
      expect(seen1).toEqual(rateLimited);
      expect((yield* budgetRow).results).toEqual([{ id: 1, until: "2026-12-07T12:02:00.000Z" }]);
      const until = yield* ask(github).pipe(
        Effect.catchTag("RateLimited", (refused) =>
          Effect.succeed(DateTime.formatIso(refused.until)),
        ),
      );
      expect(until).toBe("2026-12-07T12:02:00.000Z");
      const seen2 = yield* sentCount(limit.stub);
      expect(seen2).toBe(1);
      // The budget is in D1, so another request path with its own client is refused too.
      const other = stubGitHub({});
      const elsewhere = yield* GitHubCode.pipe(
        Effect.flatMap((again) => Effect.flip(ask(again))),
        Effect.provide(services(other, configured)),
      );
      expect(elsewhere).toBeInstanceOf(RateLimited);
      const seen3 = yield* sentCount(other);
      expect(seen3).toBe(0);
      // Once the reset has passed, GitHub is asked again.
      yield* TestClock.adjust("121 seconds");
      yield* ask(github);
      const seen4 = yield* sentCount(limit.stub);
      expect(seen4).toBe(2);
    }),
  );
});

it.effect("a secondary limit with retry-after: 30 waits 30 seconds", () => {
  const limit = limitedBy([403, secondaryLimit, { "retry-after": "30" }]);
  return limit.run((github) =>
    Effect.gen(function* () {
      yield* ask(github);
      expect((yield* budgetRow).results).toEqual([{ id: 1, until: "2026-12-07T12:00:30.000Z" }]);
      yield* TestClock.adjust("29 seconds");
      const seen5 = yield* Effect.flip(ask(github));
      expect(seen5).toBeInstanceOf(RateLimited);
      const seen6 = yield* sentCount(limit.stub);
      expect(seen6).toBe(1);
      yield* TestClock.adjust("2 seconds");
      const again = yield* ask(github);
      expect(again.status).toBe(403);
      const seen7 = yield* sentCount(limit.stub);
      expect(seen7).toBe(2);
    }),
  );
});

it.effect.each([
  { retryAfter: "30", reset: 120, until: "2026-12-07T12:02:00.000Z" },
  { retryAfter: "300", reset: 120, until: "2026-12-07T12:05:00.000Z" },
])(
  "with retry-after $retryAfter and a reset in $reset seconds the budget waits for the later",
  (wait) => {
    const limit = limitedBy([
      403,
      rateLimited,
      {
        "retry-after": wait.retryAfter,
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": epochSeconds(wait.reset),
      },
    ]);
    return limit.run((github) =>
      Effect.gen(function* () {
        yield* ask(github);
        const row = yield* budgetRow;
        expect(row.results).toEqual([{ id: 1, until: wait.until }]);
      }),
    );
  },
);

it.effect("a 429 with retry-after waits that long", () => {
  const limit = limitedBy([429, rateLimited, { "retry-after": "10" }]);
  return limit.run((github) =>
    Effect.gen(function* () {
      yield* ask(github);
      expect((yield* budgetRow).results).toEqual([{ id: 1, until: "2026-12-07T12:00:10.000Z" }]);
    }),
  );
});

it.effect(
  "a secondary limit with neither header waits 60 seconds and still gives its body back",
  () => {
    const limit = limitedBy([403, secondaryLimit]);
    return limit.run((github) =>
      Effect.gen(function* () {
        const response = yield* ask(github);
        expect(response.status).toBe(403);
        const seen8 = yield* response.json;
        expect(seen8).toEqual(secondaryLimit);
        expect((yield* budgetRow).results).toEqual([{ id: 1, until: "2026-12-07T12:01:00.000Z" }]);
        yield* TestClock.adjust("59 seconds");
        const seen9 = yield* Effect.flip(ask(github));
        expect(seen9).toBeInstanceOf(RateLimited);
        yield* TestClock.adjust("2 seconds");
        yield* ask(github);
        const seen10 = yield* sentCount(limit.stub);
        expect(seen10).toBe(2);
      }),
    );
  },
);

it.effect("a 403 that is no limit, and an answer with calls left, leave the budget alone", () =>
  Effect.gen(function* () {
    yield* migrate;
    yield* fresh;
    yield* TestClock.setTime(DateTime.toEpochMillis(start));
    const stub = stubGitHub({
      "/forbidden": [403, forbidden],
      [budgetPath]: [
        200,
        publicRepo,
        { "x-ratelimit-remaining": "4999", "x-ratelimit-reset": epochSeconds(900) },
      ],
    });
    yield* Effect.gen(function* () {
      const github = yield* GitHubCode;
      const denied = yield* github.request({ path: "/forbidden", accept: "*/*" });
      expect(denied.status).toBe(403);
      const seen11 = yield* denied.json;
      expect(seen11).toEqual(forbidden);
      const fine = yield* ask(github);
      expect(fine.status).toBe(200);
      yield* ask(github);
    }).pipe(Effect.provide(services(stub, configured)));
    expect((yield* budgetRow).results).toEqual([]);
    const seen12 = yield* sentCount(stub);
    expect(seen12).toBe(3);
  }),
);

it.effect("a 200 that spends the last call closes the budget until the reset", () => {
  const limit = limitedBy([
    200,
    publicRepo,
    { "x-ratelimit-remaining": "0", "x-ratelimit-reset": epochSeconds(300) },
  ]);
  return limit.run((github) =>
    Effect.gen(function* () {
      const last = yield* ask(github);
      expect(last.status).toBe(200);
      const seen13 = yield* last.json;
      expect(seen13).toEqual(publicRepo);
      const seen14 = yield* Effect.flip(ask(github));
      expect(seen14).toBeInstanceOf(RateLimited);
      const seen15 = yield* sentCount(limit.stub);
      expect(seen15).toBe(1);
    }),
  );
});

it.effect("an answer that arrives late never shortens a wait another request set", () =>
  Effect.gen(function* () {
    yield* migrate;
    yield* fresh;
    yield* TestClock.setTime(DateTime.toEpochMillis(start));
    // While this request is out, another Worker's request closes the budget for an hour.
    const client = HttpClient.make((request) =>
      Effect.promise(() =>
        env.DB.prepare(
          "insert into github_budget (id, until) values (1, '2026-12-07T13:00:00.000Z')",
        ).run(),
      ).pipe(
        Effect.as(
          HttpClientResponse.fromWeb(
            request,
            Response.json(secondaryLimit, { status: 403, headers: { "retry-after": "10" } }),
          ),
        ),
      ),
    );
    const bindings = HostedEnv.layer(Struct.assign(env, configured));
    yield* GitHubCode.pipe(
      Effect.flatMap(ask),
      Effect.provide(
        GitHubCode.layer.pipe(
          Layer.provide(Layer.merge(bindings, Layer.succeed(HttpClient.HttpClient, client))),
        ),
      ),
    );
    expect((yield* budgetRow).results).toEqual([{ id: 1, until: "2026-12-07T13:00:00.000Z" }]);
  }),
);

it.effect(
  "a spent budget is RateLimited, not NotConfigured or GitHubFailed, for the visibility check",
  () =>
    Effect.gen(function* () {
      yield* migrate;
      yield* fresh;
      yield* TestClock.setTime(DateTime.toEpochMillis(start));
      yield* Effect.promise(() =>
        env.DB.prepare(
          "insert into github_budget (id, until) values (1, '2026-12-07T12:00:10.000Z')",
        ).run(),
      );
      const stub = stubGitHub(answers);
      const failure = yield* repoOf("octocat", "hello-world").pipe(
        Effect.flip,
        Effect.provide(services(stub, configured)),
      );
      expect(failure).toBeInstanceOf(RateLimited);
      const seen16 = yield* sentCount(stub);
      expect(seen16).toBe(0);
    }),
);

it("holds the OAuth app's secret as Redacted", () => {
  const found = githubCredentials(configured);
  expect(Option.isSome(found)).toBe(true);
  expect(Redacted.isRedacted(Option.getOrThrow(found).clientSecret)).toBe(true);
  expect(Redacted.isRedacted(Option.getOrThrow(found).clientId)).toBe(true);
  expect(Redacted.value(Option.getOrThrow(found).clientSecret)).toBe("client-secret");
});

// --- The patch -------------------------------------------------------------------------------------------------

/**
 * The fixtures under fixtures/github/patch come from a temporary git repository: `node scripts/github-patch-fixtures/make.ts`
 * writes, for each commit, the commits API's JSON, the diff GitHub gives and the exact `git show --patch` output.
 */
const commits = {
  root: { commit: rootCommit, diff: rootDiff, show: rootShow },
  edit: { commit: editCommit, diff: editDiff, show: editShow },
  merge: { commit: mergeCommit, diff: mergeDiff, show: mergeShow },
} as const;

const commitPathOf = (commit: GitHubCommit) => `/repos/octocat/hello-world/commits/${commit.sha}`;

/** A stub GitHub that has a commit and its diff. */
const hasCommit = (name: keyof typeof commits) => ({
  [commitPathOf(commits[name].commit)]: [200, commits[name].commit] as const,
  [`diff:${commitPathOf(commits[name].commit)}`]: [200, commits[name].diff] as const,
});

/** Runs `patchOf` of the commit `sha` of octocat/hello-world on a fresh budget and a clock at `start`. */
const patchWith = (stub: ReturnType<typeof stubGitHub>, sha: string, settings = configured) =>
  Effect.gen(function* () {
    yield* migrate;
    yield* fresh;
    yield* TestClock.setTime(DateTime.toEpochMillis(start));
    const github = yield* GitHubCode;
    return yield* github.patchOf("octocat", "hello-world", sha);
  }).pipe(Effect.provide(services(stub, settings)));

const acceptsOf = (stub: ReturnType<typeof stubGitHub>) =>
  Effect.map(Ref.get(stub.sent), (sent) =>
    Array.map(sent, (request) =>
      Option.getOrElse(request.headers.accept ?? Option.none(), () => ""),
    ),
  );

it("writes git show's own text for a root commit, an edit with a rename and a merge", () => {
  expect(showPatchOf(rootCommit, rootDiff)).toBe(rootShow);
  expect(showPatchOf(editCommit, editDiff)).toBe(editShow);
  expect(showPatchOf(mergeCommit, mergeDiff)).toBe(mergeShow);
});

it("writes a commit with no diff and one parent with no empty line after its message", () => {
  const empty = Struct.assign(rootCommit, { parents: [{ sha: Str.repeat(40)("a") }] });
  expect(showPatchOf(empty, "")).toBe(
    `commit ${rootCommit.sha}\nAuthor: Ada Lovelace <ada@example.test>\nDate:   Tue Dec 1 09:30:00 2026 +0000\n\n    Add notes and a greeting\n`,
  );
});

it.effect.each(["root", "edit", "merge"] as const)(
  "patchOf of the %s commit is the git show text",
  (name) => {
    const stub = stubGitHub(hasCommit(name));
    return Effect.gen(function* () {
      const result = yield* patchWith(stub, commits[name].commit.sha);
      expect(result).toEqual({ _tag: "Complete", patch: commits[name].show });
      const accepts = yield* acceptsOf(stub);
      expect(accepts).toEqual(["application/vnd.github+json", "application/vnd.github.diff"]);
      const sent = yield* Ref.get(stub.sent);
      expect(sent[1]?.url).toBe(`https://api.github.com${commitPathOf(commits[name].commit)}`);
    });
  },
);

it.effect("a diff that names fewer files than the commit lists is Truncated", () => {
  // The diff's first file: the text up to the second `diff --git` line.
  const diffOfOneFile = Array.match(Str.split(editDiff, "diff --git ").slice(0, 2), {
    onEmpty: () => "",
    onNonEmpty: (parts) => Array.join(parts, "diff --git "),
  });
  const stub = stubGitHub({
    ...hasCommit("edit"),
    [`diff:${commitPathOf(editCommit)}`]: [200, diffOfOneFile],
  });
  return Effect.gen(function* () {
    const result = yield* patchWith(stub, editCommit.sha);
    expect(result).toEqual({ _tag: "Truncated", patch: showPatchOf(editCommit, diffOfOneFile) });
  });
});

it.effect("reads the commit's files through GitHub's pages", () => {
  const [first, second] = editCommit.files;
  const stub = stubGitHub({
    ...hasCommit("edit"),
    [`${commitPathOf(editCommit)}?per_page=300&page=1`]: [
      200,
      { ...editCommit, files: [first] },
      { link: '<https://api.github.com/next>; rel="next"' },
    ],
    [`${commitPathOf(editCommit)}?per_page=300&page=2`]: [200, { files: [second] }],
  });
  return Effect.gen(function* () {
    const result = yield* patchWith(stub, editCommit.sha);
    // The first page lists one file, the second the other, and the diff names both.
    expect(result).toEqual({ _tag: "Complete", patch: editShow });
    const sent = yield* Ref.get(stub.sent);
    expect(Array.map(sent, (request) => request.url)).toEqual([
      `https://api.github.com${commitPathOf(editCommit)}?per_page=300&page=1`,
      `https://api.github.com${commitPathOf(editCommit)}?per_page=300&page=2`,
      `https://api.github.com${commitPathOf(editCommit)}`,
    ]);
  });
});

it.effect("a list that ends exactly at GitHub's limit of 3000 files is Truncated", () => {
  // Ten pages of 300 files: the last has no next link, but GitHub lists no more than 3000.
  const page = { files: Array.makeBy(300, (n) => ({ filename: `f${n}.txt` })) };
  const more = { link: '<https://api.github.com/next>; rel="next"' };
  const stub = stubGitHub({
    ...hasCommit("edit"),
    ...Record.fromEntries(
      Array.makeBy(10, (n) => [
        `${commitPathOf(editCommit)}?per_page=300&page=${n + 1}`,
        [200, n === 0 ? { ...editCommit, files: page.files } : page, n === 9 ? {} : more] as const,
      ]),
    ),
    [`diff:${commitPathOf(editCommit)}`]: [
      200,
      Array.join(
        Array.makeBy(3000, (n) => `diff --git a/f${n}.txt b/f${n}.txt`),
        "\n",
      ),
    ],
  });
  return Effect.gen(function* () {
    const result = yield* patchWith(stub, editCommit.sha);
    expect(result).toMatchObject({ _tag: "Truncated" });
  });
});

it.effect("a list of files that GitHub cuts at 3000 is Truncated", () => {
  const stub = stubGitHub({
    ...hasCommit("edit"),
    [commitPathOf(editCommit)]: [
      200,
      editCommit,
      { link: '<https://api.github.com/next>; rel="next"' },
    ],
  });
  return Effect.gen(function* () {
    const result = yield* patchWith(stub, editCommit.sha);
    expect(result).toMatchObject({ _tag: "Truncated" });
    // Ten pages of 300 files, and then the diff.
    const sent = yield* Ref.get(stub.sent);
    expect(sent).toHaveLength(11);
  });
});

it.effect.each([
  { name: "a 406", status: 406, body: diffTooLarge, tag: "Oversized" },
  { name: "a 422 that names the size", status: 422, body: diffTooLarge, tag: "Oversized" },
  { name: "a 422 that does not", status: 422, body: noCommit, tag: "Missing" },
  { name: "a 404", status: 404, body: notFound, tag: "Missing" },
  { name: "a 500", status: 500, body: {}, tag: "Unavailable" },
])("$name for the diff is $tag", (found) => {
  const stub = stubGitHub({
    ...hasCommit("root"),
    [`diff:${commitPathOf(rootCommit)}`]: [found.status, found.body],
  });
  return Effect.gen(function* () {
    const result = yield* patchWith(stub, rootCommit.sha);
    expect(result).toMatchObject({ _tag: found.tag });
  });
});

it.effect.each([
  { name: "a 404", answer: [404, notFound], expected: { _tag: "Missing" } },
  {
    name: "a 422 that says no commit was found",
    answer: [422, noCommit],
    expected: { _tag: "Missing" },
  },
  {
    name: "a 422 that is a validation failure",
    answer: [422, validationFailed],
    expected: { _tag: "Unavailable", status: Option.some(422) },
  },
  {
    name: "a 422 with a body that is not GitHub's",
    answer: [422, "not json"],
    expected: { _tag: "Unavailable", status: Option.some(422) },
  },
  { name: "a 500", answer: [500, {}], expected: { _tag: "Unavailable", status: Option.some(500) } },
  {
    name: "a 403",
    answer: [403, forbidden],
    expected: { _tag: "Unavailable", status: Option.some(403) },
  },
  {
    name: "a body that is no commit",
    answer: [200, { sha: 3 }],
    expected: { _tag: "Unavailable", status: Option.some(200) },
  },
] as const)("$name for the commit is $expected._tag", (found) => {
  const stub = stubGitHub({ [commitPathOf(rootCommit)]: found.answer });
  return Effect.gen(function* () {
    const result = yield* patchWith(stub, rootCommit.sha);
    expect(result).toEqual(found.expected);
    // The diff of a commit GitHub does not have is not asked for.
    const sent = yield* Ref.get(stub.sent);
    expect(sent).toHaveLength(1);
  });
});

it.effect("an answer that never comes is Unavailable with no status", () => {
  const stub = stubGitHub({});
  const down = HttpClient.make((request) =>
    Effect.fail(
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({ request, description: "stub is down" }),
      }),
    ),
  );
  return Effect.gen(function* () {
    const result = yield* patchWith({ ...stub, client: down }, rootCommit.sha);
    expect(result).toEqual({ _tag: "Unavailable", status: Option.none() });
  });
});

it.effect("a spent budget is the RateLimited result, and nothing is sent", () => {
  const stub = stubGitHub(hasCommit("root"));
  return Effect.gen(function* () {
    yield* migrate;
    yield* fresh;
    yield* TestClock.setTime(DateTime.toEpochMillis(start));
    yield* Effect.promise(() =>
      env.DB.prepare(
        "insert into github_budget (id, until) values (1, '2026-12-07T12:00:10.000Z')",
      ).run(),
    );
    const github = yield* GitHubCode;
    const result = yield* github.patchOf("octocat", "hello-world", rootCommit.sha);
    expect(result).toEqual({
      _tag: "RateLimited",
      until: DateTime.makeUnsafe("2026-12-07T12:00:10Z"),
    });
    const sent = yield* sentCount(stub);
    expect(sent).toBe(0);
  }).pipe(Effect.provide(services(stub, configured)));
});

it.effect("a limit that GitHub reports while the patch is read is RateLimited at once", () => {
  const stub = stubGitHub({
    [commitPathOf(rootCommit)]: [
      403,
      rateLimited,
      { "x-ratelimit-remaining": "0", "x-ratelimit-reset": epochSeconds(120) },
    ],
  });
  return Effect.gen(function* () {
    const first = yield* patchWith(stub, rootCommit.sha);
    expect(first).toEqual({
      _tag: "RateLimited",
      until: DateTime.makeUnsafe("2026-12-07T12:02:00Z"),
    });
    const github = yield* GitHubCode;
    const second = yield* github.patchOf("octocat", "hello-world", rootCommit.sha);
    expect(second).toMatchObject({ _tag: "RateLimited" });
    const sent = yield* sentCount(stub);
    expect(sent).toBe(1);
  }).pipe(Effect.provide(services(stub, configured)));
});

it.effect("answers NotConfigured and sends nothing without an OAuth app", () => {
  const stub = stubGitHub(hasCommit("root"));
  return Effect.gen(function* () {
    const failure = yield* patchWith(stub, rootCommit.sha, {
      GITHUB_CLIENT_ID: "",
      GITHUB_CLIENT_SECRET: "",
    }).pipe(Effect.flip);
    expect(failure).toBeInstanceOf(NotConfigured);
    const sent = yield* sentCount(stub);
    expect(sent).toBe(0);
  });
});

// --- Nothing holds the secret ----------------------------------------------------------------------------------

const stubSecret = "stub-secret-that-must-not-leak";
const stubId = "stub-client-id";
const stubSettings = { GITHUB_CLIENT_ID: stubId, GITHUB_CLIENT_SECRET: stubSecret };
const stubHeader = btoa(`${stubId}:${stubSecret}`);

/** Everything a caller could see of a patch result, as text. */
const textOfResult = (result: PatchResult) =>
  Match.value(result).pipe(
    Match.tag("Complete", "Truncated", ({ _tag, patch }) => `${_tag} ${patch}`),
    Match.tag("RateLimited", ({ until }) => `RateLimited ${DateTime.formatIso(until)}`),
    Match.tag("Unavailable", ({ status }) => `Unavailable ${Option.getOrElse(status, () => 0)}`),
    Match.tag("Oversized", "Missing", ({ _tag }) => _tag),
    Match.exhaustive,
  );

/** Everything a caller could see of a response the client gave back, as text. */
const textOfResponse = (response: HttpClientResponse.HttpClientResponse) =>
  Effect.map(response.text, (body) =>
    Array.join(
      Array.flatten([
        [String(response.status), response.request.url],
        Array.map(Record.toEntries(response.headers), (entry) =>
          Array.join(Array.map(entry, String), ": "),
        ),
        Array.map(Record.toEntries(response.request.headers), (entry) =>
          Array.join(Array.map(entry, String), ": "),
        ),
        [body],
      ]),
      "\n",
    ),
  );

type Services = Layer.Success<ReturnType<typeof services>>;

const patch = (sha: string) =>
  GitHubCode.pipe(Effect.flatMap((github) => github.patchOf("octocat", "hello-world", sha)));
const raw = (path: string) =>
  GitHubCode.pipe(Effect.flatMap((github) => github.request({ path, accept: "*/*" })));
const showResult = (result: PatchResult) => Effect.succeed(textOfResult(result));
const showRepo = (found: { readonly public: boolean }) => Effect.succeed(`public: ${found.public}`);

/** What an effect gave or failed with, as text. */
const observe = <A>(
  effect: Effect.Effect<A, unknown, Services>,
  show: (value: A) => Effect.Effect<string, unknown>,
) =>
  effect.pipe(
    Effect.flatMap(show),
    Effect.catchCause((cause) => Effect.succeed(Cause.pretty(cause))),
  );

it.effect("no result, response or log line holds the client secret or its header", () =>
  Effect.gen(function* () {
    // A logger that keeps each line, with its cause, as text. The minimum level is lowered so that every line is kept.
    const logged = MutableRef.make<ReadonlyArray<string>>([]);
    const logger = Logger.make<unknown, void>(({ message, cause }) => {
      MutableRef.update(
        logged,
        Array.append(
          `${Array.join(Array.map(Array.ensure(message), String), " ")} ${Cause.pretty(cause)}`,
        ),
      );
    });
    const stub = stubGitHub({
      ...answers,
      ...hasCommit("edit"),
      "/repos/octocat/limited": [
        403,
        rateLimited,
        { "x-ratelimit-remaining": "0", "x-ratelimit-reset": epochSeconds(120) },
      ],
      "/repos/octocat/secondary": [403, secondaryLimit],
      "/forbidden": [403, forbidden],
    });
    const down = {
      sent: stub.sent,
      client: HttpClient.make((request) =>
        Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({ request, description: "stub is down" }),
          }),
        ),
      ),
    };
    yield* migrate;
    const seen = yield* Effect.forEach(
      [
        observe(repoOf("octocat", "hello-world"), showRepo),
        observe(repoOf("octocat", "secret-plans"), showRepo),
        observe(repoOf("octocat", "hidden"), showRepo),
        observe(repoOf("octocat", "flaky"), showRepo),
        observe(patch(editCommit.sha), showResult),
        observe(patch(rootCommit.sha), showResult),
        observe(raw("/forbidden"), textOfResponse),
        observe(raw("/repos/octocat/secondary"), textOfResponse),
        // A limit GitHub reports, and then every call that the spent budget refuses.
        // Each step's text is kept: the response that reported the limit, and the two answers that follow it.
        Effect.gen(function* () {
          const reported = yield* observe(raw("/repos/octocat/limited"), textOfResponse);
          const refusedPatch = yield* observe(patch(editCommit.sha), showResult);
          const refusedRepo = yield* observe(repoOf("octocat", "hello-world"), showRepo);
          return Array.join([reported, refusedPatch, refusedRepo], "\n");
        }),
      ],
      (scenario) =>
        Effect.gen(function* () {
          yield* fresh;
          yield* TestClock.setTime(DateTime.toEpochMillis(start));
          return yield* scenario.pipe(Effect.provide(services(stub, stubSettings)));
        }),
    ).pipe(
      Effect.provide(Logger.layer([logger], { mergeWithExisting: false })),
      Effect.provideService(References.MinimumLogLevel, "All"),
    );
    yield* fresh;
    yield* TestClock.setTime(DateTime.toEpochMillis(start));
    const unreachable = yield* observe(patch(editCommit.sha), showResult).pipe(
      Effect.provide(services(down, stubSettings)),
    );
    // The same client without a secret.
    const unconfigured = yield* observe(patch(editCommit.sha), showResult).pipe(
      Effect.provide(services(stub, { GITHUB_CLIENT_ID: stubId, GITHUB_CLIENT_SECRET: "" })),
    );

    // The run reached each case: the patch, the limits and the failures all answered something.
    expect(seen).toHaveLength(9);
    expect(unreachable).toContain("Unavailable");
    expect(unconfigured).toContain("NotConfigured");
    // The stub did see the header: the client signs with it, and only the stub's own record has it.
    const sent = yield* Ref.get(stub.sent);
    expect(
      Array.some(sent, (request) =>
        Option.contains(request.headers.authorization ?? Option.none(), `Basic ${stubHeader}`),
      ),
    ).toBe(true);
    const everything = Array.join(
      Array.appendAll(Array.appendAll(seen, [unreachable, unconfigured]), MutableRef.get(logged)),
      "\n",
    );
    expect(everything).not.toContain(stubSecret);
    expect(everything).not.toContain(stubHeader);
    expect(everything).not.toContain("Basic ");
  }),
);
