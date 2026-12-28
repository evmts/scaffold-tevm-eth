import { afterEach, expect, test } from "bun:test"
import { appendFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Effect } from "effect"
import { artifacts } from "../src/generated.ts"
import { endpoint, submit, type Submission } from "../src/sourcify.ts"
import { projectCopy } from "./workspace.ts"

type Handler = (request: Request, body: any) => Response
const servers: { stop: (now: boolean) => unknown }[] = []
afterEach(() => { for (const server of servers.splice(0)) server.stop(true) })
// A stand-in for the public service. No test sends source code anywhere else.
function sourcify(handler: Handler) {
  const requests: { method: string, path: string, body?: any }[] = []
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    const body = request.method === "POST" ? await request.json() : undefined
    requests.push({ method: request.method, path: new URL(request.url).pathname, body })
    return handler(request, body)
  } })
  servers.push(server)
  return { url: server.url.href.slice(0, -1), requests }
}
const id = "72d12273-0723-448e-a9f6-f7957128efa5"
const accepted = () => Response.json({ verificationId: id }, { status: 202 })
const submission: Submission = {
  contract: "Counter", chainId: "5", address: "0x" + "20".repeat(20),
  body: { stdJsonInput: { language: "Solidity", sources: {}, settings: {} }, compilerVersion: "0.8.30+commit.73712a01", contractIdentifier: "contracts/Counter.sol:Counter" }
}
const send = (url: string, attempts = 5) => Effect.runPromise(submit(url, submission, 1, attempts).pipe(
  Effect.match({ onSuccess: message => ({ ok: true, message }), onFailure: error => ({ ok: false, message: error.message }) })))

test("wait for the job, retry a busy service and report the match", async () => {
  const replies = [
    Response.json({ isJobCompleted: false, contract: { match: null } }),
    new Response("<html>", { status: 502 }),
    Response.json({ customCode: "too_many_requests", message: "Slow down" }, { status: 429 }),
    Response.json({ isJobCompleted: true, contract: { match: "exact_match" } })
  ]
  const { url, requests } = sourcify(request => request.method === "POST" ? accepted() : replies.shift()!)
  expect(await send(url)).toEqual({ ok: true, message: expect.stringContaining("Exact match") })
  expect(requests.map(r => r.method + " " + r.path)).toEqual(
    ["POST /v2/verify/5/" + submission.address, ...Array(4).fill("GET /v2/verify/" + id)])
  expect(requests[0].body).toEqual(submission.body)
})

test("explain a mismatch, an unsupported chain, a repeat and a slow job", async () => {
  const cases: [Handler, boolean, string][] = [
    [r => r.method === "POST" ? accepted() : Response.json({ isJobCompleted: true, contract: { match: null }, error: { customCode: "no_match", message: "x" } }), false, "different source"],
    [() => Response.json({ customCode: "unsupported_chain", message: "x" }, { status: 400 }), false, "does not support chain 5"],
    [() => Response.json({ customCode: "already_verified", message: "x" }, { status: 409 }), true, "Already verified"],
    [r => r.method === "POST" ? accepted() : Response.json({ isJobCompleted: false }), false, "still working. Check http"],
    [r => r.method === "POST" ? accepted() : new Response("<html>", { status: 403 }), false, "HTTP 403"],
    // A job ID becomes part of the next URL.
    [() => Response.json({ verificationId: "../../elsewhere" }, { status: 202 }), false, "HTTP 202"],
    [() => new Response("<html>", { status: 502 }), false, "HTTP 502"],
    [() => Response.json(null), false, "HTTP 200"]
  ]
  for (const [handler, ok, message] of cases) {
    expect(await send(sourcify(handler).url, 2)).toEqual({ ok, message: expect.stringContaining(message) })
  }
  for (const url of ["http://example.org", "https://user:key@example.org", "nope"]) expect(() => endpoint(url)).toThrow("HTTPS")
})

const [contract] = Object.keys(artifacts)
test.skipIf(!Bun.which("solc") || !contract)("show the exact files first and send only those after --publish", () => Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const cwd = yield* projectCopy
  const { url, requests } = sourcify(request => request.method === "POST" ? accepted()
    : Response.json({ isJobCompleted: true, contract: { match: "match" } }))
  const run = async (...args: string[]) => {
    const child = Bun.spawn([process.execPath, "src/sourcify.ts", ...args], { cwd, env: { ...process.env, SOURCIFY_URL: url }, stdout: "pipe", stderr: "pipe" })
    const [output, errors, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return { code, output, errors }
  }
  const { source, bytecode } = (artifacts as Record<string, { source: string, bytecode: string }>)[contract]
  // An unrelated file stays private.
  writeFileSync(join(cwd, "contracts/Private.sol"), "// SPDX-License-Identifier: MIT\npragma solidity 0.8.30;\ncontract PrivateNotes { uint256 public secret; }\n")
  expect(yield* Effect.promise(() => run())).toMatchObject({ code: 1, errors: expect.stringContaining("Run bun run deploy first") })
  writeFileSync(join(cwd, "web/targets.json"), JSON.stringify([{ contract, chainId: "5", address: submission.address }]))
  expect(yield* Effect.promise(() => run())).toMatchObject({ code: 1, errors: expect.stringContaining("Run bun run compile first") })
  expect(Bun.spawnSync([process.execPath, "src/compile.ts"], { cwd }).exitCode).toBe(0)

  const preview = yield* Effect.promise(() => run(contract, "--chain", "5"))
  expect(preview.code).toBe(0)
  expect(preview.output).toContain("Nothing was sent")
  expect(preview.output).toContain(source)
  expect(preview.output).not.toContain("Private")
  expect(requests).toEqual([])

  const sent = yield* Effect.promise(() => run("--publish"))
  expect(sent).toMatchObject({ code: 0, output: expect.stringContaining("reproduces the deployed bytecode") })
  const { stdJsonInput, contractIdentifier, compilerVersion } = requests[0].body
  expect(contractIdentifier).toBe(source + ":" + contract)
  expect(compilerVersion).toStartWith("0.8.30+commit.")
  expect(Object.keys(stdJsonInput.sources)).toEqual([source])
  // Compile what was sent, as the service does.
  const compiled = Bun.spawnSync(["solc", "--standard-json"], { stdin: Buffer.from(JSON.stringify({
    ...stdJsonInput, settings: { ...stdJsonInput.settings, outputSelection: { "*": { "*": ["evm.bytecode.object"] } } } })) })
  expect("0x" + JSON.parse(compiled.stdout.toString()).contracts[source][contract].evm.bytecode.object).toBe(bytecode)

  appendFileSync(join(cwd, source), "\n// changed after the deployment\n")
  expect(yield* Effect.promise(() => run("--publish"))).toMatchObject({ code: 1, errors: expect.stringContaining("Run bun run compile first") })
  expect(yield* Effect.promise(() => run("--chain"))).toMatchObject({ code: 1, errors: expect.stringContaining("Usage") })
  expect(requests).toHaveLength(2)
}))), 60_000)
