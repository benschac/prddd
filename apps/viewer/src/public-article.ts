import { Html, HtmlServer } from "@effect/ui/html";
import type { ThreadView, ResolvedLink } from "@prddd/contract/hosted";
import { Array, Effect, Option, Schema } from "effect";
import { parseDocHref } from "@prddd/core/doc-links";
import { slugOfTitle } from "@prddd/core/document-title";
import { renderMarkdown } from "./markdown-renderer.ts";

/**
 * The attribute every screen the hosted viewer draws for a reader carries. The public page hides
 * its server-rendered article only once such a screen is in `#root`, so a signed-out visitor, who
 * gets the sign-in card there, keeps the article.
 */
export const SCREEN_ATTRIBUTE = "data-screen";

/** The public page's style: the article gives way to the viewer's own screen. */
export const publicArticleStyle = `<style>body:has(#root [${SCREEN_ATTRIBUTE}]) > .public-prd-reader {display:none}</style>`;

/**
 * A public PRD's article, as the server sends it. `hasPlan`: the PRD has a plan, so the viewer
 * replaces the article with the planned reader, whose prose column the article keeps to.
 */
export const publicArticle = Effect.fn("publicArticle")(function* (
  markdown: string,
  threads: readonly ThreadView[],
  links: readonly ResolvedLink[] = [],
  hasPlan: boolean = false,
) {
  const component = Html.component({
    name: "PublicDocument",
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: () => ({}),
    view: (h) =>
      (hasPlan ? h.article.attr("data-planned", "") : h.article).class("public-prd prose").children(
        renderMarkdown(markdown, h, {
          docLink: (href, textOf) =>
            Option.map(parseDocHref(href), ({ target, section }) => {
              const resolved = Array.findFirst(links, (l) => l.href === href);
              if (
                Option.isSome(resolved) &&
                resolved.value.state === "readable" &&
                resolved.value.workspaceId !== undefined
              ) {
                const link = resolved.value;
                const path = `/w/${link.workspaceId}/d/${target}-${slugOfTitle(link.title)}${section === null ? "" : "/section/" + section}`;
                return [h.a.attr("href", path).attr("title", link.title).children(textOf(true))];
              }
              return [
                h.span
                  .attr("data-doc-link", "unavailable")
                  .children(textOf(false), " ", h.span.class("chip").children("No access")),
              ];
            }),
        }),
        h.ul
          .attr("aria-label", "Discussion")
          .children(
            Array.flatMap(threads, (thread) =>
              Array.map(thread.comments, (comment) =>
                h.li.children(
                  h.strong.children(comment.author.name),
                  renderMarkdown(comment.body, h),
                ),
              ),
            ),
          ),
      ),
  });
  const { html } = yield* HtmlServer.renderToHtml(component, {});
  return html;
});
