// This module runs in a dedicated Worker. Repository code runs only inside cfbox.
// Never execute project configuration or publish untrusted output in this process.
import { createHmac, createHash, sign, timingSafeEqual } from "node:crypto"
import { isIP } from "node:net"
import { gzipSync } from "node:zlib"
import { Buffer } from "node:buffer"

import { appId as app, source as parent, validRepo, installUrl } from "./github.mjs"

// The source factory's own installation. Every generated project's delivery
// resolves the installation of its repository from GitHub.
const parentInstallation = 184815774
// All accounts share one sandbox pool. Each run uses three sandboxes.
const limits = { running: 4, daily: 100, lease: 30 * 60_000 }
const jobs = { scaffold: 600, factory: 720, graph: 600, budget: 300 }
const validSha = sha => typeof sha === "string" && /^[0-9a-f]{40}$/.test(sha) && !/^0+$/.test(sha)
const redeliveryWindow = 7 * 86400_000

// Issuance is public, so reject non-GitHub senders before minting even a
// read-only token. Refresh the published delivery ranges at most hourly.
// Bootstrap from GitHub's /meta hooks on 2026-12-28 if the unauthenticated
// API is rate limited at a Cloudflare edge. HMAC and opt-in are still required.
const bootstrapHooks = [
  "9.234.106.48/28", "9.234.98.160/28", "9.234.98.176/28", "192.30.252.0/22",
  "185.199.108.0/22", "140.82.112.0/20", "143.55.64.0/20", "2a0a:a440::/29", "2606:50c0::/32"
]
let networks = { hooks: bootstrapHooks, expires: 0 }

function integer(address, family) {
  if (family === 4) return address.split(".").reduce((n, v) => (n << 8n) + BigInt(v), 0n)
  const [left, right] = address.split("::").map(side => side ? side.split(":") : [])
  const groups = right ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right] : left
  return groups.reduce((n, v) => (n << 16n) + BigInt("0x" + v), 0n)
}

export function inNetworks(address, hooks) {
  const family = isIP(address ?? "")
  if (!family || (family === 6 && /[.%]/.test(address))) return false
  const value = integer(address, family)
  return hooks.some(range => {
    const [ip, prefix] = range.split("/")
    const bits = family === 4 ? 32 : 128
    if (isIP(ip) !== family || !Number.isInteger(+prefix) || +prefix <= 0 || +prefix > bits) return false
    const shift = BigInt(bits - Number(prefix))
    return (value >> shift) === (integer(ip, family) >> shift)
  })
}

async function fromGitHub(request) {
  const address = request.headers.get("cf-connecting-ip")
  if (!address || request.headers.has("cf-worker")) return false
  if (Date.now() >= networks.expires) {
    try {
      const response = await fetch("https://api.github.com/meta", {
        headers: { "user-agent": "scaffold-tevm-smithers-ci" }, redirect: "error",
        signal: AbortSignal.timeout(1800), cf: { cacheEverything: true, cacheTtl: 3600 }
      })
      if (!response.ok) throw Error("GitHub " + response.status)
      const { hooks } = await response.json()
      if (!Array.isArray(hooks) || !hooks.length || !hooks.every(s => typeof s === "string")) throw Error("Invalid hooks")
      networks = { hooks, expires: Date.now() + 3600_000 }
    } catch {
      networks.expires = Date.now() + 300_000
      console.warn("GitHub metadata unavailable, retaining the last reviewed webhook ranges")
    }
  }
  return inNetworks(address, networks.hooks)
}

// Only a new, server-generated enrollment ID can be issued. Publishing this
// ID in the default branch authorizes that exact webhook for that repository.
// The signing key is never stored in Git, Durable Objects or a sandbox.
function signingKey(env, path) {
  return createHmac("sha256", env.WEBHOOK_SECRET).update("scaffold-tevm-ci:v1:" + path).digest("hex")
}

function issue(env, id) {
  if (!Number.isSafeInteger(id) || id <= 0 || id === parent.repositoryId || !env.WEBHOOK_SECRET) {
    return new Response(null, { status: 400 })
  }
  const nonce = crypto.randomUUID().replaceAll("-", "")
  const path = `/github/${id}/${nonce}`
  return Response.json({ nonce, secret: signingKey(env, path) }, { headers: { "cache-control": "no-store" } })
}

