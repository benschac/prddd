import { D1Client } from "@effect/sql-d1";
import { Array, DateTime, Duration, Effect, Match, Option, Schema, String } from "effect";
import { HttpClientResponse } from "effect/http";
import { GitHubCode, GitHubFailed } from "./client.ts";

/** How long an answer from GitHub is used before it is asked again. */
export const VISIBILITY_FRESH_FOR = Duration.minutes(5);

const Row = Schema.Struct({
  repo_id: Schema.NullOr(Schema.Int),
  public: Schema.Int,
  checked_at: Schema.String,
});
const Repository = Schema.Struct({ id: Schema.Int, private: Schema.Boolean });

/** What GitHub last said about a repository. `repoId` is none when it answered 404. */
export interface RepoVisibility {
  readonly repoId: Option.Option<number>;
  readonly public: boolean;
  readonly checkedAt: DateTime.Utc;
}

/** The client hands a response's body over to its caller, so a caller that does not read it lets it go. */
const drain = (response: HttpClientResponse.HttpClientResponse) => Effect.ignore(response.text);

/** The numeric ID and visibility of a repository, from D1 when it was checked within five minutes. */
export const repoOf = Effect.fn("repoOf")(function* (ownerName: string, repoName: string) {
  const sql = yield* D1Client.D1Client;
  const github = yield* GitHubCode;
  // GitHub names are not case sensitive, so one repository is one row.
  const owner = String.toLowerCase(ownerName);
  const repo = String.toLowerCase(repoName);
  const now = yield* DateTime.now;
  const stored =
    yield* sql`select repo_id, public, checked_at from github_repos where owner=${owner} and repo=${repo}`.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Row))),
      Effect.orDie,
    );
  const fresh = Option.flatMap(Array.head(stored), (row) =>
    Option.flatMap(DateTime.make(row.checked_at), (checkedAt) =>
      DateTime.isGreaterThanOrEqualTo(
        checkedAt,
        DateTime.subtractDuration(now, VISIBILITY_FRESH_FOR),
      )
        ? Option.some<RepoVisibility>({
            repoId: Option.fromNullOr(row.repo_id),
            public: row.public === 1,
            checkedAt,
          })
        : Option.none(),
    ),
  );
  if (Option.isSome(fresh)) return fresh.value;
  const response = yield* github.request({
    path: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    accept: "application/vnd.github+json",
  });
  // GitHub answers 404 for a private repository it will not show, so 404 and private are one answer.
  const answer = yield* Match.value(response.status).pipe(
    Match.when(200, () =>
      HttpClientResponse.schemaBodyJson(Repository)(response).pipe(
        Effect.mapError(
          () => new GitHubFailed({ message: "GitHub's answer was not a repository." }),
        ),
        Effect.map((found) => ({ repoId: Option.some(found.id), public: !found.private })),
      ),
    ),
    Match.when(404, () =>
      drain(response).pipe(Effect.as({ repoId: Option.none<number>(), public: false })),
    ),
    Match.orElse((status) =>
      drain(response).pipe(
        Effect.andThen(
          Effect.fail(
            new GitHubFailed({ message: `GitHub answered ${status} about a repository.` }),
          ),
        ),
      ),
    ),
  );
  yield* sql`insert into github_repos (owner, repo, repo_id, public, checked_at)
    values (${owner}, ${repo}, ${Option.getOrNull(answer.repoId)}, ${answer.public ? 1 : 0}, ${DateTime.formatIso(now)})
    on conflict (owner, repo) do update set repo_id=excluded.repo_id, public=excluded.public, checked_at=excluded.checked_at
    where excluded.checked_at >= github_repos.checked_at`.pipe(Effect.orDie);
  return { repoId: answer.repoId, public: answer.public, checkedAt: now } satisfies RepoVisibility;
});
