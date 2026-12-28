import * as NodeCrypto from "@effect/platform-node/NodeCrypto"
import { FlowEngine } from "@smthrs/engine"
import { Interpreter } from "@smthrs/flow"
import { Effect, Layer } from "effect"
import { resolve } from "node:path"
import Contract, { layer } from "./flows/contract/flow.ts"

export function addContract(name: string, preview: boolean, root = resolve(import.meta.dirname, "..")) {
  const runtime = Interpreter.layerWithImplementations(Contract, layer(root)).pipe(
    Layer.provideMerge(FlowEngine.layerMemory),
    Layer.provideMerge(NodeCrypto.layer)
  )
  return Contract.execute({ name, preview }, { executionId: "contract-" + crypto.randomUUID() }).pipe(
    Effect.provide(runtime)
  )
}
