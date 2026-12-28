import { Action, Flow } from "@smthrs/flow"
import { Node } from "@smthrs/plan"
import { Effect, Schema } from "effect"
import { reviewProject } from "../../project.ts"

const payload = { destination: Schema.String }
const paths = Schema.Array(Schema.String)
const success = Schema.Struct({
  directory: Schema.String, name: Schema.String, profile: Schema.Literals(["full", "app", "minimal"]),
  addon: Schema.Literals(["none", "ballot"]), unchanged: Schema.Number, local: paths, updates: paths, conflicts: paths,
  added: paths, deleted: paths, retired: paths
})
const inspect = Action.make("starter/inspect", { payload, success, error: Schema.String })

export default Flow.make("review", {
  description: "Compare a generated project with its original manifest and the current template without writing files.",
  capabilities: ["fs:read:**"],
  effects: { reads: ["**"], writes: [], mode: "expected", onConflict: "fail", tier: "sealed" },
  payload: { destination: Schema.String },
  success,
  error: Schema.String,
  body: Node.capture(
    { inspect: inspect.name, implementationVersion: "review/v3" },
    payload => inspect.call(payload)
  )
})

export const layer = inspect.toLayer(({ destination }) => Effect.try({
  try: () => reviewProject(destination),
  catch: error => error instanceof Error ? error.message : String(error)
}))
