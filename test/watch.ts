// Exercise the real compiler and watch process in a disposable project.
// Never touch a user's Solidity files, generated artifacts or running chain.
import { strict as assert } from "node:assert"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { workspace } from "./workspace.ts"
import { Effect } from "effect"
import type { BuildIssue } from "../src/server.ts"

type Version = { session: string, revision: number, issues: BuildIssue[] }

const program = Effect.gen(function* () {
  const dir = yield* workspace
  const first = Array.from(new Bun.Glob("contracts/**/*.sol").scanSync({ cwd: dir })).sort()[0]
  const file = join(dir, first)
  const source = readFileSync(file, "utf8")
  const entrypoint = join(dir, "web/app.ts")
  const web = readFileSync(entrypoint, "utf8")
  writeFileSync(file, source + "\ninvalid declaration")
  const artifact = join(dir, "src/generated.ts")
  const previous = readFileSync(artifact)
  const invalidTest = Bun.spawnSync([process.execPath, "run", "test"], { cwd: dir })
  assert.notEqual(invalidTest.exitCode, 0, "Tests ran on stale bytecode")
  assert.match(invalidTest.stderr.toString(), /ParserError/)
  assert.deepEqual(readFileSync(artifact), previous)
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
    const before = await (await fetch(base + "api/state")).json()
    const brokenContract = join(dir, "contracts/LateAddition.sol")
    const contract = "pragma solidity 0.8.30; contract LateAddition { constructor"
    writeFileSync(brokenContract, contract + "(uint256 n) {} }")
    const missing = await wait("missing constructor arguments", v =>
      v.issues.some(i => i.message.includes("LateAddition") && i.message.includes("constructor arguments")))
    assert.equal(missing.session, corrected.session)
    writeFileSync(brokenContract, contract + "() { revert('Cannot start'); } }")
    const reverted = await wait("a constructor failure", v =>
      v.issues.some(i => i.message.includes("Deployment failed for LateAddition") && i.message.includes("Cannot start")))
    assert.equal(reverted.session, corrected.session)
    assert.deepEqual(readFileSync(artifact), previous)
    assert.deepEqual(await (await fetch(base + "api/state")).json(), before)
    writeFileSync(brokenContract, contract + "() {} }")
    const fixed = await wait("constructor recovery", v => !v.issues.length && v.session !== reverted.session)
    assert.equal(fixed.revision, 0)
    const added = await (await fetch(base + "api/state")).json()
    assert.ok(added.contracts.some((entry: { name: string }) => entry.name === "LateAddition"))
    const plan = join(dir, "contracts/deploy.json")
    writeFileSync(plan, "{")
    const badPlan = await wait("invalid JSON", v => v.issues.some(i => i.message.includes("deploy.json")))
    assert.equal(badPlan.session, fixed.session)
    writeFileSync(plan, JSON.stringify({ steps: [{ name: "LateAddition" }], includeRemaining: true }))
    const ordered = await wait("a new deployment order", v => !v.issues.length && v.session !== fixed.session)
    const changed = await (await fetch(base + "api/state")).json()
    assert.equal(changed.contracts[0].name, "LateAddition")
    writeFileSync(plan, JSON.stringify({ steps: [], includeRemaining: false }))
    const empty = await wait("an empty plan", v => !v.issues.length && v.session !== ordered.session)
    const genesis = await (await fetch(base + "api/state")).json()
    assert.deepEqual(genesis.contracts, [])
    assert.equal(genesis.blocks[0].height, 0)
    assert.deepEqual(genesis.pixels, [])
    console.log("PASS  isolated failed deployments and recovered from constructor and deployment plan edits")
    writeFileSync(entrypoint, web + "\nconst =")
    await wait("a browser diagnostic", v => v.issues.some(i => i.source === "Browser"))
    assert.equal((await fetch(base + "app.js")).status, 200)
    writeFileSync(entrypoint, web + "\ndocument.documentElement.dataset.rebuilt = 'yes'\n")
    const rebuilt = await wait("a new bundle", v => !v.issues.length && v.session !== empty.session)
    assert.equal(rebuilt.revision, 0)
    writeFileSync(file, source + "\n// Force a new Solidity metadata hash.\n")
    const redeployed = await wait("a fresh deployment", v => !v.issues.length && v.session !== rebuilt.session)
    assert.equal(redeployed.revision, 0)
    assert.equal((await fetch(base + "api/state")).status, 200)
    console.log("PASS  retained a working node through compilation failures, rebuilt the UI and redeployed Solidity")
  })
})

await Effect.runPromise(Effect.scoped(program))
