import { closeSync, fstatSync, lstatSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { isContractName, names } from "./inputs.ts"

const counter = (name: string) => `// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

contract ${name} {
    uint256 public count;

    event Increased(address indexed sender, uint256 amount, uint256 total);
    error ZeroAmount();

    /// @notice Increase the count and emit the new total. Use a positive amount.
    function increase(uint256 amount) external returns (uint256) {
        if (amount == 0) revert ZeroAmount();
        count += amount;
        emit Increased(msg.sender, amount, count);
        return count;
    }
}
`

const test = (name: string) => `import { expect, test } from "bun:test"
import { Effect } from "effect"
import { LocalChain } from "../src/stack.ts"
import { makeStudio } from "../src/studio.ts"

test("${name} previews without mining and emits the new count", () =>
  Effect.runPromise(Effect.gen(function* () {
    const { run, state } = yield* makeStudio
    const before = yield* state
    const contract = before.contracts.find(c => c.name === "${name}")!
    const index = contract.abi.findIndex(f => f.type === "function" && f.name === "increase")
    const from = before.accounts[1].address
    const call = { _tag: "Call", contract: contract.name, from, index, args: ["5"], value: "0" }
    expect(yield* run({ ...call, mode: "simulate" })).toMatchObject({ result: 5n })
    expect((yield* state).blocks).toEqual(before.blocks)
    yield* run({ ...call, mode: "write" })
    const after = yield* state
    expect(after.logs.${name}.items[0]).toMatchObject({
      eventName: "Increased", args: { sender: from, amount: 5n, total: 5n }
    })
  }).pipe(Effect.provide(LocalChain))))
`

// The registry is the only managed edit. Reserve it exclusively before
// creating files, and publish its new contents only after both writes succeed.
export function example(root: string, name: string, preview: boolean) {
  if (!isContractName(name)) throw Error("Choose a PascalCase contract name with up to 64 letters and digits.")
  for (const path of ["contracts", "test", ".smithers"]) {
    if (!lstatSync(join(root, path)).isDirectory()) throw Error("Unsafe project directory " + path)
  }
  const update = ".smithers/additions.json"
  const registry = join(root, update)
  if (!lstatSync(registry).isFile()) throw Error("Unsafe contract registry")
  const original = readFileSync(registry)
  const entries = names(JSON.parse(original.toString()))
  if (entries.includes(name)) throw Error("Already registered " + name)
  const create = ["contracts/" + name + ".sol", "test/" + name + ".test.ts"]
  for (const path of create) {
    if (lstatSync(join(root, path), { throwIfNoEntry: false })) throw Error("Already exists " + path)
  }
  const receipt = { name, preview, create, update, next: ["bun run compile", "bun run verify"] }
  if (preview) return receipt
  const written: { path: string, ino: number }[] = []
  const reserve = (path: string, content: string) => {
    const fd = openSync(path, "wx")
    try {
      written.push({ path, ino: fstatSync(fd).ino })
      writeFileSync(fd, content)
    } finally { closeSync(fd) }
  }
  try {
    const temporary = registry + ".lock"
    reserve(temporary, JSON.stringify([...entries, name].sort(), null, 2) + "\n")
    reserve(join(root, create[0]), counter(name))
    reserve(join(root, create[1]), test(name))
    if (!readFileSync(registry).equals(original)) throw Error("Contract registry changed, try again.")
    renameSync(temporary, registry)
    return receipt
  } catch (error) {
    for (const { path, ino } of written.reverse()) {
      if (lstatSync(path, { throwIfNoEntry: false })?.ino === ino) unlinkSync(path)
    }
    throw error
  }
}
