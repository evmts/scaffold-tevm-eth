// Read only. The Worker admits jobs using the default branch even on fork PRs.
import { Buffer } from "node:buffer"
import { source } from "./github.mjs"

const publisher = { login: "smitherspreviewrelease[bot]", id: 297525718 }
const manifest = ".scaffold-tevm.json"

export function activation(api, project, expected) {
  const branch = project.default_branch
  const instruction = "Commit " + manifest + " on " + branch + " and push it to activate checks."
  let file
  try {
    file = api("/contents/" + manifest)
  } catch (error) {
    if (error.httpStatus === 404) return { problem: instruction }
    throw error
  }
  let config
  if (file.type === "file" && file.encoding === "base64" && file.size <= 128 * 1024) {
    try { config = JSON.parse(Buffer.from(file.content, "base64").toString()) } catch {}
  }
  if (config?.version !== 1 || !["app", "full", "minimal"].includes(config.profile) ||
    !["ci/run.sh", "ci/verify.sh", ".smithers/ci.ts", ".smithers/bun.lock"].every(f => /^[0-9a-f]{64}$/.test(config.files?.[f]))) {
    return { problem: "Check the generated CI manifest on " + branch + ". See ci/README.md." }
  }
  if (config.github?.repositoryId !== project.id || !/^[0-9a-f]{32}$/.test(config.github?.nonce) ||
    (expected && expected.nonce !== config.github.nonce)) {
    return { problem: "The enrollment on " + branch + " does not match this repository and hook. " + instruction }
  }
  return { profile: config.profile }
}

// GitHub lists newest first. A later status from a different publisher must
// never make a check pass, even if an older Smithers result was successful.
export function snapshot(api, { repo, sha, profile, event }) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw Error("Expected a full Git commit SHA.")
  let statuses
  try {
    statuses = api("/commits/" + sha + "/statuses?per_page=100", "--paginate", "--slurp").flat()
  } catch (error) {
    if ([404, 422].includes(error.httpStatus)) throw Error("GitHub cannot find " + sha + " in " + repo + ". Check that you pushed this commit.")
    throw error
  }
  const checks = ["scaffold", profile === "full" ? "factory" : "graph", "budget"].map(name => {
    const context = "smithers/" + event + "/" + name
    const latest = statuses.find(status => status.context?.toLowerCase() === context)
    if (!latest) return { context, state: "missing" }
    if (latest.creator?.id !== publisher.id || latest.creator?.login !== publisher.login) {
      return { context, state: "conflict", description: "Another publisher used this status name" }
    }
    const state = ["success", "pending", "failure", "error"].includes(latest.state) ? latest.state : "error"
    return { context, state, description: latest.description ?? "" }
  })
  const has = (...states) => checks.some(check => states.includes(check.state))
  const state = has("failure", "error", "conflict") ? "failure" : has("missing") ? "missing" : has("pending") ? "pending" : "success"
  const url = "https://github.com/" + repo + "/commit/" + sha
  return { repo, sha, event, state, url, checks }
}

export function format(result) {
  return [result.url, ...result.checks.map(check =>
    "  " + check.state.padEnd(9) + " " + check.context + (check.description ? "  " + check.description : ""))].join("\n")
}

// Pin the revision once. Neither a new push nor a force-pushed PR can turn
// the watched SHA green. Publishing needs receipts, not a full test run.
export async function watch(api, target, { mode, wait, progress }) {
  const attempts = mode === "publish" ? 16 : mode === "wait" ? 121 : 1
  let last
  for (let i = 0; i < attempts; i++) {
    if (i) await wait(mode === "publish" ? 2000 : 10000)
    const result = snapshot(api, target)
    if (["failure", "success"].includes(result.state) || mode === "publish" && result.state === "pending" || i === attempts - 1) return result
    const current = format(result)
    if (last !== current) progress?.(current)
    last = current
  }
}

export function inspect(api, repo, head, pr, options) {
  const project = api("")
  if (project.full_name?.toLowerCase() !== repo.toLowerCase() || !Number.isSafeInteger(project.id)) {
    throw Error("Check that origin still points to the expected GitHub repository.")
  }
  let profile
  if (project.id === source.repositoryId && repo.toLowerCase() === source.repo) profile = source.profile
  else {
    const active = activation(api, project)
    if (active.problem) throw Error(active.problem + " For initial setup run bun run ci:connect.")
    profile = active.profile
  }
  let sha
  if (pr) {
    const pull = api("/pulls/" + pr)
    if (pull.base?.repo?.id !== project.id) throw Error("Pull request base does not match origin.")
    sha = pull.head?.sha
  } else sha = head()
  return watch(api, { repo: project.full_name, sha, profile, event: pr ? "pr-" + pr : "push" }, options)
}
