import { SectionId } from "@prddd/contract";
import type { Anchor, AnchorState, RevisionBody } from "@prddd/contract/hosted";
import { Array, Match, MutableRef, Option, Record, Schema, String, pipe } from "effect";
import type { Nodes, RootContent } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

import {
  HEADING_ID_PATTERN,
  firstGroup,
  isStatementList,
  keyRowsAfterHeading,
  strippedItem,
  textOf,
  visibleIn,
  visibleStatement,
} from "./markdown-nodes.ts";
import { headingsOf, linesOf } from "./section-ids.ts";

// How a thread's anchor is matched against a document. The text is the visible text of a
// section's prose blocks, which the viewer's `passageOf` reads from its own parse of the same
// markdown; `apps/viewer/test/anchors-agree.test.ts` holds the two to one answer.

const WHITESPACE = /\s+/gu;

const isSectionId = Schema.is(SectionId);

/**
 * The visible texts of the prose blocks in a node: paragraphs and table cells, through lists and
 * quotes. Headings are titles; code, diagrams and HTML are not prose; key rows are chips.
 */
const blocksOf = (node: RootContent): ReadonlyArray<string> =>
  Match.value(node).pipe(
    Match.withReturnType<ReadonlyArray<string>>(),
    Match.discriminators("type")({
      blockquote: (parent) => blocksIn(parent.children),
      list: (parent) => blocksIn(parent.children),
      listItem: (parent) => blocksIn(strippedItem(parent).children),
      paragraph: (paragraph) => [visibleIn(paragraph.children)],
      table: (table) =>
        Array.flatMap(table.children, (row) =>
          Array.map(row.children, (cell) => visibleIn(cell.children)),
        ),
    }),
    Match.orElse(() => []),
  );

/** The blocks of the node at `index` among its siblings, which say whether it holds key rows or statements. */
const blocksAt = (nodes: ReadonlyArray<RootContent>, index: number): ReadonlyArray<string> =>
  Option.match(Array.get(nodes, index), {
    onNone: () => [],
    onSome: (node) =>
      Option.isSome(keyRowsAfterHeading(nodes, index))
        ? []
        : node.type === "list" && isStatementList(nodes, index)
          ? Array.flatMap(node.children, (item) => blocksIn(visibleStatement(item).children))
          : blocksOf(node),
  });

const blocksIn = (nodes: ReadonlyArray<RootContent>): ReadonlyArray<string> =>
  Array.flatMap(nodes, (_node, index) => blocksAt(nodes, index));

/** First level-one heading that shows any text, with prddd's optional section marker removed. */
export const firstDocumentTitle = (markdown: string) =>
  Array.findFirst(fromMarkdown(markdown).children, (node) =>
    node.type === "heading" && node.depth === 1
      ? Option.liftPredicate(
          String.trim(String.replace(HEADING_ID_PATTERN, "")(visibleIn(node.children))),
          String.isNonEmpty,
        )
      : Option.none(),
  ).pipe(Option.map(String.slice(0, 200)));

/** A section a heading starts: its `{#id}` when that is a section ID. */
const sectionOf = (heading: Nodes): Option.Option<SectionId> =>
  Option.filter(firstGroup(HEADING_ID_PATTERN)(textOf(heading)), isSectionId);

interface Owned {
  /** None for prose before the document's first section. */
  readonly owner: Option.Option<SectionId>;
  readonly text: string;
}

/** A document's prose, by section and as a whole, each joined as a quote is matched against it. */
interface Parsed {
  readonly bySection: Record.ReadonlyRecord<string, string>;
  readonly whole: string;
}

/** The blocks' visible texts joined with one space, every whitespace run one space. */
const joinedOf = (texts: ReadonlyArray<string>): string =>
  pipe(Array.join(texts, " "), String.replace(WHITESPACE, " "), String.trim);

/**
 * Walks the top level in order: a heading with a section ID owns every block up to the next
 * heading of any level, and a heading without one owns nothing. A section exists when the line
 * scanner that assigns section IDs finds a heading with its ID, so a Setext heading starts none.
 */
