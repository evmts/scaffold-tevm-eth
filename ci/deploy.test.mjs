import assert from "node:assert/strict"
import { test } from "node:test"
import { deploy } from "./deploy.mjs"

const account = "a".repeat(32)
function setup({ bindings = ["APP_KEY", "CFBOX", "CFBOX_TOKEN", "RUNS", "WEBHOOK_SECRET"], dirty = "", landed = true, health = 401 } = {}) {
  const uploads = [], lines = []
  let version = "old"
  return { uploads, lines, options: {
    token: "fixture", account, log: line => lines.push(line), wait: () => {},
    run: (...args) => ({ ok: args[0] !== "merge-base" || landed, text: args[0] === "status" ? dirty : "abc Reviewed" }),
    request: async (url, init) => {
      if (url.endsWith("workers.dev/github")) {
        assert.equal(init.headers, undefined)
        return new Response(null, { status: health })
      }
      assert.equal(init.headers.authorization, "Bearer fixture")
      if (init.method === "PUT") { uploads.push(init.body); version = "new" }
      const result = url.endsWith("/settings") ? { bindings: bindings.map(name => ({ name })) }
        : { deployments: [{ versions: [{ version_id: version }] }] }
      return Response.json({ success: true, result })
    }
  } }
}

test("preview by default, then upload both modules without a migration and keep the secrets", async () => {
  const s = setup()
  await deploy(s.options)
  assert.equal(s.uploads.length, 0)
  assert.match(s.lines.at(-1), /Nothing changed/)
  await deploy({ ...s.options, apply: true })
  const [form] = s.uploads
  assert.deepEqual([...form.keys()], ["metadata", "controller.mjs", "github.mjs"])
  const metadata = JSON.parse(await form.get("metadata").text())
  assert.deepEqual(metadata.keep_bindings, ["secret_text"])
  assert.equal(metadata.migrations, undefined)
  assert.equal(form.get("controller.mjs").type, "application/javascript+module")
  assert.match(s.lines.join("\n"), /Deployed version new\nRoll back with .* old /)
  assert.doesNotMatch(s.lines.join("\n"), /fixture/)
})

test("refuse unreviewed code, missing credentials and a Worker without its secrets", async () => {
  for (const [state, message] of [[{ dirty: " M controller.mjs" }, /local changes/], [{ landed: false }, /origin\/main/], [{ bindings: ["RUNS"] }, /missing APP_KEY/]]) {
    const s = setup(state)
    await assert.rejects(deploy({ ...s.options, apply: true }), message)
    assert.equal(s.uploads.length, 0)
  }
  await assert.rejects(deploy({ ...setup().options, token: undefined }), /CLOUDFLARE_API_TOKEN/)
  await assert.rejects(deploy({ ...setup({ health: 500 }).options, apply: true }), /HTTP 500.*Roll back/)
})
