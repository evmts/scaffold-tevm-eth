# Changelog

## Unreleased

- Add a standalone Bun initializer with every starter profile, GitHub setup, a dry run, and read-only upgrade review. Smithers verifies the packed archive in a fresh consumer directory on Cloudflare.

- Set `SCAFFOLD_HTTP_LOG=1` for local request summaries, server spans and response IDs. Mixed JSON-RPC batches report failed replies even when HTTP succeeds.

- Publish to the GitHub destination you confirmed before generation. Setup verifies the first three Smithers checks on the pushed commit. Use `bun run ci:status --wait` or `bun run ci:status --pr 42 --wait` to follow a single revision. All profiles include read-only JSON output with `--json`.

- Deploy the plan in `contracts/deploy.json` to a live network with `bun run deploy`. Your browser wallet signs each step. Confirmed addresses and their code hashes go into `web/targets.json`. A reload before confirmation never deploys twice.

- Publish the source of your deployments with `bun run sourcify --publish`. Without the flag it only lists the files.

- Check the GitHub login, Git identity and repository name before `bootstrap --github` generates anything.

- Tell you how to finish publishing when verification fails during `bootstrap --github`. A slow first start no longer fails the tests at five seconds.

- Fork a live network with `bun run fork`. Contracts in `contracts/external.json` get the same forms, events, simulation and inferred types as local Solidity. A replayed session starts from its original block. Contracts see the upstream chain ID.

- Script a fork with `createProject(fork)`. A contract whose constructor needs a missing external contract is left out with it, so the rest of the project still runs on an empty chain.

- Edit `contracts/external.json` or `contracts/deploy.json` without a Solidity compiler. Only changed Solidity needs `solc`.

- Start with any Bun release from 1.4.1 up to 2.0. Previously `bootstrap` and `doctor` rejected every version except 1.4.1.

- Explain an occupied port or an unreachable endpoint in one line instead of a stack trace.

- Split the README into task guides and check their links in every generated profile. `bun run test:contracts` type-checks every example in them.

- Publish any starter to your GitHub account with `--github` or to an organization with `--github owner/name`. The setup client opens Smithers installation when needed and waits for GitHub to verify access. Existing repositories can run `bun run ci:connect`. Existing enrolled projects keep their webhooks.

- Moved verification, starter rehearsals and the frontend budget to isolated Cloudflare Sandboxes. A signed webhook reports results to GitHub on pushes and pull requests. Generated projects now include portable checks without enabling GitHub Actions.

- Compare the running contracts with either of the latest two Git revisions from the ABI tab. Inspect signature, layout and deployment changes and download a JSON report.

- Compare a simulated storage change with the live word before and after a write. A snapshot restore clears the comparison.

- Check the Keccak-256 hash of deployed bytecode with a read-only RPC call. Set an expected hash per chain and address to stop reads and reviews when the code differs.

- Inspect the JSON format for arrays and structs in Debug contracts and the static console. Invalid values identify the nested field and put focus on its input.

- Save a local session as a regression test from **Test replay** in Debug contracts. Reproduce calls, ordered events, rejections and snapshot restores on a fresh ZEVM. Replay saved JSON in Bun and Smithers CI.

- Pause hidden browser subscriptions and reuse immutable ABIs on refresh. Measure state and filtered events with `bun run bench` on a disposable ZEVM chain.

- Compare current contracts to the last commit with `bun run report --working-tree`. Review fields behind unchanged selectors, event indexing, packed storage, deployment inputs and order. Use `--json` for the complete diff.

- Create an interactive voting app with `bun run bootstrap ../town --addon ballot`. The generator adds a Solidity contract, a typed Effect screen, a native test and a Chrome journey. Its optional application screen shares the studio's accounts, receipts and snapshots.

- Bootstrap and verify a project from a clean checkout with Bun 1.4.1. Preview all generated paths and their digest without installing dependencies. Include a profile-specific development guide in each project.

- Filter events by indexed Solidity arguments, download a consistent JSON history, or follow live events from your app with an interruptible Effect Stream. A restore clears the discarded branch even if a new block has replaced it at the same height.

- Generate a runnable Effect read or simulation from any local Debug method. The browser client now shares the native client's typed inputs. Replace string arguments for integers with numbers or bigints and pass payments as `{ value: wei }` with bigint wei. `methodCall` still accepts raw form strings.

