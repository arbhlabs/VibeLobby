import { lazy, Suspense, useState } from "react";
import LobbyScreen, { type Session } from "./components/LobbyScreen";

const Cockpit = lazy(() => import("./components/Cockpit"));

export default function App() {
  const [session, enter] = useState<Session | null>(null);
  return session ? (
    <Suspense fallback={<div className="p-5">Opening workspace…</div>}>
      <Cockpit session={session} leave={() => enter(null)} />
    </Suspense>
  ) : (
    <LobbyScreen enter={enter} />
  );
}
