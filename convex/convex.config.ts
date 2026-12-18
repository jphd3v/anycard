import { defineApp } from "convex/server";
import staticHosting from "@convex-dev/static-hosting/convex.config";

const app = defineApp();
// No prefix: the component's catch-all is registered in http.ts after the
// sign-in routes, which keep their root URLs.
app.use(staticHosting);

export default app;
