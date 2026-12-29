# Scaffold TEVM

Create an Effect TS Ethereum project with a local ZEVM chain, Solidity examples, a browser studio and Smithers CI on Cloudflare Sandboxes.

With [Bun](https://bun.com) 1.4.1 or a later 1.x release, run

```sh
bun create scaffold-tevm-eth
cd my-app
bun run dev
```

Press Enter to use `my-app`, or choose another new directory. Open [the studio](http://127.0.0.1:5173) and paint a pixel. Start locally without a wallet, RPC key, compiler or GitHub account.

```sh
bun create scaffold-tevm-eth counter --profile minimal
bun create scaffold-tevm-eth town --addon ballot
bun create scaffold-tevm-eth studio --profile app --dry-run
```

The default project includes its own factory. Use `--profile app` to keep the demo without the generator. Use `--review my-app` to compare with the current template without overwriting your work.

## GitHub checks

With Git configured and [GitHub CLI](https://cli.github.com) signed in, add `--github` to create a private repository on your account. Use `--github your-org/town` for an organization. For an existing local starter run `bun run ci:connect --publish` inside it.

Choose **Only select repositories** when prompted to install [Smithers](https://github.com/apps/smitherspreviewrelease/installations/new). Select the new repository. Every push and pull request gets three GitHub checks. Follow them with `bun run ci:status --wait`. See the [setup and permissions guide](https://github.com/evmts/scaffold-tevm-eth/blob/main/ci/README.md) for organization approvals and recovery.

[Source and guide](https://github.com/evmts/scaffold-tevm-eth) · [Report a problem](https://github.com/evmts/scaffold-tevm-eth/issues)
