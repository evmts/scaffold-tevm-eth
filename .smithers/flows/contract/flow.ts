import { Action, Flow } from "@smthrs/flow"
import { Node } from "@smthrs/plan"
import { Effect, Schema } from "effect"
import { example } from "../../example.ts"

const payload = { name: Schema.String, preview: Schema.Boolean }
const success = Schema.Struct({
  name: Schema.String, preview: Schema.Boolean, create: Schema.Array(Schema.String),
  update: Schema.String, next: Schema.Array(Schema.String)
})
const add = Action.make("starter/contract", { payload, success, error: Schema.String })

export default Flow.make("contract", {
  description: "Add a local Solidity counter with a native Effect test and register the files with Smithers.",
  capabilities: ["fs:read:**", "fs:write:contracts/**", "fs:write:test/**", "fs:write:.smithers/additions.json*"],
  effects: {
    reads: ["**"], writes: ["contracts/**", "test/**", ".smithers/additions.json*"],
    mode: "expected", onConflict: "serialize", tier: "irreversible"
  },
  payload: { name: Schema.String, preview: Schema.Boolean },
  success,
  error: Schema.String,
  body: Node.capture(
    { add: add.name, implementationVersion: "contract/v2" },
    payload => add.call(payload)
  )
})

export const layer = (root: string) => add.toLayer(({ name, preview }) => Effect.try({
  try: () => example(root, name, preview),
  catch: error => error instanceof Error ? error.message : String(error)
}))
