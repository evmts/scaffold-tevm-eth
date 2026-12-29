import assert from "node:assert/strict"
import { test } from "node:test"
import { createHmac, generateKeyPairSync } from "node:crypto"
import { execFileSync } from "node:child_process"
import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import worker, { Runs, archive, command, eventTarget, verdict, inNetworks, github, lookupInstallation } from "./controller.mjs"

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

function captureEvents(t) {
  const events = []
  for (const level of ["info", "warn", "error"]) {
    t.mock.method(console, level, line => events.push({ level, ...JSON.parse(line) }))
  }
  return events
}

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
  const events = captureEvents(t)
  let now = Date.now()
  t.mock.method(Date, "now", () => now)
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
  const retry = events.find(e => e.event === "ci.check.retry")
  assert.ok(boxes.has(retry.jobId))
  assert.deepEqual(retry, {
    level: "error", event: "ci.check.retry", phase: "publish", issue: "GitHub 503",
    resultAgeMs: 0, check: retry.check, jobId: retry.jobId, retries: 1,
  })
  now += 12_345
  await new Runs({ storage }, env).alarm()
  const published = events.filter(e => e.event === "ci.check.published")
  assert.equal(published.length, 3)
  assert.deepEqual(published.find(e => e.jobId === retry.jobId), {
    level: "info", event: "ci.check.published", phase: "publish", result: "success",
    resultAgeMs: 12_345, check: retry.check, jobId: retry.jobId, retries: 1,
  })
  assert.deepEqual(events.at(-1), {
    level: "info", event: "ci.run.finished", ageMs: 12_345, retries: 1, failures: 1, errors: 0,
  })
  assert.equal((await storage.get("queue")).length, 0)
  assert.equal(boxes.size, 3)
  assert.equal(statuses.filter(s => s.state === "success").length, 2)
  assert.equal(statuses.find(s => s.state === "failure").context, "smithers/push/factory")
  assert.equal((await (await send()).json()).duplicate, true)
})

test("GitHub network filters honor subnet boundaries and reject mixed or missing addresses", () => {
  const ranges = ["192.30.252.0/22", "2a0a:a440::/29"]
  for (const ip of ["192.30.252.0", "192.30.255.255", "2a0a:a440::", "2a0a:a447:ffff:ffff:ffff:ffff:ffff:ffff"]) {
    assert.equal(inNetworks(ip, ranges), true, ip)
  }
  for (const ip of [null, "", "192.30.251.255", "192.31.0.0", "2a0a:a448::", "::ffff:192.30.252.2", "bad"]) {
    assert.equal(inNetworks(ip, ranges), false, String(ip))
  }
})

