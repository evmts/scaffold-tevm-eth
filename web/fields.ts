import type { Parameter } from "../src/parameters.ts"
import { esc } from "./views.ts"

// Untrusted ABIs can describe enormous fixed arrays. Only expand a bounded
// sample. Never insert an example address or value into the actual form.
export function shape(param: Parameter) {
  if (param.type !== "tuple" && !param.type.includes("[")) return ""
  let left = 48
  function sample(p: Parameter): unknown {
    if (--left < 0) throw Error()
    const type = p.type
    const array = /^(.+)\[(\d*)\]$/.exec(type)
    if (array) {
      const count = Number(array[2] || 1)
      if (count > left) throw Error()
      return Array.from({ length: count }, () => sample({ ...p, type: array[1] }))
    }
    if (type === "tuple") return p.components?.map(sample)
    if (type === "address") return "0x" + "11".repeat(20)
    if (type === "bool") return true
    if (type.startsWith("bytes")) return "0x" + "01".repeat(Number(type.slice(5) || 1))
    if (type === "string") return "hello"
    return "1"
  }
  let example = ""
  try { example = JSON.stringify(sample(param)) }
  catch { /* The shape is too large for a useful example. */ }
  const fields = param.components?.map(p => p.name || p.type).join(", ")
  return `<details class="json-help"><summary>JSON format</summary>
    ${fields ? "<b>Field order</b> " + esc(fields) + "<br>" : ""}
    Use arrays for tuples. Quote large integers to keep every digit.
    ${example ? "<code>" + esc(example) + "</code>" : ""}</details>`
}

const controls = (root: Element) => root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[name="arg"]')
export function clearInvalid(root: Element) {
  for (const field of controls(root)) {
    field.removeAttribute("aria-invalid")
    field.removeAttribute("aria-describedby")
  }
}

export function showInvalid(root: Element, error: unknown, description: string) {
  const index = (error as { argument?: number })?.argument
  if (index === undefined || !root.isConnected) return
  const field = controls(root)[index]
  if (!field) return
  clearInvalid(root)
  field.setAttribute("aria-invalid", "true")
  field.setAttribute("aria-describedby", description)
  field.focus()
}
