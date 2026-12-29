import assert from "node:assert/strict"
import { test } from "node:test"
import { execFileSync } from "node:child_process"
import { inspect, snapshot, watch } from "./status.mjs"
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { checkRepo, connect, originRepo, preflight } from "./connect.mjs"

const repo = "another-account/my-project"
const manifest = ".scaffold-tevm.json"
const sha = "a".repeat(40)
const bot = { id: 297525718, login: "smitherspreviewrelease[bot]" }
const checks = (event = "push", state = "pending", middle = "graph") =>
  ["scaffold", middle, "budget"].map(name => ({ context: "smithers/" + event + "/" + name, state, creator: bot }))
const missing = () => Object.assign(Error("Not Found"), { httpStatus: 404 })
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
  writeFileSync(join(dir, manifest), JSON.stringify({ version: 1, name: "my-project", profile: "app", files }))
  writeFileSync(join(dir, ".env"), "private")
  const calls = [], hooks = []
  const project = { full_name: repo, default_branch: "trunk", id: 42, private: true, owner: { id: 54321 }, permissions: { admin: true } }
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
    if (program === "git" && args[0] === "rev-parse") return sha
    if (program === "git" && args[0] === "push") project.pushed = true
    if (program === "git" && args[0] === "init") mkdirSync(join(dir, ".git"))
    if (program === "git" && args[0] === "branch") return "main"
    if (program === "gh" && args[1] === "user") return JSON.stringify({ login: project.login ?? "another-account" })
    if (program === "git" && args[0] === "remote") return project.remote ?? "git@github.com:" + repo + ".git"
    if (program !== "gh" || args[0] !== "api") return ""
    if (args[1].startsWith("users/")) {
      if (args[1] !== "users/another-account") throw missing()
      return JSON.stringify({ login: "Another-Account", type: project.ownerType ?? "User" })
    }
    if (args.includes("--jq")) {
      if (project.error) throw project.error
      if (!project.taken) throw missing()
      return project.taken
    }
    if (args[1].includes("/commits/")) {
      assert.ok(project.pushed)
      assert.equal(args[1], "repos/" + repo + "/commits/" + sha + "/statuses?per_page=100")
      assert.ok(args.includes("--paginate") && args.includes("--slurp"))
      return JSON.stringify([project.checks ?? checks()])
    }
    if (args[1].endsWith("/contents/" + manifest)) {
      if (!project.pushed && !project.content) throw missing()
      const data = project.content ?? readFileSync(join(dir, manifest), "utf8")
      return JSON.stringify({ type: "file", size: data.length, encoding: "base64", content: Buffer.from(data).toString("base64") })
    }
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
  return { dir, project, hooks, calls, run, request, connect: (options, target = undefined) => connect(dir, target, { run, request, ...options }) }
}

test("publish only verified files, activate a private webhook before pushing, and reconnect idempotently", async t => {
  const s = setup(t)
  await s.connect({ publish: true })
  const [hook] = s.hooks
  assert.deepEqual(hook.events, ["push", "pull_request"])
  assert.equal(hook.config.insecure_ssl, "0")
  assert.match(s.calls.join("\n"), /gh repo create another-account\/my-project --private.*--method POST.*git push -u origin main/s)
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
  for (const name of ["evmts/../test", "other/..", "evmts/scaffold-tevm-eth", "https://github.com/evmts/app"]) {
    assert.throws(() => checkRepo(name))
  }
  writeFileSync(join(s.dir, "ci/run.sh"), "changed")
  await assert.rejects(s.connect({ publish: true }), /unchanged/)
  assert.deepEqual(s.calls, [])
  s.project.permissions.admin = false
  await assert.rejects(s.connect(), /administer/)
  assert.deepEqual(s.hooks, [])
})

test("open the installer once and wait for approval before pushing the new repository", async t => {
  const s = setup(t)
  s.project.ping = 428
  const opened = []
  let attempts = 0
  const result = await s.connect({ publish: true, install: target => opened.push(target), wait: async () => {
    assert.doesNotMatch(s.calls.join("\n"), /git push/)
    if (++attempts === 2) s.project.ping = 200
  } })
  assert.equal(result.repo, repo)
  assert.deepEqual(opened, [repo])
  assert.equal(attempts, 2)
  assert.match(s.calls.at(-1), /commits\/a{40}\/statuses/)
  assert.equal(result.checks.state, "pending")
})

