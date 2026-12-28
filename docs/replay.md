# Save an interaction as a test

Turn what you just did in the studio into a regression test.

## Record, replay and save

1. Start a fresh local node, make a contract call, then read back the changed value. Try a rejected input too. Open **Test replay** beside the deployment link in Debug contracts, or use **Chain controls → Replay a test**.
2. Choose the final step. Earlier steps stay in the test so that balances, writes, time advances and snapshot restores happen in the original order. Select any row and expand **Inputs and assertions** to inspect it.
3. Click **Replay**. An isolated ZEVM deploys the project again and checks the recorded steps. A rejection passes only when the new call rejects with the expected message. A mismatch identifies the first failing step and the affected field.
4. After the replay passes, select **Save test**. Review the JSON, give it a descriptive name such as `first-vote.json` and place it directly in `scenarios/`. Run `bun run test`. Each file gets a new in-memory chain. See [a small example](../scenarios/clock.json).

The local server retains the first 128 eligible actions or 1 MiB of step data, whichever comes first. The recording is shared by clients on that node. It includes inputs, sender addresses, read and simulation results, ordered events and error messages, including steps later rolled back. Inspect those values before sharing or committing a file. Restart the server to clear the recording. The standalone wallet console does not record actions.

Tests resolve functions by full Solidity signature. They ignore receipt hashes and gas costs. Contract output that depends on the current time, block randomness or a changed deployment plan can diverge. Review the behavior before replacing an assertion.
