import { useEffect, useRef, useState } from "react";
import { NotebookPen } from "lucide-react";
import { readBus, writeBus } from "../lib/tauriApi";

// Serialize disk writes even across a fast leave and rejoin.
let pending = Promise.resolve();
export default function AgentBusPanel({
  root,
  online,
  bus,
  update,
  acknowledged,
  revision,
  gitIgnored,
}: {
  acknowledged: number;
  revision: number;
  root: string;
  online: boolean;
  bus: string;
  update: (text: string) => boolean;
  gitIgnored?: boolean;
}) {
  const [local, setLocal] = useState<string>();
  const [error, fail] = useState("");
  const [retry, reload] = useState(0);
  const [accepted, accept] = useState(false);
  const [draft, edit] = useState<string>();
  const sent = useRef(acknowledged);
  const queued = useRef<string>();
  useEffect(() => {
    let active = true;
    pending
      .then(() => readBus(root))
      .then((value) => {
        if (active) setLocal(value);
      })
      .catch((e) => active && fail(String(e)));
    return () => {
      active = false;
    };
  }, [root, retry]);
  useEffect(() => {
    if (!online) sent.current = acknowledged;
    if (acknowledged >= sent.current) {
      edit(undefined);
    }
  }, [online, acknowledged]);
  const conflict = !accepted && !!local && local !== bus;
  const latest = useRef({ online, bus, local, draft, conflict });
  latest.current = { online, bus, local, draft, conflict };
  // A CLI agent or editor wrote .agent-bus.md on disk: read it and share it
  // with the room, the same way typing in the box does.
  useEffect(() => {
    if (!revision) return;
    let active = true;
    pending
      .then(() => readBus(root))
      .then((value) => {
        if (!active) return;
        const s = latest.current;
        if (!s.online || s.local === undefined || s.draft !== undefined) return;
        if (s.conflict || value === s.local || value === s.bus || value === queued.current) return;
        if (update(value)) {
          sent.current++;
          edit(value);
          accept(true);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [revision, root, update]);
  useEffect(() => {
    if (!online || local === undefined || conflict) return;
    if (!accepted) accept(true);
    if (draft !== undefined || error || (queued.current ?? local) === bus)
      return;
    queued.current = bus;
    pending = pending
      .then(() => writeBus(root, bus))
      .then(() => setLocal(bus))
      .catch((e) => {
        queued.current = undefined;
        fail(String(e));
      });
  }, [online, local, conflict, accepted, bus, draft, error, root]);
  function send(text: string) {
    if (!update(text)) {
      fail("Could not send notes. Check the relay.");
      return;
    }
    sent.current++;
    edit(text);
    accept(true);
  }
  return (
    <section className="bus flex flex-col min-h-0 border-t border-white/10">
      <div className="bar">
        <NotebookPen />
        <code>.agent-bus.md</code>
        <small className="ml-auto">
          {!online
            ? "Offline"
            : error
              ? "Unsaved"
              : conflict
                ? "Review"
                : local === bus && draft === undefined
                  ? "Synced"
                  : "Syncing…"}
        </small>
      </div>
      <p className="bus-help" title="Shared handoff notes synced with your friend's agent. Both agents are told to read this file.">
        Shared handoff notes synced with your friend's agent
        {gitIgnored ? " · kept out of git status" : ""}
      </p>
      {error && (
        <div className="p-2 overflow-auto">
          <p role="alert">{error}</p>
          <button
            onClick={() => {
              fail("");
              reload(retry + 1);
            }}
          >
            Retry
          </button>
        </div>
      )}
      {online && conflict && (
        <div className="p-2 overflow-auto">
          <p>Local notes differ. Choose which copy to share.</p>
          <details>
            <summary>Local notes</summary>
            <pre className="whitespace-pre-wrap">{local}</pre>
          </details>
          <div className="row mt-2">
            <button onClick={() => send(local!)}>Share local</button>
            <button onClick={() => accept(true)}>Use room</button>
          </div>
        </div>
      )}
      <textarea
        className="mono flex-1"
        aria-label="Shared agent notes"
        maxLength={65536}
        disabled={!online || conflict || local === undefined}
        placeholder="Share tasks and file ownership…"
        value={draft ?? bus}
        onChange={(e) => send(e.target.value)}
      />
    </section>
  );
}
