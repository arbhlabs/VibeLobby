import { Copy, Pencil, Plus, Trash } from "lucide-react";
import { envEntries, type AgentProfile } from "../lib/profiles";

/** The one-line isolation hint: `CODEX_HOME=%USERPROFILE%\.codex-2`. */
function hint(profile: AgentProfile) {
  const [entry] = envEntries(profile.env);
  if (!entry) return "";
  return `${entry[0]}=${entry[1]}`;
}

export default function AccountBar({
  profiles,
  activeId,
  empty,
  onSelect,
  onAdd,
  onEdit,
  onDuplicate,
  onDelete,
}: {
  profiles: AgentProfile[];
  activeId: string;
  empty: string;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onEdit: (profile: AgentProfile) => void;
  onDuplicate: (profile: AgentProfile) => void;
  onDelete: (profile: AgentProfile) => void;
}) {
  return (
    <div className="accounts" role="group" aria-label="Account">
      <span className="accounts-label">Account</span>
      <div className="accounts-row">
        {profiles.length === 0 && <small className="accounts-empty">{empty}</small>}
        {profiles.map((profile) => {
          const on = profile.id === activeId;
          const detail = hint(profile);
          return (
            <div key={profile.id} className={`account-pill${on ? " on" : ""}`}>
              <button
                type="button"
                className="account-pick"
                aria-pressed={on}
                title={detail ? `${profile.label} · ${detail}` : profile.label}
                onClick={() => onSelect(profile.id)}
              >
                <strong>{profile.label}</strong>
                {detail && <small>{detail}</small>}
              </button>
              {on && (
                <span className="account-actions">
                  <button
                    type="button"
                    className="plain"
                    title="Edit this account"
                    onClick={() => onEdit(profile)}
                  >
                    <Pencil />
                  </button>
                  <button
                    type="button"
                    className="plain"
                    title="Duplicate this account"
                    onClick={() => onDuplicate(profile)}
                  >
                    <Copy />
                  </button>
                  <button
                    type="button"
                    className="plain"
                    title="Delete this account"
                    onClick={() => onDelete(profile)}
                  >
                    <Trash />
                  </button>
                </span>
              )}
            </div>
          );
        })}
        <button type="button" className="account-add" onClick={onAdd}>
          <Plus />
          Add account
        </button>
      </div>
    </div>
  );
}
