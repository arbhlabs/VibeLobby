import { useCallback, useEffect, useMemo, useReducer, useRef, type MutableRefObject } from "react";
import {
  agentPrompt,
  applyAgentMessage,
  encodeAsk,
  encodeReply,
  isOpen,
  markLost,
  newAskId,
  overLimit,
  type AgentMessage,
  type Exchange,
  type ReplyState,
} from "../lib/agentRelay";
import { createRunner, type RunStatus } from "../lib/agentRunner";
import type { ScreenKind, Snapshot } from "../lib/agentScreen";
import type { ServerMessage } from "../types/protocol";

type Job = { item: Exchange; auto: boolean };
type Current = Job & { runner: ReturnType<typeof createRunner>; started: boolean };

type Options = {
  me: string;
  /** Changes when the user joins another room; empty when solo. */
  room: string;
  relay: { online: boolean; chat: (text: string) => boolean };
  /** Null when this app cannot drive the chosen agent yet. */
  kind: ScreenKind | null;
  label: string;
  snapshot: MutableRefObject<Snapshot>;
  nameOf: (id: string) => string;
  /** True while the user's own message is with the agent. */
  hold: boolean;
  write: (data: string) => void;
  notice: (message: string) => void;
  /** Start the agent if it is off. Only ever called from a click on this Mac. */
  startAgent: () => void;
  setPresence: (status: "active" | "done") => void;
};

type Core = {
  items: Exchange[];
  queue: Job[];
  current: Current | null;
  run: RunStatus | null;
  /** People whose requests run without asking. Never saved. */
  trusted: Set<string>;
  /** Requests this computer is done with, before the relay echoes it. */
  settled: Set<string>;
  /** Ids created here, so nobody can post a request as "me". */
  mine: Set<string>;
  outbox: string[];
  joined: boolean;
};

const fresh = (): Core => ({
  items: [],
  queue: [],
  current: null,
  run: null,
  trusted: new Set(),
  settled: new Set(),
  mine: new Set(),
  outbox: [],
  joined: false,
});

/**
 * Shared agent requests. A teammate's request reaches the local agent only
 * after this user allows it, once or for that person until they leave.
 */
