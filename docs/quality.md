# What the factory checks

We use [Scaffold-ETH 2](https://github.com/scaffold-eth/scaffold-eth-2) bug reports to choose regression cases for this independent Tevm starter. The links describe the upstream experience. Each acceptance check below is a target for this project, not a claim that both implementations have the same bug.

| Upstream evidence | What to exercise here |
| --- | --- |
| [Generated projects in the main repository](https://github.com/scaffold-eth/scaffold-eth-2/pull/1338) and [lockfile drift](https://github.com/scaffold-eth/scaffold-eth-2/issues/1356) | Generate into a clean directory, install with the frozen root lock, and run the generated project's own checks. Never copy local account state or dependency trees. |
| [Visual checks for generated projects](https://github.com/scaffold-eth/scaffold-eth-2/pull/1370), [mobile overflow and layout shift](https://github.com/scaffold-eth/scaffold-eth-2/issues/1377) and [the fix](https://github.com/scaffold-eth/scaffold-eth-2/pull/1384) | Open each route directly, measure layout after load, and replay the first transaction on a narrow viewport. |
| [Lost state and repeated notifications](https://github.com/scaffold-eth/scaffold-eth-2/pull/1367) | Keep a partially filled form open while another window mines. Check focus, draft, selected account and notifications. |
| [Missing and stale contract code](https://github.com/scaffold-eth/scaffold-eth-2/issues/1368) and [deployment lifecycle](https://github.com/scaffold-eth/scaffold-eth-2/pull/1369) | Change the ABI, restart the node, and check a stale browser cannot invoke a different method at the old index. |
| [Contract creation classification](https://github.com/scaffold-eth/scaffold-eth-2/issues/1246) | Use receipt addresses and the transaction destination for deployments. A bytecode prefix is insufficient. |
| [Empty blocks](https://github.com/scaffold-eth/scaffold-eth-2/pull/1295), [busy blocks](https://github.com/scaffold-eth/scaffold-eth-2/issues/1321) and [repeated scans](https://github.com/scaffold-eth/scaffold-eth-2/pull/1301) | Page by transaction, retain history across empty blocks and avoid a genesis walk on each page change. |
| [Overlapping event ranges](https://github.com/scaffold-eth/scaffold-eth-2/pull/1300) | Refresh and roll back the same block. Show each canonical log once, even when a transaction emitted multiple events. |
| [Invalid address handling](https://github.com/scaffold-eth/scaffold-eth-2/issues/1198) | Reject malformed input with a recoverable error while keeping the UI usable. |
| [Script startup cost](https://github.com/scaffold-eth/scaffold-eth-2/pull/1394) | Start the app without installing developer automation, nesting workspace commands or invoking the Solidity compiler for unchanged sources. |
