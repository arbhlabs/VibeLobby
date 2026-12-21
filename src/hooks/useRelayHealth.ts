import { useEffect, useState } from "react";

export type RelayHealth = "checking" | "online" | "offline";

/** Probes the relay's /health endpoint (never creates a room). */
export function useRelayHealth(endpoint: string): RelayHealth {
  const [health, setHealth] = useState<RelayHealth>("checking");
  useEffect(() => {
    let active = true;
    let controller: AbortController | undefined;
    function probe() {
      try {
        const url = new URL(endpoint);
        if (url.protocol === "wss:") url.protocol = "https:";
        else if (url.protocol === "ws:") url.protocol = "http:";
        url.pathname = "/health";
        url.search = "";
        url.hash = "";
        controller?.abort();
        controller = new AbortController();
        const timeout = setTimeout(() => controller?.abort(), 2500);
        fetch(url, { cache: "no-store", signal: controller.signal })
          .then((response) => {
            clearTimeout(timeout);
            if (active) setHealth(response.ok ? "online" : "offline");
          })
          .catch(() => {
            clearTimeout(timeout);
            if (active) setHealth("offline");
          });
      } catch {
        if (active) setHealth("offline");
      }
    }
    setHealth("checking");
    probe();
    const interval = setInterval(probe, 8000);
    window.addEventListener("focus", probe);
    return () => {
      active = false;
      clearInterval(interval);
      controller?.abort();
      window.removeEventListener("focus", probe);
    };
  }, [endpoint]);
  return health;
}
