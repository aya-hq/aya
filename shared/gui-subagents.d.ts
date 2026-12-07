import type { GuiProgress } from './gui-progress';

export type GuiSubagentStatus = 'starting' | 'running' | 'completed' | 'stopped' | 'failed';
export type GuiSubagentMessageMode = 'direct' | 'via-parent';

export interface GuiSubagentSummary {
  id: string;
  name: string;
  status: GuiSubagentStatus;
  canStop: boolean;
  messageMode?: GuiSubagentMessageMode;
  activity?: string;
  progress?: GuiProgress;
  revision: number;
}

export interface GuiSubagentEntry {
  id: string;
  kind: 'assistant' | 'tool' | 'user' | 'relay' | 'result';
  text: string;
}

export interface GuiSubagentDetail {
  agent: GuiSubagentSummary;
  task: string;
  entries: GuiSubagentEntry[];
  output: string;
}

export interface GuiSubagentList {
  version: number;
  agents: GuiSubagentSummary[];
}
