# Counter on Scaffold TEVM

Build a local Ethereum app around one Solidity contract. The browser and the native test client use Effect. A single process owns a fresh ZEVM chain and serves the debugger and explorer on loopback.

## Run the app

Install Bun 1.4.1 or a later 1.x release. The checked-in artifact works without a compiler, public RPC key, wallet or network funds.

```sh
bun install --frozen-lockfile
bun run doctor
bun run dev
```

Open [127.0.0.1:5173](http://127.0.0.1:5173). Select **Read** beside `count()` and expect zero.

1. Choose **Snapshot**. In **Write**, enter `5` for `increase` and simulate. Inspect **Changes** and **Events**. The simulation leaves the chain untouched.
2. Write the same call. Open **Events** and select the receipt beside `Increased`. Compare the sender, amount and total with the simulation. Select **Increased** in the event filter. Choose **Use mine**, **Apply** and **Export JSON** to save the complete history for that sender. To follow it in your app use `events(session, "Counter", "Increased", { field: "sender", match: session.accounts[0].address }).stream` from [web/feed.ts](web/feed.ts). Clear earlier rows whenever a page has `reset: true`.
3. Try `0` to see the contract's `ZeroAmount()` error. Check that no additional transaction was mined.
4. Open **Explorer**. Look up `Counter`, a block number or a transaction hash. Restore the snapshot and read the count again.

Press Ctrl-K or Command-K to search for a method. To try a separate in-memory node from a terminal, run `bun run demo` and open [the native Effect example](src/demo.ts).

## Publish with GitHub checks

In a fresh project run `bun run ci:connect --publish`. If prompted, [install Smithers](https://github.com/apps/smitherspreviewrelease/installations/new) for the new private repository. For an existing GitHub origin, run `bun run ci:connect` and commit the updated manifest. Run `bun run ci:status --wait` to follow the push, or add `--pr 42` for a pull request. See [Smithers CI on Cloudflare](ci/README.md) for permissions and recovery.

## Replace the counter

Edit [Counter.sol](contracts/Counter.sol). Install native solc 0.8.30 on PATH for contract edits. Run `bun run doctor --compiler`. The watcher validates new bytecode by deploying on a disposable ZEVM before replacing the working session. A successful Solidity update resets the local chain. Edit [contracts/deploy.json](contracts/deploy.json) to choose deployments. Each step can use earlier contracts as constructor arguments.

```json
{
  "steps": [
    { "name": "Counter" },
    { "name": "Reader", "args": [{ "contract": "Counter" }] }
  ],
  "includeRemaining": false
}
```

This example assumes you add a Reader contract with one address constructor parameter. The default plan deploys every concrete contract. Change the contract-specific examples in [src/demo.ts](src/demo.ts), [the native test](test/Counter.test.ts), [the browser test](web/client.test.ts) and [the browser journey](test/flows.ts) alongside your Solidity. Application entry points are [web/app.ts](web/app.ts) and [web/client.ts](web/client.ts).

In **Debug contracts → ABI → Compare builds**, choose the latest commit or its first parent. Filter the changes by field type, then use **Save JSON** to keep the full comparison. The dialog checks the running build, so it continues to describe the last working contracts if compilation fails. The report omits constructor values. A missing or unreadable baseline shows current sizes only.

Run `bun run build` and `bun run report --working-tree` to compare your local ABI, storage positions and deployment plan with the latest commit. For all rows in JSON add `--json`. A project without a committed baseline still gets current sizes.

## Go further

| Task | Guide |
| --- | --- |
| Run against mainnet state and call WETH or any other live contract | [Fork a live network](docs/fork.md) |
| Turn a session in the browser into a regression test | [Save an interaction as a test](docs/replay.md) |
| Deploy with a browser wallet and publish the source | [Deploy to a live network](docs/deploy.md) |
| Publish a static site where people use their own wallets | [Export a standalone console](docs/console.md) |
| Mine, move time, impersonate accounts or use JSON-RPC | [Local chain and JSON-RPC](docs/local-chain.md) |

## Write your own browser app

In **Debug contracts**, fill in the arguments and choose **Effect TS** on any method. The generated handler uses the full Solidity signature, the current sender, exact typed arguments and bigint wei. Run the read or simulation in the dialog. Copy the code into a local web entry point with `<button id="run">Run</button><pre id="output"></pre>`. The browser runs the call through the SDK without evaluating the generated source.

Use **JSON format** beside an array or tuple for the field order and a sample. For example, if `rows` contains `(uint256 price, uint8 qty)` pairs, enter `[["9007199254740993", 2]]`. A message naming `rows[1].price` points to the second pair. The form focuses the invalid input before sending any call.

Both clients infer method names, argument counts, tuples, fixed array lengths and results from the compiled ABI. Pass integers as safe numbers or bigints, byte strings as hex and tuples positionally. Only payable methods accept a final `{ value: 1n }` option in wei. The browser receives integers as decimal strings and bytes as hex over HTTP. The native client returns bigints and byte arrays. For a dynamically discovered method or raw form strings, use `methodCall` instead.

### Inspect a deployed contract

Search **Explorer** for a deployed contract by name or address. Use **View events** for its decoded logs or follow the deployment hash back to the receipt.

- **Code** shows the runtime bytes returned by the chain. Copy them or filter the Voltaire disassembly by instruction, hex offset or operand. The disassembler walks all bytes, including any data and compiler metadata. Its output does not show which instructions executed.
- **Storage** reads eight consecutive words under one studio lock. Choose a Solidity label or enter any unsigned 256-bit slot in hex or decimal. Zeroes stay visible. Expand a word for its decimal value. Read the page again after a write to highlight changed words and compare the old value.
- In a local simulation, open **Changes → Compare in storage** on any changed word. The inspector highlights the bytes that differ between the original, preview and live values. After a write, open **Chain controls → Recheck slot** to read it again. The watch stays in this tab until you forget it, replace it, reload or restore a snapshot. A match describes the value at the block shown. Other writes may have changed the same slot.
- For a mapping keyed by address, select **Address mapping**, enter the key and choose the mapping's base slot. For dynamic arrays, long strings or long byte sequences, select **Array data** to read from the hash of the base slot. Solidity may pack multiple fields into one word. Nested layouts require the appropriate computed slot.

Each read shows the block number. Restoring a snapshot invalidates pending reads and closes the inspector even when the replacement branch reaches the same height.

## Verify changes

- `bun run compile` regenerates [typed artifacts](src/generated.ts). Commit the output alongside your contracts.
- `bun run verify` builds the browser bundle, checks types, and runs the native, HTTP and browser library tests.
- `bun run test:contracts` checks deployment dependencies, custom errors, nested calls and ABI edge cases with solc.
- `bun run bench` measures loopback response sizes and timings with a separate 24-contract workload and native solc.
- `bun run test:dev` checks the live server through broken and corrected edits with solc.
- `bun run test:browser` runs Chrome against its own local server. Set `CHROME_PATH` if needed.

Keep `.scaffold-tevm.json` in version control. Run `bun run factory:review ../my-app` from an updated full Scaffold TEVM checkout to compare your edits with starter changes. This profile includes the Smithers CI graph and omits the factory commands.

The local API supports mining, funding and impersonation. Keep it on loopback. Never put keys into the deployment plan or public assets.