export function eventTarget(kind, body, { repositoryId, repo } = parent) {
  if (body?.repository?.id !== repositoryId || body.repository.full_name !== repo) return
  if (kind === "push" && !body.deleted && /^refs\/(heads|tags)\/.+/.test(body.ref) && validSha(body.after)) {
    return { sha: body.after, source: "push" }
  }
  if (kind !== "pull_request" || !["opened", "synchronize", "reopened", "ready_for_review"].includes(body.action)) return
  const pr = body.pull_request
  if (pr?.base?.repo?.id !== repositoryId || !Number.isSafeInteger(pr.number) || pr.number < 1 || !validSha(pr.head?.sha)) return
  return { sha: pr.head.sha, source: "pr-" + pr.number }
}

export default {
  async fetch(request, env) {
    if (request.method !== "POST") return new Response(null, { status: 404 })
    const path = new URL(request.url).pathname
    const enrollment = /^\/connect\/([1-9]\d{0,15})$/.exec(path)
    if (enrollment) return issue(env, Number(enrollment[1]))
    const child = /^\/github\/([1-9]\d{0,15})\/([0-9a-f]{32})$/.exec(path)
    if (!child && path !== "/github") return new Response(null, { status: 404 })
    const signature = request.headers.get("x-hub-signature-256")
    if (!env.WEBHOOK_SECRET || !/^sha256=[a-f0-9]{64}$/.test(signature)) return new Response(null, { status: 401 })
    if (+request.headers.get("content-length") > 25 * 1024 * 1024) return new Response(null, { status: 413 })
    const bytes = Buffer.from(await request.arrayBuffer())
    const key = child ? signingKey(env, path) : env.WEBHOOK_SECRET
    const mac = createHmac("sha256", key).update(bytes).digest()
    if (!timingSafeEqual(mac, Buffer.from(signature.slice(7), "hex"))) return new Response(null, { status: 401 })
    const kind = request.headers.get("x-github-event")
    let payload
    try { payload = JSON.parse(bytes.toString()) } catch { return new Response(null, { status: 400 }) }
    let project = parent
    if (child) {
      const repositoryId = Number(child[1])
      const repo = payload?.repository?.full_name
      const ownerId = payload?.repository?.owner?.id
      if (!Number.isSafeInteger(repositoryId) || repositoryId === parent.repositoryId ||
        payload?.repository?.id !== repositoryId || !validRepo(repo) ||
        !Number.isSafeInteger(ownerId) || ownerId <= 0) {
        return new Response(null, { status: 403 })
      }
      try {
        if (!await fromGitHub(request)) return new Response(null, { status: 403 })
      } catch {
        return new Response(null, { status: 503 })
      }
      project = { repositoryId, repo, ownerId }
    }
    const target = eventTarget(kind, payload, project)
    if (kind !== "ping" && !target) return new Response(null, { status: 204 })
    if (child) {
      try {
        // GitHub authenticates the installation for the *base* repository.
        // Never accept a client-supplied installation or a fork's account.
        const access = await lookupInstallation(env, project)
        if (!access) return Response.json({ install: installUrl }, { status: 428 })
        project.installation = access
        if (kind === "ping") return new Response("pong")
        const client = await github(env, project, true)
        // Only trust the default branch's opt-in, even on fork PRs.
        const profile = await client.authorize(child[2])
        if (!profile) return new Response(null, { status: 403 })
        project.profile = profile
      } catch (error) {
        return new Response(null, { status: error.name === "InvalidOwner" ? 403 : 503 })
      }
    }
    if (kind === "ping") return new Response("pong")
    target.project = project
    // The signature covers the payload, not the delivery header.
    const digest = createHash("sha256").update(bytes).digest("hex")
    const name = (child ? project.repositoryId + "/" : "") + target.source + "/" + target.sha
    const object = env.RUNS.get(env.RUNS.idFromName(name))
    return object.fetch("https://internal/enqueue", { method: "POST", body: JSON.stringify({ ...target, digest }) })
  }
}

