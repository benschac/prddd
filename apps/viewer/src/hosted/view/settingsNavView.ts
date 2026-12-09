import type { MyWorkspace, Me } from "@prddd/contract/hosted";
import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Array, Option } from "effect";

import type { Message } from "../../message.ts";
import { agentsRoute, billingRoute, membersRoute, pathOfRoute, workspaceRoute } from "../route.ts";

/** The settings page a screen is: the one its tab marks as the current one. */
export type SettingsPage = "agents" | "billing" | "members";

const tabView = (h: Html.H<Message>, label: string, path: string, isCurrent: boolean) =>
  h.a
    .class("btn")
    .attr("href", path)
    .attr("aria-current", isCurrent ? "page" : undefined)
    .children(label);

/**
 * The strip every workspace settings page opens with: the workspace's PRDs, and a tab for each
 * settings page. A page added later adds a tab here and a route in `route.ts`.
 */
export const settingsNavView = (
  h: Html.H<Message>,
  workspace: { readonly id: string; readonly name: string },
  current: SettingsPage,
) =>
  h.nav
    .attr("aria-label", "Settings")
    .attr("data-settings-nav", "")
    .children(
      h.a
        .attr("href", pathOfRoute(workspaceRoute(workspace.id)))
        .children(`${workspace.name}'s PRDs`),
      tabView(h, "Members", pathOfRoute(membersRoute(workspace.id)), current === "members"),
      tabView(h, "Agents", pathOfRoute(agentsRoute(workspace.id)), current === "agents"),
      tabView(h, "Billing", pathOfRoute(billingRoute(workspace.id)), current === "billing"),
    );

/** What a settings page says to a person the workspace does not show to: a guest, or someone who is not in it. */
export const unavailableView = (h: Html.H<Message>, screen: string) =>
  h.section
    .class("hosted-screen")
    .attr("data-screen", screen)
    .attr("data-unavailable", "")
    .children(h.h2.children("Not available"));

const TITLES: Record<SettingsPage, string> = {
  agents: "Agents",
  billing: "Billing",
  members: "Members",
};

/**
 * A workspace settings page: "Not available" when the person has no such workspace or its load
 * says so, else its title, the settings strip and `body` for the workspace.
 */
export const settingsScreenView = (
  h: Html.H<Message>,
  me: Me,
  id: string,
  page: SettingsPage,
  isUnavailable: boolean,
  body: (workspace: MyWorkspace) => View.Content<Message> | View.Children<Message, never> | null,
) =>
  Option.match(
    Array.findFirst(me.workspaces, (workspace) => workspace.id === id),
    {
      onNone: () => unavailableView(h, page),
      onSome: (workspace) =>
        isUnavailable
          ? unavailableView(h, page)
          : h.section
              .class("hosted-screen")
              .attr("data-screen", page)
              .children(
                h.h2.children(TITLES[page]),
                settingsNavView(h, workspace, page),
                body(workspace),
              ),
    },
  );

/** What a settings page says when its load failed: `what` names what it lists, as "The agents". */
export const loadFailedView = (h: Html.H<Message>, what: string, error: string) =>
  h.p.attr("role", "alert").children(`${what} did not load: ${error}`);

/** What a settings page says while it loads: `what` names what it lists, as "the agents". */
export const loadingView = (h: Html.H<Message>, what: string) =>
  h.p.attr("role", "status").attr("data-loading", "").children(`Loading ${what}…`);

/** The reason a settings request was refused, with "Dismiss", which sends `dismiss`. */
export const refusedView = (h: Html.H<Message>, message: string, dismiss: Message) =>
  h.div
    .attr("data-refused", "")
    .children(
      h.p.attr("role", "alert").children(message),
      h.button.class("btn").attr("type", "button").on("click", dismiss).children("Dismiss"),
    );
