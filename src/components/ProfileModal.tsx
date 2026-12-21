import { useEffect, useState } from "react";
import { Copy, FolderOpen, Plus, Trash, X } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  cleanText,
  detectPlatform,
  newProfile,
  normalizeProfile,
  presetInfo,
  presets,
  suggestEnv,
  validateProfile,
  type AgentProfile,
  type PresetId,
} from "../lib/profiles";

type Row = { key: string; value: string };

/**
 * Add or edit one account. Ten seconds: pick agent, type a label, keep the
 * suggested config folder, save.
 */
export default function ProfileModal({
  preset,
  profiles,
  editing,
  onSave,
  onDuplicate,
  onDelete,
  onClose,
}: {
  preset: PresetId;
  profiles: AgentProfile[];
  editing: AgentProfile | null;
  onSave: (profile: AgentProfile) => void;
  onDuplicate: (profile: AgentProfile) => void;
  onDelete: (profile: AgentProfile) => void;
  onClose: () => void;
}) {
  const platform = detectPlatform();
  const [draft, set] = useState<AgentProfile>(() =>
    editing
      ? { ...editing, env: { ...editing.env } }
      : newProfile(preset, profiles, platform),
  );
  const [rows, setRows] = useState<Row[]>(() => {
    const source = editing ?? draft;
    const entries = Object.entries(source.env);
    return entries.length ? entries.map(([key, value]) => ({ key, value })) : [{ key: "", value: "" }];
  });
  const [error, fail] = useState("");
  const [note, say] = useState("");
  const current = presetInfo(draft.agentId);
  const patch = (values: Partial<AgentProfile>) => set((prev) => ({ ...prev, ...values }));

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onClose]);

  function changeAgent(next: PresetId) {
    const info = presetInfo(next);
    patch({
      agentId: next,
      command: info.command,
      label: draft.label.trim() ? draft.label : `${info.label} — Personal`,
    });
    // Replace the folder suggestion only while the user has not typed their own.
    const before = presetInfo(draft.agentId);
    const untouched =
      rows.length === 1 && (!rows[0].key || rows[0].key === before.defaultEnvKey) &&
      (!rows[0].value || rows[0].value === suggestEnv(draft.agentId, profiles, platform).value);
    if (untouched) {
      const suggestion = suggestEnv(next, profiles, platform);
      setRows([{ key: suggestion.key, value: suggestion.value }]);
    }
  }

  function editRow(index: number, values: Partial<Row>) {
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...values } : row)));
  }

  async function browse(index: number) {
    try {
      const folder = await open({ directory: true, multiple: false, title: "Choose config folder" });
      if (typeof folder === "string" && folder) editRow(index, { value: folder });
    } catch {
      say("Open VibeLobby in the desktop app to browse folders.");
    }
  }

  function save() {
    const env: Record<string, string> = {};
    for (const row of rows) {
      const key = cleanText(row.key);
      const value = cleanText(row.value);
      if (!key && !value) continue;
      env[key] = value;
    }
    const candidate = normalizeProfile({ ...draft, env });
    const check = validateProfile(candidate);
    if (!check.ok) return fail(check.error);
    onSave(candidate);
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="profile-title">
        <header className="modal-head">
          <div>
            <h2 id="profile-title">{editing ? "Edit account" : "Add account"}</h2>
            <p>One account = one label, one command, one config folder. No keys are stored.</p>
          </div>
          <button className="plain" type="button" title="Close" onClick={onClose}>
            <X />
          </button>
        </header>

        <div className="modal-grid">
          <label>
            Agent
            <select
              value={draft.agentId}
              onChange={(event) => changeAgent(event.target.value as PresetId)}
            >
              {presets.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>

          <label>
            Label
            <input
              autoFocus
              maxLength={64}
              value={draft.label}
              placeholder={`${current.label} — Personal`}
              onChange={(event) => patch({ label: event.target.value })}
            />
          </label>

          <label className="wide">
            Command
            <input
              className="mono"
              value={draft.command}
              placeholder={current.command || "e.g. aider --model sonnet"}
              onChange={(event) => patch({ command: event.target.value })}
            />
            <small>Starts this CLI. The preset default is fine unless your command differs.</small>
          </label>

          <div className="wide env-block">
            <div className="env-head">
              <span>Config folder (optional)</span>
              <button
                type="button"
                className="plain"
                title="Add another environment variable"
                onClick={() => setRows((prev) => [...prev, { key: "", value: "" }])}
              >
                <Plus />
                Add variable
              </button>
            </div>
            {rows.map((row, index) => (
              <div className="env-row" key={index}>
                <input
                  className="mono env-key"
                  aria-label={`Variable ${index + 1}`}
                  value={row.key}
                  placeholder={current.defaultEnvKey || "CODEX_HOME"}
                  onChange={(event) => editRow(index, { key: event.target.value })}
                />
                <input
                  className="mono"
                  aria-label={`Value ${index + 1}`}
                  value={row.value}
                  placeholder={suggestEnv(draft.agentId, profiles, platform).value}
                  onChange={(event) => editRow(index, { value: event.target.value })}
                />
                <button type="button" title="Browse for a folder" onClick={() => browse(index)}>
                  <FolderOpen />
                </button>
                {rows.length > 1 && (
                  <button
                    type="button"
                    className="plain"
                    title="Remove this variable"
                    onClick={() => setRows((prev) => prev.filter((_, i) => i !== index))}
                  >
                    <X />
                  </button>
                )}
              </div>
            ))}
            {rows[0]?.value.trim() && (
              <p className="hint">
                First time using this folder? Your CLI will prompt you to sign in once inside the
                terminal. Keeping a separate folder keeps the logins apart.
              </p>
            )}
            <p className="hint">
              Only the folder path is saved. VibeLobby never stores API keys, tokens or passwords.
            </p>
          </div>
        </div>

        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        {note && <p className="hint">{note}</p>}

        <footer className="modal-foot">
          {editing && (
            <>
              <button
                type="button"
                title="Clone this account into a new one"
                onClick={() => onDuplicate(editing)}
              >
                <Copy />
                Duplicate
              </button>
              <button
                type="button"
                title="Delete this account"
                onClick={() => onDelete(editing)}
              >
                <Trash />
                Delete
              </button>
            </>
          )}
          <div className="row ml-auto">
            <button type="button" className="plain" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="primary" onClick={save}>
              {editing ? "Save changes" : "Save account"}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
