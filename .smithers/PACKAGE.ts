import { Smithers as S } from "@smthrs/targets"
import { targets } from "./targets.ts"

const projection = S.FactoryProjection({ summary: "Check the factory and starter guide against FACTORY.ts." })
export const Package = S.Package({ targets: { ...targets, projection } })
