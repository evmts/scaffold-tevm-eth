# Use the studio

Find anything with search, call a method, read its events and inspect the bytes behind it.

## Quick search

Press **Ctrl-K** or **⌘ K** or use the search icon. Type `Guestbook sign`, paste a selector like `0x3807467f` or look up a block with `#1`. You can also paste a full address or transaction hash. Use the arrow keys and Enter to open a result, or Escape to return to your draft.

Opening a method focuses its form without sending a transaction. Its URL includes the contract, tab and compiler selector, so you can share a specific overload. For example, [open the paint form](http://127.0.0.1:5173/#code/PixelBoard/write/0x3807467f).

## Draw a batch

Pick a swatch, then drag across the board. Each stroke adds to a local draft. Repainting a cell replaces its previous color. Use the eyedropper or Alt-click to sample a color, and use the eraser to paint the background. **Clear** is undoable. The board remembers up to 100 strokes until you confirm the transaction or reload the page.

With the board focused, move with the arrow keys, paint with Space or Enter, sample with Alt-Space, undo with Z, and redo with Shift-Z. The screen reader status includes the coordinates, original color, draft and brush. Tab to the palette once, then use arrow keys to change colors. Home and End jump to the first and last colors.

Simulate as often as you like. A single cell calls `paint`. Multiple cells call `paintBatch`, which emits an event per cell and reverts the whole batch on error. If the draft is empty, **Paint pixel** uses the current X, Y and color.

## Work with a contract

Open **Debug contracts** and choose a deployment. Each function shows the Solidity signature and the selector emitted by solc. Click the selector to copy it. Add `/// @notice` comments above your functions to display instructions beside their arguments. Pass arrays and tuples as JSON arrays in ABI order. Quote integers outside JavaScript's safe range.

Use **JSON format** beside an array or tuple for the field order and a sample. For example, if `rows` contains `(uint256 price, uint8 qty)` pairs, enter `[["9007199254740993", 2]]`. A message naming `rows[1].price` points to the second pair. The form focuses the invalid input before sending any call.

A simulation runs on the current local block. ZEVM's call tracer supplies the logs, including nested calls. The prestate tracer computes the change to each storage word and balance, without sending a transaction. The estimated network fee is separate. Solidity's storage layout supplies labels for fixed slots. Dynamic storage and packed fields are shown as whole hex words. This preview reflects the block shown. Re-run it after mining if the state matters.

Choose **Use mine** to insert the active address. The result of a read shows the block it came from, even if another tab mines again. Simulation and validation errors appear beside the relevant method. Drafts and results survive navigation until a page reload. Switching accounts or restoring a snapshot clears old results while preserving your inputs. A confirmed write stays confirmed if the next state request fails. The app retries the read automatically and pauses new writes until it catches up. Copy the current URL to link to a contract and tab, for example [Guestbook writes](http://127.0.0.1:5173/#code/Guestbook/write).

## Browse transactions and blocks

The UI polls a lightweight version endpoint once per second and reads the chain on changes. The explorer pages through transactions and blocks independently. Empty blocks never push transactions off the first page. The Events tab follows logs from the emitting contract. New activity keeps older pages in place. Restoring a snapshot drops the discarded branch and returns to the first page. Other tabs close open explorer details when they detect the restore. Look up a block by number, `#1` or hash. A transaction hash opens its receipt. Search by a deployed contract name or address to see its EIP-55 checksum, balance, nonce and bytecode size. Open a receipt to check gas, fee, decoded input and emitted events. Jump to a related block or account and use the back arrow to return. Copy a direct explorer link or choose **Raw JSON** to see the complete payload. Links refer to the current in-memory chain.

## Find an older transaction

Use **All actions** to narrow the list to [deployments](http://127.0.0.1:5173/#search?kind=Deploy), calls or transfers. Combine that with **All addresses** to follow a deployed contract or wallet. From any address detail, choose **View transactions** to include everything sent from or to that address, counting self-transfers once. **Debug contracts → Events** can show only [Painted events](http://127.0.0.1:5173/#code/PixelBoard/events?event=Painted), including every log in a batch. Timestamps use UTC. Copy the browser URL to reopen the latest matching page. Filters cover the entire session, including entries outside the twelve visible rows.

## Follow a sender and export the results

Open **Guestbook → Events**, select **Signed**, choose **Use mine** beside the indexed author and **Apply**. Share the URL or choose **Export JSON**. The file contains the chain ID, snapshot epoch, applied filter and all matching logs from oldest to newest. It includes each transaction hash, block, timestamp in Unix seconds, receipt-relative log index and decoded arguments. Each page uses the same upper bound so new messages cannot shift the export. A restore between pages cancels it.

Only named, indexed arguments of unambiguous, non-anonymous events appear in the filter. Use a checksummed or lowercase address, a decimal integer, `true` or `false`, or exact hex for fixed bytes. For indexed strings, dynamic bytes, arrays and tuples, use the original 32-byte topic hash. Their contents cannot be recovered from a topic.

## Inspect a deployed contract

Search **Explorer** for a deployed contract by name or address. Use **View events** for its decoded logs or follow the deployment hash back to the receipt.

- **Code** shows the runtime bytes returned by the chain. Copy them or filter the Voltaire disassembly by instruction, hex offset or operand. The disassembler walks all bytes, including any data and compiler metadata. Its output does not show which instructions executed.
- **Storage** reads eight consecutive words under one studio lock. Choose a Solidity label or enter any unsigned 256-bit slot in hex or decimal. Zeroes stay visible. Expand a word for its decimal value. Read the page again after a write to highlight changed words and compare the old value.
- In a local simulation, open **Changes → Compare in storage** on any changed word. The inspector highlights the bytes that differ between the original, preview and live values. After a write, open **Chain controls → Recheck slot** to read it again. The watch stays in this tab until you forget it, replace it, reload or restore a snapshot. A match describes the value at the block shown. Other writes may have changed the same slot.
- For a mapping keyed by address, select **Address mapping**, enter the key and choose the mapping's base slot. For dynamic arrays, long strings or long byte sequences, select **Array data** to read from the hash of the base slot. Solidity may pack multiple fields into one word. Nested layouts require the appropriate computed slot.

Each read shows the block number. Restoring a snapshot invalidates pending reads and closes the inspector even when the replacement branch reaches the same height.

For example, sign Guestbook with a one-wei tip and open its **Storage** tab. Choose **Address mapping** with the same account, then click **contributions**. The first word should end in `01`. On a fresh PixelBoard, **Raw slots** shows zero edits in slot 0 and a nonzero byte-array marker in slot 1.
