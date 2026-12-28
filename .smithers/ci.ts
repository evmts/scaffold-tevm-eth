import { spawnSync } from "node:child_process"
import * as NodeCrypto from "@effect/platform-node/NodeCrypto"
import { FlowEngine } from "@smthrs/engine"
import { Action, Flow, Interpreter } from "@smthrs/flow"
import { Node } from "@smthrs/plan"
import { Effect, Layer, Schema } from "effect"

// Only these plans can be selected by the dispatcher. No webhook text becomes a command.
const jobs = {
  scaffold: [["bash", "ci/verify.sh"]],
  graph: [["bun", "run", "ci"]],
  factory: [
    ["bun", "run", "factory:test"],
    ["bun", "run", "compile"],
    ["git", "diff", "--exit-code", "HEAD", "--", "src/generated.ts"],
    ["bun", "run", "doctor", "--factory", "--compiler"],
    ["bun", "run", "ci"],
    ["bash", ".smithers/starters.sh"]
  ],
  budget: [["bun", "run", "build"], ["node", "--experimental-vm-modules", "bench/frontend.mjs"]]
}
const payload = { job: Schema.Literals(["scaffold", "factory", "graph", "budget"]) }
const step = Action.make("cloudflare/check", {
  payload: { ...payload, index: Schema.Number }, success: Schema.String, error: Schema.String
})
const ci = Flow.make("cloudflare-ci", {
  payload, success: Schema.String, error: Schema.String,
  body: Node.capture({ step: step.name, jobs }, ({ job }) => {
    let plan = step.call({ job, index: 0 })
    for (let index = 1; index < jobs[job].length; index++) {
      plan = Node.andThen(plan, step.call({ job, index }))
    }
    return plan
  })
})

const layer = step.toLayer(({ job, index }) => Effect.try({
  try() {
    const [cmd, ...args] = jobs[job][index]
    console.log(`[smithers/${job}] ${index + 1}/${jobs[job].length} ${cmd} ${args.join(" ")}`)
    const result = spawnSync(cmd, args, { stdio: "inherit" })
    if (result.status !== 0) {
      if (cmd === "bun" && args[1] === "ci") {
        // Verbose diagnostics cannot turn a failed uncached graph green.
        const cli = ".smithers/node_modules/.bin/smithers-build"
        for (const [verb, ...targets] of [["build", "bundle", "site"], ["test", "doctor", "native", "scenarios", "http", "browser", "types"]]) {
          spawnSync(cli, [verb, ...targets.map(t => "//.smithers:" + t), "--no-cache", "--verbose"], { stdio: "inherit" })
        }
      }
      throw Error(`${job} step ${index + 1} failed (${result.error ?? result.signal ?? result.status})`)
    }
    return job
  },
  catch: String
}))
const runtime = Interpreter.layerWithImplementations(ci, layer).pipe(
  Layer.provideMerge(FlowEngine.layerMemory), Layer.provideMerge(NodeCrypto.layer)
)
const job = Schema.decodeUnknownSync(payload.job)(process.argv[2])
await Effect.runPromise(ci.execute({ job }, { executionId: "ci-" + crypto.randomUUID() }).pipe(Effect.provide(runtime)))
