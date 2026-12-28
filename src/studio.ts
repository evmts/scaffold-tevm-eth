import {
  AbiCodec, bindContract, estimateGas, getAccounts, getBalance, getChainId, getCode, getGasPrice, getTransactionReceipt,
  tevmAddBalance, tevmCall, getBlockByNumber, getBlockNumber, tevmSetNextBlockTimestamp, tevmMine, tevmRevert, tevmSnapshot,
  withImpersonation, type Address, type Hex
} from "@tevm/effect"
import { Address as VoltaireAddress } from "@tevm/voltaire/Address"
import { decodeRevertReason, formatRevertReason } from "@tevm/effect/voltaire"
import { Effect, Ref, Schema, Semaphore } from "effect"
import { deployProject, type Deployment, type ProjectContract } from "./deploy.ts"
import type { External } from "./external.ts"
import { prepareFork, type Fork } from "./fork.ts"
import { artifacts, external, localPlan } from "./generated.ts"
import { account, Command, ether, invalid, parameters, validate, type Method } from "./inputs.ts"
import { preview } from "./simulation.ts"
import { inspect, makeHistory } from "./history.ts"
import { readStorage } from "./storage.ts"
import { readRpc } from "./rpc.ts"
import { journal, type Logs } from "./recording.ts"

type Call = Extract<Command, { _tag: "Call" }>

// A Solidity call can bubble up a custom error from another contract.
// Prefer the target's ABI. Never infer the actual sender from revert data.
function revertMessage(data: Hex, target: Deployment, contracts: readonly Deployment[]) {
  return Effect.gen(function* () {
    const local = yield* decodeRevertReason(data, target.abi)
    if (local._tag !== "Raw" || data.length < 10) return formatRevertReason(local)
    const matches = new Map<string, string>()
    for (const other of contracts) {
      if (other === target || !other.abi.some(item => item.type === "error")) continue
      const reason = yield* decodeRevertReason(data, other.abi)
      if (reason._tag === "Custom") matches.set(reason.signature, formatRevertReason(reason))
    }
    // Different signatures can share a selector. Keep the bytes when ambiguous.
    return matches.size === 1 ? Array.from(matches.values())[0] : formatRevertReason(local)
  })
}

function invoke(cmd: Call, contract: Deployment, accounts: readonly Address[], contracts: readonly Deployment[], observe: (logs: Logs) => void) {
  return Effect.gen(function* () {
    const fn = contract.abi[cmd.index]
    if (fn?.type !== "function") return yield* Effect.fail(invalid("Unknown contract method"))
    const method = fn as Method
    const readOnly = ["pure", "view"].includes(method.stateMutability)
    if (readOnly !== (cmd.mode === "read")) return yield* Effect.fail(invalid("Invalid call mode"))
    const [from, value] = yield* validate(() => [account(cmd.from), ether(cmd.value)] as const)
    if (value && method.stateMutability !== "payable") return yield* Effect.fail(invalid("Method is not payable"))
    const args = yield* parameters(method, cmd.args)
    // Narrow the ABI so overloaded names resolve to the exact selected signature.
    const abi = [fn]
    const { address } = contract
    const handle = bindContract({ abi, address })
    if (readOnly) return {
      result: yield* handle.read(method.name, args, { from }), block: Number(yield* getBlockNumber())
    }

    const codec = yield* AbiCodec
    const data = yield* codec.encodeFunctionData(abi, method.name, args)
    const tx = { from, to: address, data, value }
    const simulation = yield* handle.write(method.name, args, { from, value, addToBlockchain: false })
    const gas = yield* estimateGas(tx)
    if (cmd.mode === "simulate") {
      const details = yield* preview(tx, gas, contracts, contract.name + "." + method.name)
      return { result: simulation.decoded, gas, ...details }
    }
    const send = handle.write(method.name, args, { from, value, gas: gas + gas / 5n, addToBlockchain: true })
    const { receipt } = yield* accounts.includes(from) ? send : withImpersonation(from, send)
    if (receipt?.status !== "0x1") return yield* Effect.fail(invalid("Transaction reverted"))
    observe(receipt.logs)
    return { hash: receipt.transactionHash, block: Number(receipt.blockNumber), gas: Number(receipt.gasUsed) }
  }).pipe(Effect.catchTag("TransportError", error => {
    if (typeof error.data !== "string" || !error.data.startsWith("0x")) return Effect.fail(invalid(error.message))
    return revertMessage(error.data as Hex, contract, contracts).pipe(
      Effect.flatMap(message => Effect.fail(invalid(message)))
    )
  }))
}

