import { cpSync, mkdtempSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { Effect } from "effect"

// Tests can edit Solidity, generated artifacts and browser sources here.
// Reuse installed dependencies without loading any local environment files.
export const projectCopy = Effect.gen(function* () {
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => mkdtempSync(join(tmpdir(), "tevm-check-"))),
    dir => Effect.sync(() => rmSync(dir, { force: true, recursive: true, maxRetries: 3 }))
  )
  for (const path of ["contracts", "src", "web", "package.json", "bunfig.toml", "tsconfig.json"]) {
    cpSync(path, join(dir, path), { recursive: true, filter: source => !source.endsWith("node_modules") })
  }
  for (const path of ["node_modules", "web/node_modules"]) symlinkSync(resolve(path), join(dir, path), "dir")
  return dir
})

export const workspace = Effect.gen(function* () {
  if (!Bun.which("solc")) return yield* Effect.fail(Error("Install native solc 0.8.30 first"))
  return yield* projectCopy
})
