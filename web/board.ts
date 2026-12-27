import { Editor } from "./editor.ts"
import { color, colorName, draw, playground } from "./views.ts"
import type { Session } from "./client.ts"

export class Board {
  private editor = new Editor()
  private x = 21
  private y = 5
  private selected = 3
  private sample = false
  private grid = true
  private data!: Session
  private root!: HTMLElement
  private canvas!: HTMLCanvasElement

  get hasDraft() { return this.editor.cells.size > 0 }
  get drawing() { return this.editor.drawing }

  private element<T extends HTMLElement = HTMLElement>(selector: string) {
    return this.root.querySelector<T>(selector)!
  }

  private button(action: string) {
    return this.element<HTMLButtonElement>(`[data-action="${action}"]`)
  }

  view(data: Session, account: string) {
    this.data = data
    return playground(data, account, this.x, this.y, this.selected)
  }

  preview(canvas: HTMLCanvasElement) {
    draw(canvas, this.data, this.x, this.y, this.grid, this.editor.cells)
  }

  private describe() {
    const index = this.y * this.data.width + this.x
    const draft = this.editor.cells.get(index)
    const staged = draft === undefined ? "" : " Draft " + colorName(draft) + "."
    const text = `Column ${this.x}, row ${this.y}. Onchain ${colorName(this.data.pixels[index])}.${staged} Brush ${colorName(this.selected)}.`
    const status = this.element("#cell-description")
    if (status.textContent !== text) status.textContent = text
  }

  private repaint() {
    this.preview(this.canvas)
    if (!this.drawing) this.describe()
    const count = this.editor.cells.size
    this.element("#position").hidden = count > 0
    this.element("#draft").hidden = !count
    const summary = count + (count === 1 ? " pixel" : " pixels")
    const status = this.element("#draft strong")
    const label = "Draft · " + summary
    if (status.textContent !== label) status.textContent = label
    this.button("paint").querySelector("span")!.textContent = count > 1 ? "Paint " + summary : "Paint pixel"
    this.button("undo").disabled = !this.editor.canUndo
    this.button("redo").disabled = !this.editor.canRedo
    this.button("sample").setAttribute("aria-pressed", String(this.sample))
    this.button("erase").setAttribute("aria-pressed", String(!this.sample && this.selected === 0))
    this.button("grid").setAttribute("aria-pressed", String(this.grid))
  }

  private select(x: number, y: number) {
    this.x = Math.max(0, Math.min(x, this.data.width - 1))
    this.y = Math.max(0, Math.min(y, this.data.height - 1))
    this.element<HTMLInputElement>("#x").value = String(this.x)
    this.element<HTMLInputElement>("#y").value = String(this.y)
  }

  private choose(value: number) {
    this.sample = false
    this.selected = value
    this.root.querySelectorAll<HTMLButtonElement>("[data-color]").forEach(el => {
      const current = value === Number(el.dataset.color)
      el.setAttribute("aria-pressed", String(current))
      el.tabIndex = current ? 0 : -1
    })
    this.element("#hex").textContent = color(value)
  }

  action({ color, action }: DOMStringMap) {
    if (color) this.choose(Number(color))
    else switch (action) {
      case "undo": this.editor.undo(); break
      case "redo": this.editor.redo(); break
      case "clear": this.editor.clear(); break
      case "grid": this.grid = !this.grid; break
      case "erase": this.choose(0); break
      case "sample": this.sample = !this.sample; break
      default: return false
    }
    this.repaint()
    return true
  }

  transaction() {
    return this.editor.transaction(this.x, this.y, this.selected, this.data.width)
  }

  confirmed() {
    this.editor.reset()
    if (this.canvas.isConnected) this.repaint()
  }

  detach() {
    this.editor.finish()
  }

  update() {
    this.preview(this.canvas)
    this.describe()
  }

  attach(root: HTMLElement, locked: () => boolean) {
    this.root = root
    const canvas = this.canvas = this.element<HTMLCanvasElement>(".board canvas")
    this.repaint()
    const { width, height } = this.data
    const coords = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect()
      return [Math.floor((e.clientX - r.left) * width / r.width),
        Math.floor((e.clientY - r.top) * height / r.height)] as const
    }
    const start = (pick: boolean) => {
      if (this.sample || pick) {
        const index = this.y * width + this.x
        this.choose(this.editor.cells.get(index) ?? this.data.pixels[index])
      } else this.editor.begin(this.x, this.y, this.selected, width)
    }
    canvas.onpointerdown = e => {
      if (locked() || this.drawing || e.button !== 0 || !e.isPrimary) return
      canvas.setPointerCapture(e.pointerId)
      this.select(...coords(e))
      start(e.altKey)
      this.repaint()
    }
    canvas.onpointermove = e => {
      if (!e.isPrimary) return
      const [x, y] = coords(e)
      this.element("#cursor").textContent = "X " + x + "   Y " + y
      if (!this.drawing || !canvas.hasPointerCapture(e.pointerId)) return
      if (x === this.x && y === this.y) return
      this.select(x, y)
      this.editor.extend(this.x, this.y, width)
      this.repaint()
    }
    canvas.onpointerup = e => {
      if (!this.drawing || !canvas.hasPointerCapture(e.pointerId)) return
      this.select(...coords(e))
      this.editor.extend(this.x, this.y, width)
      this.editor.finish()
      this.repaint()
    }
    canvas.onlostpointercapture = () => {
      if (this.drawing) {
        this.editor.finish(true)
        this.repaint()
      }
    }
    canvas.onpointerleave = () => { this.element("#cursor").textContent = width + " × " + height + " pixels" }
    canvas.onkeydown = e => {
      if (locked() || this.drawing) return
      if (e.key.startsWith("Arrow")) {
        this.select(this.x + Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft"),
          this.y + Number(e.key === "ArrowDown") - Number(e.key === "ArrowUp"))
      } else if (e.key === " " || e.key === "Enter") {
        start(e.altKey)
        this.editor.finish()
      } else if (e.key.toLowerCase() === "z") {
        if (e.shiftKey) this.editor.redo()
        else this.editor.undo()
      } else return
      e.preventDefault()
      this.repaint()
    }
    const palette = this.element(".palette")
    const swatches = Array.from(palette.querySelectorAll<HTMLButtonElement>("[data-color]"))
    palette.onkeydown = e => {
      if (locked() || this.drawing || e.altKey || e.metaKey || e.ctrlKey) return
      const i = swatches.indexOf(e.target as HTMLButtonElement)
      if (i < 0) return
      const end = swatches.length - 1
      const column = getComputedStyle(palette).gridTemplateColumns.split(" ").length
      const next = new Map([
        ["ArrowRight", i + 1], ["ArrowLeft", i - 1], ["ArrowUp", i - column],
        ["ArrowDown", i + column], ["Home", 0], ["End", end]
      ]).get(e.key)
      if (next === undefined) return
      e.preventDefault()
      const chosen = swatches[(next + swatches.length) % swatches.length]
      this.choose(Number(chosen.dataset.color))
      this.repaint()
      chosen.focus()
    }
    for (const key of ["x","y"]) {
      const input = this.element<HTMLInputElement>("#" + key)
      input.onchange = () => {
        const value = Math.trunc(input.valueAsNumber || 0)
        this.select(key === "x" ? value : this.x, key === "y" ? value : this.y)
        this.repaint()
      }
    }
  }
}
