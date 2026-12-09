import { SectionId } from "@prddd/contract";
import { Array, Match, Option, Predicate, Result, Schema, String, Struct } from "effect";
import type { ListItem, Nodes, Paragraph, PhrasingContent, RootContent } from "mdast";

// How prddd reads the parts of a parsed markdown document that carry its format: key rows,
// item IDs, done-when statements and the text a reader sees. The viewer renders with them and
// `anchors.ts` matches a thread's quote with them, so the two read a document the same way.

const isSectionId = Schema.is(SectionId);

/** The keys that start a spec section, in the order the format lists them. */
const SECTION_KEYS = ["Implements", "Files", "Depends on", "Defers", "Context"] as const;

/** A heading's trailing `{#id}`. */
export const HEADING_ID_PATTERN = /\s*\{#([^\s{}]+)\}\s*$/u;

/** A list item's trailing `{#id}`, or `{#}` asking for one. */
const ITEM_ATTRIBUTE_PATTERN = /\s*\{#([^\s{}]*)\}\s*$/u;

/** The line that starts a section's or an item's done-when statements. */
const DONE_WHEN_PATTERN = /^\s*Done when:\s*$/u;

/** A statement's `{#<owner>#v<n>}` at the end of its text. */
const STATEMENT_ATTRIBUTE_PATTERN = /\s*\{#prd(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)+#v[1-9][0-9]*\}\s*$/u;

/** "Key: " with nothing after it but whitespace; the IDs follow as inline code. */
const KEY_LINE_PATTERN = /^([^:]*): \s*$/u;

/** The text of a node and everything under it. */
export const textOf = (node: Nodes): string => {
  if (Predicate.hasProperty(node, "value")) {
    return node.value;
  } else if (Predicate.hasProperty(node, "children")) {
    return Array.join(Array.map(node.children, textOf), "");
  } else {
    return "";
  }
};

/** What a node shows on the page, so what a quote or a query can match: no markup, HTML or link destination. */
export const visibleOf = (node: Nodes): string =>
  Match.value(node).pipe(
    Match.withReturnType<string>(),
    Match.discriminators("type")({
      break: () => " ",
      delete: (parent) => visibleIn(parent.children),
      emphasis: (parent) => visibleIn(parent.children),
      image: (image) => Option.getOrElse(Option.fromNullishOr(image.alt), () => ""),
      inlineCode: (code) => code.value,
      link: (parent) => visibleIn(parent.children),
      strong: (parent) => visibleIn(parent.children),
      text: (text) => text.value,
    }),
    Match.orElse(() => ""),
  );

export const visibleIn = (nodes: ReadonlyArray<PhrasingContent>): string =>
  Array.join(Array.map(nodes, visibleOf), "");

export const firstGroup = (pattern: RegExp) => (text: string) =>
  Option.flatMap(String.match(pattern)(text), (match) => Array.get(match, 1));

/** A "Key: `id`, `id`" row: its key and IDs. */
export type KeyRow = Readonly<{ key: string; ids: ReadonlyArray<string> }>;

const keyOf = (text: string): Option.Option<string> =>
  Option.filter(firstGroup(KEY_LINE_PATTERN)(text), (key) => Array.contains(SECTION_KEYS, key));

/** An inline code ID, or a comma between IDs; anything else means the line is not a key row. */
const idsOf = Match.type<PhrasingContent>().pipe(
  Match.withReturnType<Option.Option<ReadonlyArray<string>>>(),
  Match.when({ type: "inlineCode" }, (part) => Option.some([part.value])),
  Match.when({ type: "text", value: (value: string) => String.trim(value) === "," }, () =>
    Option.some([]),
  ),
  Match.orElse(() => Option.none()),
);

/** Reads "- Key: `id`, `id`" as a key and its IDs. */
const keyRowOf = (item: ListItem): Option.Option<KeyRow> =>
  Array.matchLeft(item.children, {
    onEmpty: () => Option.none(),
    onNonEmpty: (paragraph, more) =>
      paragraph.type === "paragraph" && Array.isReadonlyArrayEmpty(more)
        ? Array.matchLeft(paragraph.children, {
            onEmpty: () => Option.none(),
            onNonEmpty: (head, rest) =>
              head.type === "text"
                ? Option.all({
                    ids: Option.map(Option.all(Array.map(rest, idsOf)), Array.flatten),
                    key: keyOf(head.value),
                  })
                : Option.none(),
          })
        : Option.none(),
  });

const keyRowsOf = (node: RootContent): Option.Option<ReadonlyArray<KeyRow>> =>
  node.type === "list" && node.ordered !== true
    ? Option.all(Array.map(node.children, keyRowOf))
    : Option.none();

/** The key rows a list renders as chips: a list right after a heading whose items are all key rows. */
export const keyRowsAfterHeading = (
  nodes: ReadonlyArray<RootContent>,
  index: number,
): Option.Option<ReadonlyArray<KeyRow>> =>
  Option.flatMap(
    Option.liftPredicate(index, () =>
      Option.exists(Array.get(nodes, index - 1), (previous) => previous.type === "heading"),
    ),
    () => Option.flatMap(Array.get(nodes, index), keyRowsOf),
  );

/** A list item's last text without its trailing `{#id}` or `{#}`. */
const stripItemAttribute = (child: PhrasingContent): PhrasingContent =>
  child.type === "text"
    ? Struct.evolve(child, { value: String.replace(ITEM_ATTRIBUTE_PATTERN, "") })
    : child;

/**
 * The attribute that ends a list item's own text, when it is an item ID or an empty `{#}`: the
 * ID, none for `{#}`. A done-when statement's `{#section#v1}` is not one and is left as written.
 */
export const itemAttributeOf = (node: ListItem): Option.Option<Option.Option<SectionId>> =>
  Option.flatMap(Array.last(ownParagraphsOf(node)), (own) =>
    Option.flatMap(Array.last(own.children), (last) =>
      last.type === "text"
        ? Option.flatMap(firstGroup(ITEM_ATTRIBUTE_PATTERN)(last.value), (id) =>
            String.isEmpty(id)
              ? Option.some(Option.none<SectionId>())
              : Option.map(Option.liftPredicate(id, isSectionId), Option.some),
          )
        : Option.none(),
    ),
  );

/**
 * A paragraph that is the line `Done when:` as written, as the line scanner matches it on the source line: one
 * text whose source is that text, so a formatted `**Done when:**` or an escaped `Done when\:` is
 * prose.
 */
const isDoneWhen = (paragraph: Paragraph): boolean =>
  Array.match(paragraph.children, {
    onEmpty: () => false,
    onNonEmpty: ([only, ...rest]) =>
      Array.isReadonlyArrayEmpty(rest) &&
      only.type === "text" &&
      DONE_WHEN_PATTERN.test(only.value) &&
      Option.exists(
        Option.fromNullishOr(only.position),
        ({ end, start }) =>
          Predicate.isNumber(end.offset) &&
          Predicate.isNumber(start.offset) &&
          end.offset - start.offset === String.length(only.value),
      ),
  });

/**
 * A list item's own paragraphs: the ones before its first block of another kind, such as a nested
 * list or a fence, or a `Done when:` paragraph. The first is always its own, since it starts on the
 * item's marker line, which the line scanner never reads as `Done when:`. It reads an item's attribute
 * from the end of this text (`itemBlocksOf`).
 */
export const ownParagraphsOf = (node: ListItem): ReadonlyArray<Paragraph> =>
  Array.filterMap(
    Array.takeWhile(
      node.children,
      (child, index) => child.type === "paragraph" && (index === 0 || !isDoneWhen(child)),
    ),
    (child) => (child.type === "paragraph" ? Result.succeed(child) : Result.failVoid),
  );

/** A list item with the trailing `{#...}` of its child `at` removed, whatever it holds. */
const withoutAttributeAt = (node: ListItem, at: number): ListItem =>
  Struct.evolve(node, {
    children: Array.map((child, index) =>
      index === at && child.type === "paragraph"
        ? Struct.evolve(child, {
            children: (parts) =>
              Array.match(parts, {
                onEmpty: () => parts,
                onNonEmpty: Array.modifyLastNonEmpty(stripItemAttribute),
              }),
          })
        : child,
    ),
  });

/** A list item with the trailing `{#...}` of the last of its own paragraphs removed, whatever it holds. */
const withoutAttribute = (node: ListItem): ListItem =>
  withoutAttributeAt(node, Array.length(ownParagraphsOf(node)) - 1);

/**
 * The child of a list item that ends in a statement's `{#owner#v<n>}`: the last paragraph before
 * the item's first block of another kind. A standalone `<!-- human -->` comment between its
 * paragraphs does not end the text, as the line scanner reads the item to its end.
 */
export const statementParagraphOf = (node: ListItem): Option.Option<number> => {
  const leading = Array.takeWhile(
    node.children,
    (child, index) =>
      child.type === "html" || (child.type === "paragraph" && (index === 0 || !isDoneWhen(child))),
  );
  return Option.filter(
    Array.findLastIndex(leading, (child) => child.type === "paragraph"),
    (index) =>
      Option.exists(
        Array.get(leading, index),
        (child) =>
          child.type === "paragraph" &&
          Option.exists(
            Array.last(child.children),
            (last) => last.type === "text" && STATEMENT_ATTRIBUTE_PATTERN.test(last.value),
          ),
      ),
  );
};

/** A list item whose text ends in a statement's `{#owner#v<n>}`, shown without it; any other is as it was. */
export const withoutStatementAttribute = (node: ListItem): ListItem =>
  Option.match(statementParagraphOf(node), {
    onNone: () => node,
    onSome: (at) => withoutAttributeAt(node, at),
  });

/**
 * A list item with its trailing `{#id}` or `{#}` removed from the last of its own paragraphs; an
 * item without one is as it was.
 */
export const strippedItem = (node: ListItem): ListItem =>
  Option.match(itemAttributeOf(node), {
    onNone: () => node,
    onSome: () => withoutAttribute(node),
  });

/**
 * A done-when statement as a reader sees it: without its `{#owner#v<n>}`, which the page does not
 * show, so a quote a reader selected or a query matches across it and never matches an ID the
 * reader cannot see.
 */
export const visibleStatement = (node: ListItem): ListItem =>
  strippedItem(withoutStatementAttribute(node));

/**
 * Whether the node at `index` is a list of done-when statements: the list right after a
 * `Done when:` paragraph, as the line scanner finds the statements. Its own
 * items are statements; an item anywhere else keeps a statement-shaped `{#...}` as text.
 */
export const isStatementList = (nodes: ReadonlyArray<RootContent>, index: number): boolean =>
  Option.exists(Array.get(nodes, index), (node) => node.type === "list") &&
  Option.exists(
    Array.get(nodes, index - 1),
    (previous) => previous.type === "paragraph" && isDoneWhen(previous),
  );
