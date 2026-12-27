import { copyFileSync, mkdirSync } from "node:fs"
import { join } from "node:path"
import { Effect } from "effect"
import { workspace } from "./workspace.ts"

const program = Effect.gen(function* () {
  const cwd = yield* workspace
  mkdirSync(join(cwd, "test"))
  copyFileSync("test/fixtures/Samples.sol", join(cwd, "contracts/Samples.sol"))
  // The types in this file are only available after compiling Samples.sol.
  copyFileSync("test/fixtures/samples.ts.fixture", join(cwd, "test/samples.test.ts"))
  for (const args of [["run", "compile"], ["run", "check"], ["test", "./test/samples.test.ts"]]) {
    const code = yield* Effect.tryPromise(() =>
      Bun.spawn([process.execPath, ...args], { cwd, stdout: "inherit", stderr: "inherit" }).exited)
    if (code !== 0) return yield* Effect.fail(Error("Failed to run bun " + args.join(" ")))
  }
})

await Effect.runPromise(Effect.scoped(program))
