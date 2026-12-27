import { Action, Flow } from "@smthrs/flow"
import { Node } from "@smthrs/plan"
import { Effect, Layer, Schema } from "effect"
import { prepare, writeProject } from "../../project.ts"

const profile = Schema.Literals(["full", "app", "minimal"])
const payload = { destination: Schema.String, profile }
const success = Schema.Struct({ directory: Schema.String, profile, files: Schema.Number, digest: Schema.String })

const prepareProject = Action.make("starter/prepare", {
  payload,
  success: Schema.String,
  error: Schema.String
})
const write = Action.make("starter/write", {
  payload,
  success,
  error: Schema.String
})

export default Flow.make("create", {
  description: "Create an independent Scaffold TEVM checkout and verify every emitted file.",
  capabilities: ["fs:read:**", "fs:write:**"],
  effects: { reads: ["**"], writes: ["**"], mode: "expected", onConflict: "serialize", tier: "irreversible" },
  // The factory projection statically reads the public input schema.
  payload: { destination: Schema.String, profile: Schema.Literals(["full", "app", "minimal"]) },
  success,
  error: Schema.String,
  body: Node.capture(
    { prepare: prepareProject.name, write: write.name, implementationVersion: "starter/v3" },
    payload => Node.andThen(prepareProject.call(payload), write.call(payload))
  )
})

const checked = <A>(step: () => A) => Effect.try({
  try: step,
  catch: error => error instanceof Error ? error.message : String(error)
})

export const layer = Layer.mergeAll(
  prepareProject.toLayer(({ destination, profile }) => checked(() => prepare(destination, profile))),
  write.toLayer(({ destination, profile }) => checked(() => writeProject(destination, profile)))
)
