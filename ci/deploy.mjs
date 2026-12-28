// Update the CI Worker from a reviewed commit. Preview by default.
// The token stays in this process. Existing secrets are kept, never read.
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const name = "scaffold-tevm-smithers-ci"
const service = "https://" + name + ".willcory10.workers.dev"
const modules = ["controller.mjs", "github.mjs"]
const required = ["APP_KEY", "CFBOX", "CFBOX_TOKEN", "RUNS", "WEBHOOK_SECRET"]

function git(...args) {
  const { status, stdout } = spawnSync("git", args, { cwd: import.meta.dirname, encoding: "utf8" })
  return { ok: status === 0, text: stdout.trim() }
}

export async function deploy({ token, account, apply = false, run = git, request = fetch, log = console.log, wait = ms => new Promise(done => setTimeout(done, ms)) }) {
  if (!token || !/^[0-9a-f]{32}$/.test(account ?? "")) throw Error("Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.")
  if (!run("fetch", "-q", "origin", "main").ok) throw Error("Could not read origin/main.")
  if (run("status", "--porcelain", "--", ".").text || !run("merge-base", "--is-ancestor", "HEAD", "origin/main").ok) {
    throw Error("Deploy only from a commit on origin/main with no local changes in ci/.")
  }
  const api = async (path, init) => {
    const response = await request("https://api.cloudflare.com/client/v4/accounts/" + account + "/workers/scripts/" + name + path, {
      redirect: "error", signal: AbortSignal.timeout(60_000), ...init, headers: { authorization: "Bearer " + token }
    })
    const body = await response.json().catch(() => ({}))
    if (!response.ok || !body.success) throw Error("Cloudflare returned HTTP " + response.status + " " + (body.errors?.[0]?.message ?? ""))
    return body.result
  }
  const check = async () => {
    const found = (await api("/settings")).bindings.map(binding => binding.name)
    const missing = required.filter(binding => !found.includes(binding))
    if (missing.length) throw Error("The Worker is missing " + missing.join(", ") + ". See ci/operations.md.")
  }
  const current = async () => (await api("/deployments")).deployments[0]?.versions[0]?.version_id
  await check()
  const before = await current()
  const sources = modules.map(file => ({ file, source: readFileSync(join(import.meta.dirname, file)) }))
  log("Commit   " + run("log", "-1", "--format=%h %s").text)
  for (const { file, source } of sources) log("Module   " + file + " sha256 " + createHash("sha256").update(source).digest("hex").slice(0, 16))
  log("Running  version " + before)
  if (!apply) return log("Nothing changed. Add --apply to deploy.")

  // The class exists. Sending its migration again would fail.
  const { migrations: _, ...metadata } = JSON.parse(readFileSync(join(import.meta.dirname, "worker.json"), "utf8"))
  const form = new FormData()
  form.set("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }))
  for (const { file, source } of sources) form.set(file, new Blob([source], { type: "application/javascript+module" }), file)
  await api("", { method: "PUT", body: form })
  log("Deployed version " + await current())
  log("Roll back with npx wrangler rollback " + before + " --name " + name)
  await check()
  // An unsigned delivery proves that the module loads and still refuses it.
  let status
  for (let attempt = 0; attempt < 5 && status !== 401; attempt++) {
    if (attempt) await wait(2000)
    status = (await request(service + "/github", { method: "POST", body: "{}", redirect: "error" })).status
  }
  if (status !== 401) throw Error("The Worker answered HTTP " + status + " to an unsigned delivery. Roll back.")
  log("Healthy. Push a commit to a connected project and expect three checks.")
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  try {
    if (args.some(arg => arg !== "--apply")) throw Error("Usage: node ci/deploy.mjs [--apply]")
    await deploy({ token: process.env.CLOUDFLARE_API_TOKEN, account: process.env.CLOUDFLARE_ACCOUNT_ID, apply: args.includes("--apply") })
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
