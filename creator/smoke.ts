// Serve the actual npm archive as a registry would. Bun must resolve and run
// its bin from an empty directory. No developer CLI, GitHub or npm login.
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { previewProject } from "../.smithers/project.ts"

const metadata = JSON.parse(readFileSync(join(import.meta.dirname, "package.json"), "utf8"))
const { name, version } = metadata
const archive = readFileSync(resolve(process.argv[2]))
const integrity = "sha512-" + createHash("sha512").update(archive).digest("base64")
const cwd = mkdtempSync(join(tmpdir(), "tevm-consumer-"))
let downloads = 0
const registry = Bun.serve({
  port: 0, hostname: "127.0.0.1",
  fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === "/" + name) {
      const dist = { tarball: url.origin + "/archive.tgz", integrity }
      return Response.json({ name, "dist-tags": { latest: version }, versions: { [version]: { ...metadata, dist } } })
    }
    if (url.pathname === "/archive.tgz") {
      downloads++
      return new Response(archive, { headers: { "content-type": "application/octet-stream" } })
    }
    return Response.redirect("https://registry.npmjs.org" + url.pathname + url.search, 307)
  }
})
async function create(args: string[], fails = false) {
  console.log("Testing bun create scaffold-tevm-eth " + args.join(" "))
  const capture = fails || args.length > 0
  const child = Bun.spawn([process.execPath, "create", "scaffold-tevm-eth", ...args], {
    cwd, stdin: "ignore", stdout: "pipe", stderr: capture ? "pipe" : "inherit",
    env: { ...process.env, HOME: cwd, TMPDIR: join(cwd, "tmp"), CI: "true",
      BUN_CONFIG_REGISTRY: registry.url.toString(), npm_config_registry: registry.url.toString(),
      BUN_INSTALL_CACHE_DIR: join(cwd, "cache") }
  })
  const [status, output, error] = await Promise.all([child.exited, new Response(child.stdout).text(), capture ? new Response(child.stderr).text() : ""])
  assert.equal(status === 0, !fails, output + error)
  return fails ? error : output
}
try {
  mkdirSync(join(cwd, "tmp"))
  const plan = JSON.parse(await create(["--dry-run"]))
  assert.equal(plan.digest, previewProject(join(cwd, "my-app"), "full").digest)
  assert.ok(downloads > 0, "Bun did not load the release candidate")
  assert.ok(!existsSync(join(cwd, "my-app")))
  for (const [folder, flags, profile, addon] of [
    ["studio", ["--profile", "app"], "app", "none"],
    ["counter", ["--profile", "minimal"], "minimal", "none"],
    ["vote", ["--addon", "ballot"], "minimal", "ballot"]
  ] as const) {
    const result = JSON.parse(await create([folder, ...flags, "--github", "example/" + folder, "--dry-run"]))
    assert.equal(result.github, "example/" + folder)
    assert.equal(result.digest, previewProject(join(cwd, folder), profile, addon).digest)
  }
  assert.match(await create(["invalid-name", "--github", "org/../x", "--dry-run"], true), /bootstrap/)
  console.log("Packed CLI resolves through bun create. All four previews match the source.")
  if (process.argv.includes("--full")) {
    const result = await create([])
    assert.match(result, /bun run dev/)
    const folder = join(cwd, "my-app")
    for (const file of [".gitignore", ".smithers/bun.lock", "bun.lock", "AGENTS.md", "ci/status.mjs", "node_modules/effect/package.json"]) {
      assert.ok(existsSync(join(folder, file)), file)
    }
    const manifest = readFileSync(join(folder, ".scaffold-tevm.json"), "utf8")
    assert.equal(JSON.parse(manifest).profile, "full")
    assert.match(await create([], true), /already exists/)
    writeFileSync(join(folder, "README.md"), "local edit")
    const review = JSON.parse(await create(["--review", "my-app"]))
    assert.deepEqual(review.local, ["README.md"])
    assert.equal(readFileSync(join(folder, ".scaffold-tevm.json"), "utf8"), manifest)
    assert.equal(readFileSync(join(folder, "README.md"), "utf8"), "local edit")
    console.log("Default bootstrap, frozen install, verification, collision handling and read-only review passed.")
  }
} finally {
  registry.stop(true)
  rmSync(cwd, { recursive: true, force: true })
}
