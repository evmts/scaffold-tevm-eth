import { Effect } from "effect"
import { compilerPlan, solc } from "./compile.ts"
import { savedTargets } from "./export.ts"
import { artifacts } from "./generated.ts"

export type Submission = {
  contract: string, chainId: string, address: string
  body: { stdJsonInput: { language: string, sources: Record<string, { content: string }>, settings: object }, compilerVersion: string, contractIdentifier: string }
}
const fail = (message: string) => Effect.fail(Error(message))

// Send only the files this contract imports. Recompile them alone and compare
// the result with the artifact, so a mismatch fails here and not in public.
export const prepareSubmission = (target: { contract: string, chainId: string, address: string }) => Effect.gen(function* () {
  const { contract, chainId, address } = target
  const plan = yield* compilerPlan
  if (plan.built === undefined) return yield* fail("The Solidity changed since the last build. Run bun run compile first.")
  const { source, bytecode } = (artifacts as Record<string, { source: string, bytecode: string }>)[contract]
  const { language, sources, settings: { outputSelection: _, ...settings } } = JSON.parse(plan.input)
  const outputSelection = { [source]: { [contract]: ["metadata", "evm.bytecode.object"] } }
  const compiled = (files: object) => solc(JSON.stringify({ language, sources: files, settings: { ...settings, outputSelection } })).pipe(
    Effect.map(output => output.contracts[source][contract]))
  const metadata = JSON.parse((yield* compiled(sources)).metadata) as { compiler: { version: string }, sources: object }
  const used = Object.fromEntries(Object.keys(metadata.sources).sort().map(file => [file, sources[file]]))
  if ("0x" + (yield* compiled(used)).evm.bytecode.object !== bytecode) {
    return yield* fail(`${contract} compiles differently without the project's other files. Move it to its own project to publish it.`)
  }
  return { contract, chainId, address, body: {
    stdJsonInput: { language, sources: used, settings }, compilerVersion: metadata.compiler.version, contractIdentifier: source + ":" + contract
  } } satisfies Submission
})

type Reply = {
  customCode?: string, message?: string, verificationId?: string, isJobCompleted?: boolean
  contract?: { match: string | null }, error?: { customCode: string, message: string }
}
export const publicServer = "https://sourcify.dev/server"

export function endpoint(text = publicServer) {
  const url = URL.parse(text)
  if (!url || url.username || url.password || url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname))) {
    throw Error("Use an HTTPS address for SOURCIFY_URL.")
  }
  return url.href.replace(/\/$/, "")
}

const request = (url: string, body?: unknown) => Effect.tryPromise({
  try: async () => {
    const response = await fetch(url, {
      method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(30_000),
      headers: { "user-agent": "scaffold-tevm", ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    })
    // A proxy can answer with a page. The status then says what happened.
    const reply: Reply | null = await response.json().catch(() => null)
    return { status: response.status, reply: reply ?? {} }
  },
  catch: () => Error(new URL(url).host + " did not answer. Try again later.")
})

const matched = (match: string) => match === "exact_match"
  ? "Exact match. The published source and its metadata reproduce the deployed bytecode."
  : "Match. The published source reproduces the deployed bytecode, with different metadata."

export const submit = (server: string, { chainId, address, body }: Submission, pause = 2000, attempts = 45) => Effect.gen(function* () {
  const { status, reply } = yield* request(`${server}/v2/verify/${chainId}/${address}`, body)
  if (reply.customCode === "already_verified") return "Already verified. Sourcify has source that reproduces this bytecode and kept it."
  if (reply.customCode === "unsupported_chain") return yield* fail(`Sourcify does not support chain ${chainId}.`)
  if (status !== 202 || typeof reply.verificationId !== "string" || !/^[\w-]{1,64}$/.test(reply.verificationId)) {
    return yield* fail(reply.message ?? `Sourcify returned HTTP ${status}.`)
  }
  const job = `${server}/v2/verify/${reply.verificationId}`
  for (let attempt = 0; attempt < attempts; attempt++) {
    yield* Effect.sleep(pause)
    const { status, reply } = yield* request(job)
    if (status === 429 || status >= 500) {
      yield* Effect.sleep(pause * 4)
      continue
    }
    if (reply.isJobCompleted === undefined) return yield* fail(reply.message ?? `Sourcify returned HTTP ${status}. Check ${job}`)
    if (!reply.isJobCompleted) continue
    if (reply.contract?.match) return matched(reply.contract.match)
    return yield* fail(reply.error?.customCode === "no_match"
      ? "The deployed bytecode comes from different source. Check out the commit you deployed and run this again."
      : reply.error?.message ?? "Sourcify could not verify this contract.")
  }
  return yield* fail("Sourcify is still working. Check " + job)
})

const usage = `Usage: bun run sourcify [Contract] [--chain <id>] [--publish]
Publishes the Solidity behind the deployments in web/targets.json. Without --publish it only shows what it would send.`

export const main = (argv: readonly string[]) => Effect.gen(function* () {
  if (argv.includes("--help")) return console.log(usage)
  const rest = [...argv], publish = rest.includes("--publish")
  if (publish) rest.splice(rest.indexOf("--publish"), 1)
  const flag = rest.indexOf("--chain")
  const chain = flag < 0 ? undefined : rest.splice(flag, 2)[1] ?? ""
  if (rest.length > 1 || rest[0]?.startsWith("-") || chain !== undefined && !/^[1-9]\d*$/.test(chain)) return yield* fail(usage)
  const server = yield* Effect.try({ try: () => endpoint(process.env.SOURCIFY_URL || undefined), catch: cause => cause as Error })
  const targets = (yield* Effect.try({ try: savedTargets, catch: cause => cause as Error }))
    .filter(target => (!rest[0] || target.contract === rest[0]) && (!chain || target.chainId === chain))
  if (!targets.length) return yield* fail("No matching deployment in web/targets.json. Run bun run deploy first.")
  let failed = 0
  for (const target of targets) {
    console.log(`${target.contract} on chain ${target.chainId} at ${target.address}`)
    // One rejected contract must not hide the result of the others.
    yield* Effect.gen(function* () {
      const submission = yield* prepareSubmission(target)
      const { stdJsonInput: { sources }, compilerVersion } = submission.body
      console.log(["solc " + compilerVersion, ...Object.keys(sources)].map(line => "  " + line).join("\n"))
      if (publish) console.log("  " + (yield* submit(server, submission)))
    }).pipe(Effect.match({
      onSuccess: () => {},
      onFailure: error => { failed++; console.error("  Failed. " + error.message) }
    }))
  }
  if (!publish) console.log(`\nNothing was sent. Add --publish to send these files to ${new URL(server).host}.
This cannot be undone. Sourcify publishes the source and receives a permanent license to display it.`)
  if (failed) return yield* fail(`${failed} of ${targets.length} ${publish ? "not verified" : "cannot be published"}.`)
})

if (import.meta.main) await Effect.runPromise(main(Bun.argv.slice(2)).pipe(Effect.catch(error => Effect.sync(() => {
  console.error(error.message)
  process.exitCode = 1
}))))
