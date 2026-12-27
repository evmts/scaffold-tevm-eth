import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, realpathSync, lstatSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { contracts, src, test, web } from "./inputs.ts"

// This reviewed list is the only source of output files. Never copy an entire checkout.
export const template = [
  ...contracts, ...src, ...test, ...web,
  "package.json", "bun.lock", "bunfig.toml", "tsconfig.json", ".gitignore", "README.md", "CHANGELOG.md",
  "docs/playground.png", "docs/quality.md", ".github/workflows/verify.yml",
  ".smithers/WORKSPACE.ts", ".smithers/PACKAGE.ts", ".smithers/FACTORY.ts", ".smithers/inputs.ts",
  ".smithers/factory.json", ".smithers/home.json", ".smithers/package.json", ".smithers/bun.lock",
  ".smithers/tsconfig.json", ".smithers/flows/create/flow.ts", ".smithers/create.ts", ".smithers/project.ts", ".smithers/factory.test.ts"
].sort()

const root = realpathSync(join(import.meta.dirname, ".."))

export function prepare(destination: string) {
  const path = resolve(destination)
  const slug = basename(path)
  if (!/^[a-z][a-z0-9-]{0,62}$/.test(slug)) throw Error("Use a lowercase project name with letters, digits and dashes.")
  const target = join(realpathSync(dirname(path)), slug)
  if (lstatSync(target, { throwIfNoEntry: false })) throw Error("Destination already exists. Choose a new directory.")
  for (const file of template) {
    const source = join(root, file)
    if (source !== realpathSync(source) || !lstatSync(source).isFile()) throw Error("Invalid template file " + file)
  }
  return target
}

function render(file: string, name: string) {
  const input = readFileSync(join(root, file))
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

export function writeProject(destination: string) {
  const directory = prepare(destination)
  const files = template.map(file => ({ file, content: render(file, basename(directory)) }))
  const written: string[] = []
  const directories = new Set<string>()
  const digest = createHash("sha256")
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
      digest.update(file).update("\0").update(String(content.length)).update("\0").update(content)
    }
    return { directory, files: files.length, digest: digest.digest("hex") }
  } catch (error) {
    for (const path of written.reverse()) unlinkSync(path)
    for (const path of [...directories].reverse()) rmdirSync(path)
    throw error
  }
}
