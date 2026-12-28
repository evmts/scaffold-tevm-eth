// Trusted setup client. No app key, Cloudflare credentials or npm install.
// GitHub authentication stays inside gh. Never pass the webhook key in argv.
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const service = "https://scaffold-tevm-smithers-ci.willcory10.workers.dev"
const manifest = ".scaffold-tevm.json"
export function checkRepo(repo) {
  if (!/^evmts\/[a-z][a-z0-9-]{0,62}$/.test(repo) || repo === "evmts/scaffold-tevm-eth") {
    throw Error("Choose a generated evmts repository, for example evmts/my-app.")
  }
  return repo
}

function execute(cwd, program, args, input) {
  const result = spawnSync(program, args, {
    cwd, input, encoding: "utf8", timeout: 90000,
    env: { ...process.env, GH_HOST: "github.com", GH_DEBUG: "", GH_PROMPT_DISABLED: "1" }
  })
  if (result.status !== 0) throw Error(program + " " + args.slice(0, 2).join(" ") + " failed. Check your login and repository permissions.")
  return result.stdout.trim()
}

function validate(root, baseline, publish) {
  if (baseline.version !== 1 || !["app", "minimal", "full"].includes(baseline.profile) ||
    !["ci/run.sh", "ci/verify.sh", ".smithers/ci.ts", ".smithers/bun.lock"].every(f => baseline.files?.[f])) {
    throw Error("Missing generated CI files. Review this project against the latest factory first.")
  }
  if (!publish) return
  if (existsSync(join(root, ".git")) || baseline.github) throw Error("Use ci:connect for an existing repository.")
  // Stage only the verified template. No local credentials or other additions.
  for (const [file, hash] of Object.entries(baseline.files)) {
    const path = join(root, file)
    if (!/^[.a-zA-Z0-9_/-]+$/.test(file) || file.split("/").some(p => ["", "..", ".", ".git"].includes(p)) ||
      realpathSync(path) !== path || createHash("sha256").update(readFileSync(path)).digest("hex") !== hash) {
      throw Error("Automatic publishing requires an unchanged generated project.")
    }
  }
}

export async function connect(directory, repo, { publish = false, rotate = false, run = execute, request = fetch } = {}) {
  checkRepo(repo)
  const root = realpathSync(directory)
  const path = join(root, manifest)
  if (realpathSync(path) !== path) throw Error("Expected a regular starter manifest.")
  const baseline = JSON.parse(readFileSync(path, "utf8"))
  validate(root, baseline, publish)
  const git = (...args) => run(root, "git", args)
  const gh = (args, input) => run(root, "gh", args, input)
  const api = (route, ...args) => JSON.parse(gh(["api", "repos/" + repo + route, ...args]))
  if (publish) {
    gh(["auth", "status", "--hostname", "github.com"])
    git("var", "GIT_AUTHOR_IDENT")
    git("var", "GIT_COMMITTER_IDENT")
    gh(["repo", "create", repo, "--private"])
    git("init", "-q", "-b", "main")
    const protocol = gh(["config", "get", "git_protocol", "--host", "github.com"])
    git("remote", "add", "origin", (protocol === "ssh" ? "git@github.com:" : "https://github.com/") + repo + ".git")
  } else {
    const remote = git("remote", "get-url", "--push", "origin").replace(/\.git$/, "")
    if (!["git@github.com:", "https://github.com/", "ssh://git@github.com/"].some(prefix => remote === prefix + repo)) {
      throw Error("Git origin must point at " + repo + ".")
    }
  }
  const project = api("")
  const id = project.id
  if (!Number.isSafeInteger(id) || id < 1 || project.owner?.id !== 125341713 ||
    project.full_name !== repo || !project.permissions?.admin || (publish && !project.private)) {
    throw Error("Expected a repository you administer in evmts.")
  }
  const prefix = service + "/github/" + id + "/"
  const hooks = api("/hooks?per_page=100", "--paginate", "--slurp").flat().filter(h => h.config?.url?.startsWith(prefix))
  if (hooks.length > 1) throw Error("Multiple Smithers hooks found. Resolve duplicates in GitHub settings.")
  const [hook] = hooks
  // A successful create response only proves that GitHub stored the settings.
  // Require a new, signed delivery to reach Cloudflare before the first push.
  async function confirmPing(hookId) {
    const route = "/hooks/" + hookId
    const latest = () => api(route + "/deliveries?per_page=10").find(d => d.event === "ping")
    const previous = latest()?.guid
    gh(["api", "repos/" + repo + route + "/pings", "--method", "POST"])
    for (let attempt = 0; attempt < 10; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, 1200))
      const ping = latest()
      if (!ping || ping.guid === previous || !ping.status_code) continue
      if (ping.status_code === 200) return
      throw Error("Smithers webhook ping failed with HTTP " + ping.status_code + ". Check GitHub deliveries before pushing.")
    }
    throw Error("Timed out waiting for a Smithers webhook ping. Retry ci:connect without --publish.")
  }
  const current = baseline.github
  if (hook && !rotate) {
    if (current?.repositoryId !== id || hook.config.url !== prefix + current.nonce ||
      !hook.active || String(hook.config.insecure_ssl) !== "0" || hook.config.content_type !== "json" ||
      !["push", "pull_request"].every(event => hook.events.includes(event))) {
      throw Error("Existing Smithers hook differs. Check the default branch and use --rotate to replace it.")
    }
    await confirmPing(hook.id)
    return { repo, hook: hook.id, changed: false }
  }
  const response = await request(service + "/connect/" + id, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10000)
  })
  if (!response.ok) throw Error("Smithers enrollment unavailable. Retry ci:connect.")
  const { nonce, secret } = await response.json()
  if (!/^[0-9a-f]{32}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(secret)) throw Error("Invalid enrollment response.")
  const config = { url: prefix + nonce, content_type: "json", insecure_ssl: "0", secret }
  const endpoint = "repos/" + repo + "/hooks" + (hook ? "/" + hook.id : "")
  const result = JSON.parse(gh(["api", endpoint, "--method", hook ? "PATCH" : "POST", "--input", "-"],
    JSON.stringify({ ...(!hook && { name: "web" }), active: true, events: ["push", "pull_request"], config })))
  if (!result.active || result.config?.url !== config.url) throw Error("GitHub did not activate the requested webhook.")
  const temp = path + "." + nonce
  writeFileSync(temp, JSON.stringify({ ...baseline, github: { repositoryId: id, nonce } }, null, 2) + "\n", { flag: "wx" })
  renameSync(temp, path)
  await confirmPing(result.id)
  if (publish) {
    git("add", "-f", "--", manifest, ...Object.keys(baseline.files))
    git("commit", "-qm", "Initialize Scaffold TEVM with Smithers CI on Cloudflare")
    git("push", "-u", "origin", "main")
  }
  return { repo, hook: result.id, changed: true }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [repo, flag, ...extra] = process.argv.slice(2)
  try {
    if (!repo || extra.length || (flag && !["--publish", "--rotate"].includes(flag))) {
      throw Error("Usage: bun run ci:connect evmts/my-app [--publish|--rotate]")
    }
    const publish = flag === "--publish"
    const result = await connect(process.cwd(), repo, { publish, rotate: flag === "--rotate" })
    console.log("Smithers CI hook " + result.hook + " for https://github.com/" + repo)
    if (!publish) console.log("Commit .scaffold-tevm.json on the default branch to activate checks. Keep it in version control.")
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
