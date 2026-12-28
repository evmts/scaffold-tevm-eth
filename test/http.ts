import { expect } from "bun:test"

export async function exercise(url: URL, request: (req: Request) => Promise<Response>, refresh: () => void) {
  const send = (path: string, data: unknown, headers: Record<string, string> = {}) =>
    request(new Request(new URL(path, url), {
      method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(data)
    }))
  const rpc = (method: string) => send("/rpc", { jsonrpc: "2.0", id: 1, method, params: [] })
  expect(await (await rpc("eth_chainId")).json()).toMatchObject({ result: "0x384" })
  expect(await (await rpc("zevm_mine")).json()).toMatchObject({ error: { code: -32601 } })
  const read = (method: string, id?: number | string | null, ...params: unknown[]) => ({ jsonrpc: "2.0", id, method, params })
  const rpcBody = async (body: unknown) => (await send("/rpc", body)).json()
  const malformed = await request(new Request(new URL("/rpc", url), {
    method: "POST", headers: { "content-type": "application/json" }, body: "{"
  }))
  expect(await malformed.json()).toEqual({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })
  for (const input of [null, [], { method: "eth_chainId" }, Array.from({ length: 65 }, () => read("eth_chainId", 1))]) {
    expect(await rpcBody(input)).toMatchObject({ id: null, error: { code: -32600 } })
  }
  const notify = read("eth_chainId")
  expect((await send("/rpc", notify)).status).toBe(204)
  expect((await send("/rpc", [notify, read("zevm_mine")])).status).toBe(204)
  const invalid = "0xF39Fd6e51aad88F6F4ce6aB8827279cffFb92266"
  const zero = "0x" + "00".repeat(20)
  const batch = await rpcBody([
    read("eth_chainId", 0), notify, read("eth_getBalance", "zero", zero, "latest"),
    read("eth_getBalance", "invalid", invalid, "latest"), read("zevm_mine", "mine"),
    read("net_version", null), null, read("eth_getLogs", 42, { address: [invalid] }),
    read("eth_call", 12, { to: "0x123" }), read("eth_getCode", 13),
    read("eth_getTransactionReceipt", 14, "0x" + "00".repeat(32))
  ])
  expect(batch).toMatchObject([
    { id: 0, result: "0x384" }, { id: "zero", result: "0x0" },
    { id: "invalid", error: { code: -32602, message: "Invalid address checksum" } },
    { id: "mine", error: { code: -32601 } }, { id: null, result: "900" }, { id: null, error: { code: -32600 } },
    { id: 42, error: { code: -32602 } }, { id: 12, error: { code: -32602 } },
    { id: 13, error: { code: -32602 } }, { id: 14, result: null }
  ])
  expect((await send("/api", { _tag: "Mine" }, { origin: "https://example.com" })).status).toBe(403)
  expect((await send("/api", {}, { "content-type": "text/plain" })).status).toBe(415)
  expect((await send("/api", { _tag: "Advance", seconds: "oops" })).status).toBe(400)
  const state = async () => await (await request(new Request(new URL("/api/state", url)))).json() as {
    blocks: { height: number, hash: string }[], session: string, revision: number
    contracts: { name: string, address: string, selectors: Record<string, string> }[]
    accounts: { address: string, checksum: string }[]
  }
  const { session, blocks, contracts, accounts } = await state()
  const cached = async () => await (await request(new Request(new URL("/api/state", url),
    { headers: { "x-scaffold-contracts": session } }))).json() as { contracts?: unknown, session: string, revision: number }
  expect((await cached()).contracts).toBeUndefined()
  expect({ ...await cached(), contracts }).toEqual(await state())
  const board = contracts.find(c => c.name === "PixelBoard")
  const example = board ?? contracts.find(c => c.name === "Counter")
  if (example) {
    expect(await rpcBody(read("eth_call", "initial", {
      from: accounts[0].checksum, to: example.address, data: example.selectors[board ? "width()" : "count()"]
    }, "latest"))).toEqual({ jsonrpc: "2.0", id: "initial", result: "0x" + (board ? 28 : 0).toString(16).padStart(64, "0") })
  }
  const { address, checksum } = accounts[0]
  expect(await (await send("/api", { _tag: "Inspect", query: address })).json())
    .toMatchObject({ result: { address, checksum } })
  const head = blocks[0]
  expect(await rpcBody([
    read("eth_getBlockTransactionCountByHash", 1, head.hash),
    read("eth_getTransactionByBlockHashAndIndex", 2, head.hash, "0x0")
  ])).toMatchObject([{ id: 1, result: "0x1" }, { id: 2, result: { blockHash: head.hash } }])
  for (const query of [head.hash, "#" + head.height, String(head.height)]) {
    expect(await (await send("/api", { _tag: "Inspect", query })).json()).toMatchObject({ result: { hash: head.hash } })
  }
  const [a, b] = await Promise.all([
    rpcBody([read("eth_blockNumber", 0), read("eth_blockNumber", 1)]), rpcBody([read("eth_accounts", "wallet")])
  ]) as [{result: string}[], {result: string[]}[]]
  expect(a.map(row => row.result)).toEqual(Array(2).fill("0x" + head.height.toString(16)))
  expect(b[0].result[0]).toMatch(/^0x[0-9a-f]{40}$/)
  expect((await state()).revision).toBe(0)
  const expected = blocks[0].height + 1
  const mine = { _tag: "Mine" }
  const browser = { origin: url.origin, "if-match": '"' + session + '"' }
  expect((await send("/api", mine, { origin: url.origin })).status).toBe(428)
  expect((await send("/api/changes", { base: "HEAD" })).status).toBe(428)
  expect((await send("/api/changes", { base: "unknown" }, browser)).status).toBe(400)
  const changes = await (await send("/api/changes", { base: "HEAD" }, browser)).json()
  expect(changes).toMatchObject({ version: 1, contracts: expect.any(Array), changes: expect.any(Array) })
  expect(JSON.stringify(changes)).not.toContain('"localPlan"')
  expect((await send("/api/replay", { through: 0 })).status).toBe(428)
  expect((await send("/api", mine, browser)).status).toBe(200)
  expect(await (await send("/api/replay", { through: 0 }, browser)).json()).toMatchObject({
    version: 1, steps: [{ action: { _tag: "Mine" }, expect: { status: "applied" } }]
  })
  expect((await send("/api/replay", { through: 2 }, browser)).status).toBe(400)
  expect(await (await send("/api/replay", { through: 1, steps: [] }, browser)).json()).toEqual({ passed: 1 })
  expect((await state()).blocks[0].height).toBe(expected)
  refresh()
  expect((await send("/api", mine, browser)).status).toBe(412)
  expect((await send("/api/replay", { through: 1 }, browser)).status).toBe(412)
  const after = await state()
  expect(after.revision).toBe(1)
  expect(after.session).not.toBe(session)
  expect(await cached()).toEqual(after)
  expect(after.blocks[0].height).toBe(expected)
  expect((await send("/api", mine)).status).toBe(200)
}