const jwtPart = obj => Buffer.from(JSON.stringify(obj)).toString("base64url")
function appToken(env) {
  const now = Math.floor(Date.now() / 1000)
  const claims = jwtPart({ alg: "RS256", typ: "JWT" }) + "." + jwtPart({ iat: now - 60, exp: now + 480, iss: app })
  return claims + "." + sign("RSA-SHA256", Buffer.from(claims), env.APP_KEY).toString("base64url")
}

export async function lookupInstallation(env, { repo, ownerId }) {
  const response = await fetch(`https://api.github.com/repos/${repo}/installation`, {
    method: "GET", redirect: "manual", signal: AbortSignal.timeout(2200),
    headers: { "user-agent": "scaffold-tevm-smithers-ci", authorization: "Bearer " + appToken(env),
      accept: "application/vnd.github+json" }
  })
  if (response.status === 404) return
  if (!response.ok) throw Error("GitHub " + response.status)
  const found = await response.json()
  if (found.app_id !== app || found.account?.id !== ownerId ||
    found.account?.login?.toLowerCase() !== repo.split("/")[0].toLowerCase() ||
    !Number.isSafeInteger(found.id) || found.id < 1) {
    throw Object.assign(Error("Installation does not match repository owner"), { name: "InvalidOwner" })
  }
  if (found.suspended_at || !["read", "write"].includes(found.permissions?.contents) || found.permissions?.statuses !== "write") return
  return found.id
}

export async function github(env, project = parent, readOnly = false) {
  const { repo, repositoryId } = project
  const installation = project.installation ?? (repositoryId === parent.repositoryId ? parentInstallation : undefined)
  if (!Number.isSafeInteger(installation) || installation <= 0) throw Error("Missing installation")
  const jwt = appToken(env)
  const api = async (path, token, data) => {
    const response = await fetch("https://api.github.com/" + path, {
      method: data ? "POST" : "GET", redirect: "manual", signal: AbortSignal.timeout(readOnly ? 2200 : 15000),
      headers: { "user-agent": "scaffold-tevm-smithers-ci", authorization: "Bearer " + token,
        "content-type": "application/json", accept: "application/vnd.github+json" },
      body: JSON.stringify(data)
    })
    if (!response.ok) throw Error("GitHub " + response.status)
    return response.json()
  }
  const { token } = await api(`app/installations/${installation}/access_tokens`, jwt, {
    repository_ids: [repositoryId], permissions: readOnly ? { contents: "read" } : { contents: "read", statuses: "write" }
  })
  if (!token) throw Error("Installation unavailable")
  if (readOnly) return {
    authorize: async nonce => {
      const file = await api(`repos/${repo}/contents/.scaffold-tevm.json`, token)
      if (file.type !== "file" || file.size > 128 * 1024 || file.encoding !== "base64") return
      let config
      try { config = JSON.parse(Buffer.from(file.content, "base64").toString()) } catch { return }
      if (config?.version === 1 && config.github?.repositoryId === repositoryId && config.github?.nonce === nonce &&
        ["ci/run.sh", "ci/verify.sh", ".smithers/ci.ts", ".smithers/bun.lock"].every(f => /^[0-9a-f]{64}$/.test(config.files?.[f])) &&
        ["full", "app", "minimal"].includes(config.profile)) return config.profile
    }
  }
  return {
    status: async (run, job, state, description) => {
      await api(`repos/${repo}/statuses/${run.sha}`, token, {
        context: `smithers/${run.source}/${job.name}`, state, description: description.slice(0, 140),
        target_url: `https://github.com/${repo}/blob/${run.sha}/ci/README.md#${job.name}`
      })
    },
    checkout: async sha => {
      if (!validSha(sha)) throw Error("Invalid revision")
      // Git smart HTTP, depth two. No side bands, credentials, remotes or checkout hooks in the input.
      const want = `want ${sha} ofs-delta no-progress\n`
      const response = await fetch(`https://github.com/${repo}.git/git-upload-pack`, {
        method: "POST", redirect: "manual", signal: AbortSignal.timeout(30000),
        headers: { "user-agent": "git/2.47.0", "content-type": "application/x-git-upload-pack-request",
          accept: "application/x-git-upload-pack-result", authorization: "Basic " + btoa("x-access-token:" + token) },
        body: (want.length + 4).toString(16).padStart(4, "0") + want + "000ddeepen 2\n00000009done\n"
      })
      if (!response.ok) throw Error("Checkout HTTP " + response.status)
      const chunks = []
      let size = 0
      for await (const chunk of response.body) {
        size += chunk.length
        if (size > 24 * 1024 * 1024) throw Error("Checkout exceeds 24 MiB")
        chunks.push(chunk)
      }
      return archive(Buffer.concat(chunks))
    }
  }
}

