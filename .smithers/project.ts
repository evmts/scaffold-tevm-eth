import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, realpathSync, lstatSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { contracts, contractTests, src, test, web } from "./inputs.ts"
import { addonFiles, ballot, extend, type Addon } from "./addons.ts"
import { guide } from "./guide.ts"
import { counter, counterTest } from "./example.ts"

// Keep one Counter template for both the contract flow and minimal projects.
// The compiled ABI and the browser journeys are checked against it in CI.
const minimal = new Map([
  ["README.md", ".smithers/minimal/README.md"],
  ["web/targets.json", ".smithers/minimal/targets.json"],
  ["contracts/deploy.json", ".smithers/minimal/deploy.json"],
  ["src/generated.ts", ".smithers/minimal/generated.ts.fixture"],
  ["src/demo.ts", ".smithers/minimal/demo.ts.fixture"],
  ["test/flows.ts", ".smithers/minimal/flows.ts.fixture"],
  ["web/client.test.ts", ".smithers/minimal/client.test.ts.fixture"]
])
const exampleFiles = new Map([["contracts/Counter.sol", counter], ["test/Counter.test.ts", counterTest]])

const ciWorkspace = [
  ".smithers/WORKSPACE.ts", ".smithers/PACKAGE.ts", ".smithers/targets.ts", ".smithers/inputs.ts",
  ".smithers/ci.ts", ".smithers/package.json", ".smithers/bun.lock"
]

// Guides shared by every profile, then those that describe the full demo.
const guides = ["docs/fork.md", "docs/replay.md", "docs/deploy.md", "docs/console.md", "docs/local-chain.md"]
const demoGuides = ["docs/clients.md", "docs/contracts.md", "docs/quality.md", "docs/studio.md"]

// This reviewed list is the only source of output files. Never copy an entire checkout.
export const template = [
  ...contracts, ...src, ...test, ...web, ...minimal.values(), ...addonFiles, ".smithers/addons.ts",
  "AGENTS.md", ".smithers/guide.ts", ".smithers/cli.ts", "package.json", "bun.lock", "bunfig.toml", "tsconfig.json", ".gitignore", "README.md", "CHANGELOG.md",
  "scenarios/clock.json", "docs/playground.png", ...guides, ...demoGuides, "docs/factory.md", "ci/verify.sh", "ci/solc.sh", "ci/README.md", "ci/connect.mjs", "ci/status.mjs", "ci/connect.test.mjs", "ci/github.mjs",
  ...ciWorkspace, ".smithers/starters.sh", "ci/run.sh", "bench/frontend.mjs", "bench/frontend.md",
  ".smithers/FACTORY.ts",
  ".smithers/factory.json", ".smithers/home.json",
  ".smithers/tsconfig.json", ".smithers/flows/create/flow.ts", ".smithers/create.ts", ".smithers/project.ts", ".smithers/factory.test.ts",
  ".smithers/flows/review/flow.ts", ".smithers/review.ts",
  ".smithers/contract.ts", ".smithers/additions.json", ".smithers/example.ts", ".smithers/flows/contract/flow.ts"
].sort()

const root = realpathSync(join(import.meta.dirname, ".."))

export type Profile = "full" | "app" | "minimal"
const lock = ".scaffold-tevm.json"
const hash = (content: Buffer) => createHash("sha256").update(content).digest("hex")
const validName = (name: string) => /^[a-z][a-z0-9-]{0,62}$/.test(name)
function inputs(profile: Profile, addon: Addon) {
  if (addon !== "none" && profile !== "minimal") throw Error("Use the minimal profile for the ballot add-on.")
  if (profile === "full") return template
  const app = template.filter(f => f !== "docs/factory.md" && (!f.startsWith(".smithers/") || ciWorkspace.includes(f)))
  if (profile === "app") return app
  const omit = new Set(["docs/playground.png", ...demoGuides, "CHANGELOG.md", "test/client.test.ts", "test/studio.test.ts",
    ...contractTests, ...contracts.filter(file => file.endsWith(".sol"))])
  return extend([...app.filter(file => !omit.has(file)), ...exampleFiles.keys()].sort(), addon)
}

