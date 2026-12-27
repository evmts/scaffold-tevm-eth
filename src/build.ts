import { createHash } from "node:crypto"
import { Effect } from "effect"

export const build = Effect.gen(function* () {
  const result = yield* Effect.tryPromise({
    try: () => Bun.build({ entrypoints: ["web/app.ts"], target: "browser", minify: true }),
    catch: cause => cause instanceof AggregateError
      ? Error(cause.errors.map(error => String(error)).join("\n"))
      : Error(String(cause))
  })
  if (!result.success) return yield* Effect.fail(Error(result.logs.join("\n")))
  const [bundle] = result.outputs
  const files = yield* Effect.promise(() => Promise.all([bundle, Bun.file("web/index.html"), Bun.file("web/style.css")]
    .map(async file => new Uint8Array(await file.arrayBuffer()))))
  const names = ["app.js", "index.html", "style.css"]
  yield* Effect.promise(() => Promise.all(files.map((body, i) => Bun.write("dist/" + names[i], body))))
  const digest = createHash("sha256")
  for (const body of files) digest.update(String(body.length)).update("\0").update(body)
  return digest.digest("hex")
})

if (import.meta.main) await Effect.runPromise(build)
