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