// The cfbox input is one tar member. The Linux Git client verifies the pack and
// the requested SHA before checking out tracked files, including the first parent.
export function archive(bytes) {
  // GitHub's 0034 shallow packet has 52 bytes including the length prefix.
  // Some upload-pack implementations include a newline in a 0035 packet.
  const offset = bytes.indexOf("PACK")
  if (offset < 0 || !/^(?:0034shallow [a-f0-9]{40}|0035shallow [a-f0-9]{40}\n)*00000008NAK\n$/.test(bytes.subarray(0, offset).toString())) {
    throw Error("Invalid Git response")
  }
  const pack = bytes.subarray(offset)
  const header = Buffer.alloc(512)
  header.write("revision.pack")
  header.write("0000600\0", 100)
  header.write("0000000", 108)
  header.write("0000000", 116)
  header.write(pack.length.toString(8).padStart(11, "0"), 124)
  header.write("00000000000", 136)
  header.fill(32, 148, 156)
  header.write("0", 156)
  header.write("ustar\0", 257)
  header.write("00", 263)
  const checksum = header.reduce((n, b) => n + b, 0)
  header.write(checksum.toString(8).padStart(6, "0") + "\0 ", 148)
  return gzipSync(Buffer.concat([header, pack, Buffer.alloc(1024 + (512 - pack.length % 512) % 512)]), { level: 1 })
}

export function command(sha, name) {
  if (!validSha(sha) || !Object.hasOwn(jobs, name)) throw Error("Invalid job")
  return `set -euo pipefail
unset CFBOX_STORE_URL
git init -q source
cd source
git index-pack --stdin < ../revision.pack
git -c advice.detachedHead=false checkout -q --detach ${sha}
test "$(git rev-parse HEAD)" = ${sha}
exec timeout --kill-after=15s ${jobs[name]}s bash ci/run.sh ${name}`
}

function box(env, job, route, body) {
  const headers = { authorization: "Bearer " + env.CFBOX_TOKEN, "x-cfbox-owner": "scaffold-tevm-smithers-ci" }
  if (body) {
    headers["content-type"] = "application/gzip"
    headers["x-cfbox-cmd"] = btoa(command(job.sha, job.name))
  }
  const url = `https://cfbox.willcory10.workers.dev/${route}?id=${job.id}&cpu=4&image=playwright&probe=1`
  return env.CFBOX.fetch(url, {
    method: route === "status" ? "GET" : "POST", redirect: "manual", headers, body,
    signal: AbortSignal.timeout(45000)
  })
}

export function verdict(status) {
  if (status.status === "interrupted" || status.cancelled) return "error"
  if (status.status !== "completed") return
  if (status.artifactError || status.signal || !Number.isInteger(status.code)) return "error"
  return status.code === 0 ? "success" : "failure"
}

// CI delivery telemetry never includes a repository, SHA, URL, provider body
// or exception text. Job IDs are generated by this controller for correlation.
function issueCode(error) {
  try {
    const message = error?.message
    if (typeof message === "string" && /^(GitHub|Checkout HTTP|Submit HTTP|Poll HTTP) [1-5]\d{2}$/.test(message)) {
      return message
    }
  } catch { /* A thrown value can have a failing property getter. */ }
  return "Worker error"
}

function report(level, event, fields) {
  try { console[level](JSON.stringify({ event, ...fields })) } catch { /* reporting must not affect retries */ }
}

function age(started) {
  return Number.isFinite(started) ? Math.max(0, Date.now() - started) : null
}

function checkEvent(job, phase) {
  return {
    check: Object.hasOwn(jobs, job.name) ? job.name : "unknown",
    jobId: /^[a-f0-9]{32}$/.test(job.id) ? job.id : null,
    phase,
    retries: job.retries ?? 0,
    resultAgeMs: age(job.resultAt),
  }
}

