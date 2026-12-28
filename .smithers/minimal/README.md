# Counter on Scaffold TEVM

Build a local Ethereum app around one Solidity contract. The browser and the native test client use Effect. A single process owns a fresh ZEVM chain and serves the debugger and explorer on loopback.

## Run the app

Install Bun 1.4.1 on a supported ZEVM platform. The checked-in artifact works without a compiler, public RPC key, wallet or network funds.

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

In a fresh project run `bun run ci:connect --publish`. If prompted, [install Smithers](https://github.com/apps/smitherspreviewrelease/installations/new) for the new private repository. For an existing GitHub origin, run `bun run ci:connect` and commit the updated manifest. See [Smithers CI on Cloudflare](ci/README.md) for permissions and recovery.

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

## Save a local interaction as a test

1. Start a fresh local node, make a contract call, then read back the changed value. Try a rejected input too. Open **Test replay** beside the deployment link in Debug contracts, or use **Chain controls → Replay a test**.
2. Choose the final step. Earlier steps stay in the test so that balances, writes, time advances and snapshot restores happen in the original order. Select any row and expand **Inputs and assertions** to inspect it.
3. Click **Replay**. An isolated ZEVM deploys the project again and checks the recorded steps. A rejection passes only when the new call rejects with the expected message. A mismatch identifies the first failing step and the affected field.
4. After the replay passes, select **Save test**. Review the JSON, give it a descriptive name such as `first-vote.json` and place it directly in `scenarios/`. Run `bun run test`. Each file gets a new in-memory chain. See [a small example](scenarios/clock.json).

The local server retains the first 128 eligible actions or 1 MiB of step data, whichever comes first. The recording is shared by clients on that node. It includes inputs, sender addresses, read and simulation results, ordered events and error messages, including steps later rolled back. Inspect those values before sharing or committing a file. Restart the server to clear the recording. The standalone wallet console does not record actions.

Tests resolve functions by full Solidity signature. They ignore receipt hashes and gas costs. Contract output that depends on the current time, block randomness or a changed deployment plan can diverge. Review the behavior before replacing an assertion.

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

## Verify changes

- `bun run compile` regenerates [typed artifacts](src/generated.ts). Commit the output alongside your contracts.
- `bun run verify` builds the browser bundle, checks types, and runs the native, HTTP and browser library tests.
- `bun run test:contracts` checks deployment dependencies, custom errors, nested calls and ABI edge cases with solc.
- `bun run bench` measures loopback response sizes and timings with a separate 24-contract workload and native solc.
- `bun run test:dev` checks the live server through broken and corrected edits with solc.
- `bun run test:browser` runs Chrome against its own local server. Set `CHROME_PATH` if needed.

Keep `.scaffold-tevm.json` in version control. Run `bun run factory:review ../my-app` from an updated full Scaffold TEVM checkout to compare your edits with starter changes. This profile includes the Smithers CI graph and omits the factory commands.

The local API supports mining, funding and impersonation. Keep it on loopback. Never put keys into the deployment plan or public assets.
