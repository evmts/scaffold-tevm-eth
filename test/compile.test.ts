import { expect, test } from "bun:test"
import { appendFileSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Effect } from "effect"
import { projectCopy } from "./workspace.ts"

// Run the compiler script where no solc is on PATH.
const project = Effect.gen(function* () {
  const cwd = yield* projectCopy
  const target = join(cwd, "src/generated.ts")
  const { FORK_URL: _url, FORK_BLOCK: _block, ...env } = process.env
  const compile = () => {
    const run = Bun.spawnSync([process.execPath, "src/compile.ts", "--if-needed"], { cwd, env: { ...env, PATH: "/nowhere" } })
    return { ok: run.exitCode === 0, output: run.stdout.toString() + run.stderr.toString() }
  }
  return { compile, generated: () => readFileSync(target, "utf8"), overwrite: (text: string) => writeFileSync(target, text),
    path: (file: string) => join(cwd, file) }
})
const doctor = Effect.gen(function* () {
  const { diagnose } = yield* Effect.promise(() => import("../src/health.ts"))
  return (yield* diagnose({ compiler: false, factory: false })).checks.find(item => item.id === "contracts")!
})
const built = (code: string) => code.slice(code.indexOf("\nexport const artifacts = "))

test("add an external contract without a Solidity compiler", () => Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const { compile, generated, path } = yield* project
  const before = generated()
  writeFileSync(path("contracts/external.json"), JSON.stringify({ Elsewhere: { address: "0x" + "42".repeat(20), abi: [] } }))
  expect(compile()).toMatchObject({ ok: true })
  expect(generated()).toContain('"Elsewhere"')
  expect(built(generated())).toBe(built(before))
}))), 30_000)

test("add missing exports after an upgrade without a Solidity compiler", () => Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const { compile, generated, overwrite } = yield* project
  const before = generated()
  overwrite(before.replace(/\nexport const external = [^]*?(?=\nexport const artifacts = )/, ""))
  expect(generated()).not.toBe(before)
  expect(compile()).toMatchObject({ ok: true })
  expect(generated()).toBe(before)
}))), 30_000)

test("never reuse artifacts for changed Solidity or an incomplete file", () => Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const { compile, generated, overwrite, path } = yield* project
  const before = generated()
  const partial = before.slice(0, -40)
  overwrite(partial)
  // One line, without a stack trace.
  expect(compile()).toEqual({ ok: false, output: "Install native solc 0.8.30 to compile changed contracts.\n" })
  expect(generated()).toBe(partial)
  overwrite(before)
  const [source] = [...new Bun.Glob("contracts/**/*.sol").scanSync({ cwd: path(".") })]
  appendFileSync(path(source), "\n// changed\n")
  expect(compile()).toMatchObject({ ok: false, output: expect.stringContaining("Install native solc 0.8.30") })
  expect(generated()).toBe(before)
}))), 30_000)

test("doctor names the entry to fix in the external contracts", async () => {
  const cwd = process.cwd()
  await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const { path } = yield* project
    writeFileSync(path("contracts/external.json"), JSON.stringify({ Token: { address: "0x12", abi: [] } }))
    // Never contact an endpoint from the developer's own .env.
    const { FORK_URL, FORK_BLOCK } = process.env
    yield* Effect.acquireRelease(Effect.sync(() => {
      process.chdir(path("."))
      delete process.env.FORK_URL
      delete process.env.FORK_BLOCK
    }), () => Effect.sync(() => {
      process.chdir(cwd)
      if (FORK_URL !== undefined) process.env.FORK_URL = FORK_URL
      if (FORK_BLOCK !== undefined) process.env.FORK_BLOCK = FORK_BLOCK
    }))
    expect(yield* doctor).toMatchObject({ status: "fail", message: expect.stringContaining("Check the address of Token") })
  })))
}, 30_000)
