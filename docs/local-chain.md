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

## Debug one local request

Run `SCAFFOLD_HTTP_LOG=1 bun run dev` to print a JSON summary for each HTTP request handled by the app. Find `x-request-id` in the response headers and match it to `requestId` in the terminal. The app generates the ID locally. With a standard tracer it matches the root server span's `traceId`. With tracing disabled the app generates a fresh request ID and omits the trace ID.

Try the batch above with `curl -i` and replace `eth_blockNumber` with the unsupported `zevm_mine`. Expect HTTP 200, `outcome: "rpc_error"`, two replies and one error. An all-notification batch returns 204 with `no_reply` and zero replies. You cannot infer notification success from that response. A malformed JSON body on the RPC route produces one error reply. The server also distinguishes an HTTP error from a failed replay returned with HTTP 200.

To collect metrics in an embedded server, pass a callback as the last argument to `serve` or `createApplication`. For example, `serve(0, undefined, undefined, record)` calls `record` once per handled request. Group request counts and `durationMs` histograms by route, method, status and outcome. Sum `rpcErrors` and `rpcReplies` separately for a per-reply error ratio. Leave it undefined if there are no replies. Timing covers application handling up to creation of the response, excluding socket transfer and observer work. A request rejected by Bun before dispatch produces no event.

The observer enables Effect server spans. Supply an Effect tracer when constructing the app to export them. The default server starts no exporter or metrics listener. Summaries exclude query strings, account addresses, arbitrary paths, RPC methods, IDs from clients, payloads and exception messages. Keep request and trace IDs in logs, outside metric labels. Return quickly from callbacks and drain any buffered telemetry before shutdown. A thrown or rejected callback cannot change the response.
