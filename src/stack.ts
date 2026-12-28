import { TevmEngineLayer, TevmLocalCommon, withFork } from "@tevm/effect"
import { ZevmBackendNode } from "@tevm/effect/platform/node"
import { VoltaireAbiCodecLive } from "@tevm/effect/voltaire"
import { Layer } from "effect"
import type { Fork } from "./fork.ts"

// Each runtime owns a single scoped, in-memory ZEVM node. A fork reads
// missing accounts and storage from its upstream and never writes back.
export const chain = (fork?: Pick<Fork, "url" | "block">) => {
  const common = fork
    ? withFork({ url: fork.url, blockNumber: fork.block }).pipe(Layer.provide(TevmLocalCommon))
    : TevmLocalCommon
  return Layer.merge(
    TevmEngineLayer.pipe(Layer.provide(Layer.merge(common, ZevmBackendNode()))),
    VoltaireAbiCodecLive
  )
}

// Tests always use this one, whatever the environment says.
export const LocalChain = chain()