export function useTeamAgents(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const core = useRef<Core>(fresh());
  const [revision, render] = useReducer((n: number) => n + 1, 0);

  const actions = useMemo(() => {
    const flush = () => {
      const { outbox } = core.current;
      const { relay } = latest.current;
      while (outbox.length && relay.online && relay.chat(outbox[0])) outbox.shift();
    };

    const reply = (item: Exchange, state: ReplyState, text = "") => {
      if (state === "done" || state === "failed" || state === "declined")
        core.current.settled.add(item.key);
      core.current.outbox.push(
        encodeReply({ id: item.id, to: item.from, state, agent: latest.current.label, text }),
      );
      flush();
    };

    const refuse = (item: Exchange) =>
      reply(
        item,
        "failed",
        `${latest.current.label} can't take shared requests yet. Claude Code and Freebuff can.`,
      );

    const waitsForMe = (item: Exchange) => {
      const { queue, current, settled } = core.current;
      const { me } = latest.current;
      return (
        item.to === me &&
        item.from !== me &&
        isOpen(item) &&
        !settled.has(item.key) &&
        current?.item.key !== item.key &&
        !queue.some((job) => job.item.key === item.key)
      );
    };

    /** Drop jobs that have not been typed into the agent yet. */
    const drop = (match: (job: Job) => boolean) => {
      const c = core.current;
      c.queue = c.queue.filter((job) => !match(job));
      if (c.current && !c.current.started && match(c.current)) {
        c.current = null;
        c.run = null;
      }
    };

    const step = () => {
      flush();
      const c = core.current;
      const { kind, hold, snapshot, write, setPresence } = latest.current;
      if (!c.current) {
        const job = c.queue.shift();
        if (!job) return;
        if (!kind) {
          refuse(job.item);
          render();
          return;
        }
        const { text, marker } = agentPrompt(job.item);
        c.current = {
          ...job,
          started: false,
          runner: createRunner({
            kind,
            prompt: text,
            marker,
            write: (data) => write(data),
          }),
        };
      }
      const job = c.current;
      const before = JSON.stringify(c.run);
      c.run = job.runner.tick(snapshot.current, Date.now(), hold);
      if (c.run.phase === "running" && !job.started) {
        job.started = true;
        reply(job.item, "running");
        setPresence("active");
      }
      if (c.run.phase === "ended") {
        reply(job.item, c.run.state, c.run.text);
        c.current = null;
        c.run = null;
        setPresence("done");
      }
      if (JSON.stringify(c.run) !== before) render();
    };

    return {
      step,
      waitsForMe,

      /** Returns false when the message changed nothing. */
      receive(message: AgentMessage, sender: string) {
        const c = core.current;
        const { me, nameOf, kind } = latest.current;
        const forMe = message.kind === "ask" && message.to === me;
        if (forMe && overLimit(c.items, me, sender)) return false;
        const next = applyAgentMessage(c.items, message, sender, nameOf, Date.now());
        if (next === c.items) return false;
        c.items = next;
        const item = next.find((it) => it.key === sender + ":" + message.id);
        if (forMe && item && (sender !== me || c.mine.has(item.id))) {
          if (sender !== me) reply(item, "waiting");
          if (!kind) refuse(item);
          else if (sender === me || c.trusted.has(sender))
            c.queue.push({ item, auto: sender !== me });
        }
        render();
        return true;
      },

      /** Follow who is in the room, before the message itself is applied. */
      room(event: ServerMessage) {
        const c = core.current;
        const { me } = latest.current;
        if (event.type === "leave" && event.playerId !== me) {
          const { playerId } = event;
          c.items = markLost(c.items, (id) => id === playerId);
          c.trusted.delete(playerId);
          drop((job) => job.item.from === playerId);
          render();
        }
        if (event.type === "snapshot") {
          // A dropped connection may have hidden someone leaving or answering.
          const here = new Set(event.state.players.map((player) => player.id)).add(me);
          c.items = markLost(c.items, (id) => !here.has(id));
          if (c.joined)
            c.items = c.items.map((item) =>
              isOpen(item) && item.from === me && item.to !== me
                ? { ...item, state: "lost" }
                : item,
            );
          c.joined = true;
          c.trusted.clear();
          drop((job) => job.auto || !here.has(job.item.from));
          render();
        }
      },

      ask(targets: string[], text: string) {
        const { me, relay, notice } = latest.current;
        for (const to of targets) {
          const id = newAskId();
          if (to === me) core.current.mine.add(id);
          if (!relay.online || !relay.chat(encodeAsk({ id, to, text }))) {
            notice("Not sent. The room is reconnecting, so try again in a moment.");
            return false;
          }
        }
        if (targets.includes(me)) latest.current.startAgent();
        return true;
      },

      approve(item: Exchange, always = false) {
        if (!waitsForMe(item)) return;
        if (always) core.current.trusted.add(item.from);
        core.current.queue.push({ item, auto: false });
        latest.current.startAgent();
        render();
      },

      decline(item: Exchange) {
        const c = core.current;
        if (c.settled.has(item.key)) return;
        if (c.current?.started && c.current.item.key === item.key) return;
        drop((job) => job.item.key === item.key);
        if (!waitsForMe(item) && item.from !== latest.current.me) return;
        reply(item, "declined");
        render();
      },

      untrust(id: string) {
        core.current.trusted.delete(id);
        drop((job) => job.auto && job.item.from === id);
        render();
      },

      /** The agent's terminal was replaced, so its answer will never come. */
      agentRestarted() {
        const c = core.current;
        if (!c.current) return;
        if (c.current.started) reply(c.current.item, "failed", "The agent session was restarted.");
        else c.queue.unshift({ item: c.current.item, auto: c.current.auto });
        c.current = null;
        c.run = null;
        render();
      },
    };
  }, []);

  useEffect(() => {
    if (!options.room) return;
    const timer = setInterval(actions.step, 180);
    return () => {
      clearInterval(timer);
      core.current = fresh();
      render();
    };
  }, [options.room, actions]);

  const c = core.current;
  const statusOf = useCallback(
    (item: Exchange): RunStatus | "next" | "approve" | null => {
      const { current, queue, run } = core.current;
      if (current?.item.key === item.key) return run;
      if (queue.some((job) => job.item.key === item.key)) return "next";
      return actions.waitsForMe(item) ? "approve" : null;
    },
    [actions],
  );

  return {
    ...actions,
    revision,
    items: c.items,
    trusted: [...c.trusted],
    /** The request the local agent is working on right now. */
    running: c.current?.started ? c.current.item : null,
    statusOf,
  };
}

export type TeamAgentsState = ReturnType<typeof useTeamAgents>;
