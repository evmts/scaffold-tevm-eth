# Develop contracts

Write Solidity, choose what gets deployed and review what changed. To call contracts that already exist on a live network, see [Fork a live network](fork.md).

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

Open **Debug contracts → Example → Read**. Calling `answer` should return 42. The watcher compiles the Solidity sources together and regenerates [src/generated.ts](../src/generated.ts). Use unique contract names. External library linking needs a custom deployment step.

## Choose contracts and deployment order

[contracts/deploy.json](../contracts/deploy.json) lists the deployments to run first. The default empty list and `includeRemaining: true` deploy all concrete artifacts in compiler order. Set `includeRemaining` to `false` to deploy only the contracts listed. With no PixelBoard deployment the studio opens Debug contracts directly. With no deployments you can still explore genesis, send local ETH and mine blocks.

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

## Review a contract change before committing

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
