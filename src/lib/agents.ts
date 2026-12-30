import {
  Asterisk,
  Bot,
  Box,
  GitBranch,
  Hexagon,
  Orbit,
  Rocket,
  Shell,
  Terminal,
  type LucideIcon,
} from "lucide-react";
import { presetInfo, presets, type PresetId } from "./profiles";

export type AgentInfo = {
  key: PresetId;
  label: string;
  subtitle: string;
  /** CLI typed into the local shell; absent for a custom command line. */
  command?: string;
  placeholder: string;
  /** First-run hint when the CLI is missing from PATH. */
  setup?: string;
  /** Full-screen terminal UI: show the live terminal in the chat pane. */
  tui?: boolean;
  icon: LucideIcon;
};

const iconByPreset: Record<PresetId, LucideIcon> = {
  claude: Asterisk,
  codex: Hexagon,
  opencode: Box,
  ollama: Bot,
  openrouter: Bot,
  opendevin: Rocket,
  copilot: GitBranch,
  antigravity: Orbit,
  freebuff: Shell,
  custom: Terminal,
};

/** Presets live in ./profiles; this adds the icon the UI needs. */
export const agentList: AgentInfo[] = presets.map((preset) => ({
  key: preset.id,
  label: preset.label,
  subtitle: preset.subtitle,
  command: preset.command || undefined,
  placeholder: preset.placeholder,
  setup: preset.setup,
  tui: preset.tui,
  icon: iconByPreset[preset.id],
}));

export const pickableAgents = agentList.filter((agent) => agent.key !== "custom");

export function agentInfo(key: PresetId): AgentInfo {
  return agentList.find((agent) => agent.key === key) ?? agentList[agentList.length - 1];
}

export const icons = iconByPreset;

/** The command line typed into the local shell to start the selected agent. */
export function agentCommand(key: PresetId, custom: string) {
  if (key === "custom") return custom.trim();
  return presetInfo(key).command;
}
