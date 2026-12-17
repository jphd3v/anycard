/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The Convex deployment the app plays on; without one it plays offline. */
  readonly VITE_CONVEX_URL?: string;
  readonly VITE_ALLOW_INSECURE_HTTP?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare const __COMMIT_HASH__: string;
declare const __COMMIT_DATE__: string;
