import type { BuildIssue } from "../src/server.ts"
import { esc } from "./views.ts"

type Status = "starting" | "online" | "offline" | "stale" | "changed"

export class Connection {
  private status: Status = "starting"
  private issues: BuildIssue[] = []
  private previous = ""

  get offline() { return this.status === "offline" || this.status === "stale" }
  get changed() { return this.status === "changed" }
  get blocked() { return this.offline || this.changed }

  diagnostics(issues: BuildIssue[]) {
    this.issues = issues
    this.paint()
  }

  set(status: Status) {
    this.status = status
    this.paint()
  }

  private paint() {
    const banner = document.querySelector<HTMLElement>("#connection")!
    const key = JSON.stringify([this.status, this.issues])
    if (this.previous === key) return
    this.previous = key
    document.body.dataset.connection = this.status
    banner.hidden = !this.blocked && !this.issues.length
    if (this.changed) {
      banner.innerHTML = '<div><strong>The local session changed.</strong> Your unsent work is still visible. Reload before sending a command.</div><button data-action="reload">Reload</button>'
    } else if (this.status === "stale") {
      banner.innerHTML = '<div><strong>Confirmed on ZEVM.</strong> Could not refresh the page data. Retrying the refresh automatically.</div><button data-action="retry">Refresh</button>'
    } else if (this.offline) {
      banner.innerHTML = '<div><strong>ZEVM is offline.</strong> Reconnecting automatically. Start the node with <code>bun run dev</code>.</div><button data-action="retry">Retry</button>'
    } else {
      banner.innerHTML = this.issues.map(issue => `<details><summary>${esc(issue.source)} build failed. Showing the last working version.</summary><pre>${esc(issue.message)}</pre></details>`).join("")
    }
  }
}
