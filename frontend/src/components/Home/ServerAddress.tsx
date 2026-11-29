import { useState } from "react";
import {
  clearServerUrlOverride,
  getServerUrlOverride,
  SERVER_URL,
  setServerUrlOverride,
} from "../../connection/serverUrl";
import { t } from "../../i18n";

/**
 * The server the Android app plays online with, for development: a saved
 * address replaces the built-in one after the app reloads.
 */
export function ServerAddress() {
  const [input, setInput] = useState(
    () => getServerUrlOverride() ?? SERVER_URL
  );
  const [error, setError] = useState<string | null>(null);
  const hasOverride = Boolean(getServerUrlOverride());

  const save = () => {
    if (!setServerUrlOverride(input)) {
      setError(t("Enter a valid server address."));
      return;
    }
    window.location.reload();
  };

  const reset = () => {
    clearServerUrlOverride();
    window.location.reload();
  };

  return (
    <div className="px-4 py-3">
      <label
        htmlFor="server-address"
        className="mb-2 block text-[0.9375rem] text-ink"
      >
        {t("Server address")}
      </label>
      <input
        id="server-address"
        type="text"
        value={input}
        onChange={(event) => {
          setInput(event.target.value);
          setError(null);
        }}
        placeholder="192.168.1.50:3000"
        className="min-h-11 w-full rounded-lg border border-surface-3 bg-surface-2 px-3 py-2 text-sm text-ink outline-none focus:border-brand-500"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
      />
      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className="button-base button-primary min-h-11 rounded-full px-4 text-sm"
          onClick={save}
        >
          {t("Save and restart")}
        </button>
        {hasOverride && (
          <button
            type="button"
            className="button-base min-h-11 rounded-full px-4 text-sm"
            onClick={reset}
          >
            {t("Use the built-in server")}
          </button>
        )}
      </div>
    </div>
  );
}
