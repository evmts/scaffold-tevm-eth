import { solidityType } from "./signature.ts"

type Input = { name?: string, type: string, indexed?: boolean, components?: readonly Input[] }
type Item = {
  type: string, name?: string, anonymous?: boolean, stateMutability?: string
  inputs?: readonly Input[], outputs?: readonly Input[]
}
type Artifact = {
  bytecode: string, selectors: Readonly<Record<string, string>>, abi?: readonly Item[]
  slots?: Readonly<Record<string, readonly string[]>>, positions?: Readonly<Record<string, string>>
}
export type Contracts = Readonly<Record<string, Artifact>>
type Step = { name: string, from?: number, args?: readonly unknown[], valueWei?: string }
export type Plan = { steps: readonly Step[], includeRemaining: boolean }
type Kind = "function" | "event" | "error" | "constructor" | "receive" | "fallback" | "storage" | "deployment"
export type Change = { contract: string, kind: Kind, key: string, before?: string, after?: string }

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
const strings = (value: unknown) => record(value) && Object.values(value).every(v => typeof v === "string")
const inputs = (list: unknown, depth = 0): boolean =>
  list === undefined || depth < 32 && Array.isArray(list) && list.every(p => record(p) && typeof p.type === "string" &&
    (p.name === undefined || typeof p.name === "string") && (p.indexed === undefined || typeof p.indexed === "boolean") &&
    inputs(p.components, depth + 1))
const kinds = ["function", "event", "error", "constructor", "receive", "fallback"] as const

// Generated modules are data at the comparison boundary. Never import, eval
// or execute a file from the previous revision.
export function parseBaseline(text: string): Contracts | undefined {
  const data = /(?:^|\n)export const artifacts = (\{[\s\S]*\}) as const\s*$/.exec(text)?.[1]
  if (!data) return
  try {
    const parsed = JSON.parse(data)
    if (!record(parsed)) return
    for (const item of Object.values(parsed)) {
      if (!record(item) || typeof item.bytecode !== "string" || !/^0x(?:[0-9a-fA-F]{2}|__\$[a-f0-9]{34}\$__)*$/.test(item.bytecode) || !strings(item.selectors)) return
      if (item.positions !== undefined && !strings(item.positions)) return
      if (item.slots !== undefined && (!record(item.slots) || !Object.values(item.slots).every(slot =>
        Array.isArray(slot) && slot.every(label => typeof label === "string")))) return
      if (item.abi !== undefined && (!Array.isArray(item.abi) || !item.abi.every(entry =>
        record(entry) && kinds.some(k => k === entry.type) && inputs(entry.inputs) && inputs(entry.outputs) &&
        (entry.anonymous === undefined || typeof entry.anonymous === "boolean") &&
        (entry.name === undefined || typeof entry.name === "string") &&
        (entry.stateMutability === undefined || typeof entry.stateMutability === "string")))) return
    }
    return parsed as Contracts
  } catch { return }
}

export function parsePlan(text: string): Plan | undefined {
  const raw = /\nexport const localPlan = (\{[\s\S]*?\}) as const\n(?:export const external = \{[\s\S]*?\} as const\n)?export const artifacts = /.exec(text)?.[1]
  if (!raw) return
  try {
    const plan = JSON.parse(raw)
    if (typeof plan?.includeRemaining === "boolean" && Array.isArray(plan.steps) &&
      plan.steps.every((step: Step) => typeof step?.name === "string" &&
        (step.args === undefined || Array.isArray(step.args)) &&
        (step.from === undefined || Number.isInteger(step.from)) &&
        (step.valueWei === undefined || typeof step.valueWei === "string"))) return plan as Plan
  } catch { return }
}

const field = (p: Input): string => {
  const tuple = p.components && p.type.startsWith("tuple")
    ? "(" + p.components.map(field).join(", ") + ")" + p.type.slice(5) : p.type
  return [tuple, p.indexed && "indexed", p.name].filter(Boolean).join(" ")
}
function members(artifact: Artifact, kind: typeof kinds[number]) {
  const rows = new Map<string, string>()
  for (const item of artifact.abi ?? []) {
    if (item.type !== kind) continue
    const params = item.inputs ?? []
    const key = (item.name ?? kind) + "(" + params.map(solidityType).join(",") + ")"
    const outputs = (item.outputs ?? []).map(field)
    const detail = [
      item.stateMutability, item.anonymous && "anonymous",
      "(" + params.map(field).join(", ") + ")",
      outputs.length && "returns (" + outputs.join(", ") + ")",
      kind === "function" && artifact.selectors[key]
    ].filter(Boolean)
    rows.set(key, detail.join(" "))
  }
  return rows
}

