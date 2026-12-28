// Only local, reviewed source files can contribute to a project. A named
// overlay is separate from new files so accidental path collisions fail.
export type Addon = "none" | "ballot"
const dir = ".smithers/addons/ballot/"
export const ballot = {
  files: new Map([
    ["contracts/TownVote.sol", dir + "TownVote.sol"],
    ["test/TownVote.test.ts", dir + "TownVote.test.ts.fixture"],
    ["test/ballot.ts", dir + "browser.ts.fixture"]
  ]),
  overlays: new Map([
    ["src/generated.ts", dir + "generated.ts.fixture"],
    ["web/extension.ts", dir + "extension.ts.fixture"]
  ]),
  css: dir + "style.css",
  intro: dir + "intro.md"
}

export const addonFiles = [...ballot.files.values(), ...ballot.overlays.values(), ballot.css, ballot.intro]

export function extend(input: string[], addon: Addon) {
  if (addon === "none") return input
  if (addon !== "ballot") throw Error("Unknown add-on")
  const paths = new Set(input)
  for (const file of ballot.files.keys()) {
    if (paths.has(file)) throw Error("Ballot would overwrite " + file)
    paths.add(file)
  }
  for (const file of ballot.overlays.keys()) {
    if (!paths.has(file)) throw Error("Missing ballot integration point " + file)
  }
  return [...paths].sort()
}
