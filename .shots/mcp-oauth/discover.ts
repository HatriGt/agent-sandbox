// Which hosted MCP servers our sign-in can reach: discovery + whether they allow self-registration.
import { discoverOAuth } from "../../src/mcp-oauth.ts";

for (const u of process.argv.slice(2)) {
  const plan = await discoverOAuth(u).catch((e: Error) => e.message);
  console.log(u, "=>", typeof plan === "string" ? plan : plan ? { dcr: !!plan.registrationEndpoint, scopes: plan.scopes.length, token: plan.tokenEndpoint } : "no oauth");
}
