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
2. Write the same call. Open **Events** and select the receipt beside `Increased`. Compare the sender, amount and total with the simulation.
3. Try `0` to see the contract's `ZeroAmount()` error. Check that no additional transaction was mined.
4. Open **Explorer**. Look up `Counter`, a block number or a transaction hash. Restore the snapshot and read the count again.

Press Ctrl-K or Command-K to search for a method. To try a separate in-memory node from a terminal, run `bun run demo` and open [the native Effect example](src/demo.ts).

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

## Verify changes

- `bun run compile` regenerates [typed artifacts](src/generated.ts). Commit the output alongside your contracts.
- `bun run verify` builds the browser bundle, checks types, and runs the native, HTTP and browser library tests.
- `bun run test:contracts` checks deployment dependencies, custom errors, nested calls and ABI edge cases with solc.
- `bun run test:dev` checks the live server through broken and corrected edits with solc.
- `bun run test:browser` runs Chrome against its own local server. Set `CHROME_PATH` if needed.

Keep `.scaffold-tevm.json` in version control. Run `bun run factory:review ../my-app` from an updated full Scaffold TEVM checkout to compare your edits with starter changes. This minimal profile omits the optional Smithers tooling workspace.

The local API supports mining, funding and impersonation. Keep it on loopback. Never put keys into the deployment plan or public assets.
