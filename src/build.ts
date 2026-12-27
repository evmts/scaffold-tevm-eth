import { createHash } from "node:crypto"
import { Effect } from "effect"

export const build = Effect.gen(function* () {
  const result = yield* Effect.tryPromise({
    try: () => Bun.build({ entrypoints: ["web/app.ts"], target: "browser", minify: true,
      splitting: true, naming: { chunk: "chunk-[hash].[ext]" } }),
    catch: cause => cause instanceof AggregateError
      ? Error(cause.errors.map(error => String(error)).join("\n"))
      : Error(String(cause))
  })
  if (!result.success) return yield* Effect.fail(Error(result.logs.join("\n")))
  // Publish content-addressed chunks before the entry point that imports them.
  const digest = createHash("sha256")
  const publish = async (name: string, file: Blob) => {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const gzip = Bun.gzipSync(bytes)
    digest.update(name).update("\0").update(String(bytes.length)).update("\0").update(bytes)
    await Promise.all([Bun.write("dist/" + name, bytes), Bun.write("dist/" + name + ".gz", gzip)])
    if (import.meta.main) console.log(name, bytes.length, "bytes,", gzip.length, "gzip")
  }
  // Keep the digest independent of file read completion order.
  for (const output of result.outputs.toSorted((a, b) => a.path.localeCompare(b.path))) {
    if (output.kind === "chunk") yield* Effect.promise(() => publish(output.path.slice(2), output))
  }
  const entry = result.outputs.find(output => output.kind === "entry-point")
  if (!entry) return yield* Effect.fail(Error("Missing app entry point"))
  yield* Effect.promise(() => publish("app.js", entry))
  for (const file of ["index.html", "style.css"]) {
    yield* Effect.promise(() => publish(file, Bun.file("web/" + file)))
  }
  return digest.digest("hex")
})

if (import.meta.main) await Effect.runPromise(build)
