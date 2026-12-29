# Generate your own project

The factory runs as Smithers flows. Use the [public source](https://github.com/evmts/scaffold-tevm-eth) or the [release archives](https://github.com/evmts/scaffold-tevm-eth/releases). Every generated file comes from a reviewed list, and the same inputs always produce the same digest.

From a fresh checkout, generate and verify your own project in one command. The app and the generator each have a frozen lockfile.

```sh
bun run bootstrap ../my-app --profile minimal
cd ../my-app
bun run dev
```

To generate and publish in one step, use `bun run bootstrap ../my-app --github`. The repository defaults to your signed-in GitHub account and the folder name. If you already created the project, run `bun run ci:connect --publish` from its directory. Use `bun run ci:status --wait` there to follow the three checks on GitHub. For an organization use `bun run bootstrap ../my-ballot --addon ballot --github your-org/my-ballot`.

Use `bun run bootstrap --help` or add `--dry-run` to preview every path and the digest before installing anything. Bootstrap checks the destination, installs the Smithers tools in the source checkout, runs the create flow, then installs, diagnoses and verifies the generated app. If installation or verification fails in the new app, fix the reported problem inside that directory and finish with `bun run verify`. The generated files stay in place.

For offline generation, first install the optional tools once with `bun run tools:install`. Then `bun run create ../my-app` writes files only. Use `bun install --frozen-lockfile` in the new app before starting it. Both entry points include an `AGENTS.md` guide specific to the selected profile. Node 26 is needed for the factory test suite and Smithers CI.

Choose a new folder under an existing parent. Use a lowercase name with letters, digits and dashes. The Smithers flow reserves the directory, copies only reviewed inputs, changes the workspace name, verifies the contents, and prints a SHA-256 digest. Two runs with the same sources and app name should produce the same digest. An existing destination is left untouched. Without `--github` the generated app has no Git history. Add `--github` to either generation command to publish after generation. `--dry-run` never contacts GitHub or creates a remote.

## Bun initializer

The `create-scaffold-tevm-eth` initializer bundles the same inputs and runs the same bootstrap flow in a temporary directory. It leaves the target directory in place. The commands below use the published npm version once available.

```sh
bun create scaffold-tevm-eth
bun create scaffold-tevm-eth my-counter --profile minimal
bun create scaffold-tevm-eth my-vote --addon ballot --github
bun create scaffold-tevm-eth studio --profile app --dry-run
bun create scaffold-tevm-eth --review my-counter
```

Without a folder name, accept `my-app` or type a name when prompted. Noninteractive runs use `my-app`. Existing folders are never overwritten. If installation stops after generation, run `bun install --frozen-lockfile` and `bun run verify` from the generated folder. Run `bun run ci:connect --publish` there to finish publishing.

## Choose a profile and review upgrades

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

To inspect an update, generate a fresh sibling copy using the same name and profile under another parent. Compare the reported paths in your editor. If `src/generated.ts` is a conflict, keep yours and run `bun run build`, which adds the exports the new template expects without a compiler. Review never overwrites your work or deletes retired files.

## Generate a working voting app

```sh
bun run bootstrap ../town --addon ballot --dry-run
bun run bootstrap ../town --addon ballot
cd ../town
bun run dev
```

The ballot add-on selects the minimal profile and adds a second contract, **TownVote**. Choose a project on the [ballot](http://127.0.0.1:5173/#app). Simulate, inspect the indexed event and vote. Switch local accounts and see the percentages change. Moving a vote from one project to another preserves the number of voters. Select **My history** to see the events for the current account. Use a snapshot to roll back the entire exercise.

The [catalog](../.smithers/addons.ts) lists every added file and each intentional replacement. New paths cannot collide with an existing project input. The factory also supplies scoped CSS, a walkthrough, generated ABI bindings and a Chrome journey. Each file participates in the same digest and three-way upgrade review as the base project. The ballot ships precompiled with the minimal profile to work without a compiler. Its generated application has no dependency on Smithers. The factory accepts only reviewed local add-ons.

To build another screen in your own app, start in `web/extension.ts`. An `Extension` declares a title, a deployed contract name and a `mount` function. The studio passes the active session, sender and a submit function. Use `contract(session, name, from)` for typed reads. Call `submit(target.simulate(...), false)` to open a preview or `submit(target.write(...), true)` to send a local transaction and refresh the studio. Return a cleanup function that interrupts any running fibers. The studio remounts on a new block, account change or restore. If the named contract is absent, the screen stays hidden.

## Add a contract and its first test

From a full checkout with the tools installed and native solc 0.8.30 on PATH, preview and create a counter.

```sh
bun run factory:contract Counter --dry-run
bun run factory:contract Counter
bun run compile
bun run verify
```

The flow creates `contracts/Counter.sol` and `test/Counter.test.ts`. The test simulates a change without mining, sends it, then checks the indexed sender, amount and new total. Open **Debug contracts → Counter → Write**, call `increase` with 5 and inspect **Events**. A zero amount reverts. Existing files are left alone.

The generator registers the pair in `.smithers/additions.json` for CI and future starters. Commit that file, the two new files and `src/generated.ts` together. If you rename or delete the pair, update the registry too. Manually added files still belong in `.smithers/inputs.ts`.

## Check the factory

In a Git checkout with both installs present, `bun run factory:test` checks the declarations and runs two clean generations. `bun run ci` invokes Smithers CI on the root app, with caching disabled. The graph covers the install, setup checks, UI bundle, standalone site, native tests, saved scenarios, HTTP handler, browser helpers, TypeScript and factory metadata. Use `bun run doctor --factory` to check Node 26 and the separate Smithers installation. Tests in the Smithers graph need no network access. The direct job repeats the HTTP checks over an actual loopback socket and drives Chrome. The source repository runs the direct checks, Smithers graph, factory rehearsals and production build budget in fresh Cloudflare Sandboxes. GitHub receives three commit statuses for every push and pull request update. No Actions runner or local cloud account is needed to develop the app. Generated projects use the same Worker with a separate webhook and repository-scoped access. See the [Smithers CI runbook](../ci/README.md) for checks and recovery.

See [quality checks](quality.md) for regression cases drawn from Scaffold-ETH history. When adding app files, update the input lists in `.smithers/inputs.ts`. Stage the new files before running the factory checks. Run `bun run factory:docs` to regenerate factory metadata after editing the flow or `.smithers/FACTORY.ts`.