test("resume after organization approval without recreating the repository or signing key", async t => {
  const s = setup(t)
  s.project.ping = 428
  await assert.rejects(s.connect({ publish: true, install() {}, wait() {} }, repo), /Waiting for GitHub/)
  s.project.ping = 200
  await s.connect({ publish: true, install: () => assert.fail("already approved") })
  for (const match of ["gh repo create", "git push", "--input -"]) {
    assert.equal(s.calls.filter(line => line.includes(match)).length, 1)
  }
})

test("origin inference accepts GitHub SSH and HTTPS and refuses ambiguous remotes", async t => {
  for (const prefix of ["git@github.com:", "https://github.com/", "ssh://git@github.com/"]) {
    assert.equal(originRepo(prefix + "Org-X/Demo_1.2.git"), "Org-X/Demo_1.2")
  }
  for (const bad of ["https://other.com/x/y", "git@github.com:org/..", "ssh://git@github.com/org/a/b", "https://github.com/org/name?token"]) {
    assert.throws(() => originRepo(bad))
  }
  const s = setup(t)
  await assert.rejects(s.connect({}, "Other/repo"), /origin must point/)
  assert.equal(s.hooks.length, 0)
  await s.connect({}, repo.toUpperCase())
  assert.equal(s.hooks.length, 1)
})

test("a taken repository name stops before anything is created, and a moved one is free", async t => {
  const s = setup(t)
  s.project.taken = "Another-Account/my-project"
  await assert.rejects(s.connect({ publish: true }), /another-account\/my-project already exists.*resume an interrupted publish.*bun run ci:connect in its checkout/)
  await assert.rejects(s.connect({ publish: true }, "anothr-account/my-project"), /GitHub owner anothr-account/)
  assert.doesNotMatch(s.calls.join("\n"), /repo create|git init/)
  s.project.taken = "another-account/renamed"
  assert.equal((await s.connect({ publish: true })).repo, repo)
  assert.throws(() => preflight(".", undefined, "app", (_, program) => { throw Error("Run gh auth login " + program) }), /gh auth login gh/)
})

test("only a 404 permits creation and a personal destination stays pinned across account switches", async t => {
  const s = setup(t)
  for (const code of [401, 403, 429, 500, undefined]) {
    s.project.error = Object.assign(Error("interrupted"), { httpStatus: code })
    await assert.rejects(s.connect({ publish: true }), /interrupted/)
  }
  delete s.project.error
  const target = preflight(s.dir, undefined, "my-project", s.run)
  s.project.login = "changed"
  await assert.rejects(s.connect({ publish: true }, target), /Sign in as another-account/)
  assert.doesNotMatch(s.calls.join("\n"), /repo create|git init/)
  s.project.ownerType = "Organization"
  assert.equal(preflight(s.dir, target, "unused", s.run), repo)
})

test("abort if the manifest, remote or repository changes during approval", async t => {
  for (const [change, error] of [
    [s => writeFileSync(join(s.dir, manifest), "{}"), /Manifest changed/],
    [s => { s.project.remote = "git@github.com:other/folder.git" }, /Git state changed/],
    [s => { s.project.remote = "git@github.com:" + repo + ".git\ngit@github.com:other/folder.git" }, /GitHub.com origin/],
    [s => { s.project.private = false }, /destination changed/]
  ]) {
    const s = setup(t)
    s.project.ping = 428
    await assert.rejects(s.connect({ publish: true, install() { change(s); s.project.ping = 200 }, wait() {} }), error)
    assert.doesNotMatch(s.calls.join("\n"), /git add|git commit|git push/)
  }
})

test("a ping without a matching opt-in on the default branch is never reported as active", async t => {
  const s = setup(t)
  assert.match((await s.connect()).problem, /Commit .scaffold-tevm.json on trunk/)
  assert.match((await s.connect()).problem, /push it to activate/)
  const current = readFileSync(join(s.dir, manifest), "utf8")
  s.project.content = current.replace(/"repositoryId": 42/, '"repositoryId": 314')
  assert.match((await s.connect()).problem, /does not match/)
  s.project.content = current.replace("c".repeat(32), "d".repeat(32))
  assert.match((await s.connect()).problem, /does not match/)
  s.project.content = "{}"
  assert.match((await s.connect()).problem, /generated CI manifest/)
  s.project.content = current
  assert.equal((await s.connect()).problem, undefined)
  assert.equal(s.hooks.length, 1)
  assert.doesNotMatch(s.calls.join("\n"), /git add|git commit|git push/)
})

