import { atLeast, type DocumentView } from "@prddd/contract/hosted";
import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Array, Option, Predicate } from "effect";

import { hostedMessage, type Message } from "../../message.ts";
import { loadedTraceOf, type Model } from "../../model.ts";
import { readerView, type ReaderLayout } from "../../view/readerView.ts";
import { NOT_AVAILABLE, Opened } from "../directory.ts";
import { PlanSource } from "../plan.ts";
import { readerRoute } from "../documents.ts";
import { isOpenAt } from "../guard.ts";
import { HostedMessage } from "../message.ts";
import type { HostedModel } from "../model.ts";
import { HostedRoute, pathOfRoute } from "../route.ts";
import { SharingMessage } from "../sharing.ts";
import { sharingMessage } from "../sharingUpdate.ts";
import { exportPathOf } from "./documentListView.ts";
import { sharingDialogView } from "./sharingView.ts";
import { connectCardView } from "./emptyView.ts";
import { backlinksView, resolvedLinksOf } from "./backlinksView.ts";
import { discussionViewOf, threadsNoticeView } from "./threadView.ts";
import { planNoticeView } from "./planSourceView.ts";
import { accountView } from "./topbarView.ts";

/** The page's origin, which the connect command names; none where the page has no address. */
const originOf = (): string =>
  Predicate.hasProperty(globalThis, "location") &&
  Predicate.hasProperty(globalThis.location, "origin")
    ? globalThis.location.origin
    : "";

/**
 * The bar over a PRD: its title, and the screens and downloads it offers the person's access.
 * History and Share are for a person signed in, so a visitor with no account is offered Export alone.
 */
const documentBarView = (h: Html.H<Message>, view: DocumentView, isVisitor: boolean) => {
  const base = `/w/${view.workspaceId}/d/${view.id}`;
  return h.div
    .class("document-bar")
    .attr("data-document-bar", "")
    .children(
      h.h2.children(view.title),
      atLeast(view.access, "edit")
        ? h.a.class("btn").attr("href", `${base}/edit`).children("Edit")
        : null,
      isVisitor ? null : h.a.class("btn").attr("href", `${base}/history`).children("History"),
      h.a.class("btn").attr("href", exportPathOf(view.id)).attr("download", "").children("Export"),
      isVisitor
        ? null
        : h.button
            .class("btn")
            .attr("type", "button")
            .attr("data-share-button", "")
            .on("click", sharingMessage(SharingMessage.ClickedShare()))
            .children("Share"),
    );
};

/**
 * The document's actions at the right of a planned PRD's top bar: Edit, History and Share, as the
 * person's access allows. Its title is the bar's feature, and Export is in the workspace's list.
 */
const plannedActionsView = (
  h: Html.H<Message>,
  view: DocumentView,
  isVisitor: boolean,
): ReadonlyArray<View.Content<Message> | null> => {
  const base = `/w/${view.workspaceId}/d/${view.id}`;
  return isVisitor
    ? []
    : [
        atLeast(view.access, "edit")
          ? h.a.class("btn").attr("href", `${base}/edit`).children("Edit")
          : null,
        h.a.class("btn").attr("href", `${base}/history`).children("History"),
        h.button
          .class("btn")
          .attr("type", "button")
          .attr("data-share-button", "")
          .on("click", sharingMessage(SharingMessage.ClickedShare()))
          .children("Share"),
      ];
};

/**
 * Whether the screen is a PRD whose plan has arrived, which the reader's own top bar heads in
 * place of the hosted one, as `prd serve` draws it.
 */
export const isPlannedReader = (model: Model, hosted: HostedModel): boolean =>
  Option.exists(hosted.maybeRoute, HostedRoute.guards.Reader) &&
  Opened.guards.Shown(hosted.documents.opened) &&
  Option.isSome(loadedTraceOf(model.trace));

/**
 * What a visitor with no account is told of a PRD it cannot read: that it is not available, and
 * how to sign in, and nothing of the document, not even its title.
 */
const notAvailableView = (h: Html.H<Message>) =>
  h.section
    .class("hosted-screen")
    .attr("data-screen", "reader")
    .attr("data-unavailable", "")
    .children(
      h.h2.children(NOT_AVAILABLE),
      h.button
        .class("btn")
        .attr("type", "button")
        .attr("data-not-available-sign-in", "")
        .on("click", hostedMessage(HostedMessage.ClickedSignIn()))
        .children("Sign in"),
    );

