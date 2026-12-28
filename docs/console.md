# Export a standalone contract console

Publish a static site that lets people read, call and deploy your contracts with their own wallet.

## Build and publish

Use `bun run export` to write a separate browser app to `site/`. For Cloudflare Pages, use `bun install --frozen-lockfile && bun run export` as the build command with Bun 1.4.1 and `site` as the static output directory. Alternatively upload just the contents of `site/` with [Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/). Keep the generated `_headers` file. The build does not publish anything. It refuses to overwrite a site containing extra or edited files.

1. Open the console and choose **Use existing**. Select the chain ID, a compiled contract and a deployed address. Choose **Paste external ABI** to load a different interface. Check the address and ABI independently, especially for proxies.
2. Choose **Read without a wallet** and enter a trusted HTTPS JSON-RPC URL that permits requests from your site's origin. It stays in memory. Otherwise the browser uses the selected injected wallet for reads without requesting an account.
3. To write or deploy, first try a test network. The default is Ethereum Sepolia. Choose a wallet and click **Connect wallet**. Select a method or **Deploy new** and enter its arguments. Use JSON arrays for tuples and arrays, and quote large integers inside them. Values use 18 decimals.
4. Simulate and review the chain, sender, destination, amount, arguments, data and estimated gas. **Continue in wallet** requests a real transaction. Check the fees and details there. A review expires after two minutes. Any change to the network, account, target, runtime code or simulated output requires another review.
5. Save the hash. If receipt lookup fails, select **Check receipt** to query the same hash. The activity list lasts until reload. Open a confirmed deployment, then choose **Copy deployment entry**. Add the entry to the array in [web/targets.json](../web/targets.json) and export again to prefill the address. [`bun run deploy`](deploy.md) does this for you.

The console includes public ABIs, creation bytecode and NatSpec notices. Inspect them before publishing. Never put credentials into public assets. The console has no local API, mining controls or private key input. It discovers EIP-6963 providers and falls back to `window.ethereum`. Wallet selection does not authenticate the provider. Disconnecting clears the app's selected account. Revoke site access in the wallet itself.

`bun run test:site` exports the console and drives Chrome against a static server with simulated providers. The journey includes disconnected reads, rejected approvals, chain and account changes, a one-wei payment, a delayed receipt and contract creation. It needs no public RPC endpoint or funds.

## Check deployed bytecode

Open **Check runtime code** in the standalone console. **Read runtime hash** reads the selected chain and deployed code without asking for account access. Compare the Keccak-256 hash of the runtime bytecode with a value from an independent source. Creation bytecode includes constructor logic and has a different hash.

To require a match, enter the expected hash before copying the deployment entry, or add `"runtimeHash": "0x…"` with 64 hex digits to the saved target in `web/targets.json`. Export again. The console applies the saved hash to the chain and address even if you paste a different ABI. A mismatch blocks the read or simulation. Before requesting a signature the console checks again for code changes.

A match describes what the chosen RPC returned at that moment. It cannot identify an ABI, detect a proxy implementation upgrade that leaves proxy bytecode unchanged, or guarantee the state when a transaction is mined.