test("publish waits for all three receipts and gives safe recovery after a partial or failed first push check", async t => {
  const s = setup(t)
  s.project.checks = checks().slice(1)
  const result = await s.connect({ publish: true, wait(ms) {
    assert.equal(ms, 2000)
    s.project.checks = checks()
  } })
  assert.equal(result.checks.sha, sha)
  assert.equal(result.checks.state, "pending")
  for (const rows of [checks().slice(1), checks("push", "error")]) {
    const stalled = setup(t)
    stalled.project.checks = rows
    await assert.rejects(stalled.connect({ publish: true, wait() {} }), /Published https:.*\n.*\n.*(missing|error).*ci:status.*No need to publish again/s)
    assert.equal(stalled.calls.filter(c => c.startsWith("git push")).length, 1)
    assert.equal(stalled.calls.filter(c => c.includes("statuses?")).length, rows.length === 3 ? 1 : 16)
  }
})

test("paginated status history, a newer pending run and conflicting publishers cannot falsely pass", () => {
  const target = { repo, sha, profile: "minimal", event: "push" }
  const success = checks("push", "success")
  const rows = first => snapshot(() => [[...checks("pr-11", "success"), ...first], success], target)
  assert.equal(rows([]).state, "success")
  assert.equal(rows([checks()[0]]).state, "pending")
  assert.equal(rows([checks("push", "failure")[0]]).state, "failure")
  const conflict = rows([{ ...success[0], context: "Smithers/Push/Scaffold", creator: { ...bot, id: 1 } }])
  assert.equal(conflict.state, "failure")
  assert.equal(conflict.checks[0].state, "conflict")
  assert.equal(snapshot(() => [success], { ...target, profile: "full" }).state, "missing")
  assert.throws(() => snapshot(() => [success], { ...target, sha: "main" }), /full Git commit/)
  assert.throws(() => snapshot(() => { throw missing() }, target), /pushed this commit/)
})

test("read-only PR watch follows the original head on the base repo and ignores push checks", async t => {
  const s = setup(t)
  await s.connect()
  s.project.pushed = true
  delete s.project.permissions
  const routes = [], updates = []
  let attempts = 0
  const api = route => {
    routes.push(route)
    if (route === "/pulls/19") return { base: { repo: { id: 42 } }, head: { sha } }
    if (route.startsWith("/commits/")) {
      assert.ok(route.includes(sha))
      return [[...checks("push", "failure"), ...checks("pr-19", ++attempts >= 3 ? "success" : "pending")]]
    }
    return JSON.parse(s.run(s.dir, "gh", ["api", "repos/" + repo + route]))
  }
  const result = await inspect(api, repo, () => assert.fail("local HEAD used for a PR"), "19", {
    mode: "wait", wait: () => {}, progress: message => updates.push(message)
  })
  assert.equal(result.state, "success")
  assert.equal(result.event, "pr-19")
  assert.equal(updates.length, 1)
  assert.equal(routes.filter(route => route === "/pulls/19").length, 1)
  assert.equal(routes.some(route => route.includes("hooks")), false)
  assert.throws(() => inspect(route => route === "/pulls/19" ? { base: { repo: { id: 1 } } } : api(route),
    repo, () => sha, "19", {}), /base does not match/)
  const timeout = await watch(() => [checks()], { repo, sha, event: "push", profile: "app" }, { mode: "wait", wait() {} })
  assert.equal(timeout.state, "pending")
})

test("first publish creates a real clean Git commit with no local additions and watches its exact SHA", async t => {
  const s = setup(t)
  const remote = join(s.dir, "upstream.git")
  const git = (...args) => execFileSync("git", args, { cwd: s.dir, encoding: "utf8", env: {
    ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_AUTHOR_NAME: "CI", GIT_AUTHOR_EMAIL: "ci@example.invalid",
    GIT_COMMITTER_NAME: "CI", GIT_COMMITTER_EMAIL: "ci@example.invalid"
  } }).trim()
  git("init", "--bare", "-q", "-b", "main", remote)
  const result = await s.connect({ publish: true, run(cwd, program, args, input) {
    if (program === "git") {
      if (args[0] === "push") return git("push", "-q", remote, "main")
      return git(...args)
    }
    if (args[1]?.includes("/statuses?")) {
      assert.ok(args[1].includes(git("--git-dir", remote, "rev-parse", "main")))
      return JSON.stringify([checks()])
    }
    return s.run(cwd, program, args, input)
  } })
  assert.equal(git("rev-parse", "HEAD"), result.checks.sha)
  assert.deepEqual(git("--git-dir", remote, "ls-tree", "-r", "--name-only", "main").split("\n"),
    [manifest, ".smithers/bun.lock", ".smithers/ci.ts", "ci/run.sh", "ci/verify.sh"])
  assert.doesNotMatch(git("--git-dir", remote, "show", "main:" + manifest), /dddddddd/)
})
