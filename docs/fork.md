# Fork a live network

Run your contracts against real mainnet state. ZEVM reads accounts, code and storage from an RPC endpoint when it first needs them, and keeps every write on your machine.

```sh
bun run fork
```

The studio opens with **Fork #** and the starting block in the header. Without any setup it reads Ethereum from a [public endpoint](https://ethereum-rpc.publicnode.com). Use your own endpoint for anything beyond a first try:

```sh
bun run fork https://sepolia.base.org
FORK_URL=https://your-endpoint FORK_BLOCK=26729965 bun run dev
```

| Setting | Meaning |
| --- | --- |
| `FORK_URL` | An HTTP or HTTPS JSON-RPC endpoint. Put it in `.env`, which Git ignores. The studio, logs and saved tests show only its host. |
| `FORK_BLOCK` | The block to start from. Defaults to the latest one, chosen again on each restart. Older blocks need an archive endpoint. |

`bun run doctor` checks the endpoint when `FORK_URL` is set. Tests ignore both settings and always use an empty local chain.

## Add the contracts you want to call

List them in [contracts/external.json](../contracts/external.json). An ABI copied from a block explorer works as it is, including one from an old compiler. You can also keep only the entries you use.

```json
{
  "WETH": {
    "address": "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
    "abi": [
      { "type": "function", "name": "balanceOf", "stateMutability": "view",
        "inputs": [{ "name": "owner", "type": "address" }], "outputs": [{ "name": "", "type": "uint256" }] },
      { "type": "function", "name": "deposit", "stateMutability": "payable", "inputs": [], "outputs": [] },
      { "type": "event", "name": "Deposit",
        "inputs": [{ "name": "dst", "type": "address", "indexed": true }, { "name": "wad", "type": "uint256", "indexed": false }] }
    ]
  }
}
```

Save the file and run `bun run fork`. You don't need a Solidity compiler for this. **WETH** appears in Debug contracts with the same forms, simulation, events and typed Effect examples as your own Solidity. Deposit one wei, then read `balanceOf` with **Use mine**.

Your code gets the types too:

```ts
const weth = app.contract("WETH", app.accounts[0])
yield* weth.write("deposit", [], { value: 1n })
const balance = yield* weth.read("balanceOf", [app.accounts[0]])
```

To pass the address to a constructor, reference the name in [contracts/deploy.json](../contracts/deploy.json) as you would a local contract:

```json
{ "steps": [{ "name": "Vault", "args": [{ "contract": "WETH" }] }], "includeRemaining": true }
```

A contract with no code on the current chain is left out, and Debug contracts names it. The plan above therefore needs a fork: `bun run dev` and `bun run compile` report that WETH has no code. Set `FORK_URL` for both.

## Act as any account

Open the local wallet and enter any address to impersonate it. Transfers and writes from that account run without its key, on this fork only. The ten development accounts start with 10,000 ETH each, their upstream nonces, and no code. Other people have delegated these public accounts on live networks, so the fork removes that code before you use them.

## Save and replay a forked session

**Test replay** starts a second fork at the same block, so later upstream activity cannot change the result. The saved JSON records the chain ID and block. `bun run test` skips a forked scenario unless `FORK_URL` is set.

## Limits

- The chain ID stays 900, so `block.chainid` differs from the upstream network. Signatures and permits that hard-code another chain ID will fail.
- The explorer starts at the forked block. Use a public explorer for earlier transactions and events.
- Many public endpoints drop state after a few minutes. If a read fails later in a session, restart the fork or use an archive endpoint.
- Reads block the local server while they wait for the endpoint. The first call to a large contract can take a few seconds.
