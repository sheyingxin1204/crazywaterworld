export function navigate(target: string) {
  document
    .querySelector<HTMLButtonElement>(
      `#tabs [data-tab="${target}"], [data-resource-tab="${target}"]`,
    )
    ?.click();
}

export function openOverview(area: string) {
  document
    .getElementById("island-root")
    ?.dispatchEvent(new CustomEvent("overview-area", { detail: area }));
}
