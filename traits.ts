/**
 * Traits (https://traits.sh): the models its MCP server uses, `traits mcp` in .mcp.json and
 * .codex/config.toml. Traits are kept in .agents/traits/, its index in the Git-ignored
 * .agents/traits/traits.sqlite.
 *
 * - Decisions (`check_traits`): prddd's judge, TypeSafe's Jev as `judge` in .prddd/config.json
 *   sets it, through Cloudflare AI Gateway with `judge.gatewayTokenEnv`.
 * - Language (deriving and reconciling traits): the local Claude Code CLI, as the planner's `cli`
 *   source runs it, on the person's own sign-in. It reads no key.
 */
import { ConfigJson, defaultConfig } from "@prddd/contract";
import { Effect, FileSystem, Layer, Path, Schema } from "effect";
import type { TraitsConfig } from "traits";

import { layer as cliLanguageModel } from "./packages/cli/src/cli-model.ts";
import { decisionModel } from "./packages/cli/src/models.ts";

/** `.prddd/config.json` beside this file, or the defaults when there is none. */
const prdddConfig = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(import.meta.dirname, ".prddd", "config.json");
  return (yield* fs.exists(file))
    ? yield* fs.readFileString(file).pipe(Effect.flatMap(Schema.decodeUnknownEffect(ConfigJson)))
    : defaultConfig;
});

export default {
  layerDecisionModel: Layer.unwrap(Effect.map(prdddConfig, decisionModel)),
  layerLanguageModel: cliLanguageModel({ cli: "claude", model: "sonnet" }),
} satisfies TraitsConfig;
