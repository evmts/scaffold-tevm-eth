import assert from "node:assert/strict"
import { test } from "node:test"
import { createHmac, generateKeyPairSync } from "node:crypto"
import { execFileSync } from "node:child_process"
import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import worker, { Runs, archive, command, eventTarget, verdict } from "./controller.mjs"

const repository = { id: 1514230046, full_name: "evmts/scaffold-tevm-eth" }
const sha = "a".repeat(40)
const push = { repository, ref: "refs/heads/topic/checkout", after: sha }
const pr = { repository, pull_request: { number: 12, head: { sha }, base: { repo: repository } } }

test("branch and tag pushes and PR heads use exact commits, independent of branch names or fork URLs", () => {
  for (const ref of ["refs/tags/v1", push.ref, "refs/heads/main"]) {
    assert.deepEqual(eventTarget("push", { ...push, ref }), { source: "push", sha })
  }
  for (const action of ["synchronize", "opened", "reopened", "ready_for_review"]) {
    assert.deepEqual(eventTarget("pull_request", { ...pr, action }), { source: "pr-12", sha })
  }
  for (const patch of [{ deleted: true }, { ref: "refs/other/x" }, { after: "0".repeat(40) },
    { after: "a; echo hi" }, { repository: { ...repository, id: 8 } }]) {
    assert.equal(eventTarget("push", { ...push, ...patch }), undefined)
  }
  assert.equal(eventTarget("pull_request", { ...pr, action: "closed" }), undefined)
  assert.throws(() => command(sha, "toString"))
  assert.throws(() => command("head", "budget"))
})

function memory() {
  const values = new Map()
  return {
    get: async k => structuredClone(values.get(k)),
    put: async (k, v) => values.set(k, structuredClone(v)), delete: async k => values.delete(k),
    getAlarm: async () => values.get("alarm"), setAlarm: async time => values.set("alarm", time), list: async ({ prefix }) => new Map([...values].filter(([k]) => k.startsWith(prefix)))
  }
}
function fixture(env = {}) {
  const storage = memory()
  storage.transaction = fn => fn(storage)
  const run = new Runs({ storage }, env)
  const hook = { WEBHOOK_SECRET: "fixture", RUNS: { idFromName: v => v, get: () => ({
    fetch: (url, init) => run.fetch(new Request(url, init))
  }) } }
  const send = (payload = push, key = "fixture") => {
    const body = JSON.stringify(payload)
    const signature = "sha256=" + createHmac("sha256", key).update(body).digest("hex")
    return worker.fetch(new Request("https://example.invalid/github", {
      method: "POST", body, headers: { "x-github-event": "push", "x-hub-signature-256": signature }
    }), hook)
  }
  return { run, send, storage }
}

test("authentication precedes admission and replay only queues once", async () => {
  const { send, storage } = fixture()
  assert.equal((await send(push, "wrong")).status, 401)
  assert.equal(await storage.get("queue"), undefined)
  assert.equal((await send({ ...push, deleted: true })).status, 204)
  assert.equal((await (await send()).json()).duplicate, false)
  assert.equal((await (await send()).json()).duplicate, true)
  assert.equal((await storage.get("queue")).length, 1)
  assert.ok(await storage.get("alarm"))
})

test("only an explicit completed zero exit can pass", () => {
  for (const state of [{ status: "completed" }, { status: "completed", signal: "SIGTERM", code: 0 },
    { status: "interrupted", code: 0 }, { cancelled: true }]) assert.equal(verdict(state), "error")
  assert.equal(verdict({ status: "running", code: 0 }), undefined)
  assert.equal(verdict({ status: "completed", code: 1 }), "failure")
  assert.equal(verdict({ status: "completed", code: 0 }), "success")
})

test("two real commits arrive intact through the credential-free checkout, including the first parent", t => {
  const cwd = mkdtempSync(join(tmpdir(), "smithers-input-"))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim()
  git("init", "-q")
  for (const name of ["first", "second"]) {
    writeFileSync(join(cwd, "file"), name)
    git("add", "file")
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", name)
  }
  const head = git("rev-parse", "HEAD")
  const pack = execFileSync("git", ["pack-objects", "--stdout", "--revs"], { cwd, input: head + "\n" })
  const data = archive(Buffer.concat([Buffer.from("0034shallow " + git("rev-parse", "HEAD^") + "00000008NAK\n"), pack]))
  assert.throws(() => archive(Buffer.from("ERRORPACK")))
  assert.throws(() => archive(Buffer.from("0034shallow " + sha + "\n00000008NAK\nPACK")))
  assert.deepEqual(archive(Buffer.concat([Buffer.from("0035shallow " + sha + "\n00000008NAK\n"), pack])), data)
  execFileSync("tar", ["-xzf", "-"], { cwd, input: data })
  execFileSync("bash", ["-c", command(head, "factory").split("exec timeout")[0]], { cwd })
  assert.equal(git("-C", "source", "rev-parse", "HEAD"), head)
  assert.equal(git("-C", "source", "show", "HEAD^:file"), "first")
  assert.equal(git("-C", "source", "remote"), "")
})

test("pending, results and a failed publish survive restarts without resubmitting any check", async t => {
  const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey
  const statuses = [], boxes = new Map()
  let failOnce = true
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  globalThis.fetch = async (url, init) => {
    assert.equal(init.redirect, "manual")
    if (url.endsWith("/access_tokens")) {
      assert.deepEqual(JSON.parse(init.body), { repository_ids: [repository.id], permissions: { contents: "read", statuses: "write" } })
      return Response.json({ token: "installation-fixture" })
    }
    if (url.endsWith("/git-upload-pack")) return new Response("00000008NAK\nPACK")
    assert.ok(url.endsWith("/statuses/" + sha))
    const status = JSON.parse(init.body)
    if (status.state === "success" && failOnce) {
      failOnce = false
      return new Response(null, { status: 503 })
    }
    statuses.push(status)
    return Response.json({})
  }
  const env = { APP_KEY: key, CFBOX_TOKEN: "service-fixture", CFBOX: {
    fetch: async (url, options) => {
      assert.equal(options.redirect, "manual")
      const id = new URL(url).searchParams.get("id")
      if (options.method === "POST") {
        const cmd = atob(options.headers["x-cfbox-cmd"])
        assert.doesNotMatch(cmd, /fixture/)
        assert.ok(!boxes.has(id))
        boxes.set(id, cmd)
        return new Response()
      }
      return Response.json({ status: "completed", code: boxes.get(id).endsWith("factory") ? 1 : 0, secs: 8 })
    }
  } }
  const { run, storage, send } = fixture(env)
  await send()
  await run.alarm()
  assert.equal(statuses.filter(s => s.state === "pending").length, 3)
  assert.equal(boxes.size, 3)
  await run.alarm()
  assert.equal((await storage.get("queue")).length, 1)
  await new Runs({ storage }, env).alarm()
  assert.equal((await storage.get("queue")).length, 0)
  assert.equal(boxes.size, 3)
  assert.equal(statuses.filter(s => s.state === "success").length, 2)
  assert.equal(statuses.find(s => s.state === "failure").context, "smithers/push/factory")
  assert.equal((await (await send()).json()).duplicate, true)
})