type Payment = Extract<Command, { _tag: "Quote" | "Transfer" }>

function quote(cmd: Payment) {
  return Effect.gen(function* () {
    const [from, to] = yield* validate(() => [account(cmd.from), account(cmd.to)] as const)
    const max = cmd._tag === "Quote" && cmd.value === "max"
    const balance = yield* getBalance(from)
    const gasPrice = yield* getGasPrice()
    const amount = max ? 1n : yield* validate(() => ether(cmd.value))
    if (!amount) return yield* Effect.fail(invalid("Enter a positive ETH amount"))
    if (balance < amount) return yield* Effect.fail(invalid("Insufficient balance. Add local ETH from the faucet."))
    const hasCode = (yield* getCode(to)) !== "0x"
    if (max && hasCode) return yield* Effect.fail(invalid("Enter a specific amount for a contract recipient"))
    const estimate = yield* estimateGas({ from, to, value: amount })
    const gas = hasCode ? estimate + estimate / 5n : estimate
    const fee = gas * gasPrice
    const value = max ? balance - fee : amount
    if (value <= 0n || value + fee > balance) return yield* Effect.fail(invalid("Leave enough ETH for gas or use the faucet"))
    if (cmd._tag === "Transfer" && cmd.feeCap !== undefined &&
      (!/^\d{1,78}$/.test(cmd.feeCap) || BigInt(cmd.feeCap) < fee)) {
      return yield* Effect.fail(invalid("Gas price changed. Review the transfer again."))
    }
    return { from, to, value, gas, gasPrice, fee }
  })
}

