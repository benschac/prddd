import { D1Client } from "@effect/sql-d1";
import { Context, Effect, Option, String } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { AccountSettings } from "../auth.ts";
import { homeOf } from "../config.ts";
import { HostedEnv } from "../env.ts";
import { currentPrincipal, Principals } from "../principal.ts";
import { escapeHtml } from "../render/page.ts";
import { viewerFile } from "./assets.ts";
import { publicPage } from "./public.ts";

/**
 * The workspace and PRD a home path names when it is exactly a PRD's reader address,
 * `/w/<ws>/d/<doc>`, as the viewer's `homeRouteOf` reads it. Anything after it, such as `/edit`,
 * `/history` or a link's steps, is not one, and `/` redirects there.
 */
const readerOf = (path: string) =>
  Option.map(String.match(/^\/w\/([^/]+)\/d\/([^/?#]+)$/u)(path), (found) => ({
    doc: found[2],
    ws: found[1],
  }));

/**
 * What tells the viewer that `/` shows the home PRD: it opens the reader of that address in place,
 * and the address bar keeps `/`.
 */
export const homeMeta = (path: string) => `<meta name="prddd-home" content="${escapeHtml(path)}">`;

/**
 * `/`: a signed-out visitor is shown the deployment's home, `PRDDD_HOME`, such as prddd's own public
 * PRD (`prd.launch.home-prd`). A home that is a PRD's reader address is served at `/` itself, the
 * page that address serves with `homeMeta` in its head; any other home is a redirect. Anyone
 * signed in, and everyone when no home is set, gets the viewer's page, which sends a signed-in
 * person on to their workspace. A session that cannot be read is treated as signed in, so the
 * viewer's own sign-in screen explains it.
 *
 * Only a bare `/` shows the home: sign-in comes back to `/?error=...` with what the viewer has to
 * say, such as a link that expired or the Cloudflare confirmation, and that query must reach it.
 * The answer depends on the session, so no cache keeps it.
 */
export const HomeRoute = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const context = yield* Effect.context<
      D1Client.D1Client | HostedEnv | AccountSettings | Principals
    >();
    const run = Effect.provideContext(
      Context.pick(D1Client.D1Client, HostedEnv, AccountSettings, Principals)(context),
    );
    const { ASSETS, PRDDD_HOME } = yield* HostedEnv;
    const home = homeOf(PRDDD_HOME);
    const page = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const isBare = !String.includes("?")(request.url);
      const isVisitor = yield* currentPrincipal.pipe(
        Effect.map((principal) => principal.kind === "anonymous"),
        // The front page never fails on a session it cannot read, whatever the reason.
        Effect.catchCause(() => Effect.succeed(false)),
      );
      const response = yield* Option.match(
        Option.filter(home, () => isVisitor && isBare),
        {
          onNone: () => viewerFile(ASSETS),
          onSome: (path) =>
            Option.match(readerOf(path), {
              onNone: () => Effect.succeed(HttpServerResponse.redirect(path, { status: 302 })),
              onSome: (params) => publicPage(params, homeMeta(path)),
            }),
        },
      );
      return HttpServerResponse.setHeader(response, "cache-control", "no-store");
    });
    yield* router.add("GET", "/", page.pipe(run, Effect.orDie));
  }),
);
