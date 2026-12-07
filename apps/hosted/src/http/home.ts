import { Context, Effect, Option, String } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { homeOf } from "../config.ts";
import { HostedEnv } from "../env.ts";
import { currentPrincipal, Principals } from "../principal.ts";
import { viewerFile } from "./assets.ts";

/**
 * `/`: a signed-out visitor goes to the deployment's home, `PRDDD_HOME`, such as prddd's own public
 * PRD (`prd.launch.home-prd`). Anyone signed in, and everyone when no home is set, gets the viewer's
 * page, which sends a signed-in person on to their workspace. A session that cannot be read is
 * treated as signed in, so the viewer's own sign-in screen explains it.
 *
 * Only a bare `/` is sent on: sign-in comes back to `/?error=...` with what the viewer has to say,
 * such as a link that expired or the Cloudflare confirmation, and that query must reach it. The answer
 * depends on the session, so no cache keeps it.
 */
export const HomeRoute = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const context = yield* Effect.context<HostedEnv | Principals>();
    const run = Effect.provideContext(Context.pick(HostedEnv, Principals)(context));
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
          onSome: (path) => Effect.succeed(HttpServerResponse.redirect(path, { status: 302 })),
        },
      );
      return HttpServerResponse.setHeader(response, "cache-control", "no-store");
    });
    yield* router.add("GET", "/", page.pipe(run));
  }),
);