test("generated projects need a signed GitHub delivery and matching default-branch enrollment before scoped work", async t => {
  const child = { id: 42, full_name: "Other-Org/town_ballot.v1", owner: { id: 76543 } }
  const { storage, run: unscoped } = fixture()
  assert.equal((await unscoped.fetch(new Request("https://internal/enqueue", { method: "POST", body: "{}" }))).status, 400)
  const names = [], tokens = [], commands = [], statuses = []
  const env = {
    APP_KEY: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey,
    WEBHOOK_SECRET: "parent-key", CFBOX_TOKEN: "service-fixture",
    CFBOX: { fetch: async (_, init) => {
      commands.push(atob(init.headers["x-cfbox-cmd"]))
      return new Response()
    } },
    RUNS: { idFromName: n => n, get: name => {
      names.push(name)
      return { fetch: (url, init) => new Runs({ storage }, env).fetch(new Request(url, init)) }
    } }
  }
  const enroll = id => worker.fetch(new Request("https://worker.test/connect/" + id, { method: "POST" }), env)
  assert.equal((await enroll(repository.id)).status, 400)
  const response = await enroll(child.id)
  assert.equal(response.headers.get("cache-control"), "no-store")
  const { secret, nonce } = await response.json()
  const another = await (await enroll(child.id)).json()
  assert.notEqual(another.nonce, nonce)
  assert.notEqual(another.secret, secret)
  const deliver = (data, { key = secret, id = child.id, kind = "push", address = "192.30.252.3" } = {}) => {
    const body = JSON.stringify({ repository: child, ...data })
    const signature = "sha256=" + createHmac("sha256", key).update(body).digest("hex")
    return worker.fetch(new Request(`https://worker.test/github/${id}/${nonce}`, {
      method: "POST", body, headers: { "x-github-event": kind, "x-hub-signature-256": signature, "cf-connecting-ip": address }
    }), env)
  }
  const files = Object.fromEntries(["ci/run.sh", "ci/verify.sh", ".smithers/ci.ts", ".smithers/bun.lock"].map(f => [f, "a".repeat(64)]))
  const installed = { id: 987654, app_id: 4163546, account: { id: child.owner.id, login: "Other-Org" },
    permissions: { contents: "read", statuses: "write" } }
  let ready = false
  const config = { version: 1, profile: "minimal", github: { repositoryId: 42, nonce: another.nonce }, files }
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  globalThis.fetch = async (url, init) => {
    if (url.endsWith("/meta")) return Response.json({ hooks: ["192.30.252.0/22", "2606:50c0::/32"] })
    if (url.endsWith("/installation")) return ready ? Response.json(installed) : new Response(null, { status: 404 })
    if (url.endsWith("/access_tokens")) {
      assert.equal(url, "https://api.github.com/app/installations/987654/access_tokens")
      tokens.push(JSON.parse(init.body))
      return Response.json({ token: "scoped" })
    }
    if (url === "https://api.github.com/repos/Other-Org/town_ballot.v1/contents/.scaffold-tevm.json") {
      assert.equal(init.method, "GET")
      const content = Buffer.from(JSON.stringify(config))
      return Response.json({ type: "file", size: content.length, encoding: "base64", content: content.toString("base64") })
    }
    if (url === "https://github.com/Other-Org/town_ballot.v1.git/git-upload-pack") return new Response("00000008NAK\nPACK")
    assert.equal(url, "https://api.github.com/repos/Other-Org/town_ballot.v1/statuses/" + sha)
    statuses.push(JSON.parse(init.body))
    return Response.json({})
  }
  const event = { ref: push.ref, after: sha }
  assert.equal((await deliver(event, { key: another.secret })).status, 401)
  assert.equal((await deliver(event, { key: env.WEBHOOK_SECRET })).status, 401)
  assert.equal((await deliver(event, { id: 43 })).status, 401)
  assert.equal((await deliver(event, { address: "192.0.2.1" })).status, 403)
  assert.equal((await deliver({}, { kind: "ping" })).status, 428)
  assert.equal((await deliver(event)).status, 428)
  ready = true
  assert.equal((await deliver({}, { address: "2606:50c0::1", kind: "ping" })).status, 200)
  for (const patch of [{ id: 43 }, { owner: { id: 1 } }, { full_name: "other/town-ballot" }, { full_name: "evmts/../app" }]) {
    assert.equal((await deliver({ ...event, repository: { ...child, ...patch } })).status, 403)
  }
  assert.deepEqual(tokens, [])
  assert.equal((await deliver(event)).status, 403)
  config.github.nonce = nonce
  config.profile = "arbitrary"
  assert.equal((await deliver(event)).status, 403)
  config.profile = "minimal"
  assert.deepEqual(names, [])
  const pull = { action: "opened", installation: { id: 111 }, pull_request: { number: 9, head: { sha }, base: { repo: child } } }
  assert.equal((await deliver(pull, { kind: "pull_request" })).status, 202)
  assert.equal((await deliver(event)).status, 202)
  assert.deepEqual(names, ["42/pr-9/" + sha, "42/push/" + sha])
  assert.equal((await storage.get("queue"))[0].project.installation, 987654)
  assert.doesNotMatch(JSON.stringify(await storage.get("queue")), new RegExp(secret + "|" + nonce))
  await new Runs({ storage }, env).alarm()
  assert.ok(tokens.slice(0, -1).every(tok => Object.keys(tok.permissions).join() === "contents"))
  assert.ok(tokens.every(tok => tok.repository_ids.join() === "42"))
  assert.deepEqual(tokens.at(-1).permissions, { contents: "read", statuses: "write" })
  assert.deepEqual(commands.map(s => s.split(" ").at(-1)).sort(), ["budget", "graph", "scaffold"])
  assert.ok(statuses.every(s => s.target_url.startsWith("https://github.com/Other-Org/town_ballot.v1/") && s.context.startsWith("smithers/pr-9/")))
})

test("a personal installation needs matching account, app, permissions and active access", async t => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  const env = { APP_KEY: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey }
  const project = { repo: "Alex/starters", ownerId: 100, repositoryId: 99 }
  const installed = { id: 8484, app_id: 4163546, account: { id: 100, login: "alex", type: "User" },
    permissions: { contents: "write", statuses: "write" } }
  let result = installed
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "https://api.github.com/repos/Alex/starters/installation")
    assert.equal(init.redirect, "manual")
    return Response.json(result)
  }
  assert.equal(await lookupInstallation(env, project), installed.id)
  for (const patch of [{ suspended_at: "2026-12-01" }, { permissions: { contents: "read", statuses: "read" } }]) {
    result = { ...installed, ...patch }
    assert.equal(await lookupInstallation(env, project), undefined)
  }
  for (const patch of [{ app_id: 0 }, { id: -1 }, { account: { id: 100, login: "another" } }]) {
    result = { ...installed, ...patch }
    await assert.rejects(lookupInstallation(env, project), /does not match/)
  }
  await assert.rejects(github(env, project), /Missing installation/)
})

