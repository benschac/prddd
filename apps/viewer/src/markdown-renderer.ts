import { definitionsOf } from "@prddd/core/doc-links";
import {
  HEADING_ID_PATTERN,
  firstGroup,
  isStatementList,
  itemAttributeOf,
  keyRowsAfterHeading,
  ownParagraphsOf,
  statementParagraphOf,
  strippedItem,
  textOf,
  visibleIn,
  visibleOf,
  visibleStatement,
  withoutStatementAttribute,
  type KeyRow,
} from "@prddd/core/markdown-nodes";
import type {
  AlignType,
  Code,
  Heading,
  ListItem,
  Nodes,
  Paragraph,
  PhrasingContent,
  Root,
  RootContent,
  Table,
  TableCell,
  TableRow,
} from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { PrdSectionId, SectionId, type StatementId } from "@prddd/contract";
import {
  Array,
  Hash,
  Match,
  MutableRef,
  Option,
  Record,
  Result,
  Schema,
  String,
  Struct,
  pipe,
} from "effect";
import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import type { codeBlockView } from "./code.ts";
import { styleText } from "./effect-ui/attributes.ts";
import { segmentsOf, withinOf, type Range } from "./range.ts";

/**
 * A PRD ID in plain text, which the `prdReference` hook may turn into a button: a section or list
 * item, with a statement's `#v<n>`. It cannot start or end inside a longer word or ID.
 */
