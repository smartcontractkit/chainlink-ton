// A snaked cell holds a list in a chain of cells: each cell packs as many items as fit and links
// the rest through its last ref. It is Tolk's `SnakedCell<T>`, and a `T[]` on the TypeScript side.
//
// abigen copies the three functions below into every generated binding that has a snaked-cell field
// (see contracts/scripts/abigen/transforms/unwrapSnakedCell.ts), under the names they have here:
// they are top-level declarations of each binding, so the names stay distinct from the generated
// code's. This file must stay self-contained: its only import is `@ton/core` as `c`, and everything
// it uses is declared here. The names that users call are the exports at the end.
import * as c from '@ton/core'

/**
 * Packs `items` into a chain of cells. An empty list is the empty cell. An item is stored inline,
 * so its refs share the cell with the link to the next one: it may use at most 3.
 */
function buildSnakedCellOf<T>(items: T[], storeItem: (item: T, b: c.Builder) => void): c.Cell {
  if (items.length === 0) {
    return c.Cell.EMPTY
  }
  const cells: c.Builder[] = []
  let builder = c.beginCell()
  for (const item of items) {
    const itemBuilder = c.beginCell()
    storeItem(item, itemBuilder)
    if (itemBuilder.refs > 3) {
      throw new Error(
        `Snaked cell item has ${itemBuilder.refs} refs, at most 3 fit next to the link to the next cell. ` +
          'Store it behind a ref instead.',
      )
    }
    // One ref of every cell is kept free for the link to the next one.
    if (builder.availableBits < itemBuilder.bits || builder.availableRefs - 1 < itemBuilder.refs) {
      cells.push(builder)
      builder = c.beginCell()
    }
    builder.storeBuilder(itemBuilder)
  }
  cells.push(builder)
  let current = cells[cells.length - 1].endCell()
  for (let i = cells.length - 2; i >= 0; i--) {
    cells[i].storeRef(current)
    current = cells[i].endCell()
  }
  return current
}

/** Stores `items` as a snaked cell, in a ref of `b`. */
function storeSnakedCellOf<T>(
  items: T[],
  b: c.Builder,
  storeItem: (item: T, b: c.Builder) => void,
): void {
  b.storeRef(buildSnakedCellOf(items, storeItem))
}

/**
 * Loads the snaked cell in the next ref of `s`. Fails on a cell that is not a well-formed snake:
 * once its items are read, a cell has no ref left, or one that links to the next cell.
 */
function loadSnakedCellOf<T>(s: c.Slice, loadItem: (s: c.Slice) => T): T[] {
  const items: T[] = []
  let head = s.loadRef().beginParse()
  while (true) {
    // Drain every item packed into the current cell before following the chain ref.
    while (head.remainingBits > 0) {
      items.push(loadItem(head))
    }
    if (head.remainingRefs > 1) {
      throw new Error(
        `Malformed snaked cell: ${head.remainingRefs} refs left after the items, expected at most 1`,
      )
    }
    if (head.remainingRefs > 0) {
      head = head.loadRef().beginParse()
    } else {
      break
    }
  }
  return items
}

export { buildSnakedCellOf as toCell, storeSnakedCellOf as store, loadSnakedCellOf as fromSlice }
