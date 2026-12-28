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
