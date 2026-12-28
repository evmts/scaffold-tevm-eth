import { Bytecode } from "@tevm/voltaire/Bytecode"
import { Opcode } from "@tevm/voltaire/Opcode"

export const disassemble = (runtime: string) =>
  Opcode.disassemble(Bytecode.fromHex(runtime as `0x${string}`))
