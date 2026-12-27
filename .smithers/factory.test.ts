import { execFileSync } from "node:child_process"
import { contracts, src, test as tests, web } from "./inputs.ts"
import { strict as assert } from "node:assert"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { Effect } from "effect"
import { createProject } from "./create.ts"
import { template } from "./project.ts"

test("independent Smithers runs produce identical files without repository or local state", async t => {
  const root = mkdtempSync(join(tmpdir(), "tevm-factory-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const runs = []
  for (const name of ["a", "b"]) {
    mkdirSync(join(root, name))
    runs.push(await Effect.runPromise(createProject(join(root, name, "my-app"))))
  }
  const [a, b] = runs
  assert.equal(a.files, new Set(template).size)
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
