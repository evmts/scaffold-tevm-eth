import assert from "node:assert/strict"
import { test } from "node:test"
import { deploy } from "./deploy.mjs"
import { readFileSync } from "node:fs"

const account = "a".repeat(32)
const settings = JSON.parse(readFileSync(new URL("./worker.json", import.meta.url), "utf8"))
const required = [...settings.bindings, ...["APP_KEY", "CFBOX_TOKEN", "WEBHOOK_SECRET"].map(name => ({ name, type: "secret_text" }))]
function setup({ bindings = required, dirty = "", landed = true, stale = false, health = 401,
  changed = false, split = false, initiallyLive = false, corrupt = false } = {}) {
  const uploads = [], lines = []
  let version = "old", reads = 0
  return { uploads, lines, options: {
    token: "fixture", account, log: line => lines.push(line), wait: () => {},
    run: (...args) => ({ ok: args[0] === "diff" ? !stale : args[0] !== "merge-base" || landed, text: args[0] === "status" ? dirty : "abc Reviewed" }),
    request: async (url, init) => {
      if (url.endsWith("workers.dev/github")) {
        assert.equal(init.headers, undefined)
        return new Response(null, { status: health })
      }
      assert.equal(init.headers.authorization, "Bearer fixture")
      if (init.method === "PUT") { uploads.push(init.body); version = "new" }
      if (url.endsWith("/content/v2")) {
        const form = new FormData()
        for (const file of ["github.mjs", "controller.mjs"]) {
          const old = file === "controller.mjs" && (corrupt || version === "old" && !initiallyLive)
          const bytes = old ? "old code" : readFileSync(new URL(file, import.meta.url))
          form.set(file, new Blob([bytes], { type: "application/javascript+module" }), file)
        }
        return new Response(form)
      }
      if (url.endsWith("/deployments") && changed && ++reads === 2) version = "changed"
      const result = url.endsWith("/settings") ? { ...settings, bindings }
        : { deployments: [{ versions: [{ version_id: version, percentage: split ? 50 : 100 }] }] }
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
  for (const [state, message] of [[{ dirty: " M controller.mjs" }, /local changes/], [{ landed: false }, /origin\/main/], [{ bindings: settings.bindings }, /missing APP_KEY/], [{ stale: true }, /origin\/main/]]) {
    const s = setup(state)
    await assert.rejects(deploy({ ...s.options, apply: true }), message)
    assert.equal(s.uploads.length, 0)
  }
  await assert.rejects(deploy({ ...setup().options, token: undefined }), /CLOUDFLARE_API_TOKEN/)
  await assert.rejects(deploy({ ...setup({ health: 500 }).options, apply: true }), /HTTP 500.*Roll back/)
})

test("compare live bytes without writing, reject drift, skip a redundant upload", async () => {
  const drift = setup()
  await assert.rejects(deploy({ ...drift.options, checkOnly: true }), /differs from origin\/main in controller.mjs/)
  assert.equal(drift.uploads.length, 0)
  const match = setup({ initiallyLive: true })
  await deploy({ ...match.options, checkOnly: true })
  await deploy({ ...match.options, apply: true })
  assert.match(match.lines.at(-1), /match origin\/main/)
  assert.equal(match.uploads.length, 0)
})

test("prevent racing a deployment or replacing a split release and catch incorrect bytes after upload", async () => {
  for (const [state, message] of [[{ changed: true }, /changed during inspection/], [{ split: true }, /100%/],
    [{ bindings: required.map(b => b.name === "CFBOX" ? { ...b, service: "wrong" } : b) }, /missing CFBOX/]]) {
    const s = setup(state)
    await assert.rejects(deploy({ ...s.options, apply: true }), message)
    assert.equal(s.uploads.length, 0)
  }
  await assert.rejects(deploy({ ...setup({ corrupt: true }).options, apply: true }), /did not converge/)
})
