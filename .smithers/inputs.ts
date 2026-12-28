import additions from "./additions.json" with { type: "json" }

export const isContractName = (name: unknown): name is string =>
  typeof name === "string" && /^[A-Z][A-Za-z0-9]{0,63}$/.test(name)
export function names(list: unknown): string[] {
  if (!Array.isArray(list) || !list.every(isContractName) || list.length !== new Set(list).size) {
    throw Error("Invalid contract registry in .smithers/additions.json")
  }
  return list
}

const extra = names(additions)
export const contractTests = extra.map(name => "test/" + name + ".test.ts")
export const src = [
  "src/bindings.ts",
  "src/build.ts",
  "src/client.ts",
  "src/compatibility.ts",
  "src/compile.ts",
  "src/demo.ts",
  "src/deploy.ts",
  "src/doctor.ts",
  "src/export.ts",
  "src/external.ts",
  "src/fork.ts",
  "src/generated.ts",
  "src/health.ts",
  "src/history.ts",
  "src/inputs.ts",
  "src/launch.ts",
  "src/parameters.ts",
  "src/recording.ts",
  "src/replay.ts",
  "src/report.ts",
  "src/rpc.ts",
  "src/server.ts",
  "src/signature.ts",
  "src/simulation.ts",
  "src/sourcify.ts",
  "src/stack.ts",
  "src/storage.ts",
  "src/studio.ts",
  "src/topics.ts",
  "src/units.ts"
] as const
export const test = [
  "test/abi.ts",
  "test/accessibility.ts",
  "test/api.test.ts",
  "test/chrome.ts",
  "test/client.test.ts",
  "test/compile.test.ts",
  "test/doctor.test.ts",
  "test/fixtures/Samples.sol",
  "test/fixtures/samples.ts.fixture",
  "test/fixtures/web.ts.fixture",
  "test/flows.ts",
  "test/fork.test.ts",
  "test/fork.ts",
  "test/http.ts",
  "test/launch.ts",
  "test/loopback.test.ts",
  "test/replay.test.ts",
  "test/report.test.ts",
  "test/scale.ts",
  "test/site.ts",
  "test/sourcify.test.ts",
  "test/studio.test.ts",
  "test/upstream.ts",
  "test/watch.ts",
  "test/workspace.ts",
  ...contractTests
] as const
export const web = [
  "web/app.ts",
  "web/board.ts",
  "web/changes.ts",
  "web/client.test.ts",
  "web/client.ts",
  "web/codec.ts",
  "web/commands.ts",
  "web/connection.ts",
  "web/debug.ts",
  "web/details.ts",
  "web/editor.ts",
  "web/extension.ts",
  "web/feed.ts",
  "web/fields.ts",
  "web/history.ts",
  "web/icons.ts",
  "web/index.html",
  "web/inspection.ts",
  "web/interface.ts",
  "web/launch.css",
  "web/launch.html",
  "web/launch.ts",
  "web/opcodes.ts",
  "web/package.json",
  "web/plan.test.ts",
  "web/plan.ts",
  "web/provider.ts",
  "web/provider.test.ts",
  "web/recipe.ts",
  "web/replay.ts",
  "web/remote-abi.ts",
  "web/simulation.ts",
  "web/style.css",
  "web/targets.json",
  "web/views.ts",
  "web/wallet.ts"
] as const
export const contracts = [
  "contracts/deploy.json",
  "contracts/external.json",
  "contracts/Guestbook.sol",
  "contracts/PixelBoard.sol",
  ...extra.map(name => "contracts/" + name + ".sol")
] as const