test("one account shares four runs and a daily limit across its repositories, without blocking another account", async t => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  const events = captureEvents(t)
  const statuses = [], boxes = new Set(), objects = new Map()
  let done = false
  globalThis.fetch = async (url, init) => {
    if (url.endsWith("/access_tokens")) return Response.json({ token: "scoped" })
    if (url.endsWith("/git-upload-pack")) return new Response("00000008NAK\nPACK")
    const { context, state, description } = JSON.parse(init.body)
    statuses.push({ sha: url.slice(-40), context, state, description })
    return Response.json({})
  }
  const env = {
    APP_KEY: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey, CFBOX_TOKEN: "service-fixture",
    CFBOX: { fetch: async (url, { method }) => {
      if (method === "POST") boxes.add(new URL(url).searchParams.get("id"))
      return method === "POST" ? new Response() : Response.json(done ? { status: "completed", code: 0, secs: 1 } : { status: "running" })
    } },
    RUNS: { idFromName: name => name, get: name => {
      if (!objects.has(name)) {
        const storage = memory()
        storage.transaction = fn => fn(storage)
        objects.set(name, { storage, run: new Runs({ storage }, env) })
      }
      const { run } = objects.get(name)
      return { fetch: (url, init) => run.fetch(new Request(url, init)), alarm: () => run.alarm() }
    } }
  }
  const start = async (letter, ownerId = 7) => {
    const sha = letter.repeat(40), run = env.RUNS.get(letter)
    const project = { repositoryId: 40 + letter.charCodeAt(0) % 2, repo: "Any/app", ownerId, installation: 5, profile: "minimal" }
    await run.fetch("https://internal/enqueue", { method: "POST", body: JSON.stringify({ sha, source: "push", digest: letter, project }) })
    await run.alarm()
    return { run, reported: () => statuses.filter(s => s.sha === sha) }
  }
  const runs = []
  for (const letter of "abcd") runs.push(await start(letter))
  assert.equal(boxes.size, 12)
  const fifth = await start("e")
  assert.equal(boxes.size, 12)
  assert.deepEqual(fifth.reported().map(s => [s.state, s.description]), Array(3).fill(["pending", "Waiting for other checks on this account"]))
  await start("f", 8)
  assert.equal(boxes.size, 15)

  done = true
  await runs[0].run.alarm()
  await fifth.run.alarm()
  assert.equal(boxes.size, 18)
  assert.ok(fifth.reported().slice(3).every(s => s.state === "pending" && s.description.startsWith("Cloudflare Sandbox")))
  await fifth.run.alarm()
  assert.equal(fifth.reported().filter(s => s.state === "success").length, 3)

  // A run that never reported back gives its place up when its lease ends.
  const { storage } = objects.get("account/7")
  const usage = await storage.get("usage")
  assert.equal(usage.started, 5)
  assert.equal(Object.keys(usage.running).length, 3)
  await storage.put("usage", { ...usage, running: { x: 1, y: 1, z: 1, w: 1 } })
  await start("1")
  assert.equal(boxes.size, 21)

  await storage.put("usage", { ...usage, running: {}, started: 100 })
  const over = await start("2")
  assert.equal(boxes.size, 21)
  assert.ok(over.reported().slice(3).every(s => s.state === "error" && s.description.startsWith("Daily limit of 100 runs")))
  assert.equal(over.reported().length, 6)
  await storage.put("usage", { ...usage, running: {}, started: 100, day: usage.day - 1 })
  await start("3")
  assert.equal(boxes.size, 24)

  // Without the counter nothing starts, and the commit still gets a result.
  const { run: counter } = objects.get("account/7")
  counter.fetch = async () => { throw Error("offline") }
  const stuck = await start("4")
  await stuck.run.alarm()
  assert.deepEqual([...new Set(stuck.reported().map(s => s.state))], ["pending"])
  const active = objects.get("4").storage
  const long = Date.now() - 31 * 60_000
  // A long wait is no reason to give up at the first failure.
  await active.put("active", { ...await active.get("active"), started: long })
  await stuck.run.alarm()
  assert.ok(await active.get("active"))
  await active.put("active", { ...await active.get("active"), unavailable: long })
  await stuck.run.alarm()
  assert.equal(stuck.reported().filter(s => s.state === "error").length, 3)
  assert.equal((await active.get("queue")).length, 0)
  assert.equal(boxes.size, 24)
  assert.deepEqual(events.filter(e => e.event === "ci.run.waiting").map(e => e.reason),
    ["wait", "daily", "unavailable"])
  assert.ok(events.some(e => e.event === "ci.account.failed" && e.phase === "admit"))
  assert.equal(events.at(-1).errors, 3)
  assert.doesNotMatch(JSON.stringify(events), /offline|Any\/app/)

  // A deadline error belongs to the check, even if the publication succeeds.
  const overdue = objects.get("b").storage
  await overdue.put("active", { ...await overdue.get("active"), started: long })
  await runs[1].run.alarm()
  assert.deepEqual(runs[1].reported().slice(3).map(s => s.state), ["error", "error", "error"])
  assert.ok(runs[1].reported().slice(3).every(s => s.description.startsWith("Sandbox deadline exceeded")))
  assert.equal(events.at(-1).event, "ci.run.finished")
  assert.equal(events.at(-1).failures, 0)
  assert.equal(events.at(-1).errors, 3)
  assert.equal(boxes.size, 24)
})

