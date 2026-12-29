import { expect, test } from "bun:test"
import { Effect, Tracer } from "effect"
import { application, createApplication, type RequestSummary } from "../src/server.ts"
import { exercise } from "./http.ts"
import { LocalChain } from "../src/stack.ts"
import { ether, account } from "../src/inputs.ts"

test("HTTP commands, read-only JSON-RPC, origin and schema boundaries without a network", () =>
  Effect.runPromise(Effect.gen(function* () {
    const { fetch, refresh } = yield* application
    yield* Effect.promise(() => exercise(new URL("http://127.0.0.1:5173"), fetch, refresh))
  }).pipe(Effect.scoped, Effect.provide(LocalChain))))

test("build diagnostics clear independently and keep a working session", () =>
  Effect.runPromise(Effect.gen(function* () {
    const { fetch, report } = yield* application
    yield* Effect.promise(async () => {
      const version = async () => await (await fetch(new Request("http://127.0.0.1/api/version"))).json() as {
        session: string, issues: { source: string, message: string }[]
      }
      const before = await version()
      report("Solidity", "Parser error")
      report("Browser", "x".repeat(20_000))
      expect((await version()).issues[1].message).toHaveLength(4096)
      report("Browser")
      expect(await version()).toMatchObject({ session: before.session, issues: [{ source: "Solidity", message: "Parser error" }] })
      report("Solidity")
      expect(await version()).toEqual(before)
    })
  }).pipe(Effect.scoped, Effect.provide(LocalChain))))

test("exact decimal units and address checks", () => {
  expect(ether("0.000000000000000001")).toBe(1n)
  for (const bad of ["1.0000000000000000001", "-1", "1e18", ".", "0x01", "1.0.1"]) {
    expect(() => ether(bad)).toThrow()
  }
  expect(() => account("0x123")).toThrow()
  expect(() => account("0xF39Fd6e51aad88F6F4ce6aB8827279cffFb92266")).toThrow()
})

test("request telemetry correlates isolated spans without recording client data", async () => {
  const spans: Tracer.NativeSpan[] = []
  const tracer = Tracer.make({ span(options) {
    const span = new Tracer.NativeSpan(options)
    spans.push(span)
    return span
  } })
  const events: RequestSummary[] = []
  await Effect.runPromise(Effect.gen(function* () {
    const { fetch } = yield* createApplication(undefined, undefined, event => { events.push(event) })
    yield* Effect.promise(async () => {
      const call = (method: string, id?: string) => ({ jsonrpc: "2.0", method, id, params: [] })
      const send = (path: string, body?: string) => fetch(new Request("http://127.0.0.1" + path, {
        method: body ? "POST" : "GET", body,
        headers: { "content-type": "application/json", "x-request-id": "private-input", authorization: "private-token" }
      }))
      const responses = await Promise.all([
        send("/rpc?token=private-query", JSON.stringify([call("eth_chainId", "private-id"), call("private-method", "2")])),
        send("/rpc", "{"), send("/private-path"), send("/rpc", JSON.stringify(call("eth_chainId"))),
        send("/api/version"), send("/api/replay", "{}")
      ])
      expect(responses.map(response => response.status)).toEqual([200, 200, 404, 204, 200, 428])
      const ids = responses.map(response => response.headers.get("x-request-id"))
      expect(new Set(ids).size).toBe(6)
      expect(events).toHaveLength(6)
      const requests = spans.filter(span => span.kind === "server")
      expect(requests).toHaveLength(6)
      const ordered = ids.map((id, i) => {
        if (!id) throw Error("Missing request ID")
        expect(id).toMatch(/^[a-f0-9]{32}$/)
        const event = events.find(event => event.traceId === id)!
        expect(event.requestId).toBe(id)
        const span = requests.find(span => span.traceId === id)!
        expect(event.durationMs).toBeGreaterThanOrEqual(0)
        expect(Number.isFinite(event.durationMs)).toBe(true)
        expect(event.status).toBe(responses[i]!.status)
        expect(span.status._tag).toBe("Ended")
        expect(span.attributes.get("http.route")).toBe(event.route)
        expect(span.attributes.get("http.response.status_code")).toBe(event.status)
        expect(span.attributes.get("scaffold.outcome")).toBe(event.outcome)
        expect(JSON.stringify([event, span.name, [...span.attributes]])).not.toContain("private")
        return event
      })
      expect(ordered[0]).toMatchObject({ route: "/rpc", outcome: "rpc_error", rpcReplies: 2, rpcErrors: 1 })
      expect(ordered[1]).toMatchObject({ outcome: "rpc_error", rpcReplies: 1, rpcErrors: 1 })
      expect(ordered[2]).toMatchObject({ route: "unknown", outcome: "http_error" })
      expect(ordered[3]).toMatchObject({ outcome: "no_reply", rpcReplies: 0, rpcErrors: 0 })
      expect(ordered[4]).toMatchObject({ route: "/api/version", outcome: "ok" })
      expect(ordered[5]).toMatchObject({ route: "/api/replay", outcome: "http_error" })
    })
  }).pipe(Effect.scoped, Effect.provide(LocalChain), Effect.provideService(Tracer.Tracer, tracer)))
})

test("observer failures cannot break requests and observations are opt-in", () =>
  Effect.runPromise(Effect.gen(function* () {
    const plain = yield* application
    let calls = 0
    const observed = yield* createApplication(undefined, undefined, () => {
      if (++calls === 1) throw Error("broken collector")
      return Promise.reject(Error("collector offline"))
    })
    yield* Effect.promise(async () => {
      const req = () => new Request("http://127.0.0.1/api/version")
      expect((await plain.fetch(req())).headers.has("x-request-id")).toBe(false)
      for (let i = 0; i < 2; i++) expect((await observed.fetch(req())).status).toBe(200)
      expect(calls).toBe(2)
    })
  }).pipe(Effect.scoped, Effect.provide(LocalChain))))

test("a disabled tracer still gets unique request IDs without inventing spans", () =>
  Effect.runPromise(Effect.gen(function* () {
    const events: RequestSummary[] = []
    const { fetch } = yield* createApplication(undefined, undefined, event => { events.push(event) })
    yield* Effect.promise(async () => {
      for (let i = 0; i < 2; i++) {
        const response = await fetch(new Request("http://127.0.0.1/", { method: "PUT" }))
        expect(response.headers.get("x-request-id")).toBe(events[i]!.requestId)
        expect(events[i]!.traceId).toBeUndefined()
        expect(events[i]).toMatchObject({ method: "other", route: "asset", status: 404 })
      }
      expect(events[0]!.requestId).not.toBe(events[1]!.requestId)
    })
  }).pipe(Effect.scoped, Effect.provide(LocalChain), Effect.withTracerEnabled(false))))
