import { Fragment } from "react";

// A suit sign, with the emoji selector some text carries after it.
const SUITS = /([\u2660\u2663\u2665\u2666])\uFE0F?/u;
const RED = new Set(["\u2665", "\u2666"]);

/**
 * Game text with its suit signs drawn as text, not emoji: an emoji spade or
 * club is black and vanishes on the dark table, so black suits take the
 * text's own colour and red suits a red that reads on light and dark.
 */
export function SuitText({ text }: { text: string }) {
  const parts = text.split(SUITS);
  if (parts.length === 1) return <>{text}</>;
  // One span, so a flex parent lays the text out as one run, not a column
  // per piece.
  return (
    <span>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <span
            key={i}
            className={`suit-glyph${RED.has(part) ? " is-red" : ""}`}
          >
            {part}
            {/* Asks for the text form of the sign rather than the emoji. */}
            {"\uFE0E"}
          </span>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        )
      )}
    </span>
  );
}
