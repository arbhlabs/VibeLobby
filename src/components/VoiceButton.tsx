import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, LoaderCircle, Mic, Square } from "lucide-react";
import type { Dictation } from "../hooks/useDictation";
import { VOICE_MODELS, voiceModel } from "../lib/voice";

/** The microphone button that sits in the Agent Chat composer. */
export function MicButton({ dictation: d }: { dictation: Dictation }) {
  const recording = d.status === "recording";
  const busy = d.status === "starting" || d.status === "transcribing";
  const title = recording
    ? "Stop recording and transcribe on this computer"
    : busy
      ? d.note || "Local voice is working…"
      : d.status === "error"
        ? (d.error || "Voice failed") + " Click to try again."
        : "Dictate with a local AI voice model. Free, no account, and audio stays on this computer";
  return (
    <button
      type="button"
      className={`mic${recording ? " rec" : ""}${busy ? " busy" : ""}`}
      aria-label={recording ? "Stop dictation" : "Start voice dictation"}
      aria-pressed={recording}
      disabled={busy}
      title={title}
      onClick={() => {
        if (recording) d.stop();
        else {
          if (d.status === "error") d.resetError();
          void d.start();
        }
      }}
    >
      {busy ? (
        <LoaderCircle className="spin" />
      ) : recording ? (
        <Square />
      ) : (
        <Mic />
      )}
    </button>
  );
}

/** Small "Voice · local" chip with a model picker popover. */
export function VoiceMenu({ dictation: d }: { dictation: Dictation }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const current = voiceModel(d.model);

  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  return (
    <div className="voice-menu" ref={wrap}>
      <button
        type="button"
        className="ctx-btn voice-chip"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Local voice dictation settings"
        onClick={() => setOpen((value) => !value)}
      >
        <Mic />
        Voice · {current.label}
        <ChevronDown />
      </button>
      {open && (
        <div className="voice-pop" role="dialog" aria-label="Local voice model">
          <header>
            <strong>Local voice dictation</strong>
            <small>Free forever. The model downloads once, then works offline. Audio never leaves this computer. Dictation is tuned for English.</small>
          </header>
          {VOICE_MODELS.map((item) => (
            <button
              type="button"
              key={item.id}
              className={`voice-option${item.id === d.model ? " sel" : ""}`}
              role="radio"
              aria-checked={item.id === d.model}
              onClick={() => d.chooseModel(item.id)}
            >
              <span className="voice-radio">{item.id === d.model && <Check />}</span>
              <span>
                <strong>
                  {item.label} <em>{item.size}</em>
                </strong>
                <small>{item.note}</small>
              </span>
            </button>
          ))}
          <footer>
            <button
              type="button"
              className="primary"
              disabled={d.status === "starting" || d.status === "transcribing" || d.status === "recording"}
              onClick={() => d.prepare()}
            >
              {d.status === "starting"
                ? `Downloading ${d.progress ?? 0}%`
                : "Download model now"}
            </button>
            <small className="voice-status">
              {d.error
                ? d.error
                : d.note
                  ? d.note
                  : "Press the mic in the composer to dictate."}
            </small>
          </footer>
        </div>
      )}
    </div>
  );
}
