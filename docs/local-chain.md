# Local chain and JSON-RPC

One in-memory ZEVM node per server. Nothing here can sign for a public network.

## Accounts, time and transfers

Chain ID 900 runs in memory. **ZEVM Local** exposes mining, time travel and one active snapshot. The wallet offers ten funded accounts, transfers, a 1 ETH faucet and scoped impersonation. **Use browser wallet** requests an address only. The local node impersonates that address. It never asks for a signature or sends a transaction to another network. Fund a new alias before sending.

Open the local wallet for an exact ETH balance. The transfer form switches between ETH and wei without floating point. Enter a recipient, then select **Max** to reserve the network fee for an account transfer. For contracts, enter an explicit amount. Review the recipient, gas limit, gas price and total before sending. Editing either field clears the quote. A fee above the reviewed cap requires a fresh quote. Browser storage holds only your theme and selected address. The app still works if storage is blocked.

The read-only JSON-RPC 2.0 endpoint accepts single requests or batches of up to 64. A batch shares one view of the chain, so another tab cannot mine between reads. Use positional parameters and string or integer request IDs. A call without an ID is a notification, and a request containing only notifications returns HTTP 204. The [method list](../src/rpc.ts) includes fee history, calls, estimates, accounts, blocks, logs and receipts. This example returns chain ID `0x384` and the current block number.

```sh
curl -s http://127.0.0.1:5173/rpc -H 'content-type: application/json' \
  -d '[{"jsonrpc":"2.0","id":"chain","method":"eth_chainId","params":[]},
       {"jsonrpc":"2.0","id":"height","method":"eth_blockNumber","params":[]}]'
```

The app's separate `/api` route permits local mutations. Browser commands send the session from `/api/state` in a quoted `If-Match` header. The server rejects requests from stale tabs with HTTP 412 and browser commands missing that header with 428. A command-line client without an Origin may omit the header. Keep this loopback service private. Any local process with access can change the dev chain. Never enter a private key. This starter does not publish contracts or sign transactions on public networks.
