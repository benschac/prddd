import { it } from "@effect/vitest";
import { Effect } from "effect";
import { expect } from "vitest";

import { publicArticle } from "../src/public-article.ts";

it.effect(
  "a public PRD with a plan is marked so its article keeps the planned reader's column",
  () =>
    Effect.gen(function* () {
      const planned = yield* publicArticle("# Roadmap\n\nMilestone Kestrel.", [], [], true);
      const alone = yield* publicArticle("# Roadmap\n\nMilestone Kestrel.", []);
      expect(planned).toMatch(/<article[^>]*data-planned/);
      expect(alone).toMatch(/<article[^>]*class="public-prd prose"/);
      expect(alone).not.toContain("data-planned");
    }),
);
