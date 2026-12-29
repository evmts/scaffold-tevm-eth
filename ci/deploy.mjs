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
const secrets = ["APP_KEY", "CFBOX_TOKEN", "WEBHOOK_SECRET"]

function git(...args) {
  const { status, stdout } = spawnSync("git", args, { cwd: import.meta.dirname, encoding: "utf8" })
  return { ok: status === 0, text: stdout.trim() }
}

export async function deploy({ token, account, apply = false, checkOnly = false, run = git, request = fetch, log = console.log, wait = ms => new Promise(done => setTimeout(done, ms)) }) {
  if (!token || !/^[0-9a-f]{32}$/.test(account ?? "")) throw Error("Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.")
  if (checkOnly && apply) throw Error("Choose --check or --apply.")
  if (!run("fetch", "-q", "origin", "main").ok) throw Error("Could not read origin/main.")
  const reviewed = () => {
    const status = run("status", "--porcelain", "--", ".")
    if (!status.ok || status.text || !run("merge-base", "--is-ancestor", "HEAD", "origin/main").ok ||
      !run("diff", "--quiet", "HEAD", "origin/main", "--", ".").ok) {
      throw Error("Deploy the current ci/ from origin/main with no local changes.")
    }
  }
  reviewed()
  const api = async (path, init) => {
    const response = await request("https://api.cloudflare.com/client/v4/accounts/" + account + "/workers/scripts/" + name + path, {
      redirect: "error", signal: AbortSignal.timeout(60_000), ...init, headers: { authorization: "Bearer " + token }
    })
    if (path === "/content/v2" && response.ok) return response.formData()
    const body = await response.json().catch(() => ({}))
    if (!response.ok || !body.success) throw Error("Cloudflare returned HTTP " + response.status + " " + (body.errors?.[0]?.message ?? ""))
    return body.result
  }
  // Only the initial deployment needs a Durable Object migration.
  const { migrations: _, ...metadata } = JSON.parse(readFileSync(join(import.meta.dirname, "worker.json"), "utf8"))
  const current = async () => {
    const versions = (await api("/deployments")).deployments[0]?.versions
    if (versions?.length !== 1 || versions[0].percentage !== 100 || !versions[0].version_id) {
      throw Error("Expected one active Cloudflare version at 100%. Review deployments first.")
    }
    return versions[0].version_id
  }
  const before = await current()
  const sources = modules.map(file => ({ file, source: readFileSync(join(import.meta.dirname, file)) }))
  log("Commit   " + run("log", "-1", "--format=%h %s").text)
  for (const { file, source } of sources) log("Module   " + file + " sha256 " + createHash("sha256").update(source).digest("hex").slice(0, 16))
  log("Running  version " + before)
  const differences = async () => {
    const settings = await api("/settings")
    const required = [...metadata.bindings, ...secrets.map(name => ({ name, type: "secret_text" }))]
    const missing = required.filter(binding => !settings.bindings.some(actual =>
      Object.entries(binding).every(([key, value]) => actual[key] === value)))
    if (missing.length) throw Error("The Worker is missing " + missing.map(binding => binding.name).join(", ") + ". See ci/operations.md.")
    const changes = ["compatibility_date", "compatibility_flags"].filter(key =>
      JSON.stringify(settings[key]) !== JSON.stringify(metadata[key]))
    const deployed = await api("/content/v2")
    for (const { file, source } of sources) {
      const [live, extra] = deployed.getAll(file)
      if (extra || !live?.arrayBuffer || !source.equals(Buffer.from(await live.arrayBuffer()))) changes.push(file)
    }
    if ([...deployed.keys()].some(file => !modules.includes(file))) changes.push("unexpected modules")
    return changes
  }
  const changes = await differences()
  if (await current() !== before) throw Error("The running Worker changed during inspection. Review it again.")
  if (!changes.length) return log("Live Worker modules and required settings match origin/main.")
  const summary = "Live Worker differs from origin/main in " + changes.join(", ") + "."
  if (checkOnly) throw Error(summary)
  log(summary)
  if (!apply) return log("Nothing changed. Add --apply to deploy.")

  reviewed()
  const form = new FormData()
  form.set("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }))
  for (const { file, source } of sources) form.set(file, new Blob([source], { type: "application/javascript+module" }), file)
  await api("", { method: "PUT", body: form })
  const after = await current()
  log("Deployed version " + after)
  log("Roll back with npx wrangler rollback " + before + " --name " + name)
  if (after === before || (await differences()).length || await current() !== after) {
    throw Error("Deployment did not converge on the reviewed modules and settings. Inspect Cloudflare before retrying.")
  }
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
    if (args.length > 1 || args.some(arg => !["--apply", "--check"].includes(arg))) throw Error("Usage: node ci/deploy.mjs [--check|--apply]")
    await deploy({ token: process.env.CLOUDFLARE_API_TOKEN, account: process.env.CLOUDFLARE_ACCOUNT_ID, apply: args.includes("--apply"), checkOnly: args.includes("--check") })
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
