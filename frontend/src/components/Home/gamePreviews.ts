// Each game's preview (rules/<rulesId>/preview.jpg, made by
// `npm run previews`), bundled with the app so it shows offline too.
const previews = import.meta.glob<string>("../../../../rules/*/preview.jpg", {
  eager: true,
  query: "?url",
  import: "default",
});

/** The URL of a game's preview picture, or null when it has none. */
export function previewOf(rulesId: string): string | null {
  return previews[`../../../../rules/${rulesId}/preview.jpg`] ?? null;
}
