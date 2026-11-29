const raw = process.env.VITE_SUPABASE_EMAIL_REDIRECT_TO?.trim();

// Without a public web app the build has no App Links host and claims no https links.
if (!raw) process.exit(0);

let parsed;
try {
  parsed = new URL(raw);
} catch {
  console.error(
    `Invalid VITE_SUPABASE_EMAIL_REDIRECT_TO value: "${raw}". Expected a full HTTPS URL.`
  );
  process.exit(1);
}

if (parsed.protocol !== "https:") {
  console.error(
    `VITE_SUPABASE_EMAIL_REDIRECT_TO must use https:// for Android App Links. Received: "${raw}".`
  );
  process.exit(1);
}

if (!parsed.hostname) {
  console.error(
    `VITE_SUPABASE_EMAIL_REDIRECT_TO is missing hostname: "${raw}".`
  );
  process.exit(1);
}

process.stdout.write(parsed.hostname);
