import { useCallback, useEffect, useRef, useState } from "react";
import type { AvailableGame, BackendRuntimeInfo } from "../state";
import type { ActiveGameSummary } from "../../../shared/schemas";
import { isSupabaseIdentityEnabledOnClient } from "../auth/supabase-identity";
import { onlineGames } from "../connection/onlineGames";
import { serverConnection } from "../connection/connection";
import { registerCatalogTranslations } from "../connection/gameDefinitions";
import { t } from "../i18n";

const RETRY_FIRST_MS = 1500;
const RETRY_MAX_MS = 30000;

type SetState<T> = (update: T | ((prev: T) => T)) => void;

type UseLobbyDataOptions = {
  setAvailableGames: SetState<AvailableGame[]>;
  setActiveGames: SetState<ActiveGameSummary[]>;
  setBackendRuntime: SetState<BackendRuntimeInfo | null>;
  isLobbyView: boolean;
};

type UseLobbyDataResult = {
  isLobbyLoading: boolean;
  identityWarning: string | null;
  serverIdentityEnabled: boolean;
  refreshLobby: () => void;
};

/**
 * Home's data. The games come with the app, so they never wait for the
 * server; the server's part (online games, its settings) loads beside them
 * and is retried quietly, more slowly each time, while it cannot be reached.
 */
export function useLobbyData({
  setAvailableGames,
  setActiveGames,
  setBackendRuntime,
  isLobbyView,
}: UseLobbyDataOptions): UseLobbyDataResult {
  const [isLobbyLoading, setIsLobbyLoading] = useState(true);
  const [identityWarning, setIdentityWarning] = useState<string | null>(null);
  const [serverIdentityEnabled, setServerIdentityEnabled] = useState(false);
  const retryTimerRef = useRef<number | null>(null);
  const retryDelayRef = useRef(RETRY_FIRST_MS);
  const cancelledRef = useRef(false);

  const loadGames = useCallback(async () => {
    setIsLobbyLoading(true);
    try {
      const ack = await serverConnection.request("games:list", {});
      registerCatalogTranslations(ack.games);
      if (!cancelledRef.current) setAvailableGames(ack.games);
    } catch (err) {
      console.warn("Failed to list the games", err);
    } finally {
      if (!cancelledRef.current) setIsLobbyLoading(false);
    }
  }, [setAvailableGames]);

  const loadServerData = useCallback(async () => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    try {
      const [active, config] = await Promise.all([
        onlineGames.active(),
        onlineGames.config(),
      ]);
      if (cancelledRef.current) return;
      retryDelayRef.current = RETRY_FIRST_MS;
      setActiveGames(active);
      setBackendRuntime(config.backendRuntime ?? null);
      setServerIdentityEnabled(config.identityEnabled === true);
      setIdentityWarning(
        config.identityEnabled === false && isSupabaseIdentityEnabledOnClient()
          ? t(
              "Sign-in isn't available on this server. Games against bots work without it."
            )
          : null
      );
    } catch (err) {
      if (cancelledRef.current) return;
      console.warn("Server not reached; trying again", err);
      const delay = retryDelayRef.current;
      retryDelayRef.current = Math.min(delay * 2, RETRY_MAX_MS);
      retryTimerRef.current = window.setTimeout(() => {
        void loadServerData();
      }, delay);
    }
  }, [setActiveGames, setBackendRuntime]);

  useEffect(() => {
    cancelledRef.current = false;
    void loadGames();
    void loadServerData();
    return () => {
      cancelledRef.current = true;
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
  }, [loadGames, loadServerData]);

  useEffect(() => {
    if (!isLobbyView) return;

    const intervalId = window.setInterval(async () => {
      if (document.hidden) return;
      try {
        const active = await onlineGames.active();
        setActiveGames(active);
      } catch (err) {
        console.warn("Failed to poll active games", err);
      }
    }, 5000);

    return () => window.clearInterval(intervalId);
  }, [isLobbyView, setActiveGames]);

  return {
    isLobbyLoading,
    identityWarning,
    serverIdentityEnabled,
    refreshLobby: () => {
      void loadGames();
      void loadServerData();
    },
  };
}
