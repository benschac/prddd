import { Array, DateTime, Option, Schema, String } from "effect";

/** The parts of GitHub's commit JSON that a patch is written from. */
export const GitHubCommit = Schema.Struct({
  sha: Schema.String,
  commit: Schema.Struct({
    author: Schema.Struct({ name: Schema.String, email: Schema.String, date: Schema.String }),
    message: Schema.String,
  }),
  parents: Schema.Array(Schema.Struct({ sha: Schema.String })),
  files: Schema.Array(Schema.Struct({ filename: Schema.String })),
});
export type GitHubCommit = typeof GitHubCommit.Type;

/** What `git show` writes after `Merge:` for a parent: the first seven characters, as in a small repository. */
const ABBREV = 7;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const twoDigits = (n: number) => String.padStart(2, "0")(`${n}`);

/**
 * Git's default date format, `Thu Dec 3 08:00:01 2026 +0000`. GitHub gives the author's date in UTC and
 * not the offset it was written in, so the offset is always `+0000`.
 */
export const gitDateOf = (iso: string) =>
  Option.match(DateTime.make(iso), {
    onNone: () => iso,
    onSome: (date) => {
      const parts = DateTime.toPartsUtc(date);
      const day = Option.getOrElse(Array.get(DAYS, parts.weekDay), () => "");
      const month = Option.getOrElse(Array.get(MONTHS, parts.month - 1), () => "");
      const time = `${twoDigits(parts.hour)}:${twoDigits(parts.minute)}:${twoDigits(parts.second)}`;
      return `${day} ${month} ${parts.day} ${time} ${parts.year} +0000`;
    },
  });

/**
 * The text of `git show --patch <sha>` from GitHub's commit JSON and its unified diff: the header, the message
 * indented by four spaces, and the diff. Git puts an empty line between the message and the diff, and after the
 * message of a merge. A commit with no diff has no empty line.
 */
export const showPatchOf = (commit: GitHubCommit, diff: string) => {
  const merge = Array.isReadonlyArrayNonEmpty(Array.drop(commit.parents, 1));
  const header = Array.getSomes([
    Option.some(`commit ${commit.sha}`),
    Option.liftPredicate(
      `Merge: ${Array.join(
        Array.map(commit.parents, (parent) => String.slice(0, ABBREV)(parent.sha)),
        " ",
      )}`,
      () => merge,
    ),
    Option.some(`Author: ${commit.commit.author.name} <${commit.commit.author.email}>`),
    Option.some(`Date:   ${gitDateOf(commit.commit.author.date)}`),
    Option.some(""),
  ]);
  const message = Array.map(String.split(commit.commit.message, "\n"), (line) => `    ${line}`);
  // GitHub gives a merge's changes against its first parent, which `git show` does not show for a merge that
  // merged cleanly: it shows only what the merge changed against every parent, and GitHub has no such diff.
  const shown = merge ? "" : diff;
  const separator = merge || String.isNonEmpty(shown) ? "\n" : "";
  return `${Array.join(Array.appendAll(header, message), "\n")}\n${separator}${shown}`;
};

/** How many files a unified diff names. */
export const filesInDiff = (diff: string) =>
  Array.length(Array.filter(String.split(diff, "\n"), String.startsWith("diff --git ")));
