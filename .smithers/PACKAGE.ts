import { readdirSync } from "node:fs"
import { Smithers as S } from "@smthrs/targets"
import { contractTests, contracts, src, test, web } from "./inputs.ts"

const install = S.Bun.Install()
const files = (paths: readonly string[]) => paths.map(path => S.file("//" + path))
const shared = files(["bun.lock", "web/package.json", "tsconfig.json"])
const server = files([...src, ...contracts])
// bun.lock owns both workspaces. Keep the web workspace links visible to
// confined Bun alongside its dependencies in the root installed tree.
const client = [
  ...files(web),
  ...["effect", "voltaire-effect", "@tevm/voltaire", "@effect/platform"]
    .map(name => S.link("//web/node_modules/" + name))
]
const tests = files(test)
const data = [...shared, ...server, ...client, ...tests]

const bundle = S.Bun.Build({ script: "build", data, outDirs: ["//dist"] }).provide(install)
const site = S.Bun.Build({ script: "export", data, outDirs: ["//site"] }).provide(install)
// Keep the sandbox offline on both Linux and macOS. The direct job repeats
// the HTTP assertions over a real socket and drives Chrome against the node.
const native = S.Bun.Test({
  files: ["./test/studio.test.ts", "./test/client.test.ts", "./test/report.test.ts", ...contractTests.map(file => "./" + file)], data: [...shared, ...server, ...tests]
}).provide(install)
// Bun.Test only mounts explicit file inputs in the confined workspace.
// Discover saved cases when planning and key each one by its contents.
const recordings = readdirSync(new URL("../scenarios", import.meta.url), { withFileTypes: true })
  .filter(entry => entry.isFile() && !entry.name.startsWith(".") && entry.name.endsWith(".json"))
  .map(entry => "scenarios/" + entry.name).sort()
const scenarios = S.Bun.Test({
  files: ["./test/replay.test.ts"], data: [...shared, ...server, ...tests, ...files(recordings)]
}).provide(install)
const http = S.Bun.Test({
  files: ["./test/api.test.ts"], data: [...shared, ...server, ...tests]
}).provide(install)
const browser = S.Bun.Test({
  files: ["./web/client.test.ts", "./web/provider.test.ts"], data: [...shared, ...client, ...server]
}).provide(install)
const doctor = S.Shell.Test({
  bin: S.PackageManager.bin, args: ["run", "doctor", "--json"],
  data: [...data, S.file("//package.json"), S.nodeModules("//.")]
}).provide(install)

const types = S.Shell.Test({
  bin: S.PackageManager.bin, args: ["run", "check"],
  data: [...data, S.file("//package.json"), S.nodeModules("//.")]
}).provide(install)

const projection = S.FactoryProjection({ summary: "Check the factory and starter guide against FACTORY.ts." })
export const Package = S.Package({ targets: { install, doctor, bundle, site, native, scenarios, http, browser, types, projection } })
