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

export function concreteActions<T extends HomeControl>(controls: T[]) {
  return [
    ...new Map(
      controls
        .filter(
          (t) =>
            t.group !== "总控制" &&
            !/^(控制项|分组控制)/.test(t.observation?.text ?? ""),
        )
        .map((t) => [t.key, t]),
    ).values(),
  ];
}

export function selectedActions<T extends HomeControl>(controls: T[]) {
  return concreteActions(controls).filter((t) => t.enabled);
}