// One Durable Object per repository, SHA and source. Pushes and PRs have independent check
// contexts. Serialize multiple deliveries for a single context to prevent stale writes.
export class Runs {
  constructor(state, env) {
    this.store = state.storage
    this.env = env
  }

  // One object per GitHub account counts its runs across repositories. A lease
  // ends by itself, so a lost release cannot block the account.
  async slot({ id, release }) {
    return this.store.transaction(async tx => {
      const now = Date.now(), day = Math.floor(now / 86400_000)
      const usage = await tx.get("usage")
      const running = Object.fromEntries(Object.entries(usage?.running ?? {}).filter(([key, ends]) => ends > now && !(release && key === id)))
      let started = usage?.day === day ? usage.started : 0
      let state = "running"
      if (!release && !running[id]) {
        if (started >= limits.daily) state = "daily"
        else if (Object.keys(running).length >= limits.running) state = "wait"
        else started++
      }
      if (!release && state === "running") running[id] = now + limits.lease
      await tx.put("usage", { day, started, running })
      return state
    })
  }

  async account(run, release = false) {
    const { repositoryId, ownerId } = run.project ?? parent
    if (repositoryId === parent.repositoryId || !ownerId) return "running"
    const object = this.env.RUNS.get(this.env.RUNS.idFromName("account/" + ownerId))
    const response = await object.fetch("https://internal/slot", {
      method: "POST", body: JSON.stringify({ id: [repositoryId, run.source, run.sha, run.digest].join("/"), release })
    })
    if (!response.ok) throw Error("Account limits unavailable")
    return (await response.json()).state
  }

  async fetch(request) {
    if (new URL(request.url).pathname === "/slot") return Response.json({ state: await this.slot(await request.json()) })
    const { sha, source, digest, project } = await request.json()
    if (!project?.repositoryId || !project.repo || !["full", "app", "minimal"].includes(project.profile) ||
      (project.repositoryId !== parent.repositoryId && !Number.isSafeInteger(project.installation))) {
      return new Response(null, { status: 400 })
    }
    const duplicate = await this.store.transaction(async tx => {
      if (await tx.get("seen:" + digest)) return true
      const queue = await tx.get("queue") ?? []
      queue.push({ sha, source, digest, project, queuedAt: Date.now() })
      await tx.put("seen:" + digest, true)
      await tx.put("queue", queue)
      if (queue.length === 1) await tx.setAlarm(Date.now() + 1)
      return false
    })
    // Return operational metadata only to authenticated GitHub deliveries.
    const current = await this.store.get("active")
    const next = await this.store.getAlarm()
    if (!next && (await this.store.get("queue"))?.length) await this.store.setAlarm(Date.now() + 100)
    return Response.json({ duplicate, next, checks: current?.checks.map(({ name, pending, submitted, result, issue }) =>
      ({ name, pending, submitted, result, issue })) }, { status: 202 })
  }

  async alarm() {
    try {
      await this.#advanceAlarm()
    } catch (error) {
      // Let the platform retry the same alarm after a storage or queue error.
      report("error", "ci.alarm.failed", { issue: issueCode(error) })
      throw error
    }
  }

