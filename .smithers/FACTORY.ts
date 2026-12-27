import { Smithers as S } from "@smthrs/targets"

export const factory = S.Factory({
  flows: [S.Flow({ flow: "create", summary: "Generate and verify a clean starter directory.", featured: true })],
  summary: "Build and verify an Effect-native Ethereum starter against a fresh local ZEVM chain."
})

export const home = S.Factory.Home({
  blocks: [
    S.Home.Flows({ title: "Create a starter" }),
    S.Home.Text({
      title: "Scaffold TEVM",
      text: "Run bun install --frozen-lockfile and bun run dev. Simulate a paint before sending it. Inspect the receipt and restore your snapshot."
    }),
    S.Home.Text({
      title: "Check a change",
      text: "Run bun run verify for the direct checks. Install the pinned tools in .smithers, then run bun run ci for the uncached Smithers graph."
    }),
    S.Home.Links({
      title: "Stack",
      links: [
        { label: "Tevm Effect", url: "https://github.com/evmts/tevm-effect" },
        { label: "ZEVM", url: "https://github.com/evmts/zevm" },
        { label: "Voltaire", url: "https://github.com/evmts/voltaire" }
      ]
    })
  ]
})
