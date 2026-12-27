import * as NodeCrypto from "@effect/platform-node/NodeCrypto"
import { FlowEngine } from "@smthrs/engine"
import { Interpreter } from "@smthrs/flow"
import { Effect, Layer } from "effect"
import Create, { layer } from "./flows/create/flow.ts"

const runtime = Interpreter.layerWithImplementations(Create, layer).pipe(
  Layer.provideMerge(FlowEngine.layerMemory),
  Layer.provideMerge(NodeCrypto.layer)
)

export function createProject(destination: string) {
  return Create.execute({ destination }, { executionId: "create-" + crypto.randomUUID() }).pipe(
    Effect.provide(runtime)
  )
}

if (import.meta.main) {
  const [destination, ...rest] = process.argv.slice(2)
  if (!destination || rest.length || destination.startsWith("-")) {
    console.error("Usage: bun run create ../my-project")
    process.exitCode = 2
  } else {
    await Effect.runPromise(createProject(destination).pipe(
      Effect.match({
        onFailure: error => { console.error(String(error)); process.exitCode = 1 },
        onSuccess: receipt => console.log(JSON.stringify(receipt, null, 2))
      })
    ))
  }
}
