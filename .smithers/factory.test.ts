import { execFileSync } from "node:child_process"
import { contracts, src, test as tests, web } from "./inputs.ts"
import { strict as assert } from "node:assert"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { Effect } from "effect"
import { review } from "./review.ts"
import { addContract } from "./contract.ts"
import { createProject } from "./create.ts"
import { template } from "./project.ts"

function verifyWorkflow(source: string, jobs: string[]) {
  const data = execFileSync("bun", ["-e", "console.log(JSON.stringify(Bun.YAML.parse(await Bun.stdin.text())))"],
    { input: source, encoding: "utf8" })
  const workflow = JSON.parse(data)
  assert.deepEqual(workflow.permissions, { contents: "read" })
  assert.deepEqual(Object.keys(workflow.jobs), jobs)
  const steps = workflow.jobs.scaffold.steps
  assert.ok(steps.some((step: { run?: string }) => step.run?.includes("bun run doctor --compiler")))
  assert.ok(steps.some((step: { run?: string }) => step.run?.includes("GITHUB_STEP_SUMMARY")))
  assert.equal(steps[0].with["fetch-depth"], 2)
  for (const job of jobs) {
    const steps = workflow.jobs[job].steps
    assert.ok(steps.some((step: { uses?: string }) => step.uses?.startsWith("actions/checkout@")))
    for (const step of steps) {
      if (!step.uses) continue
      assert.match(step.uses, /@[0-9a-f]{40}$/, "Pin the action to a full commit")
      if (step.uses.startsWith("actions/checkout@")) assert.equal(step.with["persist-credentials"], false)
      if (step.uses.startsWith("oven-sh/setup-bun@")) {
        assert.equal("bun@" + step.with["bun-version"], JSON.parse(readFileSync("package.json", "utf8")).packageManager)
      }
    }
  }
  assert.match(source, /[0-9a-f]{64}  \$RUNNER_TEMP\/solc" \| sha256sum -c/)
}

test("projected Smithers flows expose their typed inputs", () => {
  const flow = (id: string) => JSON.parse(readFileSync(".smithers/factory.json", "utf8"))
    .flows.find((f: { id: string }) => f.id === id)
  assert.deepEqual(flow("create").inputSchema.schema.properties.profile.enum, ["full", "app", "minimal"])
  for (const name of ["create", "review"]) {
    assert.equal(flow(name).inputSchema.schema.properties.destination.type, "string")
  }
  assert.equal(flow("contract").inputSchema.schema.properties.preview.type, "boolean")
  assert.equal(flow("contract").inputSchema.schema.properties.name.type, "string")
  assert.deepEqual(flow("review").capabilities, ["fs:read:**"])
})

test("independent Smithers runs produce identical files without repository or local state", async t => {
  const root = mkdtempSync(join(tmpdir(), "tevm-factory-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const runs = []
  for (const name of ["a", "b"]) {
    mkdirSync(join(root, name))
    runs.push(await Effect.runPromise(createProject(join(root, name, "my-app"))))
  }
  const [a, b] = runs
  assert.equal(a.files, new Set(template).size + 1)
  assert.equal(a.profile, "full")
  verifyWorkflow(readFileSync(join(a.directory, ".github/workflows/verify.yml"), "utf8"), ["scaffold", "smithers"])
  assert.equal(a.digest, b.digest)
  assert.match(a.digest, /^[0-9a-f]{64}$/)
  for (const file of template) {
    assert.doesNotMatch(file, /(^|\/)(\.env|node_modules|\.git\/|dist\/|\.flows)/)
    assert.deepEqual(readFileSync(join(a.directory, file)), readFileSync(join(b.directory, file)))
  }
  assert.equal(JSON.parse(readFileSync(join(a.directory, "package.json"), "utf8")).name, "my-app")
  assert.match(readFileSync(join(a.directory, "bun.lock"), "utf8"), /"name": "my-app"/)
})

test("reject invalid names, existing trees and symlink destinations", async t => {
  const parent = mkdtempSync(join(tmpdir(), "tevm-existing-"))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const existing = join(parent, "my-app")
  mkdirSync(existing)
  writeFileSync(join(existing, ".env"), "untouched")
  symlinkSync(existing, join(parent, "alias"), "dir")
  for (const name of ["my-app", "alias", ".secret", "Uppercase"]) {
    const failure = await Effect.runPromise(Effect.flip(createProject(join(parent, name))))
    assert.match(String(failure), /already exists|lowercase project name/)
  }
  assert.equal(readFileSync(join(existing, ".env"), "utf8"), "untouched")
})

test("all tracked app inputs are in the template and Smithers checks", () => {
  const tracked = execFileSync("git", ["ls-files", "-z", "--", "src", "web", "test", "contracts"], { encoding: "utf8" })
    .split("\0").filter(Boolean).sort()
  assert.deepEqual([...src, ...contracts, ...web, ...tests].sort(), tracked,
    "Update .smithers/inputs.ts for added or removed app files")
})

test("standalone app retains direct checks without shipping automation", async t => {
  const parent = mkdtempSync(join(tmpdir(), "tevm-app-"))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const receipt = await Effect.runPromise(createProject(join(parent, "sample"), "app"))
  assert.equal(receipt.profile, "app")
  const file = (path: string) => join(receipt.directory, path)
  assert.equal(existsSync(file(".smithers")), false)
  const pkg = JSON.parse(readFileSync(file("package.json"), "utf8"))
  assert.equal(pkg.name, "sample")
  assert.equal(pkg.scripts.create, undefined)
  assert.ok(pkg.scripts.verify && pkg.scripts["test:browser"] && pkg.scripts["test:site"] && pkg.scripts.export)
  const workflow = readFileSync(file(".github/workflows/verify.yml"), "utf8")
  verifyWorkflow(workflow, ["scaffold"])
  assert.match(workflow, /bun run test:browser/)
  assert.doesNotMatch(workflow, /smithers:|tools:install|factory:test/)
  const report = await Effect.runPromise(review(receipt.directory))
  assert.equal(report.unchanged, receipt.files - 1)
  assert.deepEqual(report.conflicts, [])
})

test("three-way review distinguishes edits, deletions, template changes and collisions without writes", async t => {
  const parent = mkdtempSync(join(tmpdir(), "tevm-merge-"))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const { directory } = await Effect.runPromise(createProject(join(parent, "sample")))
  const file = (path: string) => join(directory, path)
  const manifest = file(".scaffold-tevm.json")
  const lock = JSON.parse(readFileSync(manifest, "utf8"))
  writeFileSync(file("README.md"), "mine")
  writeFileSync(file("web/app.ts"), "also mine")
  rmSync(file("test/api.test.ts"))
  rmSync(file("web/icons.ts"))
  delete lock.files["web/icons.ts"]
  lock.files["web/app.ts"] = "a".repeat(64)
  lock.files["CHANGELOG.md"] = createHash("sha256").update("old").digest("hex")
  writeFileSync(file("CHANGELOG.md"), "old")
  lock.files["retired.md"] = "b".repeat(64)
  writeFileSync(manifest, JSON.stringify(lock))
  const result = await Effect.runPromise(review(directory))
  assert.deepEqual(result.local, ["README.md"])
  assert.deepEqual(result.conflicts, ["web/app.ts"])
  assert.deepEqual(result.updates, ["CHANGELOG.md"])
  assert.deepEqual(result.added, ["web/icons.ts"])
  assert.deepEqual(result.deleted, ["test/api.test.ts"])
  assert.deepEqual(result.retired, ["retired.md"])
  assert.equal(readFileSync(file("web/app.ts"), "utf8"), "also mine")
  assert.equal(readFileSync(file("CHANGELOG.md"), "utf8"), "old")
  assert.equal(readFileSync(manifest, "utf8"), JSON.stringify(lock))
})

test("review refuses malformed manifests and symlinked inputs", async t => {
  const parent = mkdtempSync(join(tmpdir(), "tevm-unsafe-"))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const { directory } = await Effect.runPromise(createProject(join(parent, "sample")))
  const failure = () => Effect.runPromise(Effect.flip(review(directory)))
  rmSync(join(directory,"web"), { recursive: true })
  symlinkSync(parent, join(directory, "web"), "dir")
  assert.match(String(await failure()), /Unsafe project path/)
  writeFileSync(join(directory,".scaffold-tevm.json"), "{}")
  assert.match(String(await failure()), /Invalid starter manifest/)
})

test("contract generation previews paths, registers files once and rejects existing source", async t => {
  const parent = mkdtempSync(join(tmpdir(), "tevm-new-"))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const { directory } = await Effect.runPromise(createProject(join(parent, "sample")))
  const file = (path: string) => join(directory, path)
  const registry = file(".smithers/additions.json")
  // The factory can be nested in a project that already has generated contracts.
  const entries: string[] = JSON.parse(readFileSync(registry, "utf8"))
  const name = "Sample" + crypto.randomUUID().replaceAll("-", "")
  const plan = await Effect.runPromise(addContract(name, true, directory))
  assert.deepEqual(plan.create, [`contracts/${name}.sol`, `test/${name}.test.ts`])
  const [source, spec] = plan.create.map(file)
  assert.equal(existsSync(source), false)
  assert.equal(existsSync(spec), false)
  assert.deepEqual(JSON.parse(readFileSync(registry, "utf8")), entries)
  await Effect.runPromise(addContract(name, false, directory))
  assert.ok(readFileSync(source, "utf8").includes("contract " + name))
  const generated = readFileSync(spec, "utf8")
  assert.ok(generated.includes("after.logs." + name))
  assert.ok(generated.includes('app.contract("' + name + '", from)'))
  assert.ok(generated.includes('counter.simulate("increase", [5n])'))
  assert.deepEqual(JSON.parse(readFileSync(registry, "utf8")), [...entries, name].sort())
  writeFileSync(source, "custom work")
  const error = await Effect.runPromise(Effect.flip(addContract(name, false, directory)))
  assert.match(String(error), /Already registered/)
  assert.equal(readFileSync(source, "utf8"), "custom work")
})

test("contract generation preserves the project on collisions, invalid paths and busy registry", async t => {
  const parent = mkdtempSync(join(tmpdir(), "tevm-reject-"))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const { directory } = await Effect.runPromise(createProject(join(parent, "sample")))
  const fail = (name: string) => Effect.runPromise(Effect.flip(addContract(name, false, directory)))
  const registry = join(directory, ".smithers/additions.json")
  const original = readFileSync(registry)
  const name = "Sample" + crypto.randomUUID().replaceAll("-", "")
  const source = join(directory, "contracts", name + ".sol")
  const spec = join(directory, "test", name + ".test.ts")
  for (const bad of ["../Foo", "Example.sol", "abc", "123", "A".repeat(65)]) {
    assert.match(String(await fail(bad)), /PascalCase/)
  }
  assert.match(String(await fail("PixelBoard")), /Already exists/)
  writeFileSync(spec, "work in progress")
  assert.match(String(await fail(name)), /Already exists/)
  assert.equal(readFileSync(spec, "utf8"), "work in progress")
  assert.equal(existsSync(source), false)
  rmSync(spec)
  writeFileSync(registry + ".lock", "busy")
  assert.match(String(await fail(name)), /EEXIST/)
  assert.equal(readFileSync(registry + ".lock", "utf8"), "busy")
  assert.equal(existsSync(source), false)
  rmSync(join(directory, "contracts"), { recursive: true })
  symlinkSync(parent, join(directory, "contracts"), "dir")
  assert.match(String(await fail(name)), /Unsafe project directory/)
  assert.deepEqual(readFileSync(registry), original)
})

test("minimal profile starts from one Counter and tracks its generated files for upgrades", async t => {
  const parent = mkdtempSync(join(tmpdir(), "tevm-minimal-"))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const destination = join(parent, "my-counter")
  const result = await Effect.runPromise(createProject(destination, "minimal"))
  const file = (path: string) => join(destination, path)
  const read = (path: string) => readFileSync(file(path), "utf8")
  assert.equal(result.profile, "minimal")
  assert.ok(!existsSync(file(".smithers")))
  assert.ok(!existsSync(file("contracts/Guestbook.sol")))
  assert.ok(!existsSync(file("contracts/PixelBoard.sol")))
  assert.deepEqual(JSON.parse(read("web/targets.json")), [])
  assert.deepEqual(JSON.parse(read("contracts/deploy.json")), { steps: [], includeRemaining: true })
  assert.match(read("contracts/Counter.sol"), /contract Counter/)
  assert.match(read("test/Counter.test.ts"), /app.contract\("Counter"/)
  assert.doesNotMatch(read("src/generated.ts") + read("README.md"), /PixelBoard|Guestbook/)
  verifyWorkflow(read(".github/workflows/verify.yml"), ["scaffold"])
  const initial = await Effect.runPromise(review(destination))
  assert.equal(initial.unchanged + 1, result.files)
  writeFileSync(file("contracts/Counter.sol"), read("contracts/Counter.sol") + "// edited\n")
  assert.deepEqual((await Effect.runPromise(review(destination))).local, ["contracts/Counter.sol"])
  writeFileSync(file("contracts/deploy.json"), '{"steps":[],"includeRemaining":false}')
  assert.deepEqual((await Effect.runPromise(review(destination))).local, ["contracts/Counter.sol", "contracts/deploy.json"])
})
