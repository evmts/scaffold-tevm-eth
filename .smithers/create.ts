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
  const { positionals, values } = parseArgs({ allowPositionals: true, strict: false,
    options: { profile: { type: "string", default: "full" } } })
  const [destination, ...rest] = positionals
  const profile = values.profile
  if (!destination || rest.length || destination.startsWith("-") || Object.keys(values).some(k => k !== "profile") ||
    (profile !== "full" && profile !== "app")) {
    console.error("Usage: bun run create ../my-project [--profile full|app]")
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
