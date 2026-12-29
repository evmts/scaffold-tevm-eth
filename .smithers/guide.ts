import type { Addon } from "./addons.ts"
import type { Profile } from "./project.ts"

// Render the guide from the selected profile so a standalone app never
// recommends missing factory commands or sample contracts.
export function guide(profile: Profile, addon: Addon) {
  const minimal = profile === "minimal"
  return [
    "# Developing this Scaffold TEVM project",
    "",
    "This project uses the " + profile + " profile. Start with the README and contracts/deploy.json.",
    ...(addon === "ballot" ? [
      "The town ballot opens at #app. Its UI is web/extension.ts and its Solidity is contracts/TownVote.sol. Test both account changes and rollback in test/ballot.ts."
    ] : []),
    minimal
      ? "The example is Counter. Its first complete journey is increase → Increased → count. Keep test/Counter.test.ts, web/client.test.ts and src/demo.ts aligned with your contract."
      : "PixelBoard and Guestbook power the example. Use Debug contracts for arbitrary deployments. Check test/flows.ts when changing the playground.",
    "",
    "## Development loop",
    "",
    "- Use Bun 1.4.1 or a later 1.x release. Run bun install --frozen-lockfile and bun run doctor. The checked-in Solidity output supports first use without a compiler.",
    "- Run bun run dev for the loopback studio. Use only local ZEVM accounts for development. A server restart replaces the chain.",
    "- For Solidity changes, use native solc 0.8.30. Run bun run compile and include src/generated.ts. Its ABI types come from the compiler.",
    "- Add deployments to contracts/deploy.json in dependency order. A changed plan starts a fresh chain.",
    "- To use live contracts, add their address and ABI to contracts/external.json and run bun run fork. See docs/fork.md. Keep FORK_URL in .env, never in a tracked file.",
    "- To deploy to a live network, run bun run deploy and let the person sign in their browser wallet. Never ask for a private key. Run bun run sourcify --publish only when asked, because it cannot be undone. See docs/deploy.md.",
    "- Use Effect 4 with @tevm/effect in src/ and Effect 3 with voltaire-effect in web/. Share types and JSON across the boundary. Use bigint wei for payments.",
    "- Use web/client.ts for typed calls, web/feed.ts for event history and src/client.ts for isolated native tests.",
    "",
    "## Check changes",
    "",
    "- Run bun run verify for builds, type checks and application tests. Run bun run test:browser with Chrome for UI changes.",
    "- Run bun run test:contracts for ABI changes and bun run test:dev for the compiler watcher. Both need solc 0.8.30.",
    "- Save reviewed local replay JSON directly under scenarios/. Each file runs on its own ZEVM during bun run test. Check inputs for private values first.",
    "- To publish a fresh project with GitHub checks, use bun run ci:connect --publish once and approve Smithers on GitHub if prompted. For an existing GitHub origin, use bun run ci:connect. Keep the public enrollment in .scaffold-tevm.json on the default branch.",
    "- Use bun run ci:status --wait to follow push checks for HEAD. Add --pr NUMBER for a pull request on origin.",
    "- Run bun run tools:install and bun run ci for the uncached Smithers graph. Register new inputs in .smithers/inputs.ts. See ci/README.md for GitHub checks.",
    "- Keep .scaffold-tevm.json as the baseline for an upgrade review from the source factory.",
    ...(profile === "full" ? [
      "- Use bun run tools:install for the Smithers workspace. Preview new contracts with bun run factory:contract Counter --dry-run.",
      "- Register new application inputs in .smithers/inputs.ts and stage the files. Regenerate metadata with bun run factory:docs after flow changes.",
      "- Use Node 26 for bun run factory:test and bun run ci in a Git checkout."
    ] : []),
    ""
  ].join("\n")
}