- Inspect runtime code, search Voltaire opcodes and read arbitrary storage words in Explorer. Follow address mappings and dynamic arrays, compare values across blocks and invalidate results on restore.

- Export a standalone contract console for Cloudflare static hosting. Read public contracts without an account, select an injected wallet, review a transaction, deploy and save targets. Verify the console with simulated providers in Chrome and a Smithers build target.

- Add `bun run create ../my-app --profile minimal` with a single Counter, a typed script, browser and native checks and a dedicated first-run guide.

- Configure ordered deployments, constructor references, sender and wei in `contracts/deploy.json`. Test changes on an isolated ZEVM before replacing live artifacts. Support Debug as the home page and empty local chains.

- Clear invalidated reads, receipts, previews and transfer quotes on snapshot restore while retaining drafts and focus.

- Show a confirmed transaction immediately and retry only the state read if the follow-up refresh fails.

- Decode custom errors propagated across contracts. Check nested simulations against real receipts and exercise generated ABI types in a disposable project. Recompile changed Solidity before running tests.

- Search by deployed contract name, block hash or number. Show the full checksummed address and keep invalid input editable. Batch read-only JSON-RPC requests against one chain state.

- Check the native runtime and isolated workspace installations with `bun run doctor`. Added a Smithers CI target and a GitHub summary of contract signatures, creation bytecode and initial asset sizes.

- Add a typed native Effect client and a runnable one-wei script. New Smithers contract tests use ABI-derived methods and values.

- Filter the explorer across all pages by action and address. Filter contract logs by event name, follow an address from its details and share filtered URLs. Display exact UTC timestamps.

- Search for contracts, methods, selectors, addresses, blocks and transactions from any page. Added keyboard navigation, selector URLs and per-route scroll restoration.

- Switch text and background colors together so controls keep their contrast through theme changes.

- Navigate colors from one tab stop, announce selected cells and preserve the active controls while mining. Expanded the mobile toolbar and added Chrome accessibility checks.

- Close cached explorer details when another client restores a snapshot. Ordinary mining keeps the inspection open.

- Preview ZEVM balance and storage changes, decoded events, gas, fees and the rendered board before sending. Keep a newly opened explorer link intact when the previous dialog closes late.

- Preview and add Solidity contracts with native tests from the Smithers factory. Exercise history, receipts and HTTP behavior relative to the actual deployment height.

- Pin GitHub Actions to release commits and check both generated workflows for read-only permissions, compiler integrity and Bun version alignment.

- Load browser codecs on demand and serve compressed assets. Check the actual first-load script count and size in Chrome.

- Surface compiler errors without discarding the last successful build. Keep drafts visible on disconnect and session change. Added a real development server recovery test.

- Show exact balances for local aliases and accounts. Added transfer review, fee caps, ETH and wei conversion, a Max button and storage recovery.

- Added the standalone app profile and a read-only Smithers review workflow that compares starter upgrades with local edits.

- Indexed receipts once per block. Page through blocks, transactions and emitted logs independently, with snapshot-aware cursors.

- Added linked transaction, address and block views with exact fees, decoded parameters, paged events, raw JSON and copyable links.

- Added compiler selectors, NatSpec hints, exact overload selection, contract URLs, block-specific read results and inline errors. Preserve drafts and text selections on live updates.

- Reject stale browser commands after reload. Exercise the HTTP handler with a closed Smithers sandbox and repeat the suite over loopback.

- Draw multi-color strokes, sample and erase pixels, undo and redo drafts, and simulate or submit the whole board in one transaction.
- Added real Chrome checks for mouse and keyboard editing, rejected simulations, snapshot restore, theme switching and layout at five widths.

- Added a Smithers creation flow with deterministic receipts and overwrite protection. Smithers CI runs the checked-in Bun graph beside the direct checks.
- Browser bundle failures now show individual bundler diagnostics.

## Initial starter

- Added an Effect-managed local ZEVM chain, Solidity watcher, generated ABI forms and a read-only RPC endpoint.
- Added PixelBoard and Guestbook, transaction simulation and traces, decoded events, local wallet controls, snapshots, and the block explorer.
- Added native integration tests, browser helper tests and a reproducible Solidity build check.