/**
 * What a PRD shows while it loads. A visitor's screen has no `data-screen`, so the server's
 * article stays until the reader that replaces it is ready.
 */
const loadingScreenView = (h: Html.H<Message>, isVisitor: boolean) => {
  const loading = h.p
    .attr("role", "status")
    .attr("data-loading", "")
    .children("Loading the PRD...");
  return isVisitor
    ? h.section.class("hosted-screen").children(loading)
    : h.section.class("hosted-screen").attr("data-screen", "reader").children(loading);
};

/**
 * Whether the PRD shown has a plan that has not been answered for yet. Drawing it alone in the
 * meantime would lay the page out twice: once as the PRD alone and again when the plan arrives.
 * A plan that failed to load, or that has no snapshot, leaves the PRD drawn alone, and a plan asked
 * for again keeps whatever is drawn.
 */
const isAwaitingPlan = (hosted: HostedModel, view: DocumentView): boolean =>
  view.hasPlan &&
  PlanSource.match(hosted.planSource, {
    Failed: ({ document }) => document !== view.id,
    Idle: () => true,
    Loading: ({ isRetry }) => !isRetry,
    Shown: ({ document }) => document !== view.id,
  });

/**
 * A PRD in the reader. A PRD whose plan has arrived is drawn as `prd serve` draws a checkout: the
 * PRD, the spec and the stacks under the one top bar (the model's trace is that plan, see
 * `planSource.ts`), with the document's actions and the account at its right. Any other is
 * drawn alone, with the card that says how to connect an implementation. A visitor with no account
 * reads a public PRD without that card, and is told `Not available` of any other.
 */
export const documentScreenView = (h: Html.H<Message>, model: Model, hosted: HostedModel) => {
  const isVisitor = isOpenAt(hosted.maybeRoute, hosted.account);
  return Opened.match(hosted.documents.opened, {
    Closed: () => h.section.class("hosted-screen").attr("data-screen", "reader"),
    // A load that failed says why, to a visitor too: only a refusal is `Unavailable`.
    Failed: ({ error }) =>
      h.section
        .class("hosted-screen")
        .attr("data-screen", "reader")
        .children(h.p.attr("role", "alert").children(error)),
    Loading: () => loadingScreenView(h, isVisitor),
    Shown: ({ trace: prdOnly, view }) => {
      const maybePlanned = loadedTraceOf(model.trace);
      // A PRD with a plan waits for it, so the page goes straight to the planned reader.
      if (Option.isNone(maybePlanned) && isAwaitingPlan(hosted, view)) {
        return loadingScreenView(h, isVisitor);
      }
      const trace = Option.getOrElse(maybePlanned, () => prdOnly);
      // The slots are always drawn, so a notice that arrives does not move the reader.
      const notices = [
        h.div.attr("data-plan-slot", "").children(planNoticeView(h, hosted, view)),
        threadsNoticeView(h, hosted),
      ];
      if (Option.isSome(maybePlanned)) {
        return h.section
          .class("hosted-screen")
          .attr("data-screen", "reader")
          .attr("data-planned", "")
          .children(
            readerView(
              h,
              trace,
              model,
              "",
              {
                _tag: "Planned",
                barEnd: Array.appendAll(
                  plannedActionsView(h, view, isVisitor),
                  accountView(h, hosted),
                ),
                notices,
              },
              resolvedLinksOf(hosted),
              backlinksView(h, hosted),
              discussionViewOf(h, hosted, trace, view),
            ),
            sharingDialogView(h, hosted.sharing),
          );
      }
      // The PRD alone; a visitor has nothing to connect, so no card.
      const layout: ReaderLayout = {
        _tag: "PrdOnly",
        maybeCard: isVisitor
          ? Option.none()
          : Option.some(
              connectCardView(
                h,
                `${originOf()}${pathOfRoute(readerRoute(view.workspaceId, view))}`,
                hosted.documents.isConnectCopied,
              ),
            ),
      };
      return h.section
        .class("hosted-screen")
        .attr("data-screen", "reader")
        .children(
          documentBarView(h, view, isVisitor),
          notices,
          readerView(
            h,
            trace,
            model,
            "",
            layout,
            resolvedLinksOf(hosted),
            backlinksView(h, hosted),
            discussionViewOf(h, hosted, trace, view),
          ),
          // After the reader, so the dialog opening does not move the PRD pane, which would mount it again.
          sharingDialogView(h, hosted.sharing),
        );
    },
    Unavailable: () => notAvailableView(h),
  });
};