export const createStudio = (fork?: Fork, imports: Readonly<Record<string, External>> = external) => Effect.gen(function* () {
  const chainId = Number(yield* getChainId())
  const accounts = yield* getAccounts()
  const first = Number(yield* getBlockNumber())
  if (fork) yield* prepareFork(fork)
  const project = yield* deployProject(artifacts, localPlan, imports)
  // Names in the generated module are the only ones a typed client can use.
  const contracts = project.contracts as unknown as readonly ProjectContract[]
  // The playground is optional. Other projects can start directly in Debug.
  const example = contracts.find(c => String(c.name) === "PixelBoard" &&
    ["width()", "height()", "board()", "edits()", "paint(uint8,uint8,uint8)", "paintBatch(uint16[],uint8[])"]
      .every(signature => Object.hasOwn(c.selectors, signature)))
  const board = example && bindContract(example)
  const width = board ? Number(yield* board.read<bigint>("width")) : 0
  const height = board ? Number(yield* board.read<bigint>("height")) : 0
  const history = makeHistory(contracts, first)
  // The upstream URL can hold an API key. Never send it to the browser.
  const origin = fork && { host: fork.host, block: fork.block, chainId: fork.chainId }
  const snapshot = yield* Ref.make<Hex | null>(null)
  const revision = yield* Ref.make(0)
  // Serialize the entire logical operation, including simulation, writes and snapshots.
  const lock = yield* Semaphore.make(1)
  const stateFor = (address?: string) => lock.withPermits(1)(Effect.gen(function* () {
    const selected = address ? yield* validate(() => account(address)) : undefined
    const wallets = selected && !accounts.includes(selected) ? [...accounts, selected] : accounts
    const latest = yield* history.state
    const balances = yield* Effect.forEach(wallets, address => Effect.gen(function* () {
      return {
        address, balance: String(yield* getBalance(address)), alias: !accounts.includes(address),
        checksum: VoltaireAddress.toChecksummed(VoltaireAddress.from(address))
      }
    }))
    return {
      chainId, fork: origin, first, absent: project.absent, contracts, accounts: balances, ...latest, snapshot: yield* Ref.get(snapshot),
      revision: yield* Ref.get(revision), width, height,
      pixels: board ? Array.from(yield* board.read<Uint8Array>("board")) : [],
      edits: board ? Number(yield* board.read<bigint>("edits")) : 0
    }
  }))

  const log = journal(contracts, fork)
  const execute = (cmd: Command, observe: (logs: Logs) => void) => Effect.gen(function* () {
    switch (cmd._tag) {
      case "Call": {
        const contract = contracts.find(c => c.name === cmd.contract)
        if (!contract) return yield* Effect.fail(invalid("Unknown contract"))
        return yield* invoke(cmd, contract, accounts, contracts, observe)
      }
      case "Quote": return { result: yield* quote(cmd) }
      case "Transfer": {
        const { from, to, value, gas, gasPrice } = yield* quote(cmd)
        const send = tevmCall({ from, to, value, gas, gasPrice, addToBlockchain: true })
        const { txHash } = yield* accounts.includes(from) ? send : withImpersonation(from, send)
        const receipt = txHash && (yield* getTransactionReceipt(txHash))
        if (!receipt || receipt.status !== "0x1") return yield* Effect.fail(invalid("Transfer failed"))
        observe(receipt.logs)
        return { hash: receipt.transactionHash, block: Number(receipt.blockNumber) }
      }
      case "Fund":
        yield* tevmAddBalance(yield* validate(() => account(cmd.to)), 10n ** 18n)
        return { result: "Added 1 local ETH" }
      case "Mine":
        yield* tevmMine()
        return { result: "Mined one block" }
      case "Advance":
        if (cmd.seconds <= 0 || cmd.seconds > 31_536_000) return yield* Effect.fail(invalid("Use 1 second to 1 year"))
        // ZEVM's relative time offset uses wall time, which can trail the last mined block.
        const latest = yield* getBlockByNumber("latest")
        if (!latest) return yield* Effect.fail(invalid("No latest block"))
        yield* tevmSetNextBlockTimestamp(BigInt(latest.timestamp) + BigInt(cmd.seconds))
        yield* tevmMine()
        return { result: "Advanced " + cmd.seconds + " seconds" }
      case "Snapshot": {
        if (yield* Ref.get(snapshot)) return yield* Effect.fail(invalid("A snapshot already exists"))
        yield* Ref.set(snapshot, yield* tevmSnapshot())
        return { result: "Snapshot saved" }
      }
      case "Revert": {
        const id = yield* Ref.get(snapshot)
        if (!id) return yield* Effect.fail(invalid("No snapshot to restore"))
        if (!(yield* tevmRevert(id))) return yield* Effect.fail(invalid("Snapshot expired"))
        history.trim(Number(yield* getBlockNumber()))
        yield* Ref.set(snapshot, null)
        return { result: "Snapshot restored" }
      }
      case "Storage":
        return { result: yield* readStorage(cmd, history.epoch) }
      case "Feed":
        return { result: yield* history.feed(cmd) }
      case "History":
        return { result: yield* history.read(cmd) }
      case "Inspect":
        return { result: yield* inspect(cmd.query.trim(), contracts, fork) }
    }
  })

  const run = (input: unknown) => lock.withPermits(1)(Effect.gen(function* () {
    const cmd = yield* Schema.decodeUnknownEffect(Command)(input)
    let logs: Logs = []
    const call = execute(cmd, observed => { logs = observed })
    if (cmd._tag === "Quote" || cmd._tag === "Storage" || cmd._tag === "History" || cmd._tag === "Feed" || cmd._tag === "Inspect") return yield* call
    const observed = call.pipe(
      Effect.tap(reply => log.note(cmd, reply, logs)),
      Effect.tapError(error => log.note(cmd, undefined, logs, error.message))
    )
    if (cmd._tag === "Call" && cmd.mode !== "write") return yield* observed
    return yield* observed.pipe(Effect.ensuring(Ref.update(revision, n => n + 1)))
  }))
  const rpc = (body: unknown) => lock.withPermits(1)(readRpc(body))
  const recording = lock.withPermits(1)(Effect.sync(log.snapshot))
  return { state: stateFor(), stateFor, run, recording, revision: Ref.get(revision), accounts, contracts, rpc }
})

export const makeStudio = createStudio()

export type Studio = Effect.Success<typeof makeStudio>
export type State = Effect.Success<Studio["state"]>
export type { Activity } from "./history.ts"
