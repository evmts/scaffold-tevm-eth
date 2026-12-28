import type { Abi, Address } from "@tevm/effect"
import { getCode } from "@tevm/effect"
import { Keccak256 } from "@tevm/voltaire/Keccak256"
import { Effect } from "effect"
import { account } from "./inputs.ts"
import type { Method } from "./parameters.ts"
import { signature } from "./signature.ts"

// Contracts that already exist on the network you fork. The compiler copies
// contracts/external.json into the generated module, so clients infer types
// from these ABIs exactly as they do for local Solidity.
export type External = { address: Address, abi: Abi, selectors: Readonly<Record<string, string>> }
export const externalSource = "contracts/external.json"

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value)
const selector = (text: string) =>
  "0x" + Buffer.from(Keccak256.hash(new TextEncoder().encode(text))).subarray(0, 4).toString("hex")

const parameters = (value: unknown = []): boolean => Array.isArray(value) && value.every(entry =>
  record(entry) && typeof entry.type === "string" && (!entry.type.startsWith("tuple") || Array.isArray(entry.components) && parameters(entry.components)))

// Explorers still serve ABIs from old compilers. Fill in the fields that
// newer ones always write, without changing any type or name.
function item(entry: unknown, name: string) {
  const named = record(entry) && (typeof entry.name === "string" || !["function", "event", "error"].includes(String(entry.type)))
  if (!named || typeof entry.type !== "string" || !parameters(entry.inputs) || !parameters(entry.outputs)) {
    throw Error(`Check the ABI of ${name} in ${externalSource}.`)
  }
  const { constant, payable, ...rest } = entry
  if (rest.type === "event") return { anonymous: false, inputs: [], ...rest }
  if (rest.type !== "function") return rest
  const stateMutability = constant === true ? "view" : payable === true ? "payable" : "nonpayable"
  return { stateMutability, inputs: [], outputs: [], ...rest }
}

export function parseExternal(input: unknown, local: readonly string[] = []): Record<string, External> {
  if (!record(input)) throw Error(`Use a JSON object keyed by contract name in ${externalSource}.`)
  return Object.fromEntries(Object.entries(input).map(([name, value]) => {
    if (!/^[A-Za-z_$][\w$]{0,63}$/.test(name)) throw Error(`Use a Solidity contract name instead of "${name}" in ${externalSource}.`)
    if (local.includes(name)) throw Error(`${name} is also a local contract. Rename it in ${externalSource}.`)
    if (!record(value) || typeof value.address !== "string" || !Array.isArray(value.abi)) {
      throw Error(`Give ${name} an address and an ABI array in ${externalSource}.`)
    }
    let address: Address
    try { address = account(value.address) }
    catch (error) { throw Error(`Check the address of ${name} in ${externalSource}. ${(error as Error).message}.`) }
    const abi = value.abi.map(entry => item(entry, name))
    const selectors = Object.fromEntries(abi.filter(entry => entry.type === "function").map(entry => {
      const text = signature(entry as unknown as Method)
      return [text, selector(text)]
    }))
    return [name, { address, abi: abi as unknown as Abi, selectors }]
  }))
}

// An address only means something on the network it came from. Leave a
// contract out when this chain has no code there instead of showing empty reads.
export const findExternal = <T extends Readonly<Record<string, External>>>(entries: T) => Effect.gen(function* () {
  const present: { name: keyof T & string, address: Address }[] = []
  const absent: string[] = []
  for (const name of Object.keys(entries) as (keyof T & string)[]) {
    const { address } = entries[name]
    if ((yield* getCode(address)) === "0x") absent.push(name)
    else present.push({ name, address })
  }
  return { present, absent }
})
