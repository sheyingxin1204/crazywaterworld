export interface HomeControl {
  key: string;
  label: string;
  enabled: boolean;
  blockedBy?: string[];
  configurationNote?: string;
  group?: string;
  gates?: string[];
  observation?: { state?: string; text?: string };
}

export function selectedActions<T extends HomeControl>(controls: T[]) {
  return controls.filter(
    (t) =>
      t.enabled &&
      t.group !== "总控制" &&
      !/^(控制项|分组控制)/.test(t.observation?.text ?? ""),
  );
}
