# Deploy to a live network

Deploy your contracts with a browser wallet, in the order of your deployment plan. No private key is read, stored or typed into a terminal.

## Deploy the plan

```sh
bun run deploy
```

Open [127.0.0.1:5174](http://127.0.0.1:5174). The page lists every step in [contracts/deploy.json](../contracts/deploy.json). Try a test network first. Each deployment spends real funds on a live one.

1. Enter the **Chain ID**. The default is Ethereum Sepolia. Choose your wallet and click **Connect wallet**.
2. If the plan names a local account, enter the real address that replaces it. Development keys are public, so the page refuses those addresses and, outside local chains, a wallet that uses one. Your own wallet replaces the account that deploys. If a step uses a contract from `contracts/external.json`, enter its address on this chain. Changing the chain clears these addresses.
3. Click **Review** beside the first step. Check the chain, arguments, amount and estimated gas, then choose **Continue in wallet**.
4. Wait for **Deployed at**. The next step can now use that address.

A step stays locked until the contracts it references exist on the same chain. Before each step the page reads the code at those addresses and stops if it differs from the code you deployed.

| Situation | What happens |
| --- | --- |
| You close or reload the page before a transaction confirms | The browser keeps the hash and checks the receipt when you return on the same port |
| Your wallet drops or replaces the transaction | Choose **Check receipt**, then **Stop tracking** to unlock the step |
| You deploy a contract again | The new address replaces the old entry. Git has the earlier one. |
| Port 5174 is in use | Run `PORT=5190 bun run deploy` |

Each confirmed address goes into [web/targets.json](../web/targets.json) with the hash of its runtime code. Commit that file. [The standalone console](console.md) offers those deployments and refuses any other code at the same address.

## Publish the source on Sourcify

[Sourcify](https://sourcify.dev) checks that your Solidity reproduces the deployed bytecode and shows the source to anyone who looks up the address. You need native solc 0.8.30 on `PATH`.

```sh
bun run sourcify
bun run sourcify --publish
```

The first command lists the files it would send and sends nothing. The second sends them. Publishing cannot be undone. Add a contract name or `--chain 11155111` to select deployments.

Only the files a contract imports are sent. The command compiles those files alone first and stops if the bytecode differs. Verify the commit you deployed, because a changed comment also changes the metadata.
