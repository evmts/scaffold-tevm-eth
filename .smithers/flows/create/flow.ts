import { Action, Flow } from "@smthrs/flow"
import { Node } from "@smthrs/plan"
import { Effect, Layer, Schema } from "effect"
import { prepare, writeProject } from "../../project.ts"

const prepareProject = Action.make("starter/prepare", {
  payload: { destination: Schema.String },
  success: Schema.String,
  error: Schema.String
})
const write = Action.make("starter/write", {
  payload: { destination: Schema.String },
  success: Schema.Struct({ directory: Schema.String, files: Schema.Number, digest: Schema.String }),
  error: Schema.String
})

export default Flow.make("create", {
  description: "Create an independent Scaffold TEVM checkout and verify every emitted file.",
  capabilities: ["fs:read:**", "fs:write:**"],
  effects: { reads: ["**"], writes: ["**"], mode: "expected", onConflict: "serialize", tier: "irreversible" },
  payload: { destination: Schema.String },
  success: Schema.Struct({ directory: Schema.String, files: Schema.Number, digest: Schema.String }),
  error: Schema.String,
  body: Node.capture(
    { prepare: prepareProject.name, write: write.name, implementationVersion: "starter/v1" },
    payload => Node.andThen(prepareProject.call(payload), write.call(payload))
  )
})

const checked = <A>(step: () => A) => Effect.try({
  try: step,
  catch: error => error instanceof Error ? error.message : String(error)
})

export const layer = Layer.mergeAll(
  prepareProject.toLayer(({ destination }) => checked(() => prepare(destination))),
  write.toLayer(({ destination }) => checked(() => writeProject(destination)))
)
