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
| [Duplicate events](https://github.com/scaffold-eth/scaffold-eth-2/issues/1156), [gaps between events](https://github.com/scaffold-eth/scaffold-eth-2/issues/1142) and [overlapping event ranges](https://github.com/scaffold-eth/scaffold-eth-2/pull/1300) | Refresh and roll back the same block. Show each canonical log once, even when a transaction emitted multiple events. Apply filters before pagination, follow an address and count self-transfers once. |
| [Contract-to-contract errors](https://github.com/scaffold-eth/scaffold-eth-2/issues/1145) | Propagate a vault error through a router on reads, simulations and writes. Check that a caught revert contributes no events and the remaining preview matches the receipt in order and by emitter. |
| [Invalid address handling](https://github.com/scaffold-eth/scaffold-eth-2/issues/1198) | Keep a malformed search editable and focused with an inline error. Reject mixed-case checksum mistakes in RPC calls and log filters while completing valid queries in the same batch. |
| [Repeated compilation](https://github.com/scaffold-eth/scaffold-eth-2/issues/1127), [startup latency](https://github.com/scaffold-eth/scaffold-eth-2/issues/1386) and [script startup cost](https://github.com/scaffold-eth/scaffold-eth-2/pull/1394) | Start the app without installing developer automation, nesting workspace commands or invoking the Solidity compiler for unchanged sources. Test missing dependencies before Effect loads and inspect the pinned versions in both workspaces. |
| [Key handling](https://github.com/scaffold-eth/scaffold-eth-2/issues/1373) and [burner visibility](https://github.com/scaffold-eth/scaffold-eth-2/pull/1239) | Test a local alias without asking for a key. Show the precise balance, reject mixed-case checksum errors and review the gas reserve before sending. |
| [Missing ABI output](https://github.com/scaffold-eth/scaffold-eth-2/issues/1112) and [deployment failures](https://github.com/scaffold-eth/scaffold-eth-2/pull/1359) | Run the real compiler, deliberately break each source type, and verify the previous app remains reachable until a successful build replaces it. |

## What carries across both generations

On December 27, 2026, GitHub exposed 724 pull requests on [the archived project](https://github.com/scaffold-eth/scaffold-eth) and 346 issues and 898 pull requests on [Scaffold-ETH 2](https://github.com/scaffold-eth/scaffold-eth-2). The archive has issues disabled. Some early PRs reference reports that are missing from its public issue list.

The review checked pagination against each GitHub GraphQL total. Keyword searches included all available titles, descriptions, 3,402 conversation comments, 2,914 reviews and 2,187 inline comments. We examined the proposed behavior and tradeoffs in selected threads. Counts overlap, include automation and say little about the severity of a bug. The most useful signals were problems that reappeared after the stack changed.

### Protect the transition from a demo to a real app

The [original ABI uploader](https://github.com/scaffold-eth/scaffold-eth/pull/675), [disconnected reads](https://github.com/scaffold-eth/scaffold-eth-2/issues/134), [unexpected prompts](https://github.com/scaffold-eth/scaffold-eth-2/issues/1104), [address overrides](https://github.com/scaffold-eth/scaffold-eth-2/issues/1208) and [clear signing proposal](https://github.com/scaffold-eth/scaffold-eth-2/issues/1319) cover different parts of one journey. A developer should be able to inspect an existing contract, understand a call and only then choose a signer.

[Provider checks](../web/provider.test.ts) and [static-site browser journeys](../test/site.ts) run without a key or public endpoint. They assert that a read never asks for an account, an edited target invalidates review, and an expired or already used review cannot send. The test changes code, sender, chain and simulated return data independently. After submission, a receipt can be pending, reverted, mismatched or unavailable. None of these paths repeats the send. A successful simulation cannot guarantee execution in a later block. Presence of runtime code does not authenticate a pasted ABI or a proxy implementation.

### Keep events correct when the chain changes

[Scrolling](https://github.com/scaffold-eth/scaffold-eth/pull/845), [event watches](https://github.com/scaffold-eth/scaffold-eth-2/issues/838) and [RPC cost](https://github.com/scaffold-eth/scaffold-eth-2/issues/1166) motivated a shared receipt index. [Studio checks](../test/studio.test.ts) hold the export bound fixed during appends. [The SDK fixture](../test/fixtures/web.ts.fixture) filters a 72-log history using negative signed integers, fixed bytes and an ID above the safe JavaScript range. It replaces the branch at the same height, checks that only one matching log remains and interrupts a subscription with its HTTP request in flight. [Chrome](../test/flows.ts) also reads the actual JSON blob from an older page and checks all 14 messages in order including a one-wei tip.

### Verify generated apps independently

[First-run confusion](https://github.com/scaffold-eth/scaffold-eth/pull/1), [removing examples](https://github.com/scaffold-eth/scaffold-eth-2/issues/576) and [generator consolidation](https://github.com/scaffold-eth/scaffold-eth-2/issues/1351) led to a clean-checkout preview and a single bootstrap command. The generated minimal app has neither example contract. The ballot option includes a typed voting page and its own contract, tests and pinned compiler output. Generation tests check that a local page edit, an upstream test update and conflicting Solidity changes are classified separately without overwrites. The Chrome journey simulates a vote before casting it, changes account, changes a vote, opens a filtered history and rolls back.

### Compare more than selectors

[Deployment updates](https://github.com/scaffold-eth/scaffold-eth-2/pull/1369) and [missing ABI output](https://github.com/scaffold-eth/scaffold-eth-2/issues/1112) are reasons to check what changed between builds. The [report suite](../test/report.test.ts) checks equal-length bytecode, changes in ABI fields that keep the same selector, packed struct members, deployment order and redaction. The generator includes the same tests for apps without Smithers. A clean report cannot establish that a migration is safe.

### Catch interaction failures before shipping

The [Scaffold-ETH 2 browser checks](https://github.com/scaffold-eth/scaffold-eth-2/blob/d3a8ed46c0f5e3ba67b50ea2934847b59ab5a5f6/e2e/README.md) inspired four checks of the [Chrome harness](../test/chrome.ts) itself. We cover the submit button, issue a console error, request an unsupported content type and mix a failing JSON-RPC request into a successful HTTP batch. Each must trip the corresponding assertion. The real journeys then exercise the app with mouse, keyboard and touch. The harness matches expected validation errors by operation and status, and limits offline simulations to specific GET routes. Set `SCREENSHOTS` to an ignored directory to capture the last view on failure. The images can contain account data and stay private by default.

### Keep background requests bounded

[Airplane mode](https://github.com/scaffold-eth/scaffold-eth/pull/199), [polling](https://github.com/scaffold-eth/scaffold-eth/pull/897) and [keypress requests](https://github.com/scaffold-eth/scaffold-eth-2/issues/59) inspired a [two-tab Chrome test](../test/flows.ts). It counts one initial state request, types a draft, opens another tab, mines a block and checks that the hidden page makes no polling requests. Closing the second tab causes a single state refresh with the original selection intact. The [SDK fixture](../test/fixtures/web.ts.fixture) interrupts a hidden event stream and resumes a second subscriber. [The load test](../test/scale.ts) checks that a same-session refresh with 24 contracts is less than half the complete payload, a filtered event page is under 8 KiB and a version check is under 256 bytes.

### Save behavior as a regression test

[Event examples](https://github.com/scaffold-eth/scaffold-eth/pull/525) and [test isolation](https://github.com/scaffold-eth/scaffold-eth-2/issues/1206) inspired [portable cases](../test/replay.test.ts). The test replays a simulation, a payable write, a read, a rejected call, a snapshot restore and a transfer. It changes one event name and checks that the first mismatch points at the exact step and field. A fresh Effect layer prevents a nested replay from sharing the caller's active ZEVM. Chrome also saves a real file from the test dialog. Its contents are replayed independently before comparing the live chain with the original state.

### Design the next regression cases around transitions

| Recurring evidence | End-to-end acceptance target |
| --- | --- |
| [Overloads](https://github.com/scaffold-eth/scaffold-eth/pull/455), [tuples](https://github.com/scaffold-eth/scaffold-eth/pull/792) and [nested input UX](https://github.com/scaffold-eth/scaffold-eth-2/issues/725) | Encode a nested tuple with a large integer as a decimal string. Compare the browser calldata to the native client. Identify bad fields by path before a simulation reaches the provider. |
