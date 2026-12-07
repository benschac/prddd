import { Context, Effect, Option } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

import { homeOf } from "../config.ts";
import { HostedEnv } from "../env.ts";
import { currentPrincipal, Principals } from "../principal.ts";
import { viewerFile } from "./assets.ts";

/**
 * `/`: a signed-out visitor goes to the deployment's home, `PRDDD_HOME`, such as prddd's own public
 * PRD (`prd.launch.home-prd`). Anyone signed in, and everyone when no home is set, gets the viewer's
 * page, which sends a signed-in person on to their workspace. A session that cannot be read is
 * treated as signed in, so the viewer's own sign-in screen explains it.
 */
export const HomeRoute = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const context = yield* Effect.context<HostedEnv | Principals>();
    const run = Effect.provideContext(Context.pick(HostedEnv, Principals)(context));
    const { ASSETS, PRDDD_HOME } = yield* HostedEnv;
    const home = homeOf(PRDDD_HOME);
    const page = Effect.gen(function* () {
      const isVisitor = yield* currentPrincipal.pipe(
        Effect.map((principal) => principal.kind === "anonymous"),
        // The front page never fails on a session it cannot read, whatever the reason.
        Effect.catchCause(() => Effect.succeed(false)),
      );
      return yield* Option.match(
        Option.filter(home, () => isVisitor),
        {
          onNone: () => viewerFile(ASSETS),
          onSome: (path) => Effect.succeed(HttpServerResponse.redirect(path, { status: 302 })),
        },
      );
    });
    yield* router.add("GET", "/", page.pipe(run));
  }),
);
