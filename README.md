# Scaffold TEVM

Build and inspect a local Ethereum app with Effect TS, Tevm, ZEVM and Voltaire. One Bun process serves the browser and owns the node. Start by changing a pixel, inspect its Solidity event, then roll back the whole transaction.

![PixelBoard and the transaction explorer](docs/playground.png)

## First run

Use Bun 1.4.1, a modern browser, and a machine with a supported native ZEVM package. The examples run in an isolated Linux x64 Cloudflare Sandbox with a native ZEVM binding. CI also runs on x64 Linux. Installation needs registry access and a checkout of this repo. The examples need no RPC key, wallet extension, compiler install or account balance on a public network.

```sh
bun install --frozen-lockfile
bun run doctor
bun run dev
```

Open [127.0.0.1:5173](http://127.0.0.1:5173). Expect two deployments, a ghost on a 28 × 16 board, and block #2.

1. Click **Snapshot**. Leave the default cell and violet swatch selected.
2. Click **Simulate**. Compare the two boards and inspect the gas estimate. **Changes** shows balance and storage differences. **Events** shows the decoded logs. **Trace** opens the ZEVM call tree. Closing the dialog leaves the edit count at zero.
3. Click **Paint pixel**. The selected cell turns violet. Expect **1 edit**, block #3 and a **Painted** row. Open the row to see the decoded input, artist, coordinates, gas and receipt.
4. Refresh the page to see the same board. Choose **Restore snapshot** and confirm. The cell, edit count and block height return to their original values.

### Check your setup

`bun run doctor` checks Bun, both workspace installs, the lockfile, Solidity inputs and a fresh ZEVM chain. The probe runs without deploying contracts, starting a server or modifying the project. You can run it before installing dependencies to see the missing install step. It exits with status 1 if a check fails.

- Use `bun run doctor --json` for a machine-readable report.
- Use `bun run doctor --compiler` before editing Solidity. The ordinary check accepts matching generated artifacts without a compiler.
- After a Solidity edit, run `bun run compile` to refresh [the checked-in artifacts](src/generated.ts). CI regenerates and compares them.

### Draw a batch

Pick a swatch, then drag across the board. Each stroke adds to a local draft. Repainting a cell replaces its previous color. Use the eyedropper or Alt-click to sample a color, and use the eraser to paint the background. **Clear** is undoable. The board remembers up to 100 strokes until you confirm the transaction or reload the page.

With the board focused, move with the arrow keys, paint with Space or Enter, sample with Alt-Space, undo with Z, and redo with Shift-Z. The screen reader status includes the coordinates, original color, draft and brush. Tab to the palette once, then use arrow keys to change colors. Home and End jump to the first and last colors.

Simulate as often as you like. A single cell calls `paint`. Multiple cells call `paintBatch`, which emits an event per cell and reverts the whole batch on error. If the draft is empty, **Paint pixel** uses the current X, Y and color.

If the port is occupied, run `PORT=5180 bun run dev`. On volumes without clonefile support, install with `bun install --frozen-lockfile --backend=hardlink`. If ZEVM reports a missing native binding, install on the target architecture with optional packages enabled.

## Publish with GitHub checks

Every profile includes [Smithers CI on Cloudflare](ci/README.md). In a freshly generated project run `bun run ci:connect --publish`. GitHub CLI creates a private repository in your account. If prompted, [install Smithers](https://github.com/apps/smitherspreviewrelease/installations/new) for that repository. The first push and every PR update report three checks. No Cloudflare account, secrets or workflow files are needed.

Already have a GitHub remote? Run `bun run ci:connect` and commit the updated `.scaffold-tevm.json` on the default branch.

## Generate a project with Smithers

From a fresh checkout with Bun 1.4.1, generate and verify your own project in one command. The app and the generator each have a frozen lockfile.

```sh
bun run bootstrap ../my-app --profile minimal
cd ../my-app
bun run dev
```

To generate and publish in one step, use `bun run bootstrap ../my-app --github`. The repository defaults to your signed-in GitHub account and the folder name. For an organization use `bun run bootstrap ../my-ballot --addon ballot --github your-org/my-ballot`.

Use `bun run bootstrap --help` or add `--dry-run` to preview every path and the digest before installing anything. Bootstrap checks the destination, installs the Smithers tools in the source checkout, runs the create flow, then installs, diagnoses and verifies the generated app. If installation or verification fails in the new app, fix the reported problem inside that directory and finish with `bun run verify`. The generated files stay in place.

For offline generation, first install the optional tools once with `bun run tools:install`. Then `bun run create ../my-app` writes files only. Use `bun install --frozen-lockfile` in the new app before starting it. Both entry points include an `AGENTS.md` guide specific to the selected profile. Node 26 is needed for the factory test suite and Smithers CI.

Choose a new folder under an existing parent. Use a lowercase name with letters, digits and dashes. The Smithers flow reserves the directory, copies only reviewed inputs, changes the workspace name, verifies the contents, and prints a SHA-256 digest. Two runs with the same sources and app name should produce the same digest. An existing destination is left untouched. Without `--github` the generated app has no Git history. Add `--github` to either generation command to publish after generation. `--dry-run` never contacts GitHub or creates a remote.

### Choose a profile and review upgrades

Use `bun run create --help` for the available options. Every profile includes a local ZEVM node, an explorer, a debugger and its own test suite.

| Profile | Contracts | Best fit |
| --- | --- | --- |
| `full` (default) | PixelBoard and Guestbook | Extend the Smithers factory, generate more apps or add contracts |
| `app` | PixelBoard and Guestbook | Explore a working demo with Smithers CI and no generator |
| `minimal` | Counter | Start with one contract, its typed Effect script and dedicated browser and native tests |

The minimal profile opens Debug contracts. Read the count, simulate an increase of five, send it and inspect the event. The generator produces its Counter from the same source template as the contract flow. CI recompiles the Counter and compares the output byte for byte.

```sh
bun run create ../my-counter --profile minimal
bun run create ../my-dapp --profile app
bun run factory:review ../my-dapp
```

All profiles include `.scaffold-tevm.json` with a hash for each managed file. Commit it with your app. From an updated copy of the factory, run `bun run factory:review ../my-dapp` to compare the original hashes, your files and the current template. Review reads only known starter paths. It leaves both the files and the baseline untouched. Keep the original manifest for future comparisons.

| Report | Meaning |
| --- | --- |
| `unchanged` | Files already match the current template |
| `local` or `deleted` | Your checkout changed and the template stayed the same |
| `updates` or `added` | The template changed and your copy still matches its original version, or a new file is available |
| `conflicts` | Both sides changed the same path differently |
| `retired` | The template no longer manages this path |

To inspect an update, generate a fresh sibling copy using the same name and profile under another parent. Compare the reported paths in your editor. Review never overwrites your work or deletes retired files.

### Generate a working voting app

```sh
bun run bootstrap ../town --addon ballot --dry-run
bun run bootstrap ../town --addon ballot
cd ../town
bun run dev
```

The ballot add-on selects the minimal profile and adds a second contract, **TownVote**. Choose a project on the [ballot](http://127.0.0.1:5173/#app). Simulate, inspect the indexed event and vote. Switch local accounts and see the percentages change. Moving a vote from one project to another preserves the number of voters. Select **My history** to see the events for the current account. Use a snapshot to roll back the entire exercise.

The [catalog](.smithers/addons.ts) lists every added file and each intentional replacement. New paths cannot collide with an existing project input. The factory also supplies scoped CSS, a walkthrough, generated ABI bindings and a Chrome journey. Each file participates in the same digest and three-way upgrade review as the base project. The ballot ships precompiled with the minimal profile to work without a compiler. Its generated application has no dependency on Smithers. The factory accepts only reviewed local add-ons.

To build another screen in your own app, start in `web/extension.ts`. An `Extension` declares a title, a deployed contract name and a `mount` function. The studio passes the active session, sender and a submit function. Use `contract(session, name, from)` for typed reads. Call `submit(target.simulate(...), false)` to open a preview or `submit(target.write(...), true)` to send a local transaction and refresh the studio. Return a cleanup function that interrupts any running fibers. The studio remounts on a new block, account change or restore. If the named contract is absent, the screen stays hidden.

### Add a contract and its first test

From a full checkout with the tools installed and native solc 0.8.30 on PATH, preview and create a counter.

```sh
bun run factory:contract Counter --dry-run
bun run factory:contract Counter
bun run compile
bun run verify
```

The flow creates `contracts/Counter.sol` and `test/Counter.test.ts`. The test simulates a change without mining, sends it, then checks the indexed sender, amount and new total. Open **Debug contracts → Counter → Write**, call `increase` with 5 and inspect **Events**. A zero amount reverts. Existing files are left alone.

The generator registers the pair in `.smithers/additions.json` for CI and future starters. Commit that file, the two new files and `src/generated.ts` together. If you rename or delete the pair, update the registry too. Manually added files still belong in `.smithers/inputs.ts`.

### Check the factory

In a Git checkout with both installs present, `bun run factory:test` checks the declarations and runs two clean generations. `bun run ci` invokes Smithers CI on the root app, with caching disabled. The graph covers the install, setup checks, UI bundle, standalone site, native tests, saved scenarios, HTTP handler, browser helpers, TypeScript and factory metadata. Use `bun run doctor --factory` to check Node 26 and the separate Smithers installation. Tests in the Smithers graph need no network access. The direct job repeats the HTTP checks over an actual loopback socket and drives Chrome. The source repository runs the direct checks, Smithers graph, factory rehearsals and production build budget in fresh Cloudflare Sandboxes. GitHub receives three commit statuses for every push and pull request update. No Actions runner or local cloud account is needed to develop the app. Generated projects use the same Worker with a separate webhook and repository-scoped access. See the [Smithers CI runbook](ci/README.md) for checks and recovery.

See [quality checks](docs/quality.md) for regression cases drawn from Scaffold-ETH history. When adding app files, update the input lists in `.smithers/inputs.ts`. Stage the new files before running the factory checks. Run `bun run factory:docs` to regenerate factory metadata after editing the flow or `.smithers/FACTORY.ts`.

## Develop a contract

In development, a failed Solidity or browser build leaves the previous successful version available. Expand the build message above the workspace for a diagnostic. Correct the file and save to retry. A browser rebuild keeps the chain. A new Solidity artifact redeploys the contracts and resets the chain. If you have unsent form inputs or pixels, copy them before using **Reload**. While disconnected the studio keeps trying to reconnect.

Use **Debug contracts → Guestbook → Write** to call `sign` with a message and an ETH value. Look at **Events** and read `message` or `contributions`. Amounts use decimal ETH with up to 18 places. Pass integers as decimal text, bytes as 0x hex, booleans as true or false, and arrays or positional tuples as JSON arrays. Quote large integers inside JSON.

If a call fails, the debugger checks the target ABI first, then looks for a matching custom error among the other local deployments. A decoded error tells you what the bytes mean. It cannot prove which contract originated them. Unknown or ambiguous nested errors retain their raw data.

To change Solidity, install the native Solidity 0.8.30 compiler as `solc` on PATH. Keep the version pinned for reproducible bytecode. Check with `solc --version`. On Linux x64, CI tries the Solidity binary host and the official GitHub mirror in order. It checks the same pinned SHA-256 digest before making either download executable. If neither file verifies, the build stops. Save this file as `contracts/Example.sol` while the dev server runs.

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

contract Example {
    function answer() external pure returns (uint256) {
        return 42;
    }
}
```

Open **Debug contracts → Example → Read**. Calling `answer` should return 42. The watcher compiles the Solidity sources together and regenerates [src/generated.ts](src/generated.ts). Use unique contract names. External library linking needs a custom deployment step.

### Choose contracts and deployment order

[contracts/deploy.json](contracts/deploy.json) lists the deployments to run first. The default empty list and `includeRemaining: true` deploy all concrete artifacts in compiler order. Set `includeRemaining` to `false` to deploy only the contracts listed. With no PixelBoard deployment the studio opens Debug contracts directly. With no deployments you can still explore genesis, send local ETH and mine blocks.

For example, suppose `Vault` takes no arguments and `Router` has a payable constructor that accepts a vault address and an owner address. This plan deploys them in order, sends one wei to Router and leaves other artifacts out of the session.

```json
{
  "steps": [
    { "name": "Vault" },
    {
      "name": "Router",
      "from": 2,
      "args": [{ "contract": "Vault" }, { "account": 1 }],
      "valueWei": "1"
    }
  ],
  "includeRemaining": false
}
```

Account indexes start at zero. The default deployer is account 0. Use decimal strings for large integers, hex for byte strings and positional arrays for tuples. References resolve only to earlier deployments and may appear inside arrays. Keep the plan free of secrets. It is saved in the generated TypeScript module.

The compiler tests each changed plan on a fresh ZEVM before updating that module. Missing arguments, bad references and reverting constructors leave the working session intact. Edit the plan or Solidity to retry. The included demo and its tests assume both example contracts are deployed.

Solidity and server edits restart the in-memory chain. Browser code and CSS edits refresh the client while keeping the chain. After compilation errors, correct the source and save again. The last successful artifacts stay intact. Commit the regenerated file with the Solidity sources.

### Review a contract change before committing

In **Debug contracts → ABI → Compare builds**, choose the latest commit or its first parent. Filter the changes by field type, then use **Save JSON** to keep the full comparison. The dialog checks the running build, so it continues to describe the last working contracts if compilation fails. The report omits constructor values. A missing or unreadable baseline shows current sizes only.

After a Solidity or deployment edit, run the following from the project root.

```sh
bun run build
bun run report --working-tree
bun run report --working-tree --json > dist/changes.json
```

`--working-tree` compares the latest build with `HEAD`. Omit it to compare with `HEAD^1`, the first parent used by CI. A shallow or newly generated checkout still reports the current byte and method counts. Check `baseline` and `limits` in JSON before treating an empty list as evidence.

A selector can stay the same while the return type, payment rules or an event's indexed fields change. Look for differences in **ABI, storage and deployment**. For instance, if `config.high` at `0:16` changes from `uint128` to `int128`, the field still occupies the upper 16 bytes of the first word. Large saved values can now read back as negative. Rehearse the migration with the old data and update consumers before shipping.

The report lists constructor and error signatures, mutability, results, event fields, storage positions and deployment order. It flags changed sender, value or arguments without printing their values. Slot offsets are in bytes. Struct positions are relative to the start of the struct. Older layouts can have only slot labels. The Markdown summary is bounded. JSON retains every row. Review behavioral changes, proxy layouts, custom assembly and initialization separately.

## Run a native Effect script

Run `bun run demo` to deploy into a fresh in-memory ZEVM, simulate a guestbook entry, send one wei and read back the message. The command prints JSON with the sender, transaction hash, confirmed block, gas estimate, gas used and decoded event. It requires no running server or wallet keys. The browser's local session stays separate.

Use [src/demo.ts](src/demo.ts) as a starting point or save a file alongside it.

```ts
import { Effect } from "effect"
import { makeProject } from "./client.ts"
import { LocalChain } from "./stack.ts"

const program = Effect.gen(function* () {
  const app = yield* makeProject
  const board = app.contract("PixelBoard", app.accounts[1])
  const preview = yield* board.simulate("paint", [0, 0, 7])
  const receipt = yield* board.write("paint", [0, 0, 7])
  const color = yield* board.read("pixel", [0, 0])
  return { estimate: preview.gas, hash: receipt.hash, color }
})

console.log(await Effect.runPromise(program.pipe(Effect.provide(LocalChain))))
```

The generated ABI determines available methods, arguments, payable options and results. Use the full Solidity signature for overloads. The native client accepts safe integer numbers or `bigint`, addresses and byte strings as 0x hex, and arrays or structs as positional arrays. Integer reads return `bigint`, bytes return `Uint8Array`. Multiple results keep ABI order. For a payable method, pass `{ value: 1n }` **in wei** after the argument array.

For integration tests, keep one project per chain. You can also wrap an existing studio with `project(studio)` from [src/client.ts](src/client.ts). Calls go through the same queue, validation, snapshots and simulation as browser commands. [The native tests](test/client.test.ts) show a multi-cell update and rollback.

## Quick search

Press **Ctrl-K** or **⌘ K** or use the search icon. Type `Guestbook sign`, paste a selector like `0x3807467f` or look up a block with `#1`. You can also paste a full address or transaction hash. Use the arrow keys and Enter to open a result, or Escape to return to your draft.

Opening a method focuses its form without sending a transaction. Its URL includes the contract, tab and compiler selector, so you can share a specific overload. For example, [open the paint form](http://127.0.0.1:5173/#code/PixelBoard/write/0x3807467f).

## Work with a contract

Open **Debug contracts** and choose a deployment. Each function shows the Solidity signature and the selector emitted by solc. Click the selector to copy it. Add `/// @notice` comments above your functions to display instructions beside their arguments. Pass arrays and tuples as JSON arrays in ABI order. Quote integers outside JavaScript's safe range.

Use **JSON format** beside an array or tuple for the field order and a sample. For example, if `rows` contains `(uint256 price, uint8 qty)` pairs, enter `[["9007199254740993", 2]]`. A message naming `rows[1].price` points to the second pair. The form focuses the invalid input before sending any call.

A simulation runs on the current local block. ZEVM's call tracer supplies the logs, including nested calls. The prestate tracer computes the change to each storage word and balance, without sending a transaction. The estimated network fee is separate. Solidity's storage layout supplies labels for fixed slots. Dynamic storage and packed fields are shown as whole hex words. This preview reflects the block shown. Re-run it after mining if the state matters.

Choose **Use mine** to insert the active address. The result of a read shows the block it came from, even if another tab mines again. Simulation and validation errors appear beside the relevant method. Drafts and results survive navigation until a page reload. Switching accounts or restoring a snapshot clears old results while preserving your inputs. A confirmed write stays confirmed if the next state request fails. The app retries the read automatically and pauses new writes until it catches up. Copy the current URL to link to a contract and tab, for example [Guestbook writes](http://127.0.0.1:5173/#code/Guestbook/write).

## Save a local interaction as a test

1. Start a fresh local node, make a contract call, then read back the changed value. Try a rejected input too. Open **Test replay** beside the deployment link in Debug contracts, or use **Chain controls → Replay a test**.
2. Choose the final step. Earlier steps stay in the test so that balances, writes, time advances and snapshot restores happen in the original order. Select any row and expand **Inputs and assertions** to inspect it.
3. Click **Replay**. An isolated ZEVM deploys the project again and checks the recorded steps. A rejection passes only when the new call rejects with the expected message. A mismatch identifies the first failing step and the affected field.
4. After the replay passes, select **Save test**. Review the JSON, give it a descriptive name such as `first-vote.json` and place it directly in `scenarios/`. Run `bun run test`. Each file gets a new in-memory chain. See [a small example](scenarios/clock.json).

The local server retains the first 128 eligible actions or 1 MiB of step data, whichever comes first. The recording is shared by clients on that node. It includes inputs, sender addresses, read and simulation results, ordered events and error messages, including steps later rolled back. Inspect those values before sharing or committing a file. Restart the server to clear the recording. The standalone wallet console does not record actions.

Tests resolve functions by full Solidity signature. They ignore receipt hashes and gas costs. Contract output that depends on the current time, block randomness or a changed deployment plan can diverge. Review the behavior before replacing an assertion.

## Write your own app

In **Debug contracts**, fill in the arguments and choose **Effect TS** on any method. The generated handler uses the full Solidity signature, the current sender, exact typed arguments and bigint wei. Run the read or simulation in the dialog. Copy the code into a local web entry point with `<button id="run">Run</button><pre id="output"></pre>`. The browser runs the call through the SDK without evaluating the generated source.

Both clients infer method names, argument counts, tuples, fixed array lengths and results from the compiled ABI. Pass integers as safe numbers or bigints, byte strings as hex and tuples positionally. Only payable methods accept a final `{ value: 1n }` option in wei. The browser receives integers as decimal strings and bytes as hex over HTTP. The native client returns bigints and byte arrays. For a dynamically discovered method or raw form strings, use `methodCall` instead.

For a local app that sends a transaction on click, add `<button id="paint">Paint</button><pre id="result"></pre>` to the page and use [the browser client](web/client.ts) from the web workspace.

```ts
import { Effect } from "effect"
import { contract, state } from "./client.ts"

const paint = Effect.gen(function* () {
  const session = yield* state
  const board = contract(session, "PixelBoard", session.accounts[0].address)
  const args = [0, 0, 7] as const
  const preview = yield* board.simulate("paint", args)
  const receipt = yield* board.write("paint", args)
  const pixel = yield* board.read("pixel", [0, 0])
  return { gas: preview.gas, hash: receipt.hash, color: pixel.result }
})

const button = document.querySelector<HTMLButtonElement>("#paint")!
const output = document.querySelector<HTMLElement>("#result")!
button.onclick = () => {
  button.disabled = true
  Effect.runFork(paint.pipe(
    Effect.tap(result => Effect.sync(() => { output.textContent = JSON.stringify(result) })),
    Effect.catchAllCause(error => Effect.sync(() => { output.textContent = String(error) })),
    Effect.ensuring(Effect.sync(() => { button.disabled = false }))
  ))
}
```

An overloaded method needs its full canonical signature, as in `board.write("paint(uint8,uint8,uint8)", args)`. A fresh state read provides the new event list. The UI polls a lightweight version endpoint once per second and reads the chain on changes. The explorer pages through transactions and blocks independently. Empty blocks never push transactions off the first page. The Events tab follows logs from the emitting contract. New activity keeps older pages in place. Restoring a snapshot drops the discarded branch and returns to the first page. Other tabs close open explorer details when they detect the restore. Look up a block by number, `#1` or hash. A transaction hash opens its receipt. Search by a deployed contract name or address to see its EIP-55 checksum, balance, nonce and bytecode size. Open a receipt to check gas, fee, decoded input and emitted events. Jump to a related block or account and use the back arrow to return. Copy a direct explorer link or choose **Raw JSON** to see the complete payload. Links refer to the current in-memory chain.

### Find an older transaction

Use **All actions** to narrow the list to [deployments](http://127.0.0.1:5173/#search?kind=Deploy), calls or transfers. Combine that with **All addresses** to follow a deployed contract or wallet. From any address detail, choose **View transactions** to include everything sent from or to that address, counting self-transfers once. **Debug contracts → Events** can show only [Painted events](http://127.0.0.1:5173/#code/PixelBoard/events?event=Painted), including every log in a batch. Timestamps use UTC. Copy the browser URL to reopen the latest matching page. Filters cover the entire session, including entries outside the twelve visible rows.

### Follow a sender and export the results

Open **Guestbook → Events**, select **Signed**, choose **Use mine** beside the indexed author and **Apply**. Share the URL or choose **Export JSON**. The file contains the chain ID, snapshot epoch, applied filter and all matching logs from oldest to newest. It includes each transaction hash, block, timestamp in Unix seconds, receipt-relative log index and decoded arguments. Each page uses the same upper bound so new messages cannot shift the export. A restore between pages cancels it.

Only named, indexed arguments of unambiguous, non-anonymous events appear in the filter. Use a checksummed or lowercase address, a decimal integer, `true` or `false`, or exact hex for fixed bytes. For indexed strings, dynamic bytes, arrays and tuples, use the original 32-byte topic hash. Their contents cannot be recovered from a topic.

Use [the browser feed](web/feed.ts) from an Effect in your web app. This example rebuilds its list on initial subscription or restore, then appends new logs in order. It reads at most 64 events per request and checks once a second when caught up.

```ts
import { Effect, Fiber, Stream } from "effect"
import { state } from "./client.ts"
import { events } from "./feed.ts"

const follow = Effect.gen(function* () {
  const session = yield* state
  const signed = events(session, "Guestbook", "Signed", {
    field: "author", match: session.accounts[0].address
  })
  const log = document.querySelector("ol")!
  yield* signed.stream.pipe(Stream.runForEach(page => Effect.sync(() => {
    if (page.reset) log.replaceChildren()
    for (const item of page.items) {
      const row = document.createElement("li")
      row.textContent = "#" + item.block + " " + item.args.message + " · " + item.args.tip + " wei"
      log.append(row)
    }
  })))
})

const subscription = Effect.runFork(follow)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(subscription)), { once: true })
```

The snippet expects an `<ol></ol>`. In a component, interrupt the subscription on unmount. A server restart changes the session and ends the stream. Read a fresh session to start over. For a one-time list use `yield* signed.history`. The generated types check the contract, event, indexed field and decoded arguments. For dynamic contracts use `watchEvents(session, filter)` or `eventHistory(session, filter)` from the same module.

### Runtime boundaries

- **Server** — Effect 4, [@tevm/effect](https://github.com/evmts/tevm-effect), native [@evmts/zevm](https://github.com/evmts/zevm), and Tevm's Voltaire ABI layer. Effects own the engine lifecycle and serialize changes. Writes simulate before submission. Tests use the real engine.
- **Browser** — Effect 3 and [voltaire-effect](https://github.com/evmts/voltaire) for EIP-55 addresses and calldata decoding. Bun isolates the workspaces because the two published Effect adapters require different major versions. Only JSON and TypeScript types cross that boundary.
- **Tooling** — Bun serves and bundles vanilla DOM and canvas code. TypeScript and Bun types are dev tools. The direct runtime dependencies come from Tevm and Effect. Upstream packages bring their own transitive dependencies. No Foundry, Hardhat, Wagmi, viem or ethers in the lockfile.

### Inspect a deployed contract

Search **Explorer** for a deployed contract by name or address. Use **View events** for its decoded logs or follow the deployment hash back to the receipt.

- **Code** shows the runtime bytes returned by the chain. Copy them or filter the Voltaire disassembly by instruction, hex offset or operand. The disassembler walks all bytes, including any data and compiler metadata. Its output does not show which instructions executed.
- **Storage** reads eight consecutive words under one studio lock. Choose a Solidity label or enter any unsigned 256-bit slot in hex or decimal. Zeroes stay visible. Expand a word for its decimal value. Read the page again after a write to highlight changed words and compare the old value.
- In a local simulation, open **Changes → Compare in storage** on any changed word. The inspector highlights the bytes that differ between the original, preview and live values. After a write, open **Chain controls → Recheck slot** to read it again. The watch stays in this tab until you forget it, replace it, reload or restore a snapshot. A match describes the value at the block shown. Other writes may have changed the same slot.
- For a mapping keyed by address, select **Address mapping**, enter the key and choose the mapping's base slot. For dynamic arrays, long strings or long byte sequences, select **Array data** to read from the hash of the base slot. Solidity may pack multiple fields into one word. Nested layouts require the appropriate computed slot.

Each read shows the block number. Restoring a snapshot invalidates pending reads and closes the inspector even when the replacement branch reaches the same height.

For example, sign Guestbook with a one-wei tip and open its **Storage** tab. Choose **Address mapping** with the same account, then click **contributions**. The first word should end in `01`. On a fresh PixelBoard, **Raw slots** shows zero edits in slot 0 and a nonzero byte-array marker in slot 1.

## Export a standalone contract console

Use `bun run export` to write a separate browser app to `site/`. For Cloudflare Pages, use `bun install --frozen-lockfile && bun run export` as the build command with Bun 1.4.1 and `site` as the static output directory. Alternatively upload just the contents of `site/` with [Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/). Keep the generated `_headers` file. The build does not publish anything. It refuses to overwrite a site containing extra or edited files.

1. Open the console and choose **Use existing**. Select the chain ID, a compiled contract and a deployed address. Choose **Paste external ABI** to load a different interface. Check the address and ABI independently, especially for proxies.
2. Choose **Read without a wallet** and enter a trusted HTTPS JSON-RPC URL that permits requests from your site's origin. It stays in memory. Otherwise the browser uses the selected injected wallet for reads without requesting an account.
3. To write or deploy, first try a test network. The default is Ethereum Sepolia. Choose a wallet and click **Connect wallet**. Select a method or **Deploy new** and enter its arguments. Use JSON arrays for tuples and arrays, and quote large integers inside them. Values use 18 decimals.
4. Simulate and review the chain, sender, destination, amount, arguments, data and estimated gas. **Continue in wallet** requests a real transaction. Check the fees and details there. A review expires after two minutes. Any change to the network, account, target, runtime code or simulated output requires another review.
5. Save the hash. If receipt lookup fails, select **Check receipt** to query the same hash. The activity list lasts until reload. Open a confirmed deployment, then choose **Copy deployment entry**. Add the entry to the array in [web/targets.json](web/targets.json) and export again to prefill the address.

The console includes public ABIs, creation bytecode and NatSpec notices. Inspect them before publishing. Never put credentials into public assets. The console has no local API, mining controls or private key input. It discovers EIP-6963 providers and falls back to `window.ethereum`. Wallet selection does not authenticate the provider. Disconnecting clears the app's selected account. Revoke site access in the wallet itself.

`bun run test:site` exports the console and drives Chrome against a static server with simulated providers. The journey includes disconnected reads, rejected approvals, chain and account changes, a one-wei payment, a delayed receipt and contract creation. It needs no public RPC endpoint or funds.

### Check deployed bytecode

Open **Check runtime code** in the standalone console. **Read runtime hash** reads the selected chain and deployed code without asking for account access. Compare the Keccak-256 hash of the runtime bytecode with a value from an independent source. Creation bytecode includes constructor logic and has a different hash.

To require a match, enter the expected hash before copying the deployment entry, or add `"runtimeHash": "0x…"` with 64 hex digits to the saved target in `web/targets.json`. Export again. The console applies the saved hash to the chain and address even if you paste a different ABI. A mismatch blocks the read or simulation. Before requesting a signature the console checks again for code changes.

A match describes what the chosen RPC returned at that moment. It cannot identify an ABI, detect a proxy implementation upgrade that leaves proxy bytecode unchanged, or guarantee the state when a transaction is mined.

## Local chain

Chain ID 900 runs in memory. **ZEVM Local** exposes mining, time travel and one active snapshot. The wallet offers ten funded accounts, transfers, a 1 ETH faucet and scoped impersonation. **Use browser wallet** requests an address only. The local node impersonates that address. It never asks for a signature or sends a transaction to another network. Fund a new alias before sending.

Open the local wallet for an exact ETH balance. The transfer form switches between ETH and wei without floating point. Enter a recipient, then select **Max** to reserve the network fee for an account transfer. For contracts, enter an explicit amount. Review the recipient, gas limit, gas price and total before sending. Editing either field clears the quote. A fee above the reviewed cap requires a fresh quote. Browser storage holds only your theme and selected address. The app still works if storage is blocked.

The read-only JSON-RPC 2.0 endpoint accepts single requests or batches of up to 64. A batch shares one view of the chain, so another tab cannot mine between reads. Use positional parameters and string or integer request IDs. A call without an ID is a notification, and a request containing only notifications returns HTTP 204. The [method list](src/rpc.ts) includes fee history, calls, estimates, accounts, blocks, logs and receipts. This example returns chain ID `0x384` and the current block number.

```sh
curl -s http://127.0.0.1:5173/rpc -H 'content-type: application/json' \
  -d '[{"jsonrpc":"2.0","id":"chain","method":"eth_chainId","params":[]},
       {"jsonrpc":"2.0","id":"height","method":"eth_blockNumber","params":[]}]'
```

The app's separate `/api` route permits local mutations. Browser commands send the session from `/api/state` in a quoted `If-Match` header. The server rejects requests from stale tabs with HTTP 412 and browser commands missing that header with 428. A command-line client without an Origin may omit the header. Keep this loopback service private. Any local process with access can change the dev chain. Never enter a private key. This starter does not publish contracts or sign transactions on public networks.

## Commands and maintenance

| Command | Result |
| --- | --- |
| `bun run dev` | Compile changed sources, deploy, serve and watch |
| `bun run start` | Build and run the same app without watching |
| `bun run compile` | Force regeneration with native solc 0.8.30 |
| `bun run verify` | Build, typecheck and run both test suites |
| `bun run test` | Recompile changed contracts, then run native chain, HTTP and client tests |
| `bun run test:contracts` | Compile and exercise nested calls, revert data, event order and generated client types in a temporary project with solc 0.8.30 |
| `bun run bench` | Measure a disposable 24-contract chain over loopback with solc 0.8.30 |
| `bun run test:dev` | Exercise compilation, hot reload and recovery in an isolated copy with solc 0.8.30 |
| `bun run export` | Build a standalone contract console in `site/` |
| `bun run test:site` | Export and exercise the console in Chrome with simulated wallets |
| `bun run test:browser` | Exercise the local ZEVM app and the standalone console in Chrome at five widths |

The browser pauses background version checks and live event subscriptions when the tab is hidden. Returning to the tab immediately checks for missed changes. A refresh in the same session reuses contract ABIs. A new session always sends the complete deployment list. Failed version checks back off to eight seconds. You can still retry immediately.

`bun run bench` compiles a fresh test chain, runs 40 transactions with 2,560 events, then measures the complete response bodies for a full load, a refresh, a filtered event page and a version check. The first index update is reported separately. Each warm result gives the median and 95th percentile over 25 sequential loopback requests. CI checks payload size and correctness. Timing varies with the host.

The browser checks use an isolated temporary profile. Chrome dispatches mouse, touch and keyboard input. Covered controls, console errors, unhandled exceptions, unexpected local HTTP failures and JSON-RPC errors fail the run. They measure the initial layout shift and JavaScript payload. They also inspect Chrome's accessibility tree for unnamed controls, check rendered target sizes and solid text contrast, and exercise keyboard focus through live updates. These checks cover the tested views and interactions. They do not establish accessibility conformance. The server sends precompressed assets to gzip clients and loads the browser Voltaire codecs only for address validation or calldata decoding. Run `bun run build` for the raw and compressed sizes of each output. Install Chrome or point `CHROME_PATH` at a Chromium executable. Add `SCREENSHOTS=./dist/screens` to capture the three pages at each width and the current view on a test failure. Keep the images private. Use `CHROME_DEBUG=1` for startup logs. No browser library or driver install is needed.

This is the initial version. There is no earlier state format to migrate. For future upgrades, save local work, stop the server, update the checkout, reinstall with the frozen lockfile, and run verification plus the first-run steps. Revert to the previous revision and its lockfile to recover the previous code. Chain state and snapshots expire on restart. Theme and selected address persist in browser storage. Stop with Ctrl-C, clear site data to forget those preferences, and remove generated `dist` and `node_modules` directories for a clean reinstall.

See the [changelog](CHANGELOG.md). Inspired by [Scaffold-ETH 2](https://github.com/scaffold-eth/scaffold-eth-2).
