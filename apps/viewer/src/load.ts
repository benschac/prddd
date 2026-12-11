import { Session, Trace } from "@prddd/contract";
import { Duration, Effect, Match, Number, Option, Result, Schema, Stream, String } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";

import type { Source } from "./source.ts";

/** The trace file could not be read at all. */
export class TraceNotLoaded extends Schema.TaggedError<
  TraceNotLoaded,
  { readonly brand: unique symbol }
>()("TraceNotLoaded", {
  cause: Schema.Defect(),
}) {}

/** The trace file was read but does not match the Trace schema. */
export class TraceNotDecoded extends Schema.TaggedError<
  TraceNotDecoded,
  { readonly brand: unique symbol }
>()("TraceNotDecoded", {
  issue: Schema.String,
}) {}

export type TraceError = TraceNotLoaded | TraceNotDecoded;

/** Decode a trace as the server hands it over. */
export const decodeTrace = (input: unknown) =>
  Schema.decodeUnknownEffect(Trace)(input).pipe(
    Effect.mapError((error) => new TraceNotDecoded({ issue: error.message })),
  );

/** The sentence the viewer shows for a trace that did not arrive. */
export const describeTraceError = (error: TraceError) =>
  Match.valueTags(error, {
    TraceNotDecoded: ({ issue }) => `The trace did not decode: ${issue}`,
    TraceNotLoaded: ({ cause }) => `The trace did not load: ${globalThis.String(cause)}`,
  });

/**
 * The source this build was made for (see `source.ts`). Read where it is used, not once, so a test
 * can name another with `vi.stubGlobal("__PRDDD_SOURCE__", ...)`.
 */
export const currentSource = (): Source => ({ kind: __PRDDD_SOURCE__ });

// THE ROUTES THEY SHARE

/** The status from which a response is an error, and its body the reason. */
const FIRST_ERROR_STATUS = 400;

/** What a text route answered: its status and its body. */
interface TextReply {
  readonly status: number;
  readonly text: string;
}

const replyFrom = Effect.fnUntraced(
  function* (path: string) {
    const client = yield* HttpClient.HttpClient;
    const response = yield* client.get(path);
    const text = yield* response.text;
    return { status: response.status, text };
  },
  Effect.mapError((error) => error.message),
);

/** The body of a reply, or for an error status the body as the reason, else its status. */
const textOf = ({ status, text }: TextReply): Effect.Effect<string, string> =>
  Number.isGreaterThanOrEqualTo(status, FIRST_ERROR_STATUS)
    ? Effect.fail(String.isEmpty(String.trim(text)) ? `HTTP ${status}` : text)
    : Effect.succeed(text);

/**
 * Fetch a patch route's text from `prd serve` or the hosted service. A network failure or a
 * `4xx`/`5xx` response fails with a sentence for the pane: the response body, which holds git's
 * message, or its status when the body is empty.
 */
export const fetchPatch = (path: string): Effect.Effect<string, string> =>
  replyFrom(path).pipe(Effect.flatMap(textOf), Effect.provide(FetchHttpClient.layer));

// THE LOCAL SOURCE

/** How often the viewer asks `prd serve` whether the trace changed. */
export const TRACE_POLL_INTERVAL = "2 seconds";

/** The status that says the trace is the one the viewer already holds. */
const NOT_MODIFIED = 304;

const traceLoadError = (error: { readonly message: string }) =>
  `The trace did not load: ${error.message}`;

/**
 * Ask `/api/trace` once, with the ETag of the last trace as `If-None-Match`. None for a `304`;
 * some trace and its ETag for a `200`. A failed request, an error status or a body that does
 * not decode fails with the sentence the viewer shows above the last good trace.
 */
export const fetchTrace = Effect.fnUntraced(function* (
  maybeEtag: Option.Option<string>,
): Effect.fn.Return<
  Option.Option<{ readonly trace: Trace; readonly maybeEtag: Option.Option<string> }>,
  string,
  HttpClient.HttpClient
> {
  const client = yield* HttpClient.HttpClient;
  const headers = Option.match(maybeEtag, {
    onNone: () => ({}),
    onSome: (etag) => ({ "if-none-match": etag }),
  });
  const response = yield* client
    .get("/api/trace", { headers })
    .pipe(Effect.mapError(traceLoadError));
  if (response.status === NOT_MODIFIED) return Option.none();
  if (Number.isGreaterThanOrEqualTo(response.status, FIRST_ERROR_STATUS)) {
    return yield* Effect.fail(`The trace did not load: HTTP ${response.status}`);
  }
  const json = yield* response.json.pipe(Effect.mapError(traceLoadError));
  const trace = yield* decodeTrace(json).pipe(Effect.mapError(describeTraceError));
  return Option.some({ maybeEtag: Option.fromUndefinedOr(response.headers["etag"]), trace });
});

/** None requests a full trace. Some revalidates the last successfully decoded trace. */
type PollStep = readonly [
  nextEtag: Option.Option<string>,
  messages: ReadonlyArray<Result.Result<Trace, string>>,
];

const pollOnce = (etag: Option.Option<string>) =>
  fetchTrace(etag).pipe(
    Effect.match({
      onFailure: (error): PollStep => [Option.none(), [Result.fail(error)]],
      onSuccess: (response): PollStep =>
        Option.match(response, {
          onNone: (): PollStep => [etag, []],
          onSome: ({ maybeEtag, trace }): PollStep => [maybeEtag, [Result.succeed(trace)]],
        }),
    }),
  );

/**
 * What `prd serve` says about its trace, once now and then every `interval`: a trace that
 * changed, or the error that kept it from arriving. A `304` says nothing. An error forgets the
 * ETag, so the next good answer is a full `200` and clears the error even if the trace is the
 * one the viewer already holds.
 */
export const pollTrace = (
  interval: Duration.Input,
): Stream.Stream<Result.Result<Trace, string>, never, HttpClient.HttpClient> =>
  Stream.tick(interval).pipe(Stream.mapAccumEffect(Option.none<string>, pollOnce));

/**
 * Fetch a session by ID from the sessions route and decode it. A failed fetch fails as
 * `fetchPatch` does, but an HTML reply is no different from any other; a body that is not a
 * `Session` fails with what did not decode.
 */
export const fetchSession = (id: string): Effect.Effect<Session, string> =>
  replyFrom(`/api/sessions/${id}`).pipe(
    Effect.flatMap(textOf),
    Effect.provide(FetchHttpClient.layer),
    Effect.flatMap((text) =>
      Schema.decodeEffect(Schema.fromJsonString(Session))(text).pipe(
        Effect.mapError((error) => `The session did not decode: ${error.message}`),
      ),
    ),
  );
