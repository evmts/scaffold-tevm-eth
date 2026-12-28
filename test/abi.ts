import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, join } from "node:path"
import { Effect } from "effect"
import { workspace } from "./workspace.ts"

const program = Effect.gen(function* () {
  const cwd = yield* workspace
  mkdirSync(join(cwd, "test"))
  copyFileSync("test/fixtures/Samples.sol", join(cwd, "contracts/Samples.sol"))
  const steps = [
    { name: "SampleVault" }, { name: "SampleRouter" }, { name: "SampleShapes" },
    { name: "SampleLink", from: 2, valueWei: "1", args: [{ contract: "SampleVault" }, { account: 1 }, String(2n ** 220n)] }
  ]
  writeFileSync(join(cwd, "contracts/deploy.json"), JSON.stringify({ steps, includeRemaining: false }))
  // Declare a contract by its ABI alone. This chain has no code at the address.
  const erc20 = [
    { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "owner", type: "address" }], outputs: [{ name: "", type: "uint256" }] },
    { type: "function", name: "transfer", inputs: [{ name: "to", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ name: "", type: "bool" }], constant: false }
  ]
  // Type-check every example in the guides against the same project.
  let examples = 0
  let documented = {}
  for (const guide of [...new Bun.Glob("docs/*.md").scanSync()].sort()) {
    const text = readFileSync(guide, "utf8")
    const blocks = [...text.matchAll(/```(\w+)\n([^]*?)```/g)]
    // A deleted guide is fine. An example that this pattern misses is not.
    const fences = text.match(/^\s*```(?:ts|tsx|typescript)\b/gm)?.length ?? 0
    if (fences !== blocks.filter(([, language]) => language === "ts").length) {
      return yield* Effect.fail(Error(`Could not read every TypeScript example in ${guide}. Start each one with \`\`\`ts on its own line.`))
    }
    let number = 0
    // The fork guide lists the contracts its script calls.
    if (guide.endsWith("fork.md")) documented = JSON.parse(blocks.find(([, language]) => language === "json")?.[2] ?? "{}")
    for (const [, language, code] of blocks) if (language === "ts") {
      const file = `${code.includes("document.") ? "web" : "src"}/guide-${basename(guide, ".md")}-${++number}.ts`
      writeFileSync(join(cwd, file), code)
      examples++
    }
  }
  // A project may delete its guides. Say how many examples were checked.
  console.log(`Checking ${examples} TypeScript examples from docs`)
  writeFileSync(join(cwd, "contracts/external.json"), JSON.stringify({
    ...documented, SampleToken: { address: "0x" + "42".repeat(20), abi: erc20 }
  }))
  // The types in this file are only available after compiling Samples.sol.
  copyFileSync("test/fixtures/samples.ts.fixture", join(cwd, "test/samples.test.ts"))
  copyFileSync("test/fixtures/web.ts.fixture", join(cwd, "web/samples.ts"))
  for (const args of [["run", "compile"], ["test", "./test/samples.test.ts"], ["run", "check"]]) {
    const code = yield* Effect.tryPromise(() =>
      Bun.spawn([process.execPath, ...args], { cwd, stdout: "inherit", stderr: "inherit" }).exited)
    if (code !== 0) return yield* Effect.fail(Error("Failed to run bun " + args.join(" ")))
  }
})

await Effect.runPromise(Effect.scoped(program))
