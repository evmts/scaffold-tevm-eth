import { expect, test } from "bun:test"
import { mkdtempSync, readFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { bunCheck } from "../src/doctor.ts"
import { compilerCheck, dependencies } from "../src/health.ts"
import { contractTable, parseBaseline } from "../src/report.ts"

test("compiler is optional for existing artifacts and required for Solidity work", () => {
  const solc = "Version: 0.8.30+commit.73712a01.Linux.g++"
  expect(compilerCheck(true, false, "").status).toBe("info")
  expect(compilerCheck(true, true, "").status).toBe("fail")
  expect(compilerCheck(true, true, solc).status).toBe("pass")
  expect(compilerCheck(true, true, solc.replace("0.8.30", "0.8.31")).status).toBe("fail")
  expect(compilerCheck(false, false, solc).message).toContain("bun run compile")
  expect(compilerCheck(false, false, "").message).toContain("Install")
  const settings = compilerCheck(false, false, "", true)
  expect(settings.status).toBe("info")
  expect(settings.message).not.toContain("Install")
  expect(compilerCheck(false, true, "", true).status).toBe("fail")
})

test("a newer Bun 1.x can start the project, while older and future majors explain the fix", () => {
  const status = (found: string) => bunCheck(found, "bun@1.4.1").status
  expect(status("1.4.1")).toBe("pass")
  expect(status("1.4.4")).toBe("info")
  expect(status("1.5.0")).toBe("info")
  for (const old of ["1.4.0", "1.3.14", "2.0.0"]) expect(status(old)).toBe("fail")
  expect(bunCheck("1.3.14", "bun@1.4.1").message).toContain("bun upgrade")
})

test("a fresh checkout can diagnose missing dependencies before loading Effect", () => {
  const dir = mkdtempSync(join(tmpdir(), "tevm-doctor-"))
  try {
    writeFileSync(join(dir, "doctor.ts"), readFileSync("src/doctor.ts"))
    const run = Bun.spawnSync([process.execPath, "--no-install", "doctor.ts", "--json"], { cwd: dir })
    expect(run.exitCode).toBe(1)
    expect(JSON.parse(run.stdout.toString())).toMatchObject({ ok: false, checks: [{ id: "install" }] })
    const pkg = { name: "app", dependencies: { effect: "4.2.1" } }
    const manifest = join(dir, "package.json")
    writeFileSync(manifest, JSON.stringify(pkg))
    writeFileSync(join(dir, "bun.lock"), JSON.stringify({ workspaces: { "": pkg } }))
    expect(dependencies("", dir).message).toContain("no installation")
    const lib = join(dir, "node_modules/effect")
    mkdirSync(lib, { recursive: true })
    writeFileSync(join(lib, "package.json"), JSON.stringify({ version: "3.22.6" }))
    expect(dependencies("", dir).message).toContain("found 3.22.6")
    writeFileSync(join(lib, "package.json"), JSON.stringify({ version: "4.2.1" }))
    expect(dependencies("", dir).status).toBe("pass")
    writeFileSync(manifest, JSON.stringify({ ...pkg, dependencies: { effect: "^4.2.1" } }))
    expect(dependencies("", dir).message).toContain("Pin effect")
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test("the change report handles new and removed methods and a missing base revision", () => {
  const old = { bytecode: "0xf1", selectors: { "alpha()": "0x00" } }
  const current = { bytecode: "0xabfd", selectors: { "beta(uint256[])": "0x01" } }
  const base = parseBaseline("// Generated\nexport const artifacts = " + JSON.stringify({ A: old, B: old }) + " as const\n")
  const report = contractTable({ A: current, C: current }, base)
  expect(report).toContain("2 (+1)")
  expect(report).toContain("+ beta(uint256[])")
  expect(report).toContain("− alpha()")
  expect(report).toContain("Removed")
  expect(report).toContain("New")
  expect(contractTable({ A: old })).toContain("Previous artifacts unavailable")
  expect(parseBaseline("export const artifacts = {foo: call()} as const")).toBeUndefined()
  expect(contractTable({ "<img>": old })).not.toContain("<img>")
})

test("a generated baseline can start on the first line without accepting embedded expressions", () => {
  const artifacts = { Token: { bytecode: "0x6000", selectors: {} } }
  const source = "export const artifacts = " + JSON.stringify(artifacts) + " as const"
  expect(parseBaseline(source)).toEqual(artifacts)
  expect(parseBaseline("// Generated\r\n" + source)).toEqual(artifacts)
  expect(parseBaseline("// " + source)).toBeUndefined()
  expect(parseBaseline(source + " + extra")).toBeUndefined()
})
