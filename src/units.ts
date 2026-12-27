// Shared by the node and the browser. Never round a payment through Number.
export function parseEth(text: string) {
  if (!/^\d{1,60}(\.\d{1,18})?$/.test(text)) return
  const [whole, fraction = ""] = text.split(".")
  const wei = BigInt(whole + fraction.padEnd(18, "0"))
  if (wei < 2n ** 256n) return wei
}

export function units(wei: string | bigint, decimals = 18) {
  const digits = BigInt(wei).toString().padStart(decimals + 1, "0")
  const fraction = digits.slice(-decimals).replace(/0+$/, "")
  return digits.slice(0, -decimals) + (fraction ? "." + fraction : "")
}
