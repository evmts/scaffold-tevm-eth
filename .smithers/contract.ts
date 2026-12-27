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

if (import.meta.main) {
  const [name, flag, ...rest] = process.argv.slice(2)
  if (!name || name.startsWith("-") || rest.length || (flag && flag !== "--dry-run")) {
    console.error("Usage: bun run factory:contract Counter [--dry-run]")
    process.exitCode = 2
  } else {
    await Effect.runPromise(addContract(name, flag === "--dry-run").pipe(
      Effect.match({
        onFailure: error => { console.error(String(error)); process.exitCode = 1 },
        onSuccess: receipt => console.log(JSON.stringify(receipt, null, 2))
      })
    ))
  }
}
