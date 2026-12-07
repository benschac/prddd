import { Route } from "@effect/ui";
import { Option, Schema, Struct } from "effect";
import { UrlParams } from "effect/http";

import { hrefOfUrl, type Url } from "../url.ts";

const inWorkspace = { workspace: Schema.String };
const ofDocument = Struct.assign(inWorkspace, { document: Schema.String });

/**
 * The hosted build's routes (`spec.hosted-launch.workspace-screens`). A document is
 * `<doc>-<slug>` in the reader's path and `<doc>` in the others, and a workspace is its ID, so each
 * param stays a string: whether it names one the person can reach is the Model's to say. The
 * reader's steps are the rest of its path, which `linkRoute` reads once the reader is built.
 */
export const HostedRoute = Route.union({
  Agents: Route.make("/settings/w/:workspace/agents", { params: inWorkspace }),
  Billing: Route.make("/settings/w/:workspace/billing", { params: inWorkspace }),
  Edit: Route.make("/w/:workspace/d/:document/edit", { params: ofDocument }),
  Explore: Route.make("/explore"),
  History: Route.make("/w/:workspace/d/:document/history", { params: ofDocument }),
  Home: Route.make("/"),
  Invite: Route.make("/invite/:token", { params: { token: Schema.String } }),
  Members: Route.make("/settings/w/:workspace/members", { params: inWorkspace }),
  Reader: Route.make("/w/:workspace/d/:document/*", { params: ofDocument }),
  Revision: Route.make("/w/:workspace/d/:document/history/:revision", {
    params: Struct.assign(ofDocument, { revision: Schema.String }),
  }),
  Shared: Route.make("/shared"),
  Workspace: Route.make("/w/:workspace", { params: inWorkspace }),
});
export type HostedRoute = typeof HostedRoute.Type;

/** The route an address names; none for a path the hosted build has no screen for. */
export const routeOfUrl = (url: Url): Option.Option<HostedRoute> =>
  HostedRoute.parse(hrefOfUrl(url));

/**
 * The reader a page's home marker names (`<meta name="prddd-home">`, which the Worker writes on the
 * `/` it serves a signed-out visitor); none for a marker that is not a PRD's reader address.
 */
export const homeRouteOf = (path: string): Option.Option<HostedRoute> =>
  Option.filter(HostedRoute.parse(path), HostedRoute.guards.Reader);

/** Whether `route` is the reader `/` shows, which the address bar names as `/`. */
export const isHomeRoute = (maybeHome: Option.Option<HostedRoute>, route: HostedRoute): boolean =>
  Option.exists(maybeHome, (home) => pathOfRoute(home) === pathOfRoute(route));

/** The address bar's path for a route: `/` for the home's reader, else the route's own. */
export const addressOf = (maybeHome: Option.Option<HostedRoute>, route: HostedRoute): string =>
  isHomeRoute(maybeHome, route) ? "/" : pathOfRoute(route);

/** The route an address names, where `/` is the home's reader when the page has one. */
export const routeAt = (
  url: Url,
  maybeHome: Option.Option<HostedRoute>,
): Option.Option<HostedRoute> =>
  Option.map(routeOfUrl(url), (route) =>
    HostedRoute.guards.Home(route) ? Option.getOrElse(maybeHome, () => route) : route,
  );

/**
 * What Better Auth reports when it sends the browser back after a sign-in that did not work: the
 * `error` in the address, such as `INVALID_TOKEN` for an email link that was used or has expired.
 */
export const callbackErrorOf = (url: Url): Option.Option<string> =>
  UrlParams.getFirst(UrlParams.fromInput(new URLSearchParams(url.search)), "error");

/** The path of a route, for the address bar. */
export const pathOfRoute = (route: HostedRoute): string => HostedRoute.printPath(route);

/** The workspace a route is in; none for the screens that belong to no one workspace. */
export const workspaceOf = (route: HostedRoute): Option.Option<string> =>
  HostedRoute.match(route, {
    Agents: ({ params }) => Option.some(params.workspace),
    Billing: ({ params }) => Option.some(params.workspace),
    Edit: ({ params }) => Option.some(params.workspace),
    Explore: () => Option.none(),
    History: ({ params }) => Option.some(params.workspace),
    Home: () => Option.none(),
    Invite: () => Option.none(),
    Members: ({ params }) => Option.some(params.workspace),
    Reader: ({ params }) => Option.some(params.workspace),
    Revision: ({ params }) => Option.some(params.workspace),
    Shared: () => Option.none(),
    Workspace: ({ params }) => Option.some(params.workspace),
  });

/** The workspace's settings screens, which `spec.hosted-launch.workspace-settings` puts at `/settings/w/<ws>/<page>`. */
export const membersRoute = (workspace: string): HostedRoute =>
  HostedRoute.Members({ params: { workspace } });

export const agentsRoute = (workspace: string): HostedRoute =>
  HostedRoute.Agents({ params: { workspace } });

export const billingRoute = (workspace: string): HostedRoute =>
  HostedRoute.Billing({ params: { workspace } });

/** The route of a workspace's PRD list. */
export const workspaceRoute = (workspace: string): HostedRoute =>
  HostedRoute.Workspace({ params: { workspace } });
