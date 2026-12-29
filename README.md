# Scaffold TEVM

Build and test an Ethereum app with one command and no Foundry, Hardhat, viem or Wagmi. Scaffold TEVM uses Effect TS from the contract scripts to the browser, and runs your contracts on Tevm's native ZEVM. One Bun process serves the app and owns the chain.

![PixelBoard and the transaction explorer](docs/playground.png)

## New project

The npm initializer uses `bun create scaffold-tevm-eth`. While the first release is being registered, use the public factory directly with [Bun](https://bun.com) 1.4.1 or a later 1.x release.

```sh
git clone --depth 1 https://github.com/evmts/scaffold-tevm-eth.git
cd scaffold-tevm-eth
bun run bootstrap ../my-app
cd ../my-app
bun run dev
```

Add `--github` to the bootstrap command to create a private repository with [Smithers CI on Cloudflare](ci/README.md). No GitHub account is needed for a local app.

## First run

Inside a generated project or a source checkout, you can start the studio without an RPC key, a wallet or a Solidity compiler.

```sh
bun install --frozen-lockfile
bun run dev
```

Open [127.0.0.1:5173](http://127.0.0.1:5173). Expect a ghost on a 28 × 16 board and block #2.

1. Click **Snapshot**. Leave the default cell and violet swatch selected.
2. Click **Simulate**. Compare the two boards, then look at **Changes**, **Events** and **Trace**. Close the dialog. The edit count is still zero.
3. Click **Paint pixel**. Expect **1 edit**, block #3 and a **Painted** row. Open the row for the decoded input, gas and receipt.
4. Choose **Restore snapshot** and confirm. The cell, edit count and block height return to their original values.

## Start your own app

From this checkout, generate and verify a new project:

```sh
bun run bootstrap ../my-app --profile minimal
cd ../my-app
bun run dev
```

| Profile | Contracts | Best fit |
| --- | --- | --- |
| `full` (default) | PixelBoard and Guestbook | Generate more apps and contracts from it |
| `app` | PixelBoard and Guestbook | Explore a working demo |
| `minimal` | Counter | Start your own contract |
| `minimal` with `--addon ballot` | Counter and TownVote | Start from a working voting screen |

To create a private GitHub repository and enable CI in one step, sign in with `gh auth login` and include `--github` when generating the project.

```sh
bun run bootstrap ../my-app --profile minimal --github
```

Already generated the project locally? Run `bun run ci:connect --publish` inside it. If prompted, approve the Smithers GitHub App for that repository. Setup confirms all three checks on the first commit. Run `bun run ci:status --wait` to follow them. Every push and PR runs in Cloudflare Sandboxes without a Cloudflare account or project secrets. [Smithers CI on Cloudflare](ci/README.md) covers organizations and approvals.

Add `--dry-run` to preview every file. [Generate your own project](docs/factory.md) covers offline use, upgrades and contract generation.

## What you can do

| Task | Guide |
| --- | --- |
| Write Solidity, order deployments and review a contract change | [Develop contracts](docs/contracts.md) |
| Run against mainnet state and call WETH or any other live contract | [Fork a live network](docs/fork.md) |
| Search, call methods, filter events, and inspect storage and bytecode | [Use the studio](docs/studio.md) |
| Write a script, an app screen or a live event feed with inferred types | [Call contracts from Effect](docs/clients.md) |
| Turn a session in the browser into a regression test | [Save an interaction as a test](docs/replay.md) |
| Deploy with a browser wallet and publish the source | [Deploy to a live network](docs/deploy.md) |
| Publish a static site where people use their own wallets | [Export a standalone console](docs/console.md) |
| Trace a local request or diagnose an RPC error behind HTTP 200 | [Request logging and spans](docs/local-chain.md#debug-one-local-request) |
| Mine, move time, impersonate accounts or use JSON-RPC | [Local chain and JSON-RPC](docs/local-chain.md) |
| Get checks on every push and pull request without GitHub Actions | [Smithers CI on Cloudflare](ci/README.md) |

## Coming from Scaffold-ETH 2

| Scaffold-ETH 2 | Here |
| --- | --- |
| `yarn chain`, `yarn deploy` and `yarn start` | `bun run dev` |
| `yarn fork` | `bun run fork` |
| `externalContracts.ts` | [contracts/external.json](contracts/external.json) |
| Deployment scripts | [contracts/deploy.json](contracts/deploy.json), checked on a separate chain before it replaces yours |
| `useScaffoldReadContract` and `useScaffoldWriteContract` | `contract(session, "Name", from)` from [web/client.ts](web/client.ts) |
| `useScaffoldEventHistory` and `useScaffoldWatchContractEvent` | `events(session, "Name", "Event")` from [web/feed.ts](web/feed.ts) |
| `yarn deploy --network` with a generated key | `bun run deploy` runs [the same plan](docs/deploy.md) with a browser wallet. No key is stored on disk. |
| `yarn verify` | `bun run sourcify --publish` |
| React components and hooks | Not included. The studio is plain TypeScript and DOM. |

## Commands

| Command | Result |
| --- | --- |
| `bun run dev` | Compile changed sources, deploy, serve and watch |
| `bun run fork` | Do the same on top of a live network |
| `bun run doctor` | Check Bun, the install, the native ZEVM and the compiler. Add `--json` or `--compiler`. |
| `bun run demo` | Run [a native Effect script](src/demo.ts) on its own chain |
| `bun run compile` | Regenerate [the typed artifacts](src/generated.ts) with native solc 0.8.30 |
| `bun run verify` | Build, typecheck and run the test suites |
| `bun run test:browser` | Drive the app and the standalone console in Chrome |
| `bun run report --working-tree` | List ABI, storage and deployment changes since the last commit |
| `bun run deploy` | Deploy to a live network with a browser wallet |
| `bun run sourcify` | Preview or publish the source of those deployments |
| `bun run export` | Build the standalone console in `site/` |
| `bun run ci:connect` | Connect a generated project's GitHub repository to Smithers CI |
| `bun run ci:status` | Inspect push checks for HEAD or use `--pr 42` to follow a pull request |

[What the factory checks](docs/quality.md) describes the compiler, watcher and performance suites.

## How it fits together

- **Server:** Effect 4, [@tevm/effect](https://github.com/evmts/tevm-effect), native [@evmts/zevm](https://github.com/evmts/zevm) and Tevm's Voltaire ABI layer. It serializes every change and simulates writes before sending them.
- **Browser:** Effect 3 and [voltaire-effect](https://github.com/evmts/voltaire), with plain DOM and canvas code. The two published Effect adapters need different major versions, so Bun isolates the workspaces and only JSON and types cross between them.
- **Tooling:** Bun serves, bundles and tests. The direct runtime dependencies all come from Tevm and Effect.

## Troubleshooting

Run `bun run doctor` first. It names the failed check and the command that fixes it.

| Problem | Fix |
| --- | --- |
| Port 5173 is in use | `PORT=5180 bun run dev` |
| The install fails on a volume without clonefile support | `bun install --frozen-lockfile --backend=hardlink` |
| ZEVM reports a missing native binding | Reinstall on the target architecture with optional packages enabled |
| A Solidity edit reports a missing compiler | Install [native solc 0.8.30](https://github.com/ethereum/solidity/releases/tag/v0.8.30) and put it on `PATH` |
| The chain is empty after a restart | Expected. State and snapshots live in memory. |

See the [changelog](CHANGELOG.md). Inspired by [Scaffold-ETH 2](https://github.com/scaffold-eth/scaffold-eth-2).
