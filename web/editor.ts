// A draft stores only explicit user choices. Other cells always reflect the live chain.
type Cells = Map<number, number>

export class Editor {
  private past: Cells[] = []
  private future: Cells[] = []
  private current: Cells = new Map()
  private stroke?: { before: Cells, x: number, y: number, color: number }

  get cells(): ReadonlyMap<number, number> { return this.current }
  get drawing() { return !!this.stroke }
  get canUndo() { return this.past.length > 0 }
  get canRedo() { return this.future.length > 0 }

  begin(x: number, y: number, color: number, width: number) {
    if (this.drawing) return
    this.stroke = { before: this.current, x, y, color }
    this.current = new Map(this.current)
    this.current.set(y * width + x, color)
  }

  // Fill gaps between pointer samples, including on fast diagonal swipes.
  extend(x: number, y: number, width: number) {
    const s = this.stroke
    if (!s) return
    const dx = x - s.x, dy = y - s.y, n = Math.max(Math.abs(dx), Math.abs(dy))
    for (let i = 1; i <= n; i++) {
      const col = Math.round(s.x + i * dx / n), row = Math.round(s.y + i * dy / n)
      this.current.set(row * width + col, s.color)
    }
    s.x = x
    s.y = y
  }

  finish(cancel = false) {
    const stroke = this.stroke
    if (!stroke) return
    this.stroke = undefined
    const { before } = stroke
    if (cancel || (before.size === this.current.size && [...before].every(([i,c]) => this.current.get(i) === c))) {
      this.current = before
      return
    }
    this.remember(before)
  }

  private remember(previous: Cells) {
    this.past.push(previous)
    if (this.past.length > 100) this.past.shift()
    this.future = []
  }

  undo() {
    if (this.drawing || !this.canUndo) return
    this.future.push(this.current)
    this.current = this.past.pop()!
  }

  redo() {
    if (this.drawing || !this.canRedo) return
    this.past.push(this.current)
    this.current = this.future.pop()!
  }

  clear() {
    if (this.drawing || !this.current.size) return
    this.remember(this.current)
    this.current = new Map()
  }

  reset() {
    this.stroke = undefined
    this.past = []
    this.future = []
    this.current = new Map()
  }

  transaction(x: number, y: number, color: number, width: number) {
    const cells = [...this.current.keys()]
    if (cells.length > 1) return {
      method: "paintBatch" as const,
      args: [JSON.stringify(cells), JSON.stringify([...this.current.values()])]
    }
    const [cell = y * width + x] = cells
    return { method: "paint" as const, args: [cell % width, Math.floor(cell / width), this.current.get(cell) ?? color].map(String) }
  }
}
