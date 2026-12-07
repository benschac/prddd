import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { hostedMessage, type Message } from "../../message.ts";
import { brandView } from "../../view/topBarView.ts";
import { isOpenAt } from "../guard.ts";
import { HostedMessage } from "../message.ts";
import { Account, type HostedModel } from "../model.ts";
import { switcherView } from "./switcherView.ts";

/**
 * The hosted build's top bar: the logo and name, and for a signed-in person the workspace
 * switcher and their name. A signed-out visitor to a screen open to anyone is offered "Sign in",
 * which draws the sign-in screen in place of it. The reader's top bar, with its search and models
 * switch, is the reader's own: a PRD whose plan has arrived draws that bar alone, with
 * `accountView` at its right.
 */
export const topbarView = (h: Html.H<Message>, hosted: HostedModel) =>
  h.header.class("topbar").attr("data-topbar", "").children(brandView(h), accountView(h, hosted));

/** Who is signed in, at the right of a top bar: the switcher and their name, or "Sign in". */
export const accountView = (
  h: Html.H<Message>,
  hosted: HostedModel,
): ReadonlyArray<View.Content<Message>> =>
  Account.match(hosted.account, {
    Checking: () => [],
    Failed: () => [],
    SignedIn: ({ me, switcher }) => [
      switcherView(h, me, hosted.maybeRoute, switcher),
      h.span.class("topbar-user").attr("data-user", "").children(me.user.name),
    ],
    SignedOut: ({ isSigningIn }) =>
      !isSigningIn && isOpenAt(hosted.maybeRoute, hosted.account) ? [signInButtonView(h)] : [],
  });

/** "Sign in": the sign-in screen, at the same address, in place of the screen anyone may open. */
const signInButtonView = (h: Html.H<Message>) =>
  h.button
    .class("btn")
    .attr("type", "button")
    .attr("data-sign-in-link", "")
    .on("click", hostedMessage(HostedMessage.ClickedSignIn()))
    .children("Sign in");
