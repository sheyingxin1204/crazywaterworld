import type { StoreApi } from "zustand/vanilla";
import type { HomeControl } from "../contracts/home";

interface Player {
  playerId?: string | number | null;
  worldId?: string | number | null;
  bornWorldId?: string | number | null;
  nickname?: string | null;
  worldName?: string | null;
  level?: number | null;
}

export interface ConsoleState {
  currentAccountId: string | null;
  disconnected: Set<string>;
  accountIds: string[];
  accountsById: Record<
    string,
    {
      id: string;
      title?: string;
      label?: string | null;
      lastSeen?: Player | null;
      loginWorldName?: string | null;
      status?: Record<string, unknown>;
    }
  >;
  gameByAccount: Record<
    string,
    {
      overview?: { player?: Player };
      loop?: {
        controls?: HomeControl[];
        running?: boolean;
        settingsRevision?: number;
        completed?: number;
        settingsRecovery?: { required?: boolean };
      };
    }
  >;
  view: {
    page: string;
    area?: string;
    resource: string;
    logAccount: string;
    logGroup: string;
    onlyIssues: boolean;
    loginSettingsAccountId: string | null;
  };
  slices: Record<string, unknown>;
  actions: {
    setView(patch: Partial<ConsoleState["view"]>): void;
    patchSlice(key: string, patch: object): void;
  };
}

declare global {
  interface Window {
    cwConsoleStore: StoreApi<ConsoleState>;
  }
}

export function getConsoleStore(): StoreApi<ConsoleState> {
  if (!window.cwConsoleStore)
    throw new Error("控制台状态尚未初始化，请刷新页面");
  return window.cwConsoleStore;
}
