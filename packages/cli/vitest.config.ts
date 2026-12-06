import { configDefaults, defineConfig } from "vitest/config";

import { sharedTest } from "../../vitest.shared.ts";

// trace-stream.test.ts mocks node:fs/promises so that a write commits while a snapshot copies the
// database. Without isolation, a file that ran earlier in the same worker may already have loaded
// notes-snapshot.ts with the real copyFile; the mock then never runs and the test fails, as it did on
// CI whenever watch/terminal.test.ts ran first. That file gets a module graph of its own, and every
// other file still shares one.
const isolated = ["test/trace-stream.test.ts"];

export default defineConfig({
  test: {
    ...sharedTest,
    projects: [
      { test: { name: "cli", exclude: [...configDefaults.exclude, ...isolated] } },
      { test: { name: "cli-isolated", include: isolated, isolate: true } },
    ],
  },
});
