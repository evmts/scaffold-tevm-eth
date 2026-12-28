import { TevmEngineLayer, TevmLocalCommon, withChainId, withFork } from "@tevm/effect"
import { ZevmBackendNode } from "@tevm/effect/platform/node"
import { VoltaireAbiCodecLive } from "@tevm/effect/voltaire"
import { Layer } from "effect"
import type { Fork } from "./fork.ts"

// Each runtime owns a single scoped, in-memory ZEVM node. A fork reads
// missing accounts and storage from its upstream and never writes back.
// It also takes the upstream's chain ID, which permits and contracts check.
export const chain = (fork?: Pick<Fork, "url" | "block" | "chainId">, chainId = fork?.chainId ?? 900) => {
  const local = withChainId(chainId).pipe(Layer.provide(TevmLocalCommon))
  const common = fork
    ? withFork({ url: fork.url, blockNumber: fork.block }).pipe(Layer.provide(local))
    : local
  return Layer.merge(
    TevmEngineLayer.pipe(Layer.provide(Layer.merge(common, ZevmBackendNode()))),
    VoltaireAbiCodecLive
  )
}

// Tests always use this one, whatever the environment says.
export const LocalChain = chain()
