import { env } from "cloudflare:workers";
import { it, expect } from "@effect/vitest";
import { Effect, Option, Schema, Struct } from "effect";

import { Document } from "@prddd/contract/hosted";

import { homeOf } from "../src/config.ts";
import { homeMeta } from "../src/http/home.ts";
import {
  address,
  answerOf,
  migrate,
  origin,
  post,
  send,
  signIn,
  webOver,
} from "./hosted-fixture.ts";

// `/` with PRDDD_HOME set shows a signed-out visitor the home (prd.launch.home-prd). The pool's own
// bindings set no home, so the other tests' `/` stays the viewer's page.
const home = "/explore";
const handlerFor = (path: string) => webOver(Struct.assign(env, { PRDDD_HOME: path })).handler;
const withHome = webOver(Struct.assign(env, { PRDDD_HOME: home }));
const get = (path: string, headers: Record<string, string> = {}) =>
  Effect.promise(() => withHome.handler(new Request(`${origin}${path}`, { headers })));
const page = "the fixture viewer page";

it.effect(
  "a signed-out visitor's / is the home PRD's own page, at /, marked for the viewer and never cached",
  () =>
    Effect.gen(function* () {
      yield* migrate;
      const owner = yield* signIn(address("home-prd"));
      const created = yield* post(
        `/api/workspaces/${owner.workspaceId}/documents`,
        { clientId: "home", markdown: "# Home\n\nThe PRD the front page shows.\n", title: "Home" },
        owner.cookie,
      ).pipe(Effect.flatMap(answerOf(Document)));
      const id = created.body.id;
      const publicBody = yield* Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))({
        acknowledged: true,
        visibility: "public",
      }).pipe(Effect.orDie);
      yield* Effect.promise(() =>
        withHome.handler(
          new Request(`${origin}/api/documents/${id}/visibility`, {
            body: publicBody,
            headers: { "content-type": "application/json", cookie: owner.cookie, origin },
            method: "PATCH",
          }),
        ),
      );
      const path = `/w/${owner.workspaceId}/d/${id}-home`;
      const response = yield* Effect.promise(() => handlerFor(path)(new Request(`${origin}/`)));
      expect(response.status).toBe(200);
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("cache-control")).toBe("no-store");
      const body = yield* Effect.promise(() => response.text());
      expect(body).toContain(homeMeta(path));
      expect(body).toContain("The PRD the front page shows.");
    }),
);

it.effect.prop(
  "a home that names a PRD's editor, history or a link in it is a redirect, as the viewer does not read it as the reader",
  [Schema.Literals(["/edit", "/history", "/history/rev_aaaaaaaaaaaa", "/prd.goal"])],
  ([rest]) =>
    Effect.gen(function* () {
      const path = `/w/w_aaaaaaaaaaaa/d/doc_aaaaaaaaaaaa-home${rest}`;
      const response = yield* Effect.promise(() => handlerFor(path)(new Request(`${origin}/`)));
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe(path);
    }),
);

it.effect("a home that is not a PRD's address is a redirect, never served a cached copy", () =>
  Effect.gen(function* () {
    yield* migrate;
    const response = yield* get("/");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(home);
    expect(response.headers.get("cache-control")).toBe("no-store");
  }),
);

it.effect.prop(
  "a signed-out visitor's / with a query, such as sign-in's error or confirmation, is the viewer's page",
  [Schema.Literals(["?error=INVALID_TOKEN", "?error=cloudflare_link_sent", "?"])],
  ([query]) =>
    Effect.gen(function* () {
      const response = yield* get("/" + query);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const body = yield* Effect.promise(() => response.text());
      expect(body).toContain(page);
    }),
);

it.effect("a signed-in person's / is the viewer's page, which sends them to their workspace", () =>
  Effect.gen(function* () {
    yield* migrate;
    const person = yield* signIn(address("home"));
    const response = yield* get("/", { cookie: person.cookie });
    expect(response.status).toBe(200);
    // It depends on the session, so no shared cache may keep it.
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = yield* Effect.promise(() => response.text());
    expect(body).toContain(page);
  }),
);

it.effect("with no home set, a signed-out visitor's / is the viewer's page", () =>
  Effect.gen(function* () {
    const response = yield* send("/");
    expect(response.status).toBe(200);
    const body = yield* Effect.promise(() => response.text());
    expect(body).toContain(page);
  }),
);

it.effect("only / redirects: another path of a signed-out visitor is the page", () =>
  Effect.gen(function* () {
    const response = yield* get("/shared");
    expect(response.status).toBe(200);
  }),
);

it.effect.prop(
  "a home is a path on this site: an empty, relative, other-host or spaced value sets none",
  [
    Schema.Literals([
      "",
      "/",
      "/?x=1",
      "/#top",
      "w/x",
      "//evil.example",
      "https://evil.example/",
      "/w/a b",
      "/\\evil.example",
    ]),
  ],
  ([value]) =>
    Effect.sync(() => {
      expect(Option.isNone(homeOf(value))).toBe(true);
    }),
);

it.effect.prop(
  "a path with one leading slash is a home",
  [Schema.String.check(Schema.isPattern(/^\/[a-z0-9_-]{1,12}(\/[a-z0-9_-]{1,12}){0,3}$/u))],
  ([path]) =>
    Effect.sync(() => {
      expect(homeOf(path)).toEqual(Option.some(path));
    }),
);
