const raw = process.env.VITE_CONVEX_SITE_URL?.trim();

// Without a public web app the build has no App Links host and claims no https links.
if (!raw) process.exit(0);

let parsed;
try {
  parsed = new URL(raw);
} catch {
  console.error(
    `Invalid VITE_CONVEX_SITE_URL value: "${raw}". Expected a full HTTPS URL.`
  );
  process.exit(1);
}

if (parsed.protocol !== "https:") {
  console.error(
    `VITE_CONVEX_SITE_URL must use https:// for Android App Links. Received: "${raw}".`
  );
  process.exit(1);
}

if (!parsed.hostname) {
  console.error(`VITE_CONVEX_SITE_URL is missing hostname: "${raw}".`);
  process.exit(1);
}

process.stdout.write(parsed.hostname);