function sourceFor(file: string, profile: Profile, addon: Addon) {
  if (addon === "ballot") {
    const source = ballot.files.get(file) ?? ballot.overlays.get(file)
    if (source) return source
  }
  if (file === "AGENTS.md") return ".smithers/guide.ts"
  if (profile !== "minimal") return file
  if (exampleFiles.has(file)) return ".smithers/example.ts"
  return minimal.get(file) ?? file
}

export function prepare(destination: string, profile: Profile, addon: Addon = "none") {
  const path = resolve(destination)
  const slug = basename(path)
  if (!validName(slug)) throw Error("Use a lowercase project name with letters, digits and dashes.")
  const target = join(realpathSync(dirname(path)), slug)
  if (lstatSync(target, { throwIfNoEntry: false })) throw Error("Destination already exists. Choose a new directory.")
  for (const file of inputs(profile, addon)) checkSource(sourceFor(file, profile, addon))
  if (addon === "ballot") { checkSource(ballot.css); checkSource(ballot.intro) }
  return target
}

function checkSource(file: string) {
  const source = join(root, file)
  if (source !== realpathSync(source) || !lstatSync(source).isFile()) throw Error("Invalid template file " + file)
  return source
}

function render(file: string, name: string, profile: Profile, addon: Addon) {
  if (file === "AGENTS.md") return Buffer.from(guide(profile, addon))
  if (profile === "minimal") {
    const renderExample = exampleFiles.get(file)
    if (renderExample) return Buffer.from(renderExample("Counter"))
  }
  const input = readFileSync(checkSource(sourceFor(file, profile, addon)))
  if (addon === "ballot") {
    if (file === "web/style.css") return Buffer.concat([input, readFileSync(checkSource(ballot.css))])
    if (file === "README.md") {
      const counter = input.toString().replace("# Counter on Scaffold TEVM", "## Counter walkthrough")
        .replace("5173](http://127.0.0.1:5173).", "5173/#code/Counter/read](http://127.0.0.1:5173/#code/Counter/read).")
      return Buffer.from(readFileSync(checkSource(ballot.intro), "utf8") + "\n" + counter)
    }
  }
  if (profile !== "full") {
    if (file === ".smithers/PACKAGE.ts") {
      return Buffer.from('import { Smithers as S } from "@smthrs/targets"\nimport { targets } from "./targets.ts"\n\nexport const Package = S.Package({ targets })\n')
    }
    if (file === ".smithers/inputs.ts") {
      // Materialize the actual profile, including add-on contracts, without copying factory registries.
      const paths = inputs(profile, addon)
      const lists = {
        contractTests: paths.filter(f => /^test\/[A-Z].*\.test\.ts$/.test(f)),
        ...Object.fromEntries(["contracts", "src", "test", "web"].map(dir => [dir, paths.filter(f => f.startsWith(dir + "/"))]))
      }
      return Buffer.from(Object.entries(lists).map(([key, list]) => "export const " + key + ": string[] = " + JSON.stringify(list, null, 2) + "\n").join(""))
    }
    if (file === "package.json") {
      const pkg = JSON.parse(input.toString())
      pkg.name = name
      if (addon === "ballot") pkg.scripts["test:browser"] += " && bun test/ballot.ts"
      for (const script of Object.keys(pkg.scripts)) {
        if (script.startsWith("factory:") || ["create", "bootstrap"].includes(script)) delete pkg.scripts[script]
      }
      return Buffer.from(JSON.stringify(pkg, null, 2) + "\n")
    }
    if (profile === "app" && file === "README.md") {
      const doc = input.toString()
      const start = doc.indexOf("## Start your own app")
      const end = doc.indexOf("## What you can do")
      if (start === -1 || end < start) throw Error("Missing starter sections")
      return Buffer.from(doc.slice(0, start) + "This project was generated with the app profile. Keep .scaffold-tevm.json to compare it with a newer starter.\n\n" + doc.slice(end))
    }
  }
  if (file === "package.json" || file === "bun.lock") {
    const old = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).name
    const key = '"name": ' + JSON.stringify(old)
    if (!input.toString().includes(key)) throw Error("Unexpected workspace name in " + file)
    return Buffer.from(input.toString().replace(key, '"name": ' + JSON.stringify(name)))
  }
  if (file === ".smithers/WORKSPACE.ts") {
    return Buffer.from(input.toString()
      .replace(/S\.Workspace\("[^"]+"/, 'S.Workspace("' + name + '"')
      .replace(/repository: "[^"]+"/, 'repository: "git+https://example.invalid/' + name + '.git"'))
  }
  return input
}

function planProject(destination: string, profile: Profile, addon: Addon) {
  const directory = prepare(destination, profile, addon)
  const name = basename(directory)
  const files = inputs(profile, addon).map(file => ({ file, content: render(file, name, profile, addon) }))
  const manifest = { version: 1, name, profile, addon, files: Object.fromEntries(files.map(f => [f.file, hash(f.content)])) }
  files.push({ file: lock, content: Buffer.from(JSON.stringify(manifest, null, 2) + "\n") })
  const digest = createHash("sha256")
  for (const { file, content } of files) {
    digest.update(file).update("\0").update(String(content.length)).update("\0").update(content)
  }
  return { directory, profile, addon, files, digest: digest.digest("hex") }
}

export function previewProject(destination: string, profile: Profile, addon: Addon = "none") {
  const { files, ...plan } = planProject(destination, profile, addon)
  return { ...plan, files: files.length, create: files.map(f => f.file), preview: true }
}

export function writeProject(destination: string, profile: Profile, addon: Addon = "none") {
  const { directory, files, digest } = planProject(destination, profile, addon)
  const written: string[] = []
  const directories = new Set<string>()
  // Exclusive mkdir is the reservation. Never remove or reuse an existing destination.
  mkdirSync(directory)
  directories.add(directory)
  try {
    for (const { file, content } of files) {
      const path = join(directory, file)
      let parent = directory
      for (const segment of file.split("/").slice(0, -1)) {
        parent = join(parent, segment)
        if (!directories.has(parent)) {
          mkdirSync(parent)
          directories.add(parent)
        }
      }
      writeFileSync(path, content, { flag: "wx" })
      written.push(path)
      if (!readFileSync(path).equals(content)) throw Error("Content mismatch for " + file)
    }
    return { directory, profile, addon, files: files.length, digest }
  } catch (error) {
    for (const path of written.reverse()) unlinkSync(path)
    for (const path of [...directories].reverse()) rmdirSync(path)
    throw error
  }
}

// Read only known starter paths. The manifest is untrusted input and never
// supplies a filesystem path, including when a previous version retired a file.
function existing(directory: string, file: string) {
  let path = directory
  const parts = file.split("/")
  for (const [i, component] of parts.entries()) {
    path = join(path, component)
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (!stat) return
    if (i === parts.length - 1 ? !stat.isFile() : !stat.isDirectory()) throw Error("Unsafe project path " + file)
  }
  return readFileSync(path)
}

export function reviewProject(destination: string) {
  const directory = realpathSync(resolve(destination))
  const raw = existing(directory, lock)
  if (!raw) throw Error("No .scaffold-tevm.json in " + directory)
  const { version, name, profile, addon = "none", files } = JSON.parse(raw.toString())
  if (version !== 1 || typeof name !== "string" || !validName(name) || !["full", "app", "minimal"].includes(profile)
    || (addon !== "none" && addon !== "ballot") || !files || typeof files !== "object" || Array.isArray(files)
    || !Object.values(files).every(v => typeof v === "string" && /^[a-f0-9]{64}$/.test(v))) {
    throw Error("Invalid starter manifest")
  }
  const changes = { local: [] as string[], updates: [] as string[], conflicts: [] as string[],
    added: [] as string[], deleted: [] as string[], retired: [] as string[] }
  let unchanged = 0
  const paths = inputs(profile, addon)
  for (const file of paths) {
    const previous = Object.hasOwn(files, file) ? files[file] : undefined
    const current = existing(directory, file)
    const upstream = hash(render(file, name, profile, addon))
    const local = current && hash(current)
    if (local === upstream) unchanged++
    else if (!previous && !current) changes.added.push(file)
    else if (local === previous) changes.updates.push(file)
    else if (upstream !== previous) changes.conflicts.push(file)
    else if (!current) changes.deleted.push(file)
    else changes.local.push(file)
  }
  changes.retired = Object.keys(files).filter(file => !paths.includes(file)).sort()
  return { directory, name, profile: profile as Profile, addon: addon as Addon, unchanged, ...changes }
}
