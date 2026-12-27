// Exercise the real compiler and watch process in a disposable project.
// Never touch a user's Solidity files, generated artifacts or running chain.
import { strict as assert } from "node:assert"
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { Effect } from "effect"
import type { BuildIssue } from "../src/server.ts"

type Version = { session: string, revision: number, issues: BuildIssue[] }

const program = Effect.gen(function* () {
  if (!Bun.which("solc")) return yield* Effect.fail(Error("Install native solc 0.8.30 first"))
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => mkdtempSync(join(tmpdir(), "tevm-watch-"))),
    dir => Effect.sync(() => rmSync(dir, { force: true, recursive: true, maxRetries: 3 }))
  )
  for (const path of ["contracts", "src", "web", "package.json", "bunfig.toml"]) {
    cpSync(path, join(dir, path), { recursive: true, filter: source => !source.endsWith("node_modules") })
  }
  for (const path of ["node_modules", "web/node_modules"]) symlinkSync(resolve(path), join(dir, path), "dir")
  const file = join(dir, "contracts/Guestbook.sol")
  const source = readFileSync(file, "utf8")
  const entrypoint = join(dir, "web/app.ts")
  const web = readFileSync(entrypoint, "utf8")
  writeFileSync(file, source + "\ninvalid declaration")
  const proc = yield* Effect.acquireRelease(
    Effect.sync(() => Bun.spawn([process.execPath, "--watch", "src/server.ts", "--dev"], {
      cwd: dir, env: { ...process.env, PORT: "0" }, stdout: "pipe", stderr: "pipe"
    })),
    child => Effect.promise(async () => {
      if (child.exitCode === null) child.kill()
      await child.exited
    })
  )
  let base = "", output = ""
  const drain = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder()
    for await (const chunk of stream) {
      output = (output + decoder.decode(chunk, { stream: true })).slice(-6000)
      const matches = [...output.matchAll(/Scaffold TEVM running at (http:\/\/127\.0\.0\.1:\d+\/)/g)]
      if (matches.length) base = matches.at(-1)![1]
    }
  }
  yield* Effect.forkScoped(Effect.promise(() => Promise.all([drain(proc.stdout), drain(proc.stderr)])))

  const wait = async (label: string, ready: (v: Version) => boolean) => {
    const end = Date.now() + 45_000
    while (Date.now() < end && proc.exitCode === null) {
      if (base) {
        try {
          const response = await fetch(base + "api/version", { signal: AbortSignal.timeout(1500) })
          const version = await response.json() as Version
          if (response.ok && ready(version)) return version
        } catch {
          // A process restart can interrupt a request between compiler passes.
        }
      }
      await Bun.sleep(100)
    }
    throw Error("Did not observe " + label + "\n" + output)
  }

  yield* Effect.tryPromise(async () => {
    const broken = await wait("a Solidity diagnostic on startup", v => v.issues.some(i => i.message.includes("ParserError")))
    const mine = await fetch(base + "api", {
      method: "POST", headers: { "content-type": "application/json", "if-match": '"' + broken.session + '"' },
      body: JSON.stringify({ _tag: "Mine" })
    })
    assert.equal(mine.status, 200)
    writeFileSync(file, source)
    const corrected = await wait("Solidity recovery", v => !v.issues.length)
    assert.equal(corrected.session, broken.session, "Recompiling unchanged sources reset the session\n" + output)
    assert.equal(corrected.revision, 1)
    writeFileSync(entrypoint, web + "\nconst =")
    await wait("a browser diagnostic", v => v.issues.some(i => i.source === "Browser"))
    assert.equal((await fetch(base + "app.js")).status, 200)
    writeFileSync(entrypoint, web + "\ndocument.documentElement.dataset.rebuilt = 'yes'\n")
    const rebuilt = await wait("a new bundle", v => !v.issues.length && v.session !== corrected.session)
    assert.equal(rebuilt.revision, 1)
    writeFileSync(file, source + "\n// Force a new Solidity metadata hash.\n")
    const redeployed = await wait("a fresh deployment", v => !v.issues.length && v.session !== rebuilt.session)
    assert.equal(redeployed.revision, 0)
    assert.equal((await fetch(base + "api/state")).status, 200)
    console.log("PASS  retained a working node through compilation failures, rebuilt the UI and redeployed Solidity")
  })
})

await Effect.runPromise(Effect.scoped(program))
