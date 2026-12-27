import { TevmEngineLayer, TevmLocalCommon } from "@tevm/effect"
import { ZevmBackendNode } from "@tevm/effect/platform/node"
import { VoltaireAbiCodecLive } from "@tevm/effect/voltaire"
import { Layer } from "effect"

// Each runtime owns a single scoped, in-memory ZEVM node.
export const LocalChain = Layer.merge(
  TevmEngineLayer.pipe(Layer.provide(Layer.merge(TevmLocalCommon, ZevmBackendNode()))),
  VoltaireAbiCodecLive,
)
