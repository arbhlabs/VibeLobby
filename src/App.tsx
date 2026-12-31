import { invoke } from "@tauri-apps/api/core";
import { useEffect, lazy, Suspense, useCallback, useState } from "react";
import LobbyScreen, {
  loadPreferences,
  savePreferences,
  savedSession,
  type Session,
} from "./components/LobbyScreen";
import { loadRoom, saveRoom, validRoom } from "./lib/savedRoom";

const Cockpit = lazy(() => import("./components/Cockpit"));

/** A project always reopens in the room it was last connected to. */
function withRoom(session: Session | null) {
  const saved = session && loadRoom(session.root);
  return {
    session: session && saved ? { ...session, endpoint: saved.endpoint } : session,
    room: saved?.code ?? "",
  };
}

export default function App() {
  // Opening the app lands straight in the workspace when a project was saved.
  const [initial] = useState(() => withRoom(savedSession()));
  const [session, setSession] = useState<Session | null>(initial.session);
  const [room, setRoom] = useState(initial.room);

  useEffect(() => {
    if (session && room) saveRoom(session.root, room, session.endpoint);
  }, [session?.root, session?.endpoint, room]);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    invoke<[string, string] | null>("launch_room", { root: session.root }).then(result => {
      if (cancelled || !result) return;
      const [code, endpoint] = result;
      if (!validRoom(code, endpoint)) return;
      setSession(current => current && { ...current, endpoint });
      setRoom(code);
    }).catch(() => { /* Browser preview opens solo. */ });
    return () => { cancelled = true; };
  }, []);

  const update = useCallback((patch: Partial<Session>) => {
    setSession((current) => {
      if (!current) return current;
      const next = { ...current, ...patch };
      const saved = loadPreferences();
      savePreferences({
        ...saved,
        name: next.name,
        agent: next.agent,
        preset: next.preset,
        profileId: next.profileId,
        custom: next.custom,
        root: next.root,
        endpoint: next.endpoint,
      });
      return next;
    });
  }, []);

  const reset = useCallback(() => {
    setRoom("");
    setSession(null);
  }, []);

  if (!session)
    return (
      <LobbyScreen
        enter={(next) => {
          const opened = withRoom(next);
          setRoom(opened.room);
          setSession(opened.session);
        }}
      />
    );

  return (
    <Suspense fallback={<div className="p-5">Opening workspace…</div>}>
      <Cockpit
        session={session}
        room={room}
        setRoom={setRoom}
        update={update}
        reset={reset}
      />
    </Suspense>
  );
}
