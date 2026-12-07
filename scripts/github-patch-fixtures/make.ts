// Writes the fixtures of apps/hosted/test/github-client.test.ts that stand for real commits.
//
//   node scripts/github-patch-fixtures/make.ts
//
// It builds a temporary repository with fixed names and dates, so the commit IDs are the same on every run, and
// writes for three commits (a root commit, an edit with a rename, a clean merge) into
// apps/hosted/test/fixtures/github/patch/:
//
//   <name>.json  the commit as GitHub's commits API gives it: parents, author, message and the changed files
//   <name>.diff  the unified diff GitHub gives for the diff media type, which is `git show --format= --patch`
//   <name>.show  the exact `git show --patch` output the test expects, which is what `prd serve` returns
//
// Run it again after a change to the commits below, then `pnpm exec oxfmt apps/hosted/test/fixtures` (the JSON is
// written on one line), and commit what it writes. The commit IDs do not change between runs.

import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Array, Effect, FileSystem, Layer, Logger, Path, Schema, Stream, String } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const AUTHOR = { name: "Ada Lovelace", email: "ada@example.test" };

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const out = path.resolve(import.meta.dirname, "../../apps/hosted/test/fixtures/github/patch");
  const repo = yield* fs.makeTempDirectoryScoped({ prefix: "prddd-patch-fixtures-" });

  // The dates are in UTC: GitHub's API gives UTC, and a patch from it is written with +0000.
  const git = (when: string, args: ReadonlyArray<string>) =>
    Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* spawner.spawn(
          ChildProcess.make("git", Array.appendAll(["-c", "core.abbrev=7"], args), {
            cwd: repo,
            extendEnv: true,
            env: {
              TZ: "UTC",
              GIT_CONFIG_GLOBAL: "/dev/null",
              GIT_CONFIG_SYSTEM: "/dev/null",
              GIT_AUTHOR_NAME: AUTHOR.name,
              GIT_AUTHOR_EMAIL: AUTHOR.email,
              GIT_AUTHOR_DATE: when,
              GIT_COMMITTER_NAME: AUTHOR.name,
              GIT_COMMITTER_EMAIL: AUTHOR.email,
              GIT_COMMITTER_DATE: when,
            },
          }),
        );
        const [stdout, stderr, exitCode] = yield* Effect.all(
          [
            Stream.mkString(Stream.decodeText(handle.stdout)),
            Stream.mkString(Stream.decodeText(handle.stderr)),
            handle.exitCode,
          ],
          { concurrency: "unbounded" },
        );
        return exitCode === 0
          ? stdout
          : yield* Effect.die(
              `git ${Array.join(args, " ")} failed: ${String.trim(`${stderr}\n${stdout}`)}`,
            );
      }),
    );
  const write = (name: string, text: string) => fs.writeFileString(path.join(repo, name), text);

  yield* git("2026-12-01T09:30:00+0000", ["init", "--initial-branch=main"]);
  yield* fs.makeDirectory(path.join(repo, "docs"));
  yield* write("notes.txt", "one\ntwo\nthree\nfour\nfive\nsix\n");
  yield* write("greet.txt", "hello\n");
  yield* git("2026-12-01T09:30:00+0000", ["add", "."]);
  yield* git("2026-12-01T09:30:00+0000", ["commit", "-m", "Add notes and a greeting"]);

  yield* git("2026-12-02T14:05:09+0000", ["checkout", "-b", "side"]);
  yield* write("side.txt", "from the side\n");
  yield* git("2026-12-02T14:05:09+0000", ["add", "."]);
  yield* git("2026-12-02T14:05:09+0000", ["commit", "-m", "Add a side file"]);

  yield* git("2026-12-03T08:00:01+0000", ["checkout", "main"]);
  yield* git("2026-12-03T08:00:01+0000", ["mv", "notes.txt", "docs/notes.txt"]);
  yield* write("docs/notes.txt", "one\ntwo\nthree\nfour\nfive\nsix\nseven\n");
  yield* write("greet.txt", "hello\nworld\n");
  yield* git("2026-12-03T08:00:01+0000", ["add", "."]);
  yield* git("2026-12-03T08:00:01+0000", [
    "commit",
    "-m",
    "Move the notes and greet the world\n\nThe second paragraph says why.\n\n    an indented line\nA trailer: with a colon",
  ]);
  yield* git("2026-12-04T17:45:30+0000", ["merge", "--no-ff", "-m", "Merge branch 'side'", "side"]);

  yield* fs.makeDirectory(out, { recursive: true });
  // The side commit is in the history but is not a fixture: the merge's parents name it.
  yield* Effect.forEach(
    [
      ["root", "main^^"],
      ["edit", "main^"],
      ["merge", "main"],
    ] as const,
    ([name, revision]) =>
      Effect.gen(function* () {
        const revParsed = yield* git("2026-12-04T17:45:30+0000", ["rev-parse", revision]);
        const sha = String.trimEnd(revParsed);
        const when = "2026-12-04T17:45:30+0000";
        const field = (format: string) =>
          git(when, ["log", "-1", `--format=${format}`, sha]).pipe(Effect.map(String.trimEnd));
        const parents = yield* field("%P").pipe(
          Effect.map((text) => Array.filter(String.split(text, " "), String.isNonEmpty)),
        );
        const message = yield* git(when, ["log", "-1", "--format=%B", sha]).pipe(
          Effect.map(String.trimEnd),
        );
        const date = yield* field("%aI").pipe(
          Effect.map((iso) => String.replace("+00:00", "Z")(iso)),
        );
        // GitHub lists a merge's files and diff against its first parent, which is not what `git show` writes for a merge.
        const listed = yield* git(when, [
          "show",
          "--first-parent",
          "-m",
          "--format=",
          "--name-only",
          sha,
        ]).pipe(Effect.map((text) => Array.filter(String.split(text, "\n"), String.isNonEmpty)));
        const diff = yield* git(when, [
          "show",
          "--first-parent",
          "-m",
          "--format=",
          "--patch",
          "--no-color",
          sha,
        ]);
        const show = yield* git(when, ["show", "--patch", "--no-color", sha]);
        const commit = {
          sha,
          commit: { author: { ...AUTHOR, date }, message },
          parents: Array.map(parents, (parent) => ({ sha: parent })),
          files: Array.map(listed, (filename) => ({ filename })),
        };
        const json = yield* encodeJson(commit);
        yield* fs.writeFileString(path.join(out, `${name}.json`), `${json}\n`);
        yield* fs.writeFileString(path.join(out, `${name}.diff`), diff);
        yield* fs.writeFileString(path.join(out, `${name}.show`), show);
        yield* Effect.logInfo(`wrote ${name} for ${sha}`);
      }),
    { discard: true },
  );
});

// Logs go to stderr so stdout stays free for results.
const logger = Logger.layer([Logger.withConsoleError(Logger.formatLogFmt)]);

program.pipe(
  Effect.scoped,
  Effect.provide(Layer.mergeAll(logger, NodeServices.layer)),
  NodeRuntime.runMain,
);
