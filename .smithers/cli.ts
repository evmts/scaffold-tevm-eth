import { existsSync, readFileSync } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { validRepo } from "../ci/github.mjs"
import { bunCheck } from "../src/doctor.ts"
import type { Profile } from "./project.ts"

const root = resolve(import.meta.dirname, "..")
const profiles = [
  "  full      Playground, Debug, Explorer and the Smithers factory (default)",
  "  app       Playground, Debug and Explorer with Smithers CI and no generator",
  "  minimal   Counter, Debug, Explorer and dedicated tests",
  "  --addon ballot   Include the town vote app and contract (selects minimal)",
  "  --github [owner/name]   Publish privately with Smithers CI. Defaults to your GitHub account and project name.",
  "",
  "Choose a new directory. Use --dry-run to see paths and a digest without installing or writing files."
].join("\n")
const usage = {
  bootstrap: "bun run bootstrap ../my-project [--profile full|app|minimal] [--addon ballot] [--github [owner/name]] [--dry-run]\n\n" + profiles +
    "\nBootstrap installs the locked factory tools and verifies the new app. It needs Bun 1.4.1 or a later 1.x release.",
  create: "bun run create ../my-project [--profile full|app|minimal] [--addon ballot] [--github [owner/name]] [--dry-run]\n\n" + profiles +
    "\nRun bun run tools:install first. Generation itself works offline.",
  "factory:contract": "bun run factory:contract Counter [--dry-run]\n\nAdd a Solidity counter and a native Effect test to a full checkout.",
  "factory:review": "bun run factory:review ../my-project\n\nCompare the generated app with its baseline and this starter. Leaves files unchanged."
}
type Command = keyof typeof usage
const print = (data: unknown) => console.log(JSON.stringify(data, null, 2))

function parse(command: Command, args: string[]) {
  const { values, positionals } = parseArgs({
    args: args.map((arg, i) => arg === "--github" && (!args[i + 1] || args[i + 1].startsWith("-"))
      ? "--github=@me" : arg),
    strict: true, allowPositionals: true, options: {
      github: { type: "string", multiple: true },
      addon: { type: "string", multiple: true },
      profile: { type: "string", multiple: true },
      "dry-run": { type: "boolean" }
    }
  })
  const github = values.github?.[0]
  const addon = values.addon?.[0]
  const profile = values.profile?.[0] ?? (addon ? "minimal" : "full")
  if (positionals.length !== 1 || !positionals[0] || positionals[0].startsWith("-") ||
    values.github && (values.github.length !== 1 || command.startsWith("factory:") ||
      (github !== "@me" && !validRepo(github))) ||
    values.addon && (addon !== "ballot" || values.addon.length !== 1 || profile !== "minimal" || command.startsWith("factory:")) ||
    values.profile && (command.startsWith("factory:") || values.profile.length !== 1) ||
    (profile !== "full" && profile !== "app" && profile !== "minimal") ||
    (command === "factory:review" && values["dry-run"])) throw Error("Invalid arguments")
  return { github, addon: addon ? "ballot" as const : "none" as const, target: positionals[0], profile: profile as Profile, preview: !!values["dry-run"] }
}

async function step(cwd: string, args: string[]) {
  // The registry starter gives one progress line per step. Keep interactive
  // approval and all failures visible. Checkout commands retain verbose logs.
  const compact = process.env.SCAFFOLD_TEVM_CREATE === "1" && args[1] !== "ci:connect"
  const label = args[0] === "install" ? "Installing locked dependencies" :
    ({ "tools:install": "Preparing Smithers", create: "Creating project", doctor: "Checking runtime", verify: "Building and testing" } as Record<string, string>)[args[1]]
  console.error("→ " + (compact && label ? label : "bun " + args.join(" ")))
  const child = Bun.spawn([process.execPath, ...args], {
    cwd, stdin: "inherit", stdout: compact ? "pipe" : "inherit", stderr: compact ? "pipe" : "inherit"
  })
  const [code, output, errors] = await Promise.all([
    child.exited, compact ? new Response(child.stdout).text() : "", compact ? new Response(child.stderr).text() : ""
  ])
  if (code !== 0) {
    if (compact) console.error(output + errors)
    if (args[1] === "ci:connect") throw Error("Your project is safe in " + cwd + ". Finish GitHub setup from there.")
    throw Error("Failed in " + cwd + ". Retry bun " + args.join(" "))
  }
}

// Keep help, dry runs and argument validation available in a fresh clone.
// Load Effect and the actual Smithers interpreter only after tools exist.
async function run(command: Command, args: string[]) {
  if (args.length === 1 && ["-h", "--help"].includes(args[0])) return console.log(usage[command])
  let options
  try { options = parse(command, args) } catch {
    console.error(usage[command])
    process.exitCode = 2
    return
  }
  const { target, profile, preview, addon } = options
  let { github } = options
  const publish = (cwd: string) => step(cwd, ["run", "ci:connect", ...(github && github !== "@me" ? [github] : []), "--publish"])
  if (command === "bootstrap" || command === "create") {
    const { prepare, previewProject } = await import("./project.ts")
    if (preview) return print({ ...previewProject(target, profile, addon), github, publish: !!github })
    const directory = prepare(target, profile, addon)
    if (github) {
      const { preflight } = await import("../ci/connect.mjs")
      github = preflight(dirname(directory), github === "@me" ? undefined : github, basename(directory))
      console.error("Publishing to https://github.com/" + github + " once the project is ready.")
    }
    if (command === "bootstrap") {
      const bun = bunCheck(Bun.version, JSON.parse(readFileSync(join(root, "package.json"), "utf8")).packageManager)
      if (bun.status === "fail") throw Error(bun.message)
      await step(root, ["run", "tools:install"])
      // A fresh process resolves the just-installed Smithers dependencies
      // even if this checkout previously had only the application packages.
      await step(root, ["run", "create", directory, "--profile", profile, ...(addon === "none" ? [] : ["--addon", addon])])
      try {
        await step(directory, ["install", "--frozen-lockfile"])
        await step(directory, ["run", "doctor"])
        await step(directory, ["run", "verify"])
      } catch (cause) {
        console.error("Kept the generated project in " + directory + ". Resume there and finish with bun run verify" +
          (github ? ", then bun run ci:connect " + github + " --publish." : "."))
        throw cause
      }
      if (github) await publish(directory)
      console.log("\nVerified " + profile + " project in " + directory + "." +
        (process.env.SCAFFOLD_TEVM_CREATE === "1" ? "" : "\nRun bun run dev there to open the studio."))
      return
    }
  }
  if (!existsSync(join(import.meta.dirname, "node_modules/@smthrs/flow/package.json"))) {
    throw Error("Install the Smithers tools with bun run tools:install or start a project with bun run bootstrap.")
  }

  const { Effect } = await import("effect")
  if (command === "factory:review") {
    const { review } = await import("./review.ts")
    return print(await Effect.runPromise(review(target)))
  }
  if (command === "factory:contract") {
    const { addContract } = await import("./contract.ts")
    return print(await Effect.runPromise(addContract(target, preview)))
  }
  const { createProject } = await import("./create.ts")
  const receipt = await Effect.runPromise(createProject(target, profile, addon))
  print(receipt)
  if (github) await publish(receipt.directory)
  else console.error("To publish privately with Smithers CI, run bun run ci:connect --publish in the new project.")
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2)
  if (!Object.hasOwn(usage, command)) {
    console.error(usage.bootstrap)
    process.exitCode = 2
  } else {
    await run(command as Command, args).catch(error => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    })
  }
}
