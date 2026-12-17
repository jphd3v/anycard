/**
 * Text whose trailing "…" is drawn as dots that take turns, so a wait looks
 * alive. Text without a trailing ellipsis is returned as is.
 */
export function AnimatedEllipsis({ text }: { text: string }) {
  const words = text.replace(/…$/, "");
  if (words === text) return <>{text}</>;
  return (
    <>
      {words}
      <span className="loading-dots" aria-hidden>
        <span>.</span>
        <span>.</span>
        <span>.</span>
      </span>
      <span className="sr-only">…</span>
    </>
  );
}
