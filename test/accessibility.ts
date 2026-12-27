import { strict as assert } from "node:assert"
import type { Chrome } from "./chrome.ts"

type Node = { ignored: boolean, name?: { value: string }, role: { value: string } }

// Run inside Chrome after the current route has settled. Only compare solid
// foregrounds on opaque backgrounds. Gradients and canvas artwork need review.
function audit() {
  const root = document.querySelector("dialog[open]") ?? document.body
  const issues = new Set<string>()
  const luminance = (color: string) => {
    const channels = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color)
    if (!channels) return
    return channels.slice(1).reduce((sum, channel, i) => {
      const n = Number(channel) / 255
      const linear = n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4
      return sum + linear * [.2126, .7152, .0722][i]
    }, .05)
  }
  for (const el of root.querySelectorAll<HTMLElement>("*")) {
    if (!(el instanceof HTMLElement) || !el.getClientRects().length || el.matches(".sr-only, :disabled")) continue
    const style = getComputedStyle(el)
    if (style.visibility === "hidden" || style.opacity !== "1" || style.fontSize === "0px") continue
    if (el.matches("button, input, select, a[href]")) {
      const { width, height } = el.getBoundingClientRect()
      if (Math.min(width, height) < 24) issues.add(el.outerHTML.slice(0, 65) + " " + width + "×" + height)
    }
    if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent?.trim())) continue
    let bg: number | undefined
    for (let node: HTMLElement | null = el; node; node = node.parentElement) {
      const layer = getComputedStyle(node)
      if (layer.backgroundImage !== "none") break
      if (layer.backgroundColor === "rgba(0, 0, 0, 0)") continue
      bg = luminance(layer.backgroundColor)
      break
    }
    const fg = luminance(style.color)
    if (fg === undefined || bg === undefined) continue
    const contrast = Math.max(fg, bg) / Math.min(fg, bg)
    const large = parseFloat(style.fontSize) >= (Number(style.fontWeight) >= 700 ? 18.67 : 24)
    if (contrast < (large ? 3 : 4.5)) issues.add(el.tagName + "." + el.className + " contrast " + contrast.toFixed(2))
  }
  return [...issues]
}

export async function accessibility({ send, evaluate }: Pick<Chrome, "send" | "evaluate">, route: string) {
  const { nodes } = await send<{ nodes: Node[] }>("Accessibility.getFullAXTree")
  const controls = nodes.filter(n => !n.ignored && ["button", "link", "textbox", "spinbutton", "combobox"].includes(n.role.value))
  assert.ok(controls.length, "Expected accessible controls on " + route)
  assert.deepEqual(controls.filter(n => !n.name?.value?.trim()), [], "Unnamed controls on " + route)
  const issues = await evaluate<string[]>(`(${audit.toString()})()`)
  assert.deepEqual(issues, [], "Small controls or low contrast on " + route + " " + issues.join(", "))
}
