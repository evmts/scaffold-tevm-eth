// Trusted setup client. No app key, Cloudflare credentials or npm install.
// GitHub authentication stays inside gh. Never pass the webhook key in argv.
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { installUrl, validRepo } from "./github.mjs"

const service = "https://scaffold-tevm-smithers-ci.willcory10.workers.dev"
const manifest = ".scaffold-tevm.json"
export function checkRepo(repo) {
  if (!validRepo(repo)) throw Error("Choose a GitHub repository in owner/name format.")
  return repo
}

export function originRepo(remote) {
  const match = /^(?:git@github\.com:|https:\/\/github\.com\/|ssh:\/\/git@github\.com\/)([^/]+\/[^/]+?)(?:\.git)?$/i.exec(remote)
  if (!match || !validRepo(match[1])) throw Error("Expected a GitHub.com origin in owner/name format.")
  return match[1]
}

function openInstaller(repo) {
  console.error("Approve the Smithers GitHub App (SmithersPreviewRelease) for " + repo + ".")
  console.error("Choose Only select repositories and select " + repo + ". If already installed, configure repository access.")
  console.error(installUrl)
  console.error("Waiting for GitHub approval. You can interrupt and resume from the project directory.")
  if ((!process.stdin.isTTY && !process.stderr.isTTY) || process.env.CI) return
  const [program, ...args] = process.platform === "darwin" ? ["open", installUrl]
    : process.platform === "win32" ? ["rundll32.exe", "url.dll,FileProtocolHandler", installUrl] : ["xdg-open", installUrl]
  spawnSync(program, args, { timeout: 5000, stdio: "ignore" })
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function ensureInstalled(repo, ping, install, wait) {
  let status = await ping()
  if (status === 428) {
    await install(repo)
    for (let attempt = 0; attempt < 30 && status === 428; attempt++) {
      await wait(10000)
      status = await ping()
    }
  }
  if (status === 428) throw Error("Waiting for GitHub access. Once approved, rerun the connection command from this directory.")
  if (status !== 200) throw Error("Smithers webhook ping failed with HTTP " + status + ". Check GitHub deliveries before pushing.")
}

function execute(cwd, program, args, input) {
  const result = spawnSync(program, args, {
    cwd, input, encoding: "utf8", timeout: 90000,
    env: { ...process.env, GH_HOST: "github.com", GH_DEBUG: "", GH_PROMPT_DISABLED: "1" }
  })
  if (result.error?.code === "ENOENT") throw Error("Install " + program + " and retry. Authenticate GitHub CLI with gh auth login.")
  if (result.status !== 0) {
    if (program === "gh" && args[0] === "auth") throw Error("Run gh auth login for github.com before publishing.")
    if (program === "git" && args[0] === "var") throw Error("Set your Git commit name and email before publishing.")
    if (program === "git" && args[0] === "remote") throw Error("No GitHub origin found. For a fresh project run bun run ci:connect --publish.")
    if (program === "git" && args[0] === "push") throw Error("Initial commit saved. Check GitHub write access and retry git push -u origin main.")
    throw Error(program + " " + args.slice(0, 2).join(" ") + " failed. Check your login and repository permissions.")
  }
  return result.stdout.trim()
}

function validate(root, baseline, publish, resuming) {
  if (baseline.version !== 1 || !["app", "minimal", "full"].includes(baseline.profile) ||
    !["ci/run.sh", "ci/verify.sh", ".smithers/ci.ts", ".smithers/bun.lock"].every(f => baseline.files?.[f])) {
    throw Error("Missing generated CI files. Review this project against the latest factory first.")
  }
  if (!publish) return
  if (!resuming && (existsSync(join(root, ".git")) || baseline.github)) throw Error("Use ci:connect for an existing repository.")
  // Stage only the verified template. No local credentials or other additions.
  for (const [file, hash] of Object.entries(baseline.files)) {
    const path = join(root, file)
    if (!/^[.a-zA-Z0-9_/-]+$/.test(file) || file.split("/").some(p => ["", "..", ".", ".git"].includes(p)) ||
      realpathSync(path) !== path || createHash("sha256").update(readFileSync(path)).digest("hex") !== hash) {
      throw Error("Automatic publishing requires an unchanged generated project.")
    }
  }
}

// Everything a new repository needs, checked before any slow work starts.
export function preflight(cwd, repo, name, run = execute) {
  run(cwd, "gh", ["auth", "status", "--hostname", "github.com"])
  run(cwd, "git", ["var", "GIT_AUTHOR_IDENT"])
  run(cwd, "git", ["var", "GIT_COMMITTER_IDENT"])
  if (repo) {
    const owner = repo.split("/")[0]
    try { run(cwd, "gh", ["api", "users/" + owner, "--jq", ".login"]) } catch {
      throw Error("Can't read the GitHub owner " + owner + ". Check the spelling and your connection.")
    }
  } else repo = checkRepo(JSON.parse(run(cwd, "gh", ["api", "user"])).login + "/" + name)
  let found
  try { found = run(cwd, "gh", ["api", "repos/" + repo, "--jq", ".full_name"]) } catch {
    // Missing, or hidden from this account. Creating it reports the difference.
    return repo
  }
  // GitHub redirects the old name of a moved repository. That name is free.
  if (found.toLowerCase() !== repo.toLowerCase()) return repo
  throw Error("https://github.com/" + repo + " already exists. Choose another owner/name. If an interrupted run left it empty, delete it and retry. To connect a repository you already use, run bun run ci:connect in its checkout.")
}

export async function connect(directory, repo, {
  publish = false, rotate = false, run = execute, request = fetch, install = openInstaller, wait = delay
} = {}) {
  if (repo !== undefined) checkRepo(repo)
  const root = realpathSync(directory)
  const path = join(root, manifest)
  if (realpathSync(path) !== path) throw Error("Expected a regular starter manifest.")
  const baseline = JSON.parse(readFileSync(path, "utf8"))
  const marker = join(root, ".git", "scaffold-tevm-publish")
  const resuming = publish && existsSync(marker)
  validate(root, baseline, publish, resuming)
  const git = (...args) => run(root, "git", args)
  const gh = (args, input) => run(root, "gh", args, input)
  const api = (route, ...args) => JSON.parse(gh(["api", "repos/" + repo + route, ...args]))
  if (!publish || resuming) gh(["auth", "status", "--hostname", "github.com"])
  if (publish && !resuming) {
    repo = preflight(root, repo, baseline.name, run)
    gh(["repo", "create", repo, "--private"])
    git("init", "-q", "-b", "main")
    const protocol = gh(["config", "get", "git_protocol", "--host", "github.com"])
    git("remote", "add", "origin", (protocol === "ssh" ? "git@github.com:" : "https://github.com/") + repo + ".git")
    writeFileSync(marker, repo, { flag: "wx" })
  } else {
    const actual = originRepo(git("remote", "get-url", "--push", "origin"))
    if (repo && repo.toLowerCase() !== actual.toLowerCase()) throw Error("Git origin must point at " + repo + ".")
    repo = actual
    if (resuming && (readFileSync(marker, "utf8") !== repo || git("branch", "--show-current") !== "main" ||
      git("for-each-ref", "refs/heads/") || git("diff", "--cached", "--name-only"))) {
      throw Error("The local repository changed. Review your work and run bun run ci:connect without --publish.")
    }
  }
  const project = api("")
  const id = project.id
  if (!Number.isSafeInteger(id) || id < 1 || project.full_name?.toLowerCase() !== repo.toLowerCase() ||
    !project.permissions?.admin || (publish && !project.private)) {
    throw Error("Expected a repository you administer on GitHub.com.")
  }
  repo = checkRepo(project.full_name)
  const prefix = service + "/github/" + id + "/"
  const hooks = api("/hooks?per_page=100", "--paginate", "--slurp").flat().filter(h => h.config?.url?.startsWith(prefix))
  if (hooks.length > 1) throw Error("Multiple Smithers hooks found. Resolve duplicates in GitHub settings.")
  const [hook] = hooks
  // A successful create response only proves that GitHub stored the settings.
  // Require a new, signed delivery to reach Cloudflare before the first push.
  async function ping(hookId) {
    const route = "/hooks/" + hookId
    const latest = () => api(route + "/deliveries?per_page=10").find(d => d.event === "ping")
    const previous = latest()?.guid
    gh(["api", "repos/" + repo + route + "/pings", "--method", "POST"])
    for (let attempt = 0; attempt < 10; attempt++) {
      if (attempt) await wait(1200)
      const ping = latest()
      if (!ping || ping.guid === previous || !ping.status_code) continue
      return ping.status_code
    }
    throw Error("Timed out waiting for a Smithers webhook ping. Check the latest delivery on GitHub.")
  }
  const current = baseline.github
  let result = hook
  if (hook && !rotate) {
    if (current?.repositoryId !== id || hook.config.url !== prefix + current.nonce ||
      !hook.active || String(hook.config.insecure_ssl) !== "0" || hook.config.content_type !== "json" ||
      !["push", "pull_request"].every(event => hook.events.includes(event))) {
      throw Error("Existing Smithers hook differs. Check the default branch and use --rotate to replace it.")
    }
  } else {
    const response = await request(service + "/connect/" + id, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10000)
    })
    if (!response.ok) throw Error("Smithers enrollment unavailable. Retry ci:connect.")
    const { nonce, secret } = await response.json()
    if (!/^[0-9a-f]{32}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(secret)) throw Error("Invalid enrollment response.")
    const config = { url: prefix + nonce, content_type: "json", insecure_ssl: "0", secret }
    const endpoint = "repos/" + repo + "/hooks" + (hook ? "/" + hook.id : "")
    result = JSON.parse(gh(["api", endpoint, "--method", hook ? "PATCH" : "POST", "--input", "-"],
      JSON.stringify({ ...(!hook && { name: "web" }), active: true, events: ["push", "pull_request"], config })))
    if (!result.active || result.config?.url !== config.url) throw Error("GitHub did not activate the requested webhook.")
    const temp = path + "." + nonce
    writeFileSync(temp, JSON.stringify({ ...baseline, github: { repositoryId: id, nonce } }, null, 2) + "\n", { flag: "wx" })
    renameSync(temp, path)
  }
  await ensureInstalled(repo, () => ping(result.id), install, wait)
  if (publish) {
    // Installation may wait on a browser or an organization admin. Recheck
    // the template and index before committing anything after that wait.
    validate(root, baseline, true, true)
    if (git("diff", "--cached", "--name-only")) throw Error("The Git index changed during setup. Review staged files before publishing.")
    git("add", "-f", "--", manifest, ...Object.keys(baseline.files))
    git("commit", "-qm", "Initialize Scaffold TEVM with Smithers CI on Cloudflare")
    unlinkSync(marker)
    git("push", "-u", "origin", "main")
  }
  return { repo, hook: result.id, changed: !hook || rotate }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const usage = "Usage: bun run ci:connect [owner/name] [--publish|--rotate]"
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    console.log(usage + "\nUse --publish for a new private repository. Otherwise GitHub origin is detected automatically.")
    process.exit(0)
  }
  const publish = args.includes("--publish")
  try {
    const [repo, ...extra] = args.filter(arg => !arg.startsWith("-"))
    const [flag, ...flags] = args.filter(arg => arg.startsWith("-"))
    if (extra.length || flags.length || (flag && !["--publish", "--rotate"].includes(flag))) throw Error(usage)
    const result = await connect(process.cwd(), repo, { publish, rotate: flag === "--rotate" })
    console.log("Smithers CI connected to https://github.com/" + result.repo)
    if (publish) console.log("Follow the first three checks at https://github.com/" + result.repo + "/commits/main")
    else if (result.changed) console.log("Commit .scaffold-tevm.json on the default branch to activate checks. Keep it in version control.")
  } catch (error) {
    console.error(error.message)
    if (publish && existsSync(".git/scaffold-tevm-publish")) console.error("To resume here, run bun run ci:connect --publish.")
    process.exitCode = 1
  }
}
