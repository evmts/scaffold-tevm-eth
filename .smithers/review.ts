import * as NodeCrypto from "@effect/platform-node/NodeCrypto"
import { FlowEngine } from "@smthrs/engine"
import { Interpreter } from "@smthrs/flow"
import { Effect, Layer } from "effect"
import Review, { layer } from "./flows/review/flow.ts"

const runtime = Interpreter.layerWithImplementations(Review, layer).pipe(
  Layer.provideMerge(FlowEngine.layerMemory),
  Layer.provideMerge(NodeCrypto.layer)
)

export function review(destination: string) {
  return Review.execute({ destination }, { executionId: "review-" + crypto.randomUUID() }).pipe(
    Effect.provide(runtime)
  )
}

if (import.meta.main) {
  const [destination, ...rest] = process.argv.slice(2)
  if (!destination || rest.length || destination.startsWith("-")) {
    console.error("Usage: bun run factory:review ../my-project")
    process.exitCode = 2
  } else {
    await Effect.runPromise(review(destination).pipe(
      Effect.match({
        onFailure: error => { console.error(String(error)); process.exitCode = 1 },
        onSuccess: report => console.log(JSON.stringify(report, null, 2))
      })
    ))
  }
}