const PRD_TOKEN_PATTERN =
  /(?<![A-Za-z0-9._#-])prd\.[a-z0-9]+(?:[.-][a-z0-9]+)*(?:#v[1-9][0-9]*)?(?![A-Za-z0-9#_-])/gu;

/** The same token as a separator that is kept: splitting text on it puts each ID at an odd index. */
export const PRD_TOKEN_SEPARATOR = new RegExp(`(${PRD_TOKEN_PATTERN.source})`, "u");

/** A web link, a mail link or a relative one; not a protocol-relative `//host`, which leaves the site. */
const SAFE_HREF_PATTERN = /^(?![/\\]{2})(?:https?:|mailto:|[#/.?]|[^:]*$)/iu;

/** Rendered markdown: elements and bare text. */
export type Rendered<Message> = View.Children<Message, never>;

/** Attributes a hook adds to an element, by name; `undefined` leaves one off. */
export type HookAttributes = Record.ReadonlyRecord<string, string | undefined>;

/** A heading's last text without its trailing `{#id}`. */
const stripId = (child: PhrasingContent): PhrasingContent =>
  child.type === "text"
    ? Struct.evolve(child, { value: String.replace(HEADING_ID_PATTERN, "") })
    : child;

const checkbox = (checked: boolean | null | undefined): ReadonlyArray<string> =>
  Match.value(checked).pipe(
    Match.withReturnType<ReadonlyArray<string>>(),
    Match.when(true, () => ["[x] "]),
    Match.when(false, () => ["[ ] "]),
    Match.orElse(() => []),
  );

const isSectionId = Schema.is(SectionId);
const isPrdSectionId = Schema.is(PrdSectionId);

/**
 * A diagram's identity in the page: its source and the line its fence starts on. A diagram that is
 * edited or moves gets a new key, so its placeholder is a new element and its Mount draws it again;
 * two identical diagrams on different lines still get different keys.
 */
const diagramKeyOf = (node: Code): string =>
  `diagram:${Hash.string(node.value) >>> 0}:${Option.getOrElse(
    Option.map(Option.fromNullishOr(node.position), (position) => position.start.line),
    () => 0,
  )}`;

/** The fence language that holds a Mermaid diagram. */
const DIAGRAM_LANGUAGE = "mermaid";

/** A stretch of a block's visible text that a comment thread is about, and the thread's root. */
export interface ThreadedRange {
  readonly range: Range;
  readonly root: string;
}

/** The stretches of text a search matched, to render in a `mark` element. */
export interface Marks {
  /** The ranges in each prose block's visible text, by the block's offset in the markdown. */
  readonly blocks: Record.ReadonlyRecord<string, ReadonlyArray<Range>>;
  /** The ranges in each section title's visible text, by section ID. */
  readonly titles: Record.ReadonlyRecord<string, ReadonlyArray<Range>>;
}

export const NO_MARKS: Marks = { blocks: {}, titles: {} };

/** What a caller adds to a heading whose `{#id}` is a section ID, how deep headings start, and what a diagram is. */
export interface SectionHooks<Message> {
  readonly codeBlock?: typeof codeBlockView;
  /** Attributes for the heading. */
  readonly attributesOf?: (sectionId: SectionId) => HookAttributes;
  /** Nodes at the end of the heading. */
  readonly decorate?: (sectionId: SectionId) => Rendered<Message>;
  /** Attributes for the list item whose `{#id}` is a section ID, which already has `data-item` and, in the PRD, `data-wire`. */
  readonly itemAttributesOf?: (sectionId: SectionId) => HookAttributes;
  /** Nodes at the end of the list item whose `{#id}` is a section ID, after its text. */
  readonly itemAnnotation?: (sectionId: SectionId) => Rendered<Message>;
  /**
   * What clicking a key row's chip sends, when it sends anything: a chip with a message is a
   * button, and any other is a span.
   */
  readonly chipMessageOf?: (key: string, id: string) => Option.Option<Message>;
  /**
   * The done-when statement whose list item starts on this line of the markdown, as the trace
   * lists it by line. The item is shown without its `{#...}` ID, with `data-statement` and
   * `data-wire`; without the hook no item is a statement.
   */
  readonly statementAt?: (line: number) => Option.Option<StatementId>;
  /** Attributes for a statement's list item. */
  readonly statementAttributesOf?: (id: StatementId) => HookAttributes;
  /** Nodes at the end of a statement's own text, such as its ID. */
  readonly statementAnnotation?: (id: StatementId) => Rendered<Message>;
  /**
   * What clicking a PRD ID sends, when the ID is one the caller knows: an inline code span that is
   * the ID, or the ID in plain text, renders as a button. An ID it answers none for stays text.
   */
  readonly prdReference?: (id: string) => Option.Option<Message>;
  /** What the heading's title renders as, such as a button holding it. */
  readonly wrapTitle?: (sectionId: SectionId, title: Rendered<Message>) => Rendered<Message>;
  /** Levels added to every heading, so "# " can render below the page's own h1; h6 is the deepest. */
  readonly headingOffset?: number;
  /**
   * What a `mermaid` fence renders as, given its source, such as a placeholder a Mount draws into.
   * Without it a diagram is a code block of its source.
   */
  /** Custom fenced blocks supplied by the host, keyed by their language. */
  readonly fenceViews?: Record.ReadonlyRecord<string, (source: string) => View.Content<Message>>;
  readonly diagramView?: (source: string, key: string) => View.Content<Message>;
  /**
   * What a link whose href starts with `doc:` renders as, given the href and the link's text as
   * drawn inside a link that navigates or outside one; none leaves it as any other link. The hosted
   * reader resolves it against what the caller may read.
   */
  readonly docLink?: (
    href: string,
    textOf: (isInLink: boolean) => Rendered<Message>,
  ) => Option.Option<Rendered<Message>>;
  /** What a stretch of plain text renders as, when no search marks it; the session pane turns redactions into chips. */
  readonly textView?: (text: string) => Rendered<Message>;
  /** Matched stretches to wrap, split across the inline elements they cross. */
  readonly marks?: Marks;
  /**
   * The ranges in each prose block's visible text that a link's passage covers, by the block's
   * offset. They are drawn as `mark[data-link-passage]`, around any search mark inside them.
   */
  readonly linked?: Record.ReadonlyRecord<string, ReadonlyArray<Range>>;
  /**
   * The stretches of a block's visible text that a comment thread is about, by the block's offset,
   * in order and apart: each is drawn by `threadMark`, around any other mark inside it.
   */
  readonly threaded?: Record.ReadonlyRecord<string, ReadonlyArray<ThreadedRange>>;
  /**
   * What a thread's stretch renders as, given the thread's root, what the stretch holds, and whether
   * it is inside a link, where it must not be a control of its own.
   */
  readonly threadMark?: (
    root: string,
    shown: Rendered<Message>,
    isInLink: boolean,
  ) => Rendered<Message>;
  /** What a matched stretch of text renders as. */
  readonly markView?: (text: string) => View.Content<Message>;
  /** Attributes for a prose block that holds marks, given its offset in the markdown. */
  readonly blockAttributesOf?: (offset: number) => HookAttributes;
}

/** What every renderer below reads: the builder and the caller's section hooks. */
interface RenderContext<Message> {
  readonly references: Readonly<Record<string, string>>;
  readonly codeBlock: typeof codeBlockView;
  readonly h: Html.H<Message>;
  readonly attributesOf: (sectionId: SectionId) => HookAttributes;
  readonly decorate: (sectionId: SectionId) => Rendered<Message>;
  readonly wrapTitle: (sectionId: SectionId, title: Rendered<Message>) => Rendered<Message>;
  readonly itemAttributesOf: (sectionId: SectionId) => HookAttributes;
  readonly itemAnnotation: (sectionId: SectionId) => Rendered<Message>;
  readonly statementAt: (line: number) => Option.Option<StatementId>;
  readonly statementAttributesOf: (id: StatementId) => HookAttributes;
  readonly statementAnnotation: (id: StatementId) => Rendered<Message>;
  readonly prdReference: (id: string) => Option.Option<Message>;
  readonly chipMessageOf: (key: string, id: string) => Option.Option<Message>;
  readonly headingOffset: number;
  readonly fenceViews: NonNullable<SectionHooks<Message>["fenceViews"]>;
  readonly diagramView: (source: string, key: string) => View.Content<Message>;
  readonly docLink: (
    href: string,
    textOf: (isInLink: boolean) => Rendered<Message>,
  ) => Option.Option<Rendered<Message>>;
  readonly marks: Marks;
  readonly linked: Record.ReadonlyRecord<string, ReadonlyArray<Range>>;
  readonly threaded: Record.ReadonlyRecord<string, ReadonlyArray<ThreadedRange>>;
  readonly threadMark: (
    root: string,
    shown: Rendered<Message>,
    isInLink: boolean,
  ) => Rendered<Message>;
  /** Whether what is rendered is a link's text. */
  readonly isInLink: boolean;
  readonly textView: (text: string) => Rendered<Message>;
  readonly markView: (text: string) => View.Content<Message>;
  readonly blockAttributesOf: (offset: number) => HookAttributes;
}

/**
 * Where a node starts in its block's visible text, the block's matched ranges and the ranges a
 * link's passage covers. Without either nothing is marked and the offset is never read.
 */
interface At {
  readonly from: number;
  readonly linked: ReadonlyArray<Range>;
  readonly ranges: ReadonlyArray<Range>;
  readonly threaded: ReadonlyArray<ThreadedRange>;
}

const UNMARKED: At = { from: 0, linked: [], ranges: [], threaded: [] };

const isMarked = (at: At): boolean =>
  Array.isReadonlyArrayNonEmpty(at.ranges) ||
  Array.isReadonlyArrayNonEmpty(at.linked) ||
  Array.isReadonlyArrayNonEmpty(at.threaded);

/** Text with the search ranges that fall in it wrapped in `mark` elements. */
const searchedView = <Message>(
  context: RenderContext<Message>,
  text: string,
  ranges: ReadonlyArray<Range>,
): Rendered<Message> =>
  Array.isReadonlyArrayEmpty(ranges)
    ? [text]
    : Array.map(segmentsOf(text, ranges), (segment) =>
        segment.isMatch ? context.markView(segment.text) : segment.text,
      );

/**
 * A piece of text, with the search ranges that fall in it wrapped in `mark` elements, and the part
 * of the link's passage wrapped around those in a `mark[data-link-passage]`, which has no fill, so
 * a search mark inside it still shows. The ranges are measured from the piece's start.
 */
const searchedLeafView = <Message>(
  context: RenderContext<Message>,
  text: string,
  searched: ReadonlyArray<Range>,
  linked: ReadonlyArray<Range>,
): Rendered<Message> => {
  if (Array.isReadonlyArrayEmpty(linked)) {
    return searchedView(context, text, searched);
  }
  const [, pieces] = Array.mapAccum(segmentsOf(text, linked), 0, (from, segment) => {
    const end = from + String.length(segment.text);
    const shown = searchedView(context, segment.text, withinOf(searched, from, end));
    return [
      end,
      segment.isMatch ? [context.h.mark.attr("data-link-passage", "").children(shown)] : shown,
    ];
  });
  return Array.flatten(pieces);
};

/**
 * A text leaf, with the part of the block's ranges that falls in it marked as
 * `searchedLeafView` marks them, and the stretches comment threads are about drawn around those by
 * `threadMark`.
 */
const leafView = <Message>(
  context: RenderContext<Message>,
  text: string,
  at: At,
): Rendered<Message> => {
  const to = at.from + String.length(text);
  const searched = withinOf(at.ranges, at.from, to);
  const linked = withinOf(at.linked, at.from, to);
  const threaded = Array.filterMap(at.threaded, ({ range, root }) =>
    Option.match(Array.head(withinOf([range], at.from, to)), {
      onNone: () => Result.failVoid,
      onSome: (within) => Result.succeed({ range: within, root }),
    }),
  );
  if (Array.isReadonlyArrayEmpty(threaded)) {
    return searchedLeafView(context, text, searched, linked);
  }
  const roots = Array.map(threaded, ({ root }) => root);
  const [, pieces] = Array.mapAccum(
    segmentsOf(
      text,
      Array.map(threaded, ({ range }) => range),
    ),
    [0, 0] as readonly [number, number],
    ([from, matched], segment) => {
      const end = from + String.length(segment.text);
      const shown = searchedLeafView(
        context,
        segment.text,
        withinOf(searched, from, end),
        withinOf(linked, from, end),
      );
      return [
        [end, segment.isMatch ? matched + 1 : matched] as const,
        segment.isMatch
          ? Option.match(Array.get(roots, matched), {
              onNone: () => shown,
              onSome: (root) => context.threadMark(root, shown, context.isInLink),
            })
          : shown,
      ];
    },
  );
  return Array.flatten(pieces);
};

/** Renders inline nodes, each told where it starts so its text leaves find their share of the ranges. */
const renderInline = <Message>(
  context: RenderContext<Message>,
  nodes: ReadonlyArray<PhrasingContent>,
  at: At = UNMARKED,
): Rendered<Message> => {
  if (!isMarked(at)) {
    return Array.flatMap(nodes, (node) => render(context, node));
  }
  const [, rendered] = Array.mapAccum(nodes, at.from, (from, node) => [
    from + String.length(visibleOf(node)),
    render(context, node, { from, linked: at.linked, ranges: at.ranges, threaded: at.threaded }),
  ]);
  return Array.flatten(rendered);
};

/** A paragraph's or table cell's offset in its document's markdown, which names it. */
const blockOffsetOf = (node: Paragraph | TableCell): Option.Option<number> =>
  Option.flatMap(Option.fromNullishOr(node.position), (position) =>
    Option.fromNullishOr(position.start.offset),
  );

/**
 * The ranges a search matched in a block and the ranges a link's passage covers, and the attributes
 * that tell the page the block holds search marks.
 */
const blockMarksOf = <Message>(
  context: RenderContext<Message>,
  node: Paragraph | TableCell,
): { readonly at: At; readonly attributes: HookAttributes } =>
  Option.match(
    Option.flatMap(blockOffsetOf(node), (offset) => {
      const ranges = Option.getOrElse(Record.get(context.marks.blocks, `${offset}`), () => []);
      const linked = Option.getOrElse(Record.get(context.linked, `${offset}`), () => []);
      const threaded = Option.getOrElse(Record.get(context.threaded, `${offset}`), () => []);
      const at: At = { from: 0, linked, ranges, threaded };
      return Option.some({
        at,
        attributes: Array.isReadonlyArrayNonEmpty(ranges) ? context.blockAttributesOf(offset) : {},
      });
    }),
    { onNone: () => ({ at: UNMARKED, attributes: {} }), onSome: (marked) => marked },
  );

/**
 * What a block element is to the renderer: attributes, then children. Elements of different tags,
 * such as `th` and `td` or `h1` to `h6`, are different types, and a choice between them is this.
 */
interface Container<Message> {
  readonly attr: (name: string, value: string | undefined) => Container<Message>;
  readonly attrs: (attributes: HookAttributes) => Container<Message>;
  readonly children: (content: Rendered<Message>) => View.Content<Message>;
}

const tableRow = <Message>(
  context: RenderContext<Message>,
  cellTag: Container<Message>,
  align: ReadonlyArray<AlignType>,
  row: TableRow,
) =>
  context.h.tr.children(
    Array.map(row.children, (cell, column) => {
      const block = blockMarksOf(context, cell);
      return cellTag
        .attrs(block.attributes)
        .attr(
          "style",
          pipe(
            Array.get(align, column),
            Option.flatMap(Option.fromNullOr),
            Option.map((cellAlign) => styleText({ "text-align": cellAlign })),
            Option.getOrUndefined,
          ),
        )
        .children(renderInline(context, cell.children, block.at));
    }),
  );

const tableView = <Message>(context: RenderContext<Message>, node: Table) => {
  const { h } = context;
  return h.div.class("tbl").children(
    h.table.children(
      Array.matchLeft(node.children, {
        onEmpty: () => [h.thead, h.tbody],
        onNonEmpty: (head, body) => {
          const align = Option.getOrElse(Option.fromNullishOr(node.align), () => []);
          return [
            h.thead.children(tableRow(context, h.th, align, head)),
            h.tbody.children(Array.map(body, (row) => tableRow(context, h.td, align, row))),
          ];
        },
      }),
    ),
  );
};

/** A heading's `{#id}`, and the children of its title once the id is stripped. */
const headingOf = (
  node: Heading,
): {
  readonly children: ReadonlyArray<PhrasingContent>;
  readonly maybeId: Option.Option<string>;
} => {
  const maybeId = firstGroup(HEADING_ID_PATTERN)(textOf(node));
  const children = Option.isSome(maybeId)
    ? Array.match(node.children, {
        onEmpty: () => node.children,
        onNonEmpty: Array.modifyLastNonEmpty(stripId),
      })
    : node.children;
  return {
    children: Array.filter(children, (child) => child.type !== "text" || child.value !== ""),
    maybeId,
  };
};

/** The section a heading starts: its `{#id}` when that is a section ID. */
const sectionOf = (node: Heading): Option.Option<SectionId> =>
  Option.filter(headingOf(node).maybeId, isSectionId);

const headingView = <Message>(context: RenderContext<Message>, node: Heading) => {
  const { h, attributesOf, decorate, headingOffset, wrapTitle } = context;
  const { children, maybeId } = headingOf(node);
  const tag: Container<Message> = Option.getOrElse(
    Array.get<Container<Message>>(
      [h.h1, h.h2, h.h3, h.h4, h.h5, h.h6],
      node.depth - 1 + headingOffset,
    ),
    () => h.h6,
  );
  const maybeSectionId = Option.filter(maybeId, isSectionId);
  const title = renderInline(context, children, {
    from: 0,
    linked: [],
    ranges: Option.getOrElse(
      Option.flatMap(maybeSectionId, (id) => Record.get(context.marks.titles, id)),
      () => [],
    ),
    threaded: [],
  });
  const titled: Rendered<Message> = Array.appendAll(
    Option.match(maybeSectionId, {
      onNone: () => title,
      onSome: (sectionId) => wrapTitle(sectionId, title),
    }),
    Option.match(maybeSectionId, { onNone: (): Rendered<Message> => [], onSome: decorate }),
  );
  return tag
    .attrs({ "data-section": Option.getOrUndefined(maybeId), id: Option.getOrUndefined(maybeId) })
    .attrs(Option.match(maybeSectionId, { onNone: () => ({}), onSome: attributesOf }))
    .children(titled);
};

const keyRowsView = <Message>(context: RenderContext<Message>, keyRows: ReadonlyArray<KeyRow>) => {
  const { h } = context;
  return h.div.attr("data-keys", "").children(
    Array.map(keyRows, ({ key, ids }) =>
      h.div.attr("data-key-row", key).children(
        h.span.attr("data-key-label", "").children(key),
        Array.map(ids, (id) =>
          Option.match(context.chipMessageOf(key, id), {
            onNone: () => h.span.attr("data-key", key).children(id),
            onSome: (message) =>
              h.button
                .attr("type", "button")
                .attr("data-key", key)
                .on("click", message)
                .children(id),
          }),
        ),
      ),
    ),
  );
};

/** A paragraph, with its search marks, and `tail` after its text. */
const paragraphView = <Message>(
  context: RenderContext<Message>,
  node: Paragraph,
  tail: Rendered<Message> = [],
) => {
  const block = blockMarksOf(context, node);
  const content: Rendered<Message> = Array.appendAll(
    renderInline(context, node.children, block.at),
    tail,
  );
  return context.h.p.attrs(block.attributes).children(content);
};

/** The blocks of a list item, with `tail` at the end of the child `last`: its last own paragraph unless told. */
const itemBlocksView = <Message>(
  context: RenderContext<Message>,
  node: ListItem,
  tail: Rendered<Message>,
  last: number = Array.length(ownParagraphsOf(node)) - 1,
): Rendered<Message> =>
  Array.flatMap(node.children, (child, index): Rendered<Message> =>
    child.type === "paragraph" && index === last
      ? [paragraphView(context, child, tail)]
      : render(context, child),
  );

/**
 * A list item. One whose text ends in `{#id}` or `{#}` is shown without it; an `{#id}` that is a
 * section ID makes it a small section: `data-item`, `data-wire` in the PRD, the caller's
 * attributes, and the caller's annotation at the end of its own text.
 */
const plainItemView = <Message>(context: RenderContext<Message>, node: ListItem) => {
  const { h } = context;
  const leading = checkbox(node.checked);
  return Option.match(itemAttributeOf(node), {
    onNone: () => h.li.children(Array.appendAll(leading, renderBlocks(context, node.children))),
    onSome: (maybeId) => {
      const stripped = strippedItem(node);
      return Option.match(maybeId, {
        onNone: () =>
          h.li.children(Array.appendAll(leading, renderBlocks(context, stripped.children))),
        onSome: (id) =>
          h.li
            .attrs({
              "data-item": id,
              "data-wire": isPrdSectionId(id) ? `prd:${id}` : undefined,
            })
            .attrs(context.itemAttributesOf(id))
            .children(
              Array.appendAll(
                leading,
                itemBlocksView(context, stripped, context.itemAnnotation(id)),
              ),
            ),
      });
    },
  });
};

/**
 * A list item that is a done-when statement, found by the line it starts on, is shown without its
 * `{#...}` ID: `data-statement`, `data-wire`, the caller's attributes, and the caller's
 * annotation at the end of its own text. `Draft:` and the human tag are part of its text and stay.
 * Any other item is a plain or a section item.
 */
const itemView = <Message>(context: RenderContext<Message>, node: ListItem) =>
  Option.match(
    Option.flatMap(
      Option.map(Option.fromNullishOr(node.position), (position) => position.start.line),
      context.statementAt,
    ),
    {
      onNone: () => plainItemView(context, node),
      onSome: (id) =>
        context.h.li
          .attrs({ "data-statement": id, "data-wire": `statement:${id}` })
          .attrs(context.statementAttributesOf(id))
          .children(
            Array.appendAll(
              checkbox(node.checked),
              itemBlocksView(
                context,
                withoutStatementAttribute(node),
                context.statementAnnotation(id),
                Option.getOrElse(
                  statementParagraphOf(node),
                  () => Array.length(ownParagraphsOf(node)) - 1,
                ),
              ),
            ),
          ),
    },
  );

/** A PRD ID the caller knows, as a native button that sends its message. */
const referenceView = <Message>(
  context: RenderContext<Message>,
  id: string,
  message: Message,
  at: At,
) =>
  context.h.button
    .attr("type", "button")
    .class("ref ref-button")
    .attr("data-prd-reference", id)
    .on("click", message)
    .children(isMarked(at) ? leafView(context, id, at) : [id]);

/** A stretch of plain text, with the part of the block's ranges that falls in it marked. */
const plainTextView = <Message>(
  context: RenderContext<Message>,
  text: string,
  at: At,
): Rendered<Message> => (isMarked(at) ? leafView(context, text, at) : context.textView(text));

/**
 * Plain text, with each PRD ID in it that the caller knows as a button. Text with none renders as
 * it always did. The pieces between the IDs are told where they start, so search marks still fall
 * on the right characters.
 */
const proseTextView = <Message>(
  context: RenderContext<Message>,
  text: string,
  at: At,
): Rendered<Message> => {
  const found = Array.filterMap(
    Array.fromIterable(String.matchAll(PRD_TOKEN_PATTERN)(text)),
    (match) => {
      const id = Option.getOrElse(Array.head(match), () => "");
      return Option.match(context.prdReference(id), {
        onNone: () => Result.failVoid,
        onSome: (message) =>
          Result.succeed({
            from: Option.getOrElse(Option.fromUndefinedOr(match.index), () => 0),
            id,
            message,
          }),
      });
    },
  );
  if (Array.isReadonlyArrayEmpty(found)) {
    return plainTextView(context, text, at);
  }
  const between = (from: number, to: number): Rendered<Message> =>
    from < to
      ? plainTextView(context, String.slice(from, to)(text), {
          from: at.from + from,
          linked: at.linked,
          ranges: at.ranges,
          threaded: at.threaded,
        })
      : [];
  const [end, pieces] = Array.mapAccum(found, 0, (from, reference) => [
    reference.from + String.length(reference.id),
    Array.appendAll(between(from, reference.from), [
      referenceView(context, reference.id, reference.message, {
        from: at.from + reference.from,
        linked: at.linked,
        ranges: at.ranges,
        threaded: at.threaded,
      }),
    ]),
  ]);
  return Array.appendAll(Array.flatten(pieces), between(end, String.length(text)));
};

const render = <Message>(
  context: RenderContext<Message>,
  content: Nodes,
  at: At = UNMARKED,
): Rendered<Message> => {
  const { h } = context;
  return Match.value(content).pipe(
    Match.withReturnType<Rendered<Message>>(),
    Match.discriminators("type")({
      blockquote: (node) => [h.blockquote.children(renderBlocks(context, node.children))],
      break: () => [h.br],
      code: (node) => [
        node.lang === DIAGRAM_LANGUAGE
          ? context.diagramView(node.value, diagramKeyOf(node))
          : Option.match(
              Option.flatMap(Option.fromNullishOr(node.lang), (lang) =>
                Record.get(context.fenceViews, lang),
              ),
              {
                onSome: (fence) => fence(node.value),
                onNone: () => context.codeBlock(h, node.value, node.lang, context.textView),
              },
            ),
      ],
      delete: (node) => [h.del.children(renderInline(context, node.children, at))],
      emphasis: (node) => [h.em.children(renderInline(context, node.children, at))],
      heading: (node) => [headingView(context, node)],
      image: (node) =>
        leafView(
          context,
          Option.getOrElse(Option.fromNullishOr(node.alt), () => ""),
          at,
        ),
      inlineCode: (node) =>
        Option.match(context.prdReference(node.value), {
          onNone: () => [
            h.code
              .class(isSectionId(node.value) ? "ref" : undefined)
              .children(plainTextView(context, node.value, at)),
          ],
          onSome: (message) => [referenceView(context, node.value, message, at)],
        }),
      linkReference: (node) =>
        Option.match(Record.get(context.references, node.identifier), {
          onNone: () => renderInline(context, node.children, at),
          onSome: (url) => render(context, { type: "link", url, children: node.children }, at),
        }),
      link: (node) => {
        // The text is in a link only where it is drawn inside an anchor that navigates. A button
        // inside a link is not valid, so an ID in a link's text stays text.
        const linkTextOf = (isInLink: boolean) =>
          renderInline(
            Struct.evolve(Struct.assign(context, { isInLink }), {
              prdReference: () => () => Option.none(),
            }),
            node.children,
            at,
          );
        const isSafe = SAFE_HREF_PATTERN.test(node.url);
        return Option.getOrElse(
          Option.flatMap(Option.liftPredicate(node.url, String.startsWith("doc:")), (href) =>
            context.docLink(href, linkTextOf),
          ),
          () => [
            h.a
              .class("lnk")
              .attr("href", isSafe ? node.url : undefined)
              .children(linkTextOf(isSafe)),
          ],
        );
      },
      list: (node) => {
        const list: Container<Message> = node.ordered === true ? h.ol : h.ul;
        return [list.children(renderBlocks(context, node.children))];
      },
      listItem: (node) => [itemView(context, node)],
      paragraph: (node) => [paragraphView(context, node)],
      root: (node) => renderBlocks(context, node.children),
      strong: (node) => [h.strong.children(renderInline(context, node.children, at))],
      table: (node) => [tableView(context, node)],
      text: (node) => proseTextView(context, node.value, at),
      thematicBreak: () => [h.hr],
    }),
    // Raw HTML, including comments, never reaches the page: those nodes render nothing.
    Match.orElse(() => []),
  );
};

const renderBlocks = <Message>(
  context: RenderContext<Message>,
  nodes: ReadonlyArray<RootContent>,
): Rendered<Message> =>
  Array.flatMap(nodes, (node, index) =>
    Option.match(keyRowsAfterHeading(nodes, index), {
      onNone: (): Rendered<Message> => render(context, node),
      onSome: (keyRows): Rendered<Message> => [keyRowsView(context, keyRows)],
    }),
  );

/** A stretch of prose a query can match inside: a paragraph, a list item's paragraph or a table cell. */
export interface ProseBlock {
  /** Where the block starts in the markdown, which names it within its document. */
  readonly offset: number;
  /** The section whose heading is the nearest before it. */
  readonly owner: SectionId;
  /** Its visible text: the text leaves of its AST in order, which the renderer cuts the same way. */
  readonly text: string;
}

interface OwnedBlock {
  readonly offset: number;
  readonly text: string;
}

const blockOf = (node: Paragraph | TableCell): Option.Option<OwnedBlock> =>
  Option.filter(
    Option.map(blockOffsetOf(node), (offset) => ({ offset, text: visibleIn(node.children) })),
    (block) => String.isNonEmpty(block.text),
  );

/**
 * The blocks in a node: paragraphs and table cells, through lists and quotes. Headings are titles,
 * code, diagrams and HTML are not prose, and key rows render as chips of IDs, so none is a block.
 */
const blocksOf = (node: RootContent): ReadonlyArray<OwnedBlock> =>
  Match.value(node).pipe(
    Match.withReturnType<ReadonlyArray<OwnedBlock>>(),
    Match.discriminators("type")({
      blockquote: (parent) => blocksIn(parent.children),
      list: (parent) => blocksIn(parent.children),
      listItem: (parent) => blocksIn(strippedItem(parent).children),
      paragraph: (paragraph) => Array.fromOption(blockOf(paragraph)),
      table: (table) =>
        Array.flatMap(table.children, (row) =>
          Array.flatMap(row.children, (cell) => Array.fromOption(blockOf(cell))),
        ),
    }),
    Match.orElse(() => []),
  );

/** The blocks of the node at `index` among its siblings, which say whether it holds key rows or statements. */
const blocksAt = (nodes: ReadonlyArray<RootContent>, index: number): ReadonlyArray<OwnedBlock> =>
  Option.match(Array.get(nodes, index), {
    onNone: () => [],
    onSome: (node) =>
      Option.isSome(keyRowsAfterHeading(nodes, index))
        ? []
        : node.type === "list" && isStatementList(nodes, index)
          ? Array.flatMap(node.children, (item) => blocksIn(visibleStatement(item).children))
          : blocksOf(node),
  });

const blocksIn = (nodes: ReadonlyArray<RootContent>): ReadonlyArray<OwnedBlock> =>
  Array.flatMap(nodes, (_node, index) => blocksAt(nodes, index));

/** Searchable fields for standalone Markdown pages whose headings do not carry section IDs. */
export const pageSearchText = (tree: Root) =>
  Array.flatMap(tree.children, function fields(node: RootContent): ReadonlyArray<string> {
    if (node.type === "heading") return [textOf(node)];
    if (node.type === "code")
      return node.lang === "mermaid" || node.lang === "prddd-viewer"
        ? []
        : Array.filter(String.split(node.value, "\n"), String.isNonEmpty);
    if (node.type === "listItem") return Array.flatMap(strippedItem(node).children, fields);
    if (node.type === "list" || node.type === "blockquote")
      return Array.flatMap(node.children, fields);
    return Array.map(blocksOf(node), (block) => block.text);
  });

/** What search reads of a document, found in the same pass as its parse. */
export interface MarkdownDocument {
  /** The blocks under each section's heading, by section ID; a nested section's are its own. */
  readonly blocks: Record.ReadonlyRecord<string, ReadonlyArray<ProseBlock>>;
  /** Each section's visible title, by section ID: the heading's text without its `{#id}` or markup. */
  readonly titles: Record.ReadonlyRecord<string, string>;
  readonly references: Readonly<Record<string, string>>;
  readonly tree: Root;
}

/**
 * Walks the top level in order: a heading with a section ID owns every block up to the next heading
 * of any level, and a heading without one owns nothing.
 */
const documentOfTree = (tree: Root): MarkdownDocument => {
  const [, owned] = Array.mapAccum(tree.children, Option.none<SectionId>(), (owner, node, index) =>
    node.type === "heading"
      ? [sectionOf(node), []]
      : [
          owner,
          Option.match(owner, {
            onNone: () => [],
            onSome: (id) =>
              Array.map(blocksAt(tree.children, index), (block): ProseBlock => ({
                ...block,
                owner: id,
              })),
          }),
        ],
  );
  return {
    blocks: Array.groupBy(Array.flatten(owned), (block) => block.owner),
    titles: Record.fromIterableWith(
      Array.getSomes(
        Array.map(
          Array.filter(tree.children, (node) => node.type === "heading"),
          (heading) =>
            Option.map(
              sectionOf(heading),
              (id) => [id, visibleIn(headingOf(heading).children)] as const,
            ),
        ),
      ),
      (entry) => entry,
    ),
    references: definitionsOf(tree),
    tree,
  };
};

interface Parsed {
  readonly document: MarkdownDocument;
  readonly markdown: string;
}

/** How many documents are kept parsed: the PRD and the spec, with room for an edit of each. */
const PARSED_LIMIT = 4;

const parsed = MutableRef.make<ReadonlyArray<Parsed>>([]);

/**
 * A document, parsed once while its text is the same, with the prose and titles search reads taken
 * from the same tree. A render for a new hover, pin or search result and a query over the index
 * both reuse it, so only a change to the document itself parses again.
 */
export const documentOf = (markdown: string): MarkdownDocument =>
  Option.match(
    Array.findFirst(MutableRef.get(parsed), (entry) => entry.markdown === markdown),
    {
      onNone: () => {
        const document = documentOfTree(
          fromMarkdown(markdown, {
            extensions: [gfm()],
            mdastExtensions: [gfmFromMarkdown()],
          }),
        );
        MutableRef.update(parsed, (entries) =>
          Array.takeRight(Array.append(entries, { document, markdown }), PARSED_LIMIT),
        );
        return document;
      },
      onSome: (entry) => entry.document,
    },
  );

/** The tree of a document, parsed once while its text is the same. */
export const treeOf = (markdown: string): Root => documentOf(markdown).tree;

const contextOf = <Message>(
  h: Html.H<Message>,
  {
    attributesOf = () => ({}),
    chipMessageOf = () => Option.none(),
    decorate = () => [],
    itemAnnotation = () => [],
    itemAttributesOf = () => ({}),
    statementAt = () => Option.none(),
    statementAttributesOf = () => ({}),
    statementAnnotation = () => [],
    prdReference = () => Option.none(),
    fenceViews = {},
    codeBlock = (html, code, lang, textView = (text) => [text]) =>
      html.pre
        .class("code-block")
        .children(html.code.attr("data-language", lang ?? undefined).children(textView(code))),
    diagramView = (source, _key) => codeBlock(h, source, DIAGRAM_LANGUAGE),
    docLink = () => Option.none(),
    blockAttributesOf = () => ({}),
    headingOffset = 0,
    linked = {},
    threaded = {},
    threadMark = (_root, shown) => shown,
    marks = NO_MARKS,
    textView = (text) => [text],
    markView = (text) => h.mark.children(text),
    wrapTitle = (_sectionId, title) => title,
  }: SectionHooks<Message>,
  references: Readonly<Record<string, string>>,
): RenderContext<Message> => ({
  references,
  attributesOf,
  blockAttributesOf,
  chipMessageOf,
  codeBlock,
  decorate,
  diagramView,
  fenceViews,
  docLink,
  h,
  headingOffset,
  isInLink: false,
  itemAnnotation,
  itemAttributesOf,
  linked,
  threaded,
  threadMark,
  marks,
  markView,
  prdReference,
  statementAnnotation,
  statementAt,
  statementAttributesOf,
  textView,
  wrapTitle,
});

export const renderMarkdown = <Message>(
  markdown: string,
  h: Html.H<Message>,
  hooks: SectionHooks<Message> = {},
) => {
  const document = documentOf(markdown);
  return h.div
    .class("markdown")
    .children(renderBlocks(contextOf(h, hooks, document.references), document.tree.children));
};

/**
 * The nodes of a section's own body, from its heading to the next heading of any level, with the
 * heading itself first so a key list right after it is still read as one.
 */
const sectionNodesOf = (
  nodes: ReadonlyArray<RootContent>,
  id: SectionId,
): ReadonlyArray<RootContent> =>
  Option.match(
    Array.findFirstIndex(
      nodes,
      (node) => node.type === "heading" && Option.contains(sectionOf(node), id),
    ),
    {
      onNone: () => [],
      onSome: (start) => {
        const body = Array.drop(nodes, start + 1);
        return Array.take(
          Array.drop(nodes, start),
          1 + Array.length(Array.takeWhile(body, (node) => node.type !== "heading")),
        );
      },
    },
  );

/**
 * One section of an already parsed document, rendered as `renderMarkdown` renders a whole one: its
 * key list as chips, prose, lists, tables, code and diagrams. The heading is not rendered and
 * neither are the section's children, which are sections of their own. The nodes are the
 * document's own, so a block's offset is the one a whole render gives it.
 */
export const renderSection = <Message>(
  document: MarkdownDocument,
  id: SectionId,
  h: Html.H<Message>,
  hooks: SectionHooks<Message> = {},
) =>
  h.div
    .class("markdown")
    .children(
      Array.drop(
        renderBlocks(
          contextOf(h, hooks, document.references),
          sectionNodesOf(document.tree.children, id),
        ),
        1,
      ),
    );

/**
 * One section's heading title, rendered with its inline formatting and any search marks for that
 * section ID, without its trailing `{#id}`. Empty when the document has no heading with that ID.
 */
export const renderSectionTitle = <Message>(
  document: MarkdownDocument,
  id: SectionId,
  h: Html.H<Message>,
  hooks: SectionHooks<Message> = {},
): Rendered<Message> =>
  Option.match(
    Array.findFirst(
      document.tree.children,
      (node): node is Heading => node.type === "heading" && Option.contains(sectionOf(node), id),
    ),
    {
      onNone: () => [],
      onSome: (heading) => {
        const context = contextOf(h, hooks, document.references);
        return renderInline(context, headingOf(heading).children, {
          from: 0,
          linked: [],
          ranges: Option.getOrElse(Record.get(context.marks.titles, id), () => []),
          threaded: [],
        });
      },
    },
  );
