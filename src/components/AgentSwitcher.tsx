import { useEffect, useRef, useState } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { agentInfo } from "../lib/agents";
import {
  envEntries,
  presets,
  type AgentProfile,
  type PresetId,
} from "../lib/profiles";

/** One entry the cockpit header can switch to. */
export type SwitchChoice = { profileId: string; preset: PresetId };

export default function AgentSwitcher({
  preset,
  profileId,
  profiles,
  onSelect,
  onAdd,
}: {
  preset: PresetId;
  profileId: string;
  profiles: AgentProfile[];
  onSelect: (choice: SwitchChoice) => void;
  onAdd: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const account = profiles.find((item) => item.id === profileId) ?? null;
  const current = agentInfo(account?.agentId ?? preset);
  const CurrentIcon = current.icon;
  const detail = account ? envEntries(account.env)[0] : undefined;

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

  const groups = presets
    .filter(
      (item) =>
        item.id !== "custom" ||
        item.id === preset ||
        profiles.some((profile) => profile.agentId === "custom"),
    )
    .map((item) => ({ preset: item, items: profiles.filter((p) => p.agentId === item.id) }));

  function choose(choice: SwitchChoice) {
    onSelect(choice);
    setOpen(false);
  }

  return (
    <div className="switcher" ref={wrap}>
      <button
        type="button"
        className="switcher-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        title={detail ? `${account?.label} · ${detail[0]}=${detail[1]}` : "Switch account or CLI"}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="agent-ico small">
          <CurrentIcon />
        </span>
        <span className="sw-label">
          <small>{account ? "Account" : "Your agent"}</small>
          <strong>{account?.label ?? current.label}</strong>
        </span>
        <ChevronDown />
      </button>
      {open && (
        <div className="menu" role="listbox" aria-label="Choose an account">
          {groups.map((group) => {
            const Icon = agentInfo(group.preset.id).icon;
            return (
            <div className="menu-group" key={group.preset.id} role="group" aria-label={group.preset.label}>
              <small className="menu-group-head">{group.preset.label}</small>
              {group.items.length === 0 ? (
                <button
                  type="button"
                  role="option"
                  aria-selected={preset === group.preset.id && !profileId}
                  className={preset === group.preset.id && !profileId ? "sel" : ""}
                  onClick={() => choose({ profileId: "", preset: group.preset.id })}
                >
                  <Icon />
                  <span>
                    <strong>Preset default</strong>
                    <small>{group.preset.command || "No saved account yet"}</small>
                  </span>
                </button>
              ) : (
                group.items.map((profile) => {
                  const [entry] = envEntries(profile.env);
                  return (
                    <button
                      type="button"
                      key={profile.id}
                      role="option"
                      aria-selected={profile.id === profileId}
                      className={profile.id === profileId ? "sel" : ""}
                      onClick={() => choose({ profileId: profile.id, preset: group.preset.id })}
                    >
                      <Icon />
                      <span>
                        <strong>{profile.label}</strong>
                        <small>{entry ? `${entry[0]}=${entry[1]}` : profile.command}</small>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
            );
          })}
          <button
            type="button"
            className="menu-add"
            onClick={() => {
              setOpen(false);
              onAdd();
            }}
          >
            <Plus />
            Add account
          </button>
          <p className="menu-note">
            Switching restarts the terminal with that account's command and config folder, and
            clears the chat view.
          </p>
        </div>
      )}
    </div>
  );
}
