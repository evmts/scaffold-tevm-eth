# Town ballot

Start with `bun run dev` and open [your ballot](http://127.0.0.1:5173/#app). It runs on an in-memory ZEVM. The projects and votes are fictional.

1. Save a snapshot. Select **Community garden**, simulate and inspect the event. Close the preview and cast your vote.
2. Use the wallet menu to switch to a second funded address and vote for **Little library**. Both projects should have 50%.
3. Move the second vote to **Cycle path**. Check **My history** for the previous and current project numbers. Restore the snapshot to start over.

Edit [the page](web/extension.ts), [contract](contracts/TownVote.sol), [contract checks](test/TownVote.test.ts) and [browser journey](test/ballot.ts) together. Run `bun run verify` and `bun run test:browser`. The Counter walkthrough below starts on [Debug contracts](http://127.0.0.1:5173/#code/Counter/read).