function steps(plan: Plan, contracts: Contracts) {
  const ordered = new Map<string, Step>(plan.steps.map(step => [step.name, step]))
  if (plan.includeRemaining) {
    for (const name of Object.keys(contracts)) if (!ordered.has(name)) ordered.set(name, { name })
  }
  return new Map(Array.from(ordered, ([name, step], order) => [name, { step, order: order + 1 }]))
}

const labels = (a: Artifact) =>
  new Map(Object.entries(a.slots ?? {}).map(([key, names]) => [key, names.join(", ")]))
const sorted = <A>(a: Map<string, A>, b: Map<string, A>) =>
  Array.from(new Set([...a.keys(), ...b.keys()])).sort()

export function compareContracts(current: Contracts, previous?: Contracts, plan?: Plan, basePlan?: Plan) {
  const changes: Change[] = []
  const limits = new Set<string>()
  const contracts = Object.keys({ ...current, ...previous }).sort().map(name => {
    const a = previous && Object.hasOwn(previous, name) ? previous[name] : undefined
    const b = Object.hasOwn(current, name) ? current[name] : undefined
    const old = Object.keys(a?.selectors ?? {}).sort(), methods = Object.keys(b?.selectors ?? {}).sort()
    const bytes = (artifact?: Artifact) => artifact ? (artifact.bytecode.length - 2) / 2 : null
    return {
      name, previousBytes: bytes(a), creationBytes: bytes(b),
      bytecode: !previous ? "Unknown" : !a ? "New" : !b ? "Removed" :
        a.bytecode === b.bytecode ? "Unchanged" : "Changed",
      methods: methods.length,
      added: previous ? methods.filter(key => !Object.hasOwn(a?.selectors ?? {}, key)) : [],
      removed: old.filter(key => !Object.hasOwn(b?.selectors ?? {}, key))
    }
  })
  if (!previous) return { contracts, changes, limits: ["Previous artifacts unavailable."] }
  function compare(contract: string, kind: Kind, a: Map<string, string>, b: Map<string, string>) {
    for (const key of sorted(a, b)) {
      const before = a.get(key), after = b.get(key)
      if (before !== after) changes.push({ contract, kind, key, before, after })
    }
  }
  const empty = { abi: [], bytecode: "0x", selectors: {}, positions: {}, slots: {} }
  for (const { name } of contracts) {
    const a = Object.hasOwn(previous, name) ? previous[name] : empty
    const b = Object.hasOwn(current, name) ? current[name] : empty
    if (a.abi && b.abi) {
      for (const kind of kinds) compare(name, kind, members(a, kind), members(b, kind))
    } else limits.add("Missing ABI. Only method selectors are available for some contracts.")
    if (a.positions && b.positions) {
      compare(name, "storage", new Map(Object.entries(a.positions)), new Map(Object.entries(b.positions)))
    } else if (a.slots && b.slots) {
      limits.add("Storage comparison limited to slot labels. Recompile both revisions for types and byte offsets.")
      compare(name, "storage", labels(a), labels(b))
    } else limits.add("Storage layout unavailable for some contracts.")
  }
  if (basePlan && plan) {
    const a = steps(basePlan, previous), b = steps(plan, current)
    for (const contract of sorted(a, b)) {
      const prior = a.get(contract), next = b.get(contract)
      const row = { contract, kind: "deployment" as const }
      if (prior?.order !== next?.order) changes.push({ ...row, key: "order",
        before: prior?.order.toString(), after: next?.order.toString() })
      if (!prior || !next) continue
      const from = prior.step, to = next.step
      // Constructor arguments and sender choices can contain private data.
      const flags = [
        (from.from ?? 0) !== (to.from ?? 0) && "sender",
        (from.valueWei ?? "0") !== (to.valueWei ?? "0") && "value",
        JSON.stringify(from.args ?? []) !== JSON.stringify(to.args ?? []) && "arguments"
      ].filter(Boolean)
      if (flags.length) changes.push({ ...row, key: flags.join(", "), before: "previous", after: "changed" })
    }
  } else limits.add("Deployment plan unavailable for one or both revisions.")
  return { contracts, changes, limits: [...limits] }
}
