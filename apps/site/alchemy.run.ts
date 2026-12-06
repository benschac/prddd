import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";

export default Alchemy.Stack(
  "PrdddSite",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage;
    // The gateway the planner's API calls go through, for logs and spend (see spec.models).
    // Cloudflare requires authentication on a new gateway, so callers send its token. Its ID is
    // named rather than generated, so `.prddd/config.json` can name the gateway before it exists.
    // The ID is a plain string: the provider puts it in the API path as given, and Alchemy does not
    // run an Effect passed as a prop.
    // Provider keys (TypeSafe, OpenAI, Anthropic) live in the account's Secrets Store; an update without
    // `storeId` would detach the store and with it every key the gateway holds.
    const gateway = yield* Cloudflare.AI.Gateway("Planner", {
      id: `prddd-planner-${stage}`,
      authentication: true,
      collectLogs: true,
      storeId: "45d250ec176c4e50a6c03303d52f9987",
    });
    return { gatewayId: gateway.gatewayId, accountId: gateway.accountId };
  }),
);
