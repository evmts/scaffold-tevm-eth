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
  yield* Effect.promise(() => Promise.all([
    Bun.write("dist/app.js", bundle),
    ...["index.html", "style.css"].map(file => Bun.write("dist/" + file, Bun.file("web/" + file)))
  ]))
})

if (import.meta.main) await Effect.runPromise(build)