  async #advanceAlarm() {
    const queue = await this.store.get("queue") ?? []
    if (!queue.length) {
      await this.store.transaction(async tx => {
        if ((await tx.get("queue"))?.length) return
        for (const key of (await tx.list({ prefix: "seen:" })).keys()) await tx.delete(key)
      })
      return
    }
    // Watchdog survives a Worker restart. Only advance a job after recording its receipt.
    await this.store.setAlarm(Date.now() + 90_000)
    const profile = queue[0].project?.profile ?? parent.profile
    const plan = ["scaffold", profile === "full" ? "factory" : "graph", "budget"]
    const run = await this.store.get("active") ?? {
      ...queue[0], started: Date.now(),
      checks: plan.map(name => ({ name, sha: queue[0].sha, id: crypto.randomUUID().replaceAll("-", "") }))
    }
    const save = () => this.store.put("active", run)
    await save()
    const access = run.admitted ? "running" : await this.account(run).catch(error => {
      report("error", "ci.account.failed", { phase: "admit", issue: issueCode(error) })
      return "unavailable"
    })
    if (access !== "running" && access !== run.waiting) {
      const reason = ["wait", "daily"].includes(access) ? access : "unavailable"
      report("warn", "ci.run.waiting", { reason, queueDepth: queue.length, ageMs: age(run.queuedAt) })
      run.waiting = reason
    }
    if (access === "running") delete run.waiting
    if (access === "unavailable") run.unavailable ??= Date.now()
    else delete run.unavailable
    if (access === "running" && !run.admitted) {
      run.admitted = true
      run.started = Date.now()
      // Replace a status that said the run was waiting.
      for (const job of run.checks) job.pending = false
      await save()
    }
    let auth
    const client = () => auth ??= github(this.env, run.project)
    let input
    const checkout = () => input ??= client().then(api => api.checkout(run.sha))
    const advance = async job => {
      if (job.published) return
      const hadResult = Boolean(job.result)
      let phase = "pending"
      try {
        if (!job.pending) {
          await (await client()).status(run, job, "pending", access !== "running"
            ? "Waiting for other checks on this account" : "Cloudflare Sandbox • " + job.id)
          job.issue = undefined
          job.pending = true
          phase = "save"
          await save()
        }
        if (!job.result && access === "daily") {
          job.result = "error"
          job.message = `Daily limit of ${limits.daily} runs for this account. Resets at 00:00 UTC`
        }
        if (!job.result && Date.now() - run.unavailable > limits.lease) {
          job.result = "error"
          job.message = "Account limits unavailable. Push again later"
        }
        if (!job.result && access !== "running") return
        if (!job.result && Date.now() - run.started > (jobs[job.name] + 300) * 1000) {
          job.result = "error"
          job.message = "Sandbox deadline exceeded"
        }
        if (!job.result && !job.submitted) {
          phase = "checkout"
          const data = await checkout()
          phase = "submit"
          const response = await box(this.env, job, "submit", data)
          await response.text()
          if (!response.ok) throw Error("Submit HTTP " + response.status)
          job.issue = undefined
          job.submitted = true
          phase = "save"
          await save()
          return
        }
        if (!job.result) {
          phase = "poll"
          const response = await box(this.env, job, "status")
          if (!response.ok) throw Error("Poll HTTP " + response.status)
          const status = await response.json()
          job.issue = undefined
          job.result = verdict(status)
          if (!job.result) return
          job.message = job.result === "success" ? `Passed in ${Math.round(status.secs)}s` :
            job.result === "failure" ? `Exit ${status.code}` : "Sandbox interrupted"
        }
        // Do not invent a completion time for a result saved by an older Worker.
        if (!hadResult) job.resultAt = Date.now()
        phase = "save"
        await save()
        phase = "publish"
        await (await client()).status(run, job, job.result, job.message + " • cfbox " + job.id)
        job.issue = undefined
        job.published = true
      } catch (error) {
        // Retry transport and reporting only. The same box ID is idempotent.
        job.issue = issueCode(error)
        job.retries = (job.retries ?? 0) + 1
        report("error", "ci.check.retry", { ...checkEvent(job, phase), issue: job.issue })
      } finally {
        await save()
      }
      if (job.published) {
        report("info", "ci.check.published", { ...checkEvent(job, phase), result: job.result })
      }
    }
    await Promise.all(run.checks.map(advance))
    if (run.checks.every(job => job.published)) {
      // The lease expires if this fails. Never repeat a finished run for it.
      if (run.admitted) await this.account(run, true).catch(error => {
        report("error", "ci.account.failed", { phase: "release", issue: issueCode(error) })
      })
      await this.store.transaction(async tx => {
        const pending = await tx.get("queue")
        pending.shift()
        await tx.delete("active")
        await tx.put("queue", pending)
        await tx.setAlarm(Date.now() + (pending.length ? 1 : redeliveryWindow))
      })
      report("info", "ci.run.finished", {
        ageMs: age(run.queuedAt),
        retries: run.checks.reduce((sum, job) => sum + (job.retries ?? 0), 0),
        failures: run.checks.filter(job => job.result === "failure").length,
        errors: run.checks.filter(job => job.result === "error").length,
      })
    } else {
      const slow = access === "running" && Date.now() - run.started > 20 * 60_000
      await this.store.setAlarm(Date.now() + (slow ? 300_000 : 10_000))
    }
  }
}
