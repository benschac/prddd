import { D1Client } from "@effect/sql-d1";
import { Array, DateTime, Duration, Effect, Option, Schema, String } from "effect";
import { Headers, HttpClientResponse } from "effect/http";

/** GitHub's budget is spent: no call is made before `until`. */
export class RateLimited extends Schema.TaggedError<
  RateLimited,
  { readonly brand: unique symbol }
>()("RateLimited", { until: Schema.DateTimeUtc }) {}

/** The wait GitHub's docs ask for after a secondary limit that names no time. */
export const SECONDARY_LIMIT_WAIT = Duration.seconds(60);

/** The one row of `github_budget` holds the budget: every Worker reads and writes the same one. */
const BUDGET_ID = 1;

const Row = Schema.Struct({ until: Schema.NullOr(Schema.String) });
const seconds = Schema.decodeUnknownOption(Schema.FiniteFromString);

/** A header's number, none when it is missing or is not one. */
const numberHeader = (response: HttpClientResponse.HttpClientResponse, name: string) =>
  Option.flatMap(Headers.get(response.headers, name), seconds);

/** GitHub's own words for a limit that is not the hourly budget. */
const namesSecondaryLimit = String.includes("secondary rate limit");

/**
 * When GitHub says to ask again, and the response to give back. A response that sets no time has not
 * had its body read, except a `403` or `429` with neither header: its body is read to see whether
 * GitHub calls it a secondary limit, and a copy of the response is given back.
 */
const waitOf = Effect.fn("waitOf")(function* (
  response: HttpClientResponse.HttpClientResponse,
  now: DateTime.Utc,
) {
  const limited = response.status === 403 || response.status === 429;
  const retryAfter = limited
    ? Option.map(numberHeader(response, "retry-after"), (wait) =>
        DateTime.addDuration(now, Duration.seconds(wait)),
      )
    : Option.none();
  const spent = Option.filter(
    numberHeader(response, "x-ratelimit-remaining"),
    (left) => left === 0,
  );
  const reset = Option.flatMap(spent, () =>
    Option.flatMap(numberHeader(response, "x-ratelimit-reset"), (epoch) =>
      DateTime.make(epoch * 1000),
    ),
  );
  // Each header is a wait GitHub asks for, so with both the budget stays shut until the later one.
  const named = Array.match(Array.getSomes([retryAfter, reset]), {
    onEmpty: () => Option.none<DateTime.Utc>(),
    onNonEmpty: (waits) => Option.some(Array.max(waits, DateTime.Order)),
  });
  if (Option.isSome(named) || !limited) return { response, until: named };
  const text = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
  const secondary = response.status === 429 || namesSecondaryLimit(String.toLowerCase(text));
  return {
    response: HttpClientResponse.fromWeb(
      response.request,
      new Response(text, { status: response.status, headers: response.headers }),
    ),
    until: secondary ? Option.some(DateTime.addDuration(now, SECONDARY_LIMIT_WAIT)) : Option.none(),
  };
});

/** When the shared budget reopens, none when it is open now. */
export const closedUntil = Effect.fn("closedUntil")(function* () {
  const sql = yield* D1Client.D1Client;
  const now = yield* DateTime.now;
  const stored = yield* sql`select until from github_budget where id=${BUDGET_ID}`.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Row))),
    Effect.orDie,
  );
  return Option.filter(
    Option.flatMap(Array.head(stored), (row) =>
      Option.flatMap(Option.fromNullOr(row.until), DateTime.make),
    ),
    (until) => DateTime.isGreaterThan(until, now),
  );
});

/**
 * Passes `send` through the shared budget. A `until` in the future in D1 fails the call with
 * `RateLimited` and `send` does not run. A response that says the budget is spent moves `until` later,
 * never earlier, and is given back to the caller. Nothing is retried.
 */
export const withBudget = Effect.fn("withBudget")(function* <E, R>(
  send: Effect.Effect<HttpClientResponse.HttpClientResponse, E, R>,
) {
  const sql = yield* D1Client.D1Client;
  const closed = yield* closedUntil();
  if (Option.isSome(closed)) return yield* new RateLimited({ until: closed.value });
  const answered = yield* send;
  const after = yield* DateTime.now;
  const { response, until } = yield* waitOf(answered, after);
  if (Option.isSome(until)) {
    // `until` is an ISO time of one length, so the later of two is the greater string.
    yield* sql`insert into github_budget (id, until) values (${BUDGET_ID}, ${DateTime.formatIso(until.value)})
      on conflict (id) do update set until=excluded.until
      where github_budget.until is null or excluded.until > github_budget.until`.pipe(Effect.orDie);
  }
  return response;
});
