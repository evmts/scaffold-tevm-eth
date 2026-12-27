import { Smithers as S } from "@smthrs/targets"
import { contracts, src, test, web } from "./inputs.ts"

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
const native = S.Bun.Test({
  files: ["./test"], data: [...shared, ...server, ...tests], sandbox: { network: "loopback" }
}).provide(install)
const browser = S.Bun.Test({
  files: ["./web/client.test.ts"], data: [...shared, ...client, ...server]
}).provide(install)
const types = S.Shell.Test({
  bin: S.PackageManager.bin, args: ["run", "check"],
  data: [...data, S.file("//package.json"), S.nodeModules("//.")]
}).provide(install)

const projection = S.FactoryProjection({ summary: "Check the factory and starter guide against FACTORY.ts." })
export const Package = S.Package({ targets: { install, bundle, native, browser, types, projection } })
