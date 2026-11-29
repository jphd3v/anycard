import { createContext, useContext, useEffect } from "react";

/**
 * What the drawn table knows that the presenter cannot work out from the
 * game's view: which piles it draws though its layout leaves them out (won
 * cards), and which it keeps out of sight at a seat (hidden hands, won
 * piles). Cards travel to the first, and the second's cards are not animated
 * where they rest, since an animated card escapes the clipping.
 */
export type TableFacts = {
  drawnOffLayoutPileIds: ReadonlySet<string>;
  outOfSightPileIds: ReadonlySet<string>;
};

export type TableLink = {
  /** What the table last reported; nothing while no table is drawn. */
  facts(): TableFacts;
  /**
   * Reports what the table draws now, replacing an earlier report. The
   * returned function withdraws this report, unless a later one has replaced
   * it by then.
   */
  report(facts: TableFacts): () => void;
};

const NOTHING: TableFacts = {
  drawnOffLayoutPileIds: new Set(),
  outOfSightPileIds: new Set(),
};

export function createTableLink(): TableLink {
  let current = NOTHING;
  return {
    facts: () => current,
    report(facts) {
      current = facts;
      return () => {
        if (current === facts) current = NOTHING;
      };
    },
  };
}

export const TableLinkContext = createContext<TableLink | null>(null);

/**
 * Tells the presenter which piles this table draws, for as long as it is
 * mounted. The piles are given by id, so the report changes only when they do.
 */
export function useReportTableFacts(
  drawnOffLayout: readonly string[],
  outOfSight: readonly string[]
): void {
  const link = useContext(TableLinkContext);
  const offLayoutKey = drawnOffLayout.join(" ");
  const outOfSightKey = outOfSight.join(" ");
  useEffect(() => {
    if (!link) return;
    const ids = (key: string) => new Set(key ? key.split(" ") : []);
    return link.report({
      drawnOffLayoutPileIds: ids(offLayoutKey),
      outOfSightPileIds: ids(outOfSightKey),
    });
  }, [link, offLayoutKey, outOfSightKey]);
}