test("queue storage failures rethrow the original error even if reporting fails", async t => {
  const { run, storage } = fixture()
  const error = new Error("PRIVATE_MESSAGE")
  error.name = "PRIVATE_NAME"
  storage.get = async () => { throw error }
  const events = captureEvents(t)
  await assert.rejects(run.alarm(), e => e === error)
  assert.deepEqual(events, [{ level: "error", event: "ci.alarm.failed", issue: "Worker error" }])
  console.error.mock.mockImplementation(() => { throw new Error("log sink unavailable") })
  await assert.rejects(run.alarm(), e => e === error)
})

test("a polling fault preserves the same job and redacts thrown values across alarms", async t => {
  const events = captureEvents(t)
  let failure
  const env = { CFBOX: { fetch: async () => { throw failure } } }
  const { storage, run } = fixture(env)
  const job = { name: "budget", pending: true, submitted: true, id: "a".repeat(32) }
  await storage.put("queue", [{ sha, source: "push" }])
  await storage.put("active", { sha, started: Date.now(), admitted: true, checks: [job] })
  let count = 0
  for (const reason of [null, "PRIVATE_STRING", {
    name: "PRIVATE_NAME", message: "GitHub 503 PRIVATE_DETAIL", stack: "error\nPRIVATE_FRAME",
  }, { get message() { throw new Error("PRIVATE_GETTER") } }]) {
    failure = reason
    await run.alarm()
    count++
    const saved = (await storage.get("active")).checks[0]
    assert.deepEqual(saved, { ...job, retries: count, issue: "Worker error" })
    assert.deepEqual(events.at(-1), {
      level: "error", event: "ci.check.retry", phase: "poll", issue: "Worker error",
      check: "budget", jobId: job.id, resultAgeMs: null, retries: count,
    })
  }
  assert.equal(events.length, 4)
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE/)
})

test("a failed lease release never replays finished work and an old queue has unknown age", async t => {
  const events = captureEvents(t)
  const { run, storage } = fixture()
  await storage.put("queue", [{ sha }])
  await storage.put("active", { admitted: true, checks: [{ published: true, result: "success" }] })
  run.account = async () => { throw new Error("PRIVATE_RELEASE") }
  await run.alarm()
  assert.deepEqual(events, [
    { level: "error", event: "ci.account.failed", phase: "release", issue: "Worker error" },
    { level: "info", event: "ci.run.finished", ageMs: null, retries: 0, failures: 0, errors: 0 },
  ])
  assert.equal(await storage.get("active"), undefined)
  assert.deepEqual(await storage.get("queue"), [])
})

test("an idle cleanup never reports a second completion or discards newly queued work", async t => {
  const events = captureEvents(t)
  const { run, storage } = fixture()
  await storage.put("seen:old", true)
  await run.alarm()
  assert.equal(await storage.get("seen:old"), undefined)
  await storage.put("seen:new", true)
  storage.transaction = async fn => {
    await storage.put("queue", [{ sha }])
    return fn(storage)
  }
  await run.alarm()
  assert.equal(await storage.get("seen:new"), true)
  assert.deepEqual(await storage.get("queue"), [{ sha }])
  assert.deepEqual(events, [])
})
