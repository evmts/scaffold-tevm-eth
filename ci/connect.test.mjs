import assert from "node:assert/strict"
import { test } from "node:test"
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { checkRepo, connect } from "./connect.mjs"

const repo = "evmts/my-project"
const manifest = ".scaffold-tevm.json"
const digest = createHash("sha256").update("example").digest("hex")
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "ci-client-"))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  const files = {}
  for (const file of ["ci/run.sh", "ci/verify.sh", ".smithers/ci.ts", ".smithers/bun.lock"]) {
    mkdirSync(join(dir, file.split("/")[0]), { recursive: true })
    writeFileSync(join(dir, file), "example")
    files[file] = digest
  }
  writeFileSync(join(dir, manifest), JSON.stringify({ version: 1, profile: "app", files }))
  writeFileSync(join(dir, ".env"), "private")
  const calls = [], hooks = []
  const project = { full_name: repo, id: 42, private: true, owner: { id: 125341713 }, permissions: { admin: true } }
  const secret = "d".repeat(64)
  let pings = 0
  const request = async (url, init) => {
    assert.equal(url, "https://scaffold-tevm-smithers-ci.willcory10.workers.dev/connect/42")
    assert.equal(init.redirect, "error")
    assert.equal(init.headers, undefined)
    return Response.json({ nonce: "c".repeat(32), secret })
  }
  const run = (cwd, program, args, input) => {
    calls.push([program, ...args].join(" "))
    assert.doesNotMatch(calls.at(-1), new RegExp(secret))
    if (program === "git" && args[0] === "remote") return "git@github.com:" + repo + ".git"
    if (program !== "gh" || args[0] !== "api") return ""
    if (args[1].endsWith(repo)) return JSON.stringify(project)
    if (args[1].endsWith("/pings")) { pings++; return "" }
    if (args[1].includes("deliveries?")) return JSON.stringify([{ event: "ping", guid: "test-" + pings, status_code: project.ping ?? 200 }])
    if (args.includes("--paginate")) return JSON.stringify([hooks])
    assert.ok(args.includes("--input") && args.includes("-"))
    const payload = JSON.parse(input)
    assert.equal(payload.config.secret, secret)
    delete payload.config.secret
    hooks[0] = { id: 100, ...payload }
    return JSON.stringify(hooks[0])
  }
  return { dir, project, hooks, calls, connect: options => connect(dir, repo, { run, request, ...options }) }
}

test("publish only verified files, activate a private webhook before pushing, and reconnect idempotently", async t => {
  const s = setup(t)
  await s.connect({ publish: true })
  const [hook] = s.hooks
  assert.deepEqual(hook.events, ["push", "pull_request"])
  assert.equal(hook.config.insecure_ssl, "0")
  assert.match(s.calls.join("\n"), /gh repo create evmts\/my-project --private.*--method POST.*git push -u origin main/s)
  assert.doesNotMatch(s.calls.join("\n"), /\.env/)
  const text = readFileSync(join(s.dir, manifest), "utf8")
  assert.doesNotMatch(text, /dddddddd/)
  assert.deepEqual(JSON.parse(text).github, { repositoryId: 42, nonce: "c".repeat(32) })
  assert.equal((await s.connect()).changed, false)
  assert.equal(s.calls.filter(line => line.endsWith("--input -")).length, 1)
  hook.active = false
  await assert.rejects(s.connect(), /rotate/)
  await s.connect({ rotate: true })
  assert.match(s.calls.join("\n"), /hooks\/100 --method PATCH/)
})

test("a failed Cloudflare ping stops the first push and leaves enrollment recoverable", async t => {
  const s = setup(t)
  s.project.ping = 503
  await assert.rejects(s.connect({ publish: true }), /ping failed with HTTP 503/)
  assert.doesNotMatch(s.calls.join("\n"), /git push/)
  s.project.ping = 200
  assert.equal((await s.connect()).changed, false)
  assert.equal(s.hooks.length, 1)
})

test("refuse unrelated destinations, changed templates and users without admin rights", async t => {
  const s = setup(t)
  for (const name of ["evmts/../test", "other/app", "evmts/scaffold-tevm-eth", "https://github.com/evmts/app"]) {
    assert.throws(() => checkRepo(name))
  }
  writeFileSync(join(s.dir, "ci/run.sh"), "changed")
  await assert.rejects(s.connect({ publish: true }), /unchanged/)
  assert.deepEqual(s.calls, [])
  s.project.permissions.admin = false
  await assert.rejects(s.connect(), /administer/)
  assert.deepEqual(s.hooks, [])
})
