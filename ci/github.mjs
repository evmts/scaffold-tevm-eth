// Shared by the offline CLI, setup client and Cloudflare Worker.
// Only GitHub.com names can become API paths. Never accept a URL from a payload.
export const installUrl = "https://github.com/apps/smitherspreviewrelease/installations/new"
export const appId = 4163546
export const source = { repo: "evmts/scaffold-tevm-eth", repositoryId: 1514230046, profile: "full" }

export function validRepo(repo) {
  if (typeof repo !== "string" || repo.toLowerCase() === source.repo) return false
  const parts = repo.split("/")
  if (parts.length !== 2) return false
  const [owner, name] = parts
  return /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(owner) &&
    /^[a-z0-9_.-]{1,100}$/i.test(name) && ![".", ".."].includes(name)
}
