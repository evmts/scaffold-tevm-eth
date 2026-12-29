// Run in a clean Cloudflare Sandbox. Only the factory's reviewed template
// and three package files may be shipped. npm strips literal .gitignore files.
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmodSync, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { template } from "../.smithers/project.ts"

const root = realpathSync(join(import.meta.dirname, ".."))
const out = resolve(process.argv[2] ?? "dist")
const cwd = mkdtempSync(join(tmpdir(), "tevm-pack-"))
const expected = new Set<string>()
function include(source: string, target: string) {
  const path = join(root, source)
  if (!path.startsWith(root + "/") || realpathSync(path) !== path || !lstatSync(path).isFile() || expected.has(target)) {
    throw Error("Invalid package input " + source)
  }
  const destination = join(cwd, target)
  mkdirSync(dirname(destination), { recursive: true })
  copyFileSync(path, destination)
  expected.add(target)
}
try {
  for (const file of ["README.md", "package.json", "cli.mjs"]) include("creator/" + file, file)
  chmodSync(join(cwd, "cli.mjs"), 0o755)
  for (const file of template) {
    if (file === "AGENTS.md") continue // rendered from .smithers/guide.ts
    include(file, "starter/" + (file === ".gitignore" ? "gitignore" : file))
  }
  mkdirSync(out, { recursive: true })
  const [archive] = JSON.parse(execFileSync("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", out], { cwd, encoding: "utf8" }))
  for (const { path } of archive.files) if (!expected.delete(path)) throw Error("Unexpected package entry " + path)
  if (expected.size) throw Error("Missing package entries " + [...expected].join(", "))
  const sha256 = createHash("sha256").update(readFileSync(join(out, archive.filename))).digest("hex")
  console.log(JSON.stringify({ filename: archive.filename, sha256, integrity: archive.integrity, entries: archive.files.length, bytes: archive.size }))
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
