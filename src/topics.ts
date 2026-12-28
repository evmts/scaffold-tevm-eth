import type { Deployment } from "./deploy.ts"

// Solidity stores indexed parameters in declaration order after topic zero.
// Skip ambiguous overloads and fields without a human-readable name.
export function indexedFields(contract: Deployment, event: string) {
  const entries = contract.abi.filter(item => item.type === "event" && item.name === event)
  const item = entries[0]
  if (entries.length !== 1 || item?.type !== "event" || item.anonymous) return []
  const inputs = item.inputs as readonly { name: string, type: string, indexed?: boolean }[]
  return inputs.filter(p => p.indexed).flatMap(({ name, type }, i) => {
    if (!name) return []
    const hashed = type === "bytes" || type === "string" || type.startsWith("tuple") || type.includes("[")
    if (type === "function") return []
    return [{ name, type, topic: i + 1, hashed }]
  })
}
