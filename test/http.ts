import { expect } from "bun:test"

export async function exercise(url: URL, request: (req: Request) => Promise<Response>, refresh: () => void) {
  const send = (path: string, data: unknown, headers: Record<string, string> = {}) =>
    request(new Request(new URL(path, url), {
      method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(data)
    }))
  const rpc = (method: string) => send("/rpc", { jsonrpc: "2.0", id: 1, method, params: [] })
  expect(await (await rpc("eth_chainId")).json()).toMatchObject({ result: "0x384" })
  expect(await (await rpc("zevm_mine")).json()).toMatchObject({ error: { code: -32601 } })
  expect((await send("/api", { _tag: "Mine" }, { origin: "https://example.com" })).status).toBe(403)
  expect((await send("/api", {}, { "content-type": "text/plain" })).status).toBe(415)
  expect((await send("/api", { _tag: "Advance", seconds: "oops" })).status).toBe(400)
  const state = async () => await (await request(new Request(new URL("/api/state", url)))).json() as {
    blocks: { height: number }[], session: string, revision: number
  }
  const { session, blocks } = await state()
  const expected = blocks[0].height + 1
  const mine = { _tag: "Mine" }
  const browser = { origin: url.origin, "if-match": '"' + session + '"' }
  expect((await send("/api", mine, { origin: url.origin })).status).toBe(428)
  expect((await send("/api", mine, browser)).status).toBe(200)
  expect((await state()).blocks[0].height).toBe(expected)
  refresh()
  expect((await send("/api", mine, browser)).status).toBe(412)
  const after = await state()
  expect(after.revision).toBe(1)
  expect(after.session).not.toBe(session)
  expect(after.blocks[0].height).toBe(expected)
  expect((await send("/api", mine)).status).toBe(200)
}