const parseOf = (markdown: string): Parsed => {
  const tree = fromMarkdown(markdown, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  });
  const [, owned] = Array.mapAccum(
    tree.children,
    Option.none<SectionId>(),
    (owner, node, index): readonly [Option.Option<SectionId>, ReadonlyArray<Owned>] =>
      node.type === "heading"
        ? [sectionOf(node), []]
        : [owner, Array.map(blocksAt(tree.children, index), (text): Owned => ({ owner, text }))],
  );
  const blocks = Array.flatten(owned);
  const owners = Array.groupBy(
    Array.getSomes(
      Array.map(blocks, ({ owner, text }) => Option.map(owner, (id) => ({ id, text }))),
    ),
    ({ id }) => id,
  );
  return {
    bySection: Record.fromIterableWith(
      Array.filter(
        Array.getSomes(
          Array.map(
            headingsOf(linesOf(markdown)),
            Option.flatMap((heading) => heading.id),
          ),
        ),
        isSectionId,
      ),
      (id) => [
        id,
        joinedOf(
          Array.map(
            Option.getOrElse(Record.get(owners, id), () => []),
            ({ text }) => text,
          ),
        ),
      ],
    ),
    whole: joinedOf(Array.map(blocks, ({ text }) => text)),
  };
};

interface Kept {
  readonly markdown: string;
  readonly parsed: Parsed;
}

const kept = MutableRef.make<Option.Option<Kept>>(Option.none());

/**
 * A document's prose, parsed once while its text is the same: every thread of a document is
 * matched against the same current markdown, so only a change to it parses again.
 */
const parsedOf = (markdown: string): Parsed =>
  Option.match(
    Option.filter(MutableRef.get(kept), (last) => last.markdown === markdown),
    {
      onNone: () => {
        const parsed = parseOf(markdown);
        MutableRef.set(kept, Option.some({ markdown, parsed }));
        return parsed;
      },
      onSome: (last) => last.parsed,
    },
  );

/**
 * The visible text of a section's prose in `markdown`, as a quote is matched against it: its
 * blocks joined with one space, whitespace collapsed. None when no heading line carries
 * the section's ID. A `null` section is the whole document: all its prose in order, with what comes
 * before its first section. A nested section's text is its own, as a heading of any level ends the
 * one above.
 */
export const proseOf = (markdown: string, section: Anchor["section"]): Option.Option<string> => {
  const { bySection, whole } = parsedOf(markdown);
  return Option.match(Option.fromNullOr(section), {
    onNone: () => Option.some(whole),
    onSome: (id) => Record.get(bySection, id),
  });
};

const ATTACHED: AnchorState = { state: "attached" };

/** An anchor that no longer holds. `original` is for the server to fill, for a reader who may. */
const changed = (reason: "passage-changed" | "section-missing"): AnchorState => ({
  original: null,
  reason,
  state: "changed",
});

/**
 * Whether a thread's anchor is still attached to the document's current revision of the anchor's
 * kind. An anchor on `current` is attached, and so is a whole-document anchor with no quote. Otherwise
 * its section must still exist in the current markdown, and its quote, when it has one, must still
 * be found in that section's text (see `proseOf`): both holding is attached, and a section that is
 * gone or a quote that is not found is changed, `section-missing` or `passage-changed`. A
 * `changed` answer carries `original: null`; the server fills it for a reader allowed
 * `document.history`. Pure and total: markdown that does not hold the section is an answer, not an
 * error.
 */
export const anchorStateOf = (
  current: Pick<RevisionBody, "id" | "markdown">,
  anchor: Anchor,
): AnchorState =>
  anchor.revision === current.id || (anchor.section === null && anchor.quote === null)
    ? ATTACHED
    : Option.match(proseOf(current.markdown, anchor.section), {
        onNone: () => changed("section-missing"),
        onSome: (prose) =>
          Option.match(Option.fromNullOr(anchor.quote), {
            onNone: () => ATTACHED,
            onSome: (quote) =>
              String.includes(quote)(prose) ? ATTACHED : changed("passage-changed"),
          }),
      });
