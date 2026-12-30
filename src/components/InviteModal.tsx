import { useState, type FormEvent } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  LogOut,
  Shuffle,
  UserPlus,
  X,
} from "lucide-react";
import { loopback } from "./LobbyScreen";

function freshCode() {
  const raw = crypto.randomUUID().replace(/[^a-z0-9]/gi, "").slice(0, 6).toUpperCase();
  return "VIBE-" + raw;
}

function isRelay(url: URL) {
  return url.protocol === "wss:" || (url.protocol === "ws:" && loopback(url));
}

/**
 * Invite a teammate from the workspace. One modal: create a room and share the
 * code, or join with a code a friend sent you. Your agent keeps running.
 */
export default function InviteModal({
  activeCode,
  endpoint,
  onConnect,
  onDisconnect,
  onEndpoint,
  onClose,
}: {
  activeCode: string;
  endpoint: string;
  onConnect: (code: string, endpoint: string) => void;
  onDisconnect: () => void;
  onEndpoint: (endpoint: string) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<"create" | "join">("create");
  const [code, setCode] = useState(() => activeCode || freshCode());
  const [url, setUrl] = useState(endpoint);
  const [advanced, expand] = useState(false);
  const [error, fail] = useState("");
  const [copied, setCopied] = useState(false);

  function copy(text: string) {
    const value = text.trim().toUpperCase();
    if (!value) return;
    navigator.clipboard.writeText(value).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      },
      () => fail("Copy failed. Select the code and copy it: " + value),
    );
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    fail("");
    const room = code.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{1,48}$/.test(room))
      return fail("Use 1–48 letters, digits, hyphens or underscores for the room code.");
    let relay: URL;
    try {
      relay = new URL(url.trim() || "ws://localhost:8787");
    } catch {
      expand(true);
      return fail("Invalid relay URL.");
    }
    if (
      !isRelay(relay) ||
      relay.username ||
      relay.password ||
      relay.pathname !== "/" ||
      relay.search ||
      relay.hash
    ) {
      expand(true);
      return fail("Use a wss:// relay origin or a local ws:// address without a path.");
    }
    onConnect(room, relay.origin);
    setCode(room);
  }

  const relay = url.trim() || "ws://localhost:8787";

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal invite-modal" role="dialog" aria-modal="true" aria-labelledby="invite-title">
        <header className="modal-head">
          <div>
            <h2 id="invite-title">{activeCode ? "Your room is live" : "Invite a teammate"}</h2>
            <p>
              {activeCode
                ? "Your agent session keeps running. Teammates see each other live and share the Co-op Brain."
                : "Share one room code. Each person keeps their own checkout, agent and login."}
            </p>
          </div>
          <button className="plain" type="button" title="Close" onClick={onClose}>
            <X />
          </button>
        </header>

        {activeCode ? (
          <div className="invite-live">
            <span className="invite-label">Room code</span>
            <div className="row">
              <code className="invite-code">{activeCode}</code>
              <button
                type="button"
                className={copied ? "copied" : "primary"}
                onClick={() => copy(activeCode)}
              >
                {copied ? <Check /> : <Copy />}
                {copied ? "Copied" : "Copy code"}
              </button>
            </div>
            <small>
              A friend opens VibeLobby, clicks <b>Invite</b>, picks <b>Join with a code</b> and pastes
              this code. Both of you need the same relay: <code className="mono">{endpoint}</code>
            </small>
            <div className="invite-live-actions">
              <button
                type="button"
                className="plain"
                title="Leave the room and keep working alone"
                onClick={() => {
                  onDisconnect();
                  onClose();
                }}
              >
                <LogOut />
                Leave room
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="seg" role="tablist" aria-label="Invite mode">
              <button
                type="button"
                role="tab"
                aria-selected={mode === "create"}
                aria-pressed={mode === "create"}
                onClick={() => {
                  setMode("create");
                  fail("");
                  if (!code.trim()) setCode(freshCode());
                }}
              >
                <UserPlus />
                Create a room
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "join"}
                aria-pressed={mode === "join"}
                onClick={() => {
                  setMode("join");
                  setCode("");
                  fail("");
                }}
              >
                Join with a code
              </button>
            </div>
            <form className="invite-form" onSubmit={submit}>
              {mode === "create" ? (
                <div className="field">
                  <label htmlFor="invite-code">Room code to share</label>
                  <div className="row">
                    <input
                      id="invite-code"
                      className="mono uppercase"
                      value={code}
                      maxLength={48}
                      placeholder="VIBE-XXXXXX"
                      onChange={(e) => setCode(e.target.value)}
                      onFocus={(e) => e.currentTarget.select()}
                    />
                    <button
                      type="button"
                      title="Generate a new room code"
                      onClick={() => {
                        setCode(freshCode());
                        setCopied(false);
                      }}
                    >
                      <Shuffle />
                      New
                    </button>
                    <button
                      type="button"
                      className={copied ? "copied" : ""}
                      title="Copy the room code"
                      disabled={!code.trim()}
                      onClick={() => copy(code)}
                    >
                      {copied ? <Check /> : <Copy />}
                      {copied ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <small>
                    Starting a room turns on live presence, Room Chat, shared locks, the timer and
                    room-wide Co-op Brain sync. You can leave anytime.
                  </small>
                </div>
              ) : (
                <label>
                  Friend&apos;s room code
                  <input
                    autoFocus
                    className="mono uppercase"
                    value={code}
                    maxLength={48}
                    placeholder="Paste the code your friend sent you"
                    onChange={(e) => setCode(e.target.value)}
                    onFocus={(e) => e.currentTarget.select()}
                  />
                  <small>Use trusted rooms only: anyone with the code can join.</small>
                </label>
              )}
              {error && (
                <p role="alert" className="form-error">
                  {error}
                </p>
              )}
              <button className="primary invite-go">
                {mode === "create" ? "Start room" : "Join room"}
                <ArrowRight />
              </button>
            </form>
          </>
        )}

        <div className="advanced-wrap">
          <button
            type="button"
            className="advanced"
            aria-expanded={advanced}
            aria-controls="invite-relay"
            onClick={() => expand(!advanced)}
          >
            Relay settings <ChevronDown />
          </button>
          <div id="invite-relay" hidden={!advanced}>
            <label>
              Relay URL
              <input
                className="mono"
                value={url}
                placeholder="ws://localhost:8787"
                onChange={(e) => {
                  setUrl(e.target.value);
                  onEndpoint(e.target.value);
                }}
              />
              <small>
                Local relay: run <code>npm run relay</code>. Remote: paste your own wss:// relay
                address. Both people in a room need the same relay.
              </small>
            </label>
          </div>
        </div>
        <p className="hint">
          Relay in use: <code className="mono">{relay}</code>
        </p>
      </div>
    </div>
  );
}

export { freshCode };
