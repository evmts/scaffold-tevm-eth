import { parseArgs } from "node:util"
import type { Profile } from "./project.ts"
import * as NodeCrypto from "@effect/platform-node/NodeCrypto"
import { FlowEngine } from "@smthrs/engine"
import { Interpreter } from "@smthrs/flow"
import { Effect, Layer } from "effect"
import Create, { layer } from "./flows/create/flow.ts"

const runtime = Interpreter.layerWithImplementations(Create, layer).pipe(
  Layer.provideMerge(FlowEngine.layerMemory),
  Layer.provideMerge(NodeCrypto.layer)
)

export function createProject(destination: string, profile: Profile = "full") {
  return Create.execute({ destination, profile }, { executionId: "create-" + crypto.randomUUID() }).pipe(
    Effect.provide(runtime)
  )
}

if (import.meta.main) {
  const usage = [
    "Usage: bun run create ../my-project [--profile full|app|minimal]",
    "",
    "  full      Playground, Debug, Explorer and the Smithers factory (default)",
    "  app       Playground, Debug and Explorer without factory tools",
    "  minimal   Counter, Debug, Explorer and dedicated tests",
    "",
    "Choose a new directory. No network calls, dependency installs or overwrites."
  ].join("\n")
  const { positionals, values } = parseArgs({ allowPositionals: true, strict: false,
    options: { profile: { type: "string", default: "full" } } })
  const [destination, ...rest] = positionals
  const profile = values.profile
  if ((values.help === true || values.h === true) && !positionals.length && Object.keys(values).length === 2) {
    console.log(usage)
  } else if (!destination || rest.length || destination.startsWith("-") || Object.keys(values).some(k => k !== "profile") ||
    (profile !== "full" && profile !== "app" && profile !== "minimal")) {
    console.error(usage)
    process.exitCode = 2
  } else {
    await Effect.runPromise(createProject(destination, profile).pipe(
      Effect.match({
        onFailure: error => { console.error(String(error)); process.exitCode = 1 },
        onSuccess: receipt => console.log(JSON.stringify(receipt, null, 2))
      })
    ))
  }
}
