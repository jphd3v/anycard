import { useAtomValue } from "jotai";
import { previewOf } from "./gamePreviews";
import { getCardAssetPaths } from "../../utils/cardAssets";
import { cardSetAtom } from "../../state";
import type { PreviewCard, TablePreviewData } from "../../table/tablePreview";

type Edge = "left" | "top" | "right";

const EDGES: Record<number, Edge[]> = {
  1: ["top"],
  2: ["left", "right"],
  3: ["left", "top", "right"],
};

const MAX_BACKS = 5;

/** A game in progress as it was left: your cards, the others' and the middle. */
function TablePicture({ preview }: { preview: TablePreviewData }) {
  const cardSet = useAtomValue(cardSetAtom);
  const paths = getCardAssetPaths({ id: 0, faceDown: true }, cardSet);
  const face = (card: PreviewCard) =>
    card
      ? getCardAssetPaths(
          { id: 0, rank: card[0], suit: card[1], faceDown: false },
          cardSet
        ).front
      : paths.back;
  const edges = EDGES[Math.min(preview.others.length, 3)] ?? [];

  return (
    <span className="table-picture" data-testid="table-picture">
      {edges.map((edge, index) => (
        <span key={edge} className={`table-picture-seat is-${edge}`}>
          {Array.from(
            { length: Math.min(preview.others[index] ?? 0, MAX_BACKS) },
            (_, card) => (
              <img key={card} src={paths.back} alt="" decoding="async" />
            )
          )}
        </span>
      ))}
      <span className="table-picture-middle">
        {preview.middle.map((card, index) => (
          <img key={index} src={face(card)} alt="" decoding="async" />
        ))}
      </span>
      <span className="table-picture-mine">
        {preview.mine.map((card, index) => (
          <img key={index} src={face(card)} alt="" decoding="async" />
        ))}
      </span>
    </span>
  );
}

/**
 * A small picture of the game's table: the table as it was left when it is
 * known, else the game's stock picture, else plain felt.
 */
export function GamePreview({
  rulesId,
  large = false,
  table,
}: {
  rulesId: string;
  large?: boolean;
  table?: TablePreviewData;
}) {
  const src = previewOf(rulesId);
  return (
    <span
      className={`game-preview${large ? " game-preview-large" : ""}`}
      aria-hidden="true"
    >
      {table ? (
        <TablePicture preview={table} />
      ) : (
        src && <img src={src} alt="" loading="lazy" decoding="async" />
      )}
    </span>
  );
}
