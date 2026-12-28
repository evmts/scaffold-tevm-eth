// This module runs in a dedicated Worker. Repository code runs only inside cfbox.
// Never load project configuration or publish untrusted output in this process.
import { createHmac, createHash, sign, timingSafeEqual } from "node:crypto"
import { gzipSync } from "node:zlib"
import { Buffer } from "node:buffer"

const repo = "evmts/scaffold-tevm-eth"
const repositoryId = 1514230046
const installation = 184815774
const app = 4163546
const jobs = { scaffold: 600, factory: 720, budget: 300 }
const validSha = sha => typeof sha === "string" && /^[0-9a-f]{40}$/.test(sha) && !/^0+$/.test(sha)
const redeliveryWindow = 7 * 86400_000

export function eventTarget(kind, body) {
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
    if (request.method !== "POST" || new URL(request.url).pathname !== "/github") return new Response(null, { status: 404 })
    const signature = request.headers.get("x-hub-signature-256")
    if (!env.WEBHOOK_SECRET || !/^sha256=[a-f0-9]{64}$/.test(signature)) return new Response(null, { status: 401 })
    if (+request.headers.get("content-length") > 25 * 1024 * 1024) return new Response(null, { status: 413 })
    const bytes = Buffer.from(await request.arrayBuffer())
    const mac = createHmac("sha256", env.WEBHOOK_SECRET).update(bytes).digest()
    if (!timingSafeEqual(mac, Buffer.from(signature.slice(7), "hex"))) return new Response(null, { status: 401 })
    const kind = request.headers.get("x-github-event")
    if (kind === "ping") return new Response("pong")
    let payload
    try { payload = JSON.parse(bytes.toString()) } catch { return new Response(null, { status: 400 }) }
    const target = eventTarget(kind, payload)
    if (!target) return new Response(null, { status: 204 })
    // The signature covers the payload, not the delivery header. Key replay suppression by the actual bytes.
    const digest = createHash("sha256").update(bytes).digest("hex")
    const name = target.source + "/" + target.sha
    const object = env.RUNS.get(env.RUNS.idFromName(name))
    return object.fetch("https://internal/enqueue", { method: "POST", body: JSON.stringify({ ...target, digest }) })
  }
}

const jwtPart = obj => Buffer.from(JSON.stringify(obj)).toString("base64url")
export async function github(env) {
  const now = Math.floor(Date.now() / 1000)
  const claims = jwtPart({ alg: "RS256", typ: "JWT" }) + "." + jwtPart({ iat: now - 60, exp: now + 480, iss: app })
  const jwt = claims + "." + sign("RSA-SHA256", Buffer.from(claims), env.APP_KEY).toString("base64url")
  const post = async (path, token, data) => {
    const response = await fetch("https://api.github.com/" + path, {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(15000),
      headers: { "user-agent": "scaffold-tevm-smithers-ci", authorization: "Bearer " + token,
        "content-type": "application/json", accept: "application/vnd.github+json" },
      body: JSON.stringify(data)
    })
    if (!response.ok) throw Error("GitHub " + response.status)
    return response.json()
  }
  const { token } = await post(`app/installations/${installation}/access_tokens`, jwt, {
    repository_ids: [repositoryId], permissions: { contents: "read", statuses: "write" }
  })
  if (!token) throw Error("Installation unavailable")
  return {
    status: async (run, job, state, description) => {
      await post(`repos/${repo}/statuses/${run.sha}`, token, {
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

// One Durable Object per SHA and source. Pushes and PRs have independent check
// contexts. Serialize multiple deliveries for a single context to prevent stale writes.
export class Runs {
  constructor(state, env) {
    this.store = state.storage
    this.env = env
  }

  async fetch(request) {
    const { sha, source, digest } = await request.json()
    const duplicate = await this.store.transaction(async tx => {
      if (await tx.get("seen:" + digest)) return true
      const queue = await tx.get("queue") ?? []
      queue.push({ sha, source, digest })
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
    const run = await this.store.get("active") ?? {
      ...queue[0], started: Date.now(),
      checks: Object.keys(jobs).map(name => ({ name, sha: queue[0].sha, id: crypto.randomUUID().replaceAll("-", "") }))
    }
    const save = () => this.store.put("active", run)
    await save()
    let auth
    const client = () => auth ??= github(this.env)
    let input
    const checkout = () => input ??= client().then(api => api.checkout(run.sha))
    const advance = async job => {
      if (job.published) return
      try {
        if (!job.pending) {
          await (await client()).status(run, job, "pending", "Cloudflare Sandbox • " + job.id)
          job.issue = undefined
          job.pending = true
          await save()
        }
        if (!job.result && Date.now() - run.started > (jobs[job.name] + 300) * 1000) {
          job.result = "error"
          job.message = "Sandbox deadline exceeded"
        }
        if (!job.result && !job.submitted) {
          const data = await checkout()
          const response = await box(this.env, job, "submit", data)
          await response.text()
          if (!response.ok) throw Error("Submit HTTP " + response.status)
          job.issue = undefined
          job.submitted = true
          await save()
          return
        }
        if (!job.result) {
          const response = await box(this.env, job, "status")
          if (!response.ok) throw Error("Poll HTTP " + response.status)
          const status = await response.json()
          job.issue = undefined
          job.result = verdict(status)
          if (!job.result) return
          job.message = job.result === "success" ? `Passed in ${Math.round(status.secs)}s` :
            job.result === "failure" ? `Exit ${status.code}` : "Sandbox interrupted"
        }
        await save()
        await (await client()).status(run, job, job.result, job.message + " • cfbox " + job.id)
        job.issue = undefined
        job.published = true
      } catch (error) {
        // Retry transport and reporting only. The same box ID is idempotent.
        job.issue = /^(GitHub|Checkout HTTP|Submit HTTP|Poll HTTP) \d{3}$/.test(error.message)
          ? error.message : "Worker " + error.name
        console.error("CI transport", job.name, job.id, job.issue, error.stack?.split("\n")[1]?.slice(0, 110))
      } finally {
        await save()
      }
    }
    await Promise.all(run.checks.map(advance))
    if (run.checks.every(job => job.published)) {
      await this.store.transaction(async tx => {
        const pending = await tx.get("queue")
        pending.shift()
        await tx.delete("active")
        await tx.put("queue", pending)
        await tx.setAlarm(Date.now() + (pending.length ? 1 : redeliveryWindow))
      })
    } else {
      const slow = Date.now() - run.started > 20 * 60_000
      await this.store.setAlarm(Date.now() + (slow ? 300_000 : 10_000))
    }
  }
}
