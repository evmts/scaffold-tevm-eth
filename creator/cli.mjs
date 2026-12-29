#!/usr/bin/env bun
import { cpSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"

const root = fileURLToPath(new URL(".", import.meta.url))
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const usage = `Scaffold TEVM  ${version}

  bun create scaffold-tevm-eth [folder] [options]

  --profile full|app|minimal   Factory and studio (default), studio only, or Counter
  --addon ballot               Start with a working voting app and Counter
  --github [owner/name]        Create a private GitHub repo with Smithers CI
  --dry-run                    Print the file plan without installing or publishing
  --review <folder>            Compare an existing project without changing it
  -y, --yes                    Use my-app without prompting when no folder is given
  -v, --version                Print the installed version

  bun create scaffold-tevm-eth my-app --profile minimal
  bun create scaffold-tevm-eth my-vote --addon ballot --github

Requires Bun 1.4.1 or later in the 1.x series. GitHub setup also needs Git and gh auth login.`

function options(args) {
  const { values, positionals } = parseArgs({
    args: args.map((arg, i) => arg === "--github" && (!args[i + 1] || args[i + 1].startsWith("-")) ? "--github=@me" : arg),
    strict: true, allowPositionals: true,
    options: {
      github: { type: "string", multiple: true }, profile: { type: "string", multiple: true },
      addon: { type: "string", multiple: true }, "dry-run": { type: "boolean" },
      review: { type: "string" }, yes: { type: "boolean", short: "y" }
    }
  })
  if (values.review !== undefined) {
    if (args.length !== 2 || !values.review || positionals.length) throw Error("Use --review <folder> on its own.")
    return { review: resolve(values.review) }
  }
  if (positionals.length > 1 || positionals[0] === "" || positionals[0]?.startsWith("-")) throw Error(usage)
  const flags = []
  for (const key of ["profile", "addon", "github"]) {
    const entries = values[key]
    if (!entries) continue
    if (entries.length !== 1 || !entries[0] || entries[0].startsWith("-")) throw Error("Invalid --" + key + " option.")
    flags.push("--" + key + "=" + entries[0])
  }
  const preview = !!values["dry-run"]
  if (preview) flags.push("--dry-run")
  let folder = positionals[0]
  if (!folder && !values.yes && !preview && process.stdin.isTTY && process.stdout.isTTY && !process.env.CI) {
    console.log("Scaffold TEVM  " + version)
    const answer = prompt("Project folder", "my-app")
    if (answer === null) throw Error("Cancelled.")
    folder = answer.trim()
  }
  folder ||= "my-app"
  if (existsSync(folder)) throw Error("Destination already exists. Choose a new folder or run bun create scaffold-tevm-eth --review " + JSON.stringify(folder) + ".")
  if (!/^[a-z][a-z0-9-]{0,62}$/.test(folder.split(/[\\/]/).filter(Boolean).at(-1) ?? "")) {
    throw Error("Use a lowercase folder name starting with a letter, with letters, digits and dashes.")
  }
  return { directory: resolve(folder), flags, preview, github: !!values.github }
}

async function main(args) {
  if (args.length === 1 && ["-h", "--help"].includes(args[0])) return console.log(usage)
  if (args.length === 1 && ["-v", "--version"].includes(args[0])) return console.log(version)
  if (typeof Bun === "undefined" || !Bun.semver.satisfies(Bun.version, ">=1.4.1 <2")) throw Error("Install Bun 1.4.1 or later in the 1.x series. See https://bun.com.")
  const plan = options(args)
  // Never install dependencies into Bun's shared package cache. Each run
  // gets a separate, short-lived factory, even when two invocations overlap.
  const scratch = mkdtempSync(join(tmpdir(), "scaffold-tevm-"))
  try {
    const cwd = join(scratch, "factory")
    cpSync(join(root, "starter"), cwd, { recursive: true })
    renameSync(join(cwd, "gitignore"), join(cwd, ".gitignore"))
    const run = async (...args) => {
      const child = Bun.spawn([process.execPath, ...args], { cwd, env: { ...process.env, SCAFFOLD_TEVM_CREATE: "1" }, stdin: "inherit", stdout: "inherit", stderr: "inherit" })
      const code = await child.exited
      if (code !== 0) process.exitCode = code || 1
      return code === 0
    }
    if (plan.review) {
      if (await run("run", "tools:install", "--silent")) await run("run", "factory:review", plan.review)
      return
    }
    if (!await run("--no-install", ".smithers/cli.ts", "bootstrap", plan.directory, ...plan.flags) || plan.preview) return
    const shell = "'" + plan.directory.replaceAll("'", "'\\''") + "'"
    console.log("\n  cd " + shell + "\n  bun run dev\n\n  Open http://127.0.0.1:5173")
    console.log(plan.github ? "  Follow GitHub checks with bun run ci:status --wait" :
      "  To enable GitHub checks, run bun run ci:connect --publish")
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
