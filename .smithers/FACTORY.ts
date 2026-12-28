import { Smithers as S } from "@smthrs/targets"

export const factory = S.Factory({
  flows: [
    S.Flow({ flow: "create", summary: "Generate a full, standalone or minimal starter, optionally with a town ballot, and verify every file.", featured: true }),
    S.Flow({ flow: "contract", summary: "Preview or add a Solidity counter, a native Effect test and Smithers CI inputs.", featured: true }),
    S.Flow({ flow: "review", summary: "Compare a generated app against its baseline and the current template without changes." })
  ],
  summary: "Build and verify an Effect-native Ethereum starter against a fresh local ZEVM chain."
})

export const home = S.Factory.Home({
  blocks: [
    S.Home.Flows({ title: "Starter workflows" }),
    S.Home.Text({
      title: "Create and review",
      text: "Start with bun run bootstrap ../my-app --dry-run to review the file list. Remove --dry-run to install and verify. Use --addon ballot for a working voting app with a smart contract, page and tests. Use bun run factory:review ../my-app to compare local edits with template updates."
    }),
    S.Home.Text({
      title: "Add a contract",
      text: "Run bun run factory:contract Counter --dry-run to preview paths, then remove --dry-run. Compile with solc 0.8.30 via bun run compile, then run bun run verify."
    }),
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
