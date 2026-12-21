import { useEffect, useRef, useState } from "react";
import { GitBranch, Pause, Play, RotateCcw, Timer } from "lucide-react";
import {
  gitCommitPush,
  gitStatusSummary,
  type GitSummary,
} from "../lib/tauriApi";
import type { TimerState } from "../types/protocol";

export function Battle({
  timer,
  offset,
  update,
  online,
}: {
  timer: TimerState;
  offset: number;
  update: (t: TimerState) => boolean;
  online: boolean;
}) {
  const [, tick] = useState(0);
  const preset = timer.preset ?? 15;
  const now = () => Date.now() + offset;
  const remaining = () =>
    timer.startedAt === null
      ? timer.remainingMs
      : Math.max(0, timer.remainingMs - (now() - timer.startedAt));
  const running = timer.startedAt !== null && remaining() > 0;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => tick((x) => x + 1), 250);
    return () => clearInterval(id);
  }, [running]);
  const reset = (value: typeof preset) =>
    update({ preset: value, remainingMs: value * 60000, startedAt: null });
  const seconds = Math.ceil(
    (!timer.preset && timer.startedAt === null && !timer.remainingMs
      ? preset * 60000
      : remaining()) / 1000,
  );
  return (
    <fieldset
      disabled={!online}
      className="row battle"
      aria-label="Build Battle Timer"
      title="Build Battle Timer — start a countdown and race your friend (or their agent) to finish the task before time runs out. Everyone in the room sees the same clock."
    >
      <Timer />
      <select
        aria-label="Timer preset"
        value={preset}
        onChange={(e) => reset(Number(e.target.value) as typeof preset)}
      >
        {[15, 30, 60].map((n) => (
          <option key={n} value={n}>
            {n}m
          </option>
        ))}
      </select>
      <code className={running ? "live" : ""}>
        {String(Math.floor(seconds / 60)).padStart(2, "0")}:
        {String(seconds % 60).padStart(2, "0")}
      </code>
      <button
        className="plain"
        title={running ? "Pause" : "Start"}
        onClick={() =>
          update({
            preset,
            remainingMs: remaining() || preset * 60000,
            startedAt: running ? null : now(),
          })
        }
      >
        {running ? <Pause /> : <Play />}
      </button>
      <button className="plain" title="Reset" onClick={() => reset(preset)}>
        <RotateCcw />
      </button>
    </fieldset>
  );
}

export function Push({
  root,
  sync,
  notice,
}: {
  root: string;
  sync: (branch: string, sha: string) => boolean;
  notice: (msg: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [summary, set] = useState<GitSummary>();
  const [busy, work] = useState(false);
  const [message, edit] = useState("");
  const [error, fail] = useState("");
  async function review() {
    work(true);
    fail("");
    try {
      set(await gitStatusSummary(root));
      dialog.current?.showModal();
    } catch (e) {
      notice(String(e));
    } finally {
      work(false);
    }
  }
  async function push() {
    if (!summary) return;
    work(true);
    try {
      const check = await gitStatusSummary(root);
      if (JSON.stringify(check) !== JSON.stringify(summary)) {
        set(check);
        fail("Repository changed. Review the updated list.");
        return;
      }
      const sha = await gitCommitPush(root, message.trim());
      dialog.current?.close();
      edit("");
      notice(
        "Pushed " +
          sha.slice(0, 8) +
          (sync(summary.branch, sha) ? "." : ". Room notification failed."),
      );
    } catch (e) {
      fail(String(e));
    } finally {
      work(false);
    }
  }
  return (
    <>
      <button disabled={busy} className="primary" onClick={review}>
        <GitBranch />
        Push Branch
      </button>
      <dialog
        ref={dialog}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void push();
          }}
        >
          <h1>
            Push <code>{summary?.branch || "(detached HEAD)"}</code>
          </h1>
          <p>
            All non-ignored changes will be staged, including untracked files. A
            failed push can leave a local commit.
          </p>
          <pre className="overflow-auto max-h-52">
            {summary?.changes.join("\n") || "No changes to commit."}
          </pre>
          <input
            required
            placeholder="Commit message"
            aria-label="Commit message"
            value={message}
            onChange={(e) => edit(e.target.value)}
          />
          {error && <p role="alert">{error}</p>}
          <div className="row justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={() => dialog.current?.close()}
            >
              Cancel
            </button>
            <button
              className="primary"
              disabled={
                busy ||
                !message.trim() ||
                !summary?.branch ||
                !summary.changes.length
              }
            >
              {busy ? "Pushing…" : "Commit and push"}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
