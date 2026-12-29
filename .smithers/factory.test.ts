import { execFileSync, spawnSync } from "node:child_process"
import { contracts, src, test as tests, web } from "./inputs.ts"
import { strict as assert } from "node:assert"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { Effect } from "effect"
import { review } from "./review.ts"
import { addContract } from "./contract.ts"
import { createProject } from "./create.ts"
import { extend } from "./addons.ts"
import { previewProject, template } from "./project.ts"

function verifyChecks(directory: string, full: boolean) {
  const read = (file: string) => readFileSync(join(directory, file), "utf8")
  assert.equal(existsSync(join(directory, ".github/workflows")), false)
  const checks = read("ci/verify.sh")
  for (const command of ["compile", "doctor --compiler", "verify", "report", "test:contracts", "bench", "test:dev", "test:browser"]) {
    assert.ok(checks.includes("bun run " + command), command)
  }
  assert.match(checks, /git diff --exit-code HEAD -- src\/generated.ts/)
  assert.match(read("ci/solc.sh"), /[0-9a-f]{64}  \$candidate" \| sha256sum -c/)
  for (const file of ["ci/run.sh", "ci/README.md", "ci/connect.mjs", "ci/status.mjs", "ci/connect.test.mjs", ".smithers/bun.lock"]) {
    assert.ok(existsSync(join(directory, file)), file)
  }
  const { scripts } = JSON.parse(read("package.json"))
  for (const script of ["tools:install", "ci", "ci:connect", "ci:status"]) assert.ok(scripts[script], script)
  assert.equal(JSON.parse(read(".scaffold-tevm.json")).github, undefined)
  assert.equal(existsSync(join(directory, "ci/controller.mjs")), false)
  {
    const plan = read(".smithers/ci.ts")
    assert.match(plan, /"bun", "run", "ci"/)
    assert.match(plan, /bench\/frontend.mjs/)
    assert.match(read("ci/run.sh"), /bun install --frozen-lockfile/)
    assert.ok(read(".smithers/targets.ts").includes("S.Bun.Test"))
    assert.equal(existsSync(join(directory, ".smithers/starters.sh")), full)
    if (full) assert.match(read(".smithers/starters.sh"), /--addon ballot/)
    else assert.doesNotMatch(read(".smithers/PACKAGE.ts"), /FactoryProjection/)
  }
}

test("install only verified Solidity, including a failed download or corrupt primary mirror", t => {
  const root = mkdtempSync(join(tmpdir(), "solc fallback "))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const step = readFileSync("ci/solc.sh", "utf8")
  assert.ok(step.includes("https://binaries.soliditylang.org/") && step.includes("https://raw.githubusercontent.com/"))
  const fixture = "compiler fixture"
  const digest = createHash("sha256").update(fixture).digest("hex")
  const setup = `
    if ! command -v sha256sum >/dev/null; then
      sha256sum() { shasum -a 256 "$@"; }
    fi
    curl() {
      while [[ "$1" != https:* ]]; do shift; done
      printf '%s\\n' "$1" >> "$RUNNER_TEMP/attempts"
      if [[ "$1" == https://binaries.soliditylang.org/* ]]; then
        if [[ "$CASE" == offline ]]; then return 22; fi
        if [[ "$CASE" != primary ]]; then printf 'invalid' > "$3"; return; fi
      fi
      if [[ "$CASE" == neither ]]; then printf 'invalid' > "$3"; return; fi
      printf '%s' 'compiler fixture' > "$3"
    }
  `
  for (const scenario of ["primary", "offline", "corrupt", "neither"]) {
    const directory = join(root, scenario)
    mkdirSync(directory)
    const result = spawnSync("bash", ["-c", setup + step.replace(/[a-f0-9]{64}/, digest)], {
      cwd: directory, env: { PATH: process.env.PATH, CASE: scenario, RUNNER_TEMP: directory }, encoding: "utf8"
    })
    assert.equal(result.status, scenario === "neither" ? 1 : 0, result.stderr)
    assert.equal(readFileSync(join(directory, "attempts"), "utf8").trim().split("\n").length, scenario === "primary" ? 1 : 2)
    const target = join(directory, "solc")
    if (scenario === "neither") assert.equal(existsSync(target), false)
    else assert.equal(readFileSync(target, "utf8"), fixture)
  }
})

test("projected Smithers flows expose their typed inputs", () => {
  const flow = (id: string) => JSON.parse(readFileSync(".smithers/factory.json", "utf8"))
    .flows.find((f: { id: string }) => f.id === id)
  assert.deepEqual(flow("create").inputSchema.schema.properties.profile.enum, ["full", "app", "minimal"])
  assert.deepEqual(flow("create").inputSchema.schema.properties.addon.anyOf[0].enum, ["none", "ballot"])
  assert.ok(!flow("create").inputSchema.schema.required.includes("addon"))
  for (const name of ["create", "review"]) {
    assert.equal(flow(name).inputSchema.schema.properties.destination.type, "string")
  }
  assert.equal(flow("contract").inputSchema.schema.properties.preview.type, "boolean")
  assert.equal(flow("contract").inputSchema.schema.properties.name.type, "string")
  assert.deepEqual(flow("review").capabilities, ["fs:read:**"])
})

test("independent Smithers runs produce identical files without repository or local state", async t => {
  const root = mkdtempSync(join(tmpdir(), "tevm-factory-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const runs = []
  for (const name of ["a", "b"]) {
    mkdirSync(join(root, name))
    runs.push(await Effect.runPromise(createProject(join(root, name, "my-app"))))
  }
  const [a, b] = runs
  assert.equal(a.files, new Set(template).size + 1)
  assert.equal(a.profile, "full")
  verifyChecks(a.directory, true)
  assert.equal(a.digest, b.digest)
  assert.match(a.digest, /^[0-9a-f]{64}$/)
  for (const file of template) {
    assert.doesNotMatch(file, /(^|\/)(\.env|node_modules|\.git\/|dist\/|\.flows)/)
    assert.deepEqual(readFileSync(join(a.directory, file)), readFileSync(join(b.directory, file)))
  }
  assert.equal(JSON.parse(readFileSync(join(a.directory, "package.json"), "utf8")).name, "my-app")
  assert.match(readFileSync(join(a.directory, "bun.lock"), "utf8"), /"name": "my-app"/)
})

test("a generated factory can explain and preview from a clean checkout before installing anything", async t => {
  const parent = mkdtempSync(join(tmpdir(), "tevm-clean-"))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const { directory } = await Effect.runPromise(createProject(join(parent, "sample")))
  const target = join(parent, "new-app")
  const cli = (...args: string[]) => spawnSync("bun", ["run", ...args], { cwd: directory, encoding: "utf8" })
  for (const command of ["bootstrap", "create", "factory:review", "factory:contract"]) {
    const help = cli(command, "--help")
    assert.equal(help.status, 0, help.stderr)
    assert.ok(help.stdout.includes("bun run " + command))
  }
  for (const args of [["--profile", "unknown"], ["--profile", "app", "--profile", "minimal"], ["--overwrite"], ["second"]]) {
    assert.equal(cli("bootstrap", target, ...args).status, 2)
  }
  assert.equal(cli("bootstrap", directory).status, 1)
  const preview = cli("bootstrap", target, "--profile", "minimal", "--dry-run")
  assert.equal(preview.status, 0, preview.stderr)
  const hosted = cli("bootstrap", target, "--github", "evmts/my-app", "--dry-run")
  assert.equal(hosted.status, 0, hosted.stderr)
  assert.equal(JSON.parse(hosted.stdout).github, "evmts/my-app")
  const personal = cli("bootstrap", target, "--github", "--dry-run")
  assert.equal(personal.status, 0, personal.stderr)
  assert.equal(JSON.parse(personal.stdout).github, "@me")
  const external = cli("create", target, "--github", "Any-Org/project_name.v2", "--dry-run")
  assert.equal(external.status, 0, external.stderr)
  assert.equal(JSON.parse(external.stdout).github, "Any-Org/project_name.v2")
  for (const bad of ["org/..", "evmts/../project", "EVmts/Scaffold-Tevm-Eth", "example.com/org/app"]) {
    assert.equal(cli("create", target, "--github", bad, "--dry-run").status, 2)
  }
  assert.equal(cli("factory:review", target, "--github", "evmts/my-app").status, 2)
  assert.equal(cli("ci:connect", "other/../forbidden").status, 1)
  assert.match(cli("ci:status", "--help").stdout, /--pr NUMBER/)
  assert.match(cli("ci:status", "--pr", "invalid").stderr, /Usage: bun run ci:status/)
  assert.equal(cli("ci:status", "--publish").status, 1)
  // Find a missing login or a taken name before installing anything.
  const bin = join(parent, "bin")
  mkdirSync(bin)
  const identity = { GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.invalid" }
  const publish = (gh: string, env: Record<string, string>) => {
    writeFileSync(join(bin, "gh"), "#!/bin/sh\n" + gh, { mode: 0o755 })
    return spawnSync("bun", ["run", "bootstrap", target, "--github", "some-org/new-app"], { cwd: directory, encoding: "utf8", env: {
      ...process.env, PATH: bin + ":" + process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", ...env
    } })
  }
  // An identity set only in the factory checkout does not reach the new project.
  for (const args of [["init", "-q"], ["config", "user.name", "Local"], ["config", "user.email", "local@example.invalid"]]) {
    assert.equal(spawnSync("git", args, { cwd: directory }).status, 0)
  }
  const noIdentity = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "user.useConfigOnly", GIT_CONFIG_VALUE_0: "true" }
  for (const [gh, message, env] of [
    ["exit 1", /gh auth login/, identity],
    ["exit 0", /Git commit name and email/, noIdentity],
    ['[ "$1" = auth ]', /GitHub owner some-org/, identity],
    ['if [ "$2" = users/some-org ]; then echo \'{"login":"Some-Org","type":"Organization"}\'; elif [ "$1" = api ]; then echo "gh: Forbidden (HTTP 403)" >&2; exit 1; fi', /HTTP 403.*rate_limit/, identity],
    ['if [ "$2" = users/some-org ]; then echo \'{"login":"Some-Org","type":"Organization"}\'; else echo Some-Org/new-app; fi', /some-org\/new-app already exists/, identity]
  ] as const) {
    const refused = publish(gh, env)
    assert.equal(refused.status, 1)
    assert.match(refused.stderr, message)
  }
  const plan = JSON.parse(preview.stdout)
  assert.equal(plan.preview, true)
  assert.ok(plan.create.includes("AGENTS.md"))
  assert.ok(plan.create.includes(".smithers/ci.ts"))
  assert.ok(!plan.create.includes(".smithers/cli.ts"))
  assert.match(cli("create", target).stderr, /tools:install/)
  for (const path of [target, join(directory, "node_modules"), join(directory, ".smithers/node_modules")]) {
    assert.ok(!existsSync(path))
  }
  assert.equal(plan.digest, previewProject(target, "minimal").digest)
})

test("create pins the personal account through publication, then status needs no tools or writes", t => {
  const parent = mkdtempSync(join(tmpdir(), "tevm-account-"))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const target = join(parent, "sample")
  const gh = join(parent, "gh")
  const env = {
    ...process.env, PATH: parent + ":" + process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_AUTHOR_NAME: "CI", GIT_AUTHOR_EMAIL: "ci@example.invalid", GIT_COMMITTER_NAME: "CI", GIT_COMMITTER_EMAIL: "ci@example.invalid"
  }
  writeFileSync(gh, `#!/bin/sh
case "$1 $2" in
  "auth status") exit 0 ;;
  "api user")
    if test -f .scaffold-tevm.json && test "$PWD" = "${target}"; then echo '{"login":"changed"}'; else echo '{"login":"original"}'; fi ;;
  "api users/original") echo '{"login":"original","type":"User"}' ;;
  "api repos/original/sample") echo "gh: Not Found (HTTP 404)" >&2; exit 1 ;;
  *) exit 1 ;;
esac`, { mode: 0o755 })
  const result = spawnSync("bun", ["run", "create", target, "--profile", "minimal", "--github"], { encoding: "utf8", env })
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /Sign in as original/)
  assert.ok(!existsSync(join(target, ".git")))
  const git = (...args: string[]) => execFileSync("git", args, { cwd: target, env, encoding: "utf8" }).trim()
  git("init", "-q")
  git("remote", "add", "origin", "git@github.com:original/sample.git")
  git("add", "-f", ".scaffold-tevm.json")
  git("commit", "-qm", "test")
  const config = JSON.parse(readFileSync(join(target, ".scaffold-tevm.json"), "utf8"))
  config.github = { repositoryId: 120, nonce: "d".repeat(32) }
  const file = Buffer.from(JSON.stringify(config))
  const statuses = ["scaffold", "graph", "budget"].map(name => ({
    creator: { login: "smitherspreviewrelease[bot]", id: 297525718 }, context: "smithers/pr-42/" + name, state: "success"
  }))
  const head = "b".repeat(40)
  writeFileSync(gh, `#!/bin/sh
test "$1" = api || exit 1
case "$2" in
  repos/original/sample) echo '{"full_name":"original/sample","id":120,"default_branch":"main"}' ;;
  */contents/.scaffold-tevm.json) echo '{"encoding":"base64","type":"file","size":${file.length},"content":"${file.toString("base64")}"}' ;;
  */pulls/42) echo '{"base":{"repo":{"id":120}},"head":{"sha":"${head}"}}' ;;
  */commits/${head}/statuses*) echo '${JSON.stringify([statuses])}' ;;
  *) exit 1 ;;
esac`)
  const status = spawnSync("bun", ["run", "ci:status", "--pr", "42", "--wait", "--json"], { cwd: target, encoding: "utf8", env })
  assert.equal(status.status, 0, status.stderr)
  assert.equal(JSON.parse(status.stdout).sha, head)
  assert.equal(JSON.parse(status.stdout).state, "success")
  assert.equal(git("diff", "--name-only"), "")
  assert.ok(!existsSync(join(target, "node_modules")))
})

test("previews match the bytes each profile generates and agent guidance follows the available commands", async t => {
  const parent = mkdtempSync(join(tmpdir(), "tevm-guide-"))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  for (const profile of ["minimal", "app", "full"] as const) {
    const target = join(parent, profile)
    const plan = previewProject(target, profile)
    assert.ok(!existsSync(target))
    const result = await Effect.runPromise(createProject(target, profile))
    assert.equal(plan.digest, result.digest)
    assert.equal(plan.create.length, result.files)
    const guide = readFileSync(join(target, "AGENTS.md"), "utf8")
    assert.ok(guide.includes("the " + profile + " profile"))
    assert.equal(guide.includes("PixelBoard"), profile !== "minimal")
    assert.ok(guide.includes("bun run ci"))
    const { scripts } = JSON.parse(readFileSync(join(target, "package.json"), "utf8"))
    assert.equal(!!scripts.bootstrap, profile === "full")
    assert.equal((await Effect.runPromise(review(target))).unchanged, result.files - 1)
  }
})

test("every relative link in each generated guide opens a file in that project", async t => {
  const parent = mkdtempSync(join(tmpdir(), "tevm-links-"))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  for (const [name, profile, addon] of [["full", "full", "none"], ["app", "app", "none"], ["minimal", "minimal", "none"], ["ballot", "minimal", "ballot"]] as const) {
    const target = join(parent, name)
    await Effect.runPromise(createProject(target, profile, addon))
    const pages = previewProject(join(parent, name + "-plan"), profile, addon).create
      // The factory's own fragments only become a README once rendered.
      .filter(file => file.endsWith(".md") && !file.startsWith(".smithers/"))
    assert.ok(pages.includes("docs/fork.md"))
    let links = 0
    for (const page of pages) {
      // Code samples can contain bracketed text that isn't a link.
      const text = readFileSync(join(target, page), "utf8").replace(/^```[\s\S]*?^```/gm, "")
      for (const [, link] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^(https?:|#)/.test(link)) continue
        links++
        assert.ok(existsSync(join(target, dirname(page), link.split("#")[0])), `${name}: ${page} links to missing ${link}`)
      }
    }
    assert.ok(links > 10)
  }
})

test("reject invalid names, existing trees and symlink destinations", async t => {
  const parent = mkdtempSync(join(tmpdir(), "tevm-existing-"))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const existing = join(parent, "my-app")
  mkdirSync(existing)
  writeFileSync(join(existing, ".env"), "untouched")
  symlinkSync(existing, join(parent, "alias"), "dir")
  for (const name of ["my-app", "alias", ".secret", "Uppercase"]) {
    const failure = await Effect.runPromise(Effect.flip(createProject(join(parent, name))))
    assert.match(String(failure), /already exists|lowercase project name/)
  }
  assert.equal(readFileSync(join(existing, ".env"), "utf8"), "untouched")
})

test("all tracked app inputs are in the template and Smithers checks", () => {
  const tracked = execFileSync("git", ["ls-files", "-z", "--", "src", "web", "test", "contracts"], { encoding: "utf8" })
    .split("\0").filter(Boolean).sort()
  assert.deepEqual([...src, ...contracts, ...web, ...tests].sort(), tracked,
    "Update .smithers/inputs.ts for added or removed app files")
})

test("standalone app retains Smithers CI without shipping the generator", async t => {
  const parent = mkdtempSync(join(tmpdir(), "tevm-app-"))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const receipt = await Effect.runPromise(createProject(join(parent, "sample"), "app"))
  assert.equal(receipt.profile, "app")
  const file = (path: string) => join(receipt.directory, path)
  assert.equal(existsSync(file(".smithers/cli.ts")), false)
  const pkg = JSON.parse(readFileSync(file("package.json"), "utf8"))
  assert.equal(pkg.name, "sample")
  assert.equal(pkg.scripts.create, undefined)
  assert.ok(pkg.scripts.verify && pkg.scripts["test:browser"] && pkg.scripts["test:site"] && pkg.scripts.export)
  verifyChecks(receipt.directory, false)
  const report = await Effect.runPromise(review(receipt.directory))
  assert.equal(report.unchanged, receipt.files - 1)
  assert.deepEqual(report.conflicts, [])
})

test("three-way review distinguishes edits, deletions, template changes and collisions without writes", async t => {
  const parent = mkdtempSync(join(tmpdir(), "tevm-merge-"))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const { directory } = await Effect.runPromise(createProject(join(parent, "sample")))
  const file = (path: string) => join(directory, path)
  const manifest = file(".scaffold-tevm.json")
  const lock = JSON.parse(readFileSync(manifest, "utf8"))
  writeFileSync(file("README.md"), "mine")
  writeFileSync(file("web/app.ts"), "also mine")
  rmSync(file("test/api.test.ts"))
  rmSync(file("web/icons.ts"))
  delete lock.files["web/icons.ts"]
  lock.files["web/app.ts"] = "a".repeat(64)
  lock.files["CHANGELOG.md"] = createHash("sha256").update("old").digest("hex")
  writeFileSync(file("CHANGELOG.md"), "old")
  lock.files["retired.md"] = "b".repeat(64)
  writeFileSync(manifest, JSON.stringify(lock))
  const result = await Effect.runPromise(review(directory))
  assert.deepEqual(result.local, ["README.md"])
  assert.deepEqual(result.conflicts, ["web/app.ts"])
  assert.deepEqual(result.updates, ["CHANGELOG.md"])
  assert.deepEqual(result.added, ["web/icons.ts"])
  assert.deepEqual(result.deleted, ["test/api.test.ts"])
  assert.deepEqual(result.retired, ["retired.md"])
  assert.equal(readFileSync(file("web/app.ts"), "utf8"), "also mine")
  assert.equal(readFileSync(file("CHANGELOG.md"), "utf8"), "old")
  assert.equal(readFileSync(manifest, "utf8"), JSON.stringify(lock))
})

test("review refuses malformed manifests and symlinked inputs", async t => {
  const parent = mkdtempSync(join(tmpdir(), "tevm-unsafe-"))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const { directory } = await Effect.runPromise(createProject(join(parent, "sample")))
  const failure = () => Effect.runPromise(Effect.flip(review(directory)))
  rmSync(join(directory,"web"), { recursive: true })
  symlinkSync(parent, join(directory, "web"), "dir")
  assert.match(String(await failure()), /Unsafe project path/)
  writeFileSync(join(directory,".scaffold-tevm.json"), "{}")
  assert.match(String(await failure()), /Invalid starter manifest/)
})

test("contract generation previews paths, registers files once and rejects existing source", async t => {
  const parent = mkdtempSync(join(tmpdir(), "tevm-new-"))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const { directory } = await Effect.runPromise(createProject(join(parent, "sample")))
  const file = (path: string) => join(directory, path)
  const registry = file(".smithers/additions.json")
  // The factory can be nested in a project that already has generated contracts.
  const entries: string[] = JSON.parse(readFileSync(registry, "utf8"))
  const name = "Sample" + crypto.randomUUID().replaceAll("-", "")
  const plan = await Effect.runPromise(addContract(name, true, directory))
  assert.deepEqual(plan.create, [`contracts/${name}.sol`, `test/${name}.test.ts`])
  const [source, spec] = plan.create.map(file)
  assert.equal(existsSync(source), false)
  assert.equal(existsSync(spec), false)
  assert.deepEqual(JSON.parse(readFileSync(registry, "utf8")), entries)
  await Effect.runPromise(addContract(name, false, directory))
  assert.ok(readFileSync(source, "utf8").includes("contract " + name))
  const generated = readFileSync(spec, "utf8")
  assert.ok(generated.includes("after.logs." + name))
  assert.ok(generated.includes('app.contract("' + name + '", from)'))
  assert.ok(generated.includes('counter.simulate("increase", [5n])'))
  assert.deepEqual(JSON.parse(readFileSync(registry, "utf8")), [...entries, name].sort())
  writeFileSync(source, "custom work")
  const error = await Effect.runPromise(Effect.flip(addContract(name, false, directory)))
  assert.match(String(error), /Already registered/)
  assert.equal(readFileSync(source, "utf8"), "custom work")
})

test("contract generation preserves the project on collisions, invalid paths and busy registry", async t => {
  const parent = mkdtempSync(join(tmpdir(), "tevm-reject-"))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const { directory } = await Effect.runPromise(createProject(join(parent, "sample")))
  const fail = (name: string) => Effect.runPromise(Effect.flip(addContract(name, false, directory)))
  const registry = join(directory, ".smithers/additions.json")
  const original = readFileSync(registry)
  const name = "Sample" + crypto.randomUUID().replaceAll("-", "")
  const source = join(directory, "contracts", name + ".sol")
  const spec = join(directory, "test", name + ".test.ts")
  for (const bad of ["../Foo", "Example.sol", "abc", "123", "A".repeat(65)]) {
    assert.match(String(await fail(bad)), /PascalCase/)
  }
  assert.match(String(await fail("PixelBoard")), /Already exists/)
  writeFileSync(spec, "work in progress")
  assert.match(String(await fail(name)), /Already exists/)
  assert.equal(readFileSync(spec, "utf8"), "work in progress")
  assert.equal(existsSync(source), false)
  rmSync(spec)
  writeFileSync(registry + ".lock", "busy")
  assert.match(String(await fail(name)), /EEXIST/)
  assert.equal(readFileSync(registry + ".lock", "utf8"), "busy")
  assert.equal(existsSync(source), false)
  rmSync(join(directory, "contracts"), { recursive: true })
  symlinkSync(parent, join(directory, "contracts"), "dir")
  assert.match(String(await fail(name)), /Unsafe project directory/)
  assert.deepEqual(readFileSync(registry), original)
})

test("the ballot add-on previews all files, detects collisions and participates in three-way review", async t => {
  const parent = mkdtempSync(join(tmpdir(), "tevm-ballot-"))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const destination = join(parent, "community")
  const path = (file: string) => join(destination, file)
  assert.throws(() => extend(["contracts/TownVote.sol"], "ballot"), /overwrite/)
  assert.throws(() => extend([], "ballot"), /integration point/)
  assert.throws(() => previewProject(destination, "app", "ballot"), /minimal/)
  const plan = previewProject(destination, "minimal", "ballot")
  assert.ok(!existsSync(destination))
  const receipt = await Effect.runPromise(createProject(destination, "minimal", "ballot"))
  assert.equal(receipt.digest, plan.digest)
  assert.equal(receipt.files, plan.create.length)
  assert.equal(receipt.addon, "ballot")
  for (const file of ["contracts/TownVote.sol", "test/TownVote.test.ts", "web/extension.ts", "test/ballot.ts"]) {
    assert.ok(plan.create.includes(file))
    assert.ok(existsSync(path(file)))
  }
  const initial = await Effect.runPromise(review(destination))
  assert.equal(initial.unchanged, receipt.files - 1)
  assert.equal(initial.addon, "ballot")
  assert.match(readFileSync(path(".smithers/inputs.ts"), "utf8"), /test\/TownVote\.test\.ts/)
  assert.doesNotMatch(readFileSync(path(".smithers/inputs.ts"), "utf8"), /PixelBoard|Guestbook|studio\.test/)
  const manifest = path(".scaffold-tevm.json")
  const lock = JSON.parse(readFileSync(manifest, "utf8"))
  const oldVersion = createHash("sha256").update("earlier").digest("hex")
  lock.files["test/ballot.ts"] = oldVersion
  lock.files["contracts/TownVote.sol"] = oldVersion
  writeFileSync(path("web/extension.ts"), "preserve my UI")
  writeFileSync(path("test/ballot.ts"), "earlier")
  writeFileSync(path("contracts/TownVote.sol"), "my edits")
  writeFileSync(manifest, JSON.stringify(lock))
  const result = await Effect.runPromise(review(destination))
  assert.deepEqual(result.updates, ["test/ballot.ts"])
  assert.deepEqual(result.conflicts, ["contracts/TownVote.sol"])
  assert.deepEqual(result.local, ["web/extension.ts"])
  await Effect.runPromise(Effect.flip(createProject(destination, "minimal", "ballot")))
  assert.equal(readFileSync(path("web/extension.ts"), "utf8"), "preserve my UI")
  lock.addon = "../other"
  writeFileSync(manifest, JSON.stringify(lock))
  assert.match(String(await Effect.runPromise(Effect.flip(review(destination)))), /Invalid starter manifest/)
})

test("minimal profile starts from one Counter and tracks its generated files for upgrades", async t => {
  const parent = mkdtempSync(join(tmpdir(), "tevm-minimal-"))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const destination = join(parent, "my-counter")
  const result = await Effect.runPromise(createProject(destination, "minimal"))
  const file = (path: string) => join(destination, path)
  const read = (path: string) => readFileSync(file(path), "utf8")
  assert.equal(result.profile, "minimal")
  assert.ok(!existsSync(file(".smithers/cli.ts")))
  assert.ok(!existsSync(file("contracts/Guestbook.sol")))
  assert.ok(!existsSync(file("contracts/PixelBoard.sol")))
  assert.deepEqual(JSON.parse(read("web/targets.json")), [])
  assert.deepEqual(JSON.parse(read("contracts/deploy.json")), { steps: [], includeRemaining: true })
  assert.match(read("contracts/Counter.sol"), /contract Counter/)
  assert.match(read("test/Counter.test.ts"), /app.contract\("Counter"/)
  assert.doesNotMatch(read("src/generated.ts") + read("README.md"), /PixelBoard|Guestbook/)
  verifyChecks(destination, false)
  const initial = await Effect.runPromise(review(destination))
  assert.equal(initial.unchanged + 1, result.files)
  writeFileSync(file("contracts/Counter.sol"), read("contracts/Counter.sol") + "// edited\n")
  assert.deepEqual((await Effect.runPromise(review(destination))).local, ["contracts/Counter.sol"])
  writeFileSync(file("contracts/deploy.json"), '{"steps":[],"includeRemaining":false}')
  assert.deepEqual((await Effect.runPromise(review(destination))).local, ["contracts/Counter.sol", "contracts/deploy.json"])
})

test("one failed starter rehearsal stops there, lets the others finish and fails the job", t => {
  const root = mkdtempSync(join(tmpdir(), "tevm-starters-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bin = join(root, "bin")
  mkdirSync(bin)
  // Stand in for every tool. Fail one command in one project.
  const tool = `#!/usr/bin/env bash
case "$*" in *--dry-run*) ;; "run create "*|"run bootstrap "*) mkdir -p "$3/src" "$3/docs"; echo > "$3/src/generated.ts" ;; esac
[[ "$(basename "$PWD") $*" != "$FAIL" ]] || exit 7`
  for (const name of ["bun", "node", "git"]) writeFileSync(join(bin, name), tool, { mode: 0o755 })
  const rehearse = (label: string, fail: string) => {
    const temp = join(root, label)
    mkdirSync(join(temp, "current"), { recursive: true })
    writeFileSync(join(temp, "current/bun"), tool, { mode: 0o755 })
    return spawnSync("bash", [".smithers/starters.sh"], {
      encoding: "utf8", env: { ...process.env, PATH: bin + ":" + process.env.PATH, RUNNER_TEMP: temp, FAIL: fail }
    })
  }
  const passed = rehearse("passed", "")
  assert.equal(passed.status, 0, passed.stderr)
  assert.equal(passed.stdout.match(/^\[starters\] \w+: exit 0/gm)?.length, 4)
  for (const [name, command] of [["full", "tevm-example run verify"], ["app", "standalone run verify"],
    ["minimal", "single run demo"], ["ballot", "civic test/ballot.ts"]]) {
    const failed = rehearse(name, command)
    assert.equal(failed.status, 1)
    assert.match(failed.stderr, new RegExp(`Starter rehearsal failed: ${name}\\n$`))
    assert.match(failed.stdout, new RegExp(`\\[starters\\] ${name}: exit 7`))
    assert.equal(failed.stdout.match(/^\[starters\] \w+: exit 0/gm)?.length, 3)
  }
})
