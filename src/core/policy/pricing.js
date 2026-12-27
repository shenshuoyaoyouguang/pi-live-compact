// Derived from Penro Loop v1.2.0 by Xiangjin Xie (muzhi-xie/penro-loop).
// Apache-2.0, see NOTICE and LICENSE-PENRO. Adapted for DSH Live Compact.

export const DEFAULT_ACTIVE_WORK_HYSTERESIS = 2;

export function resolvePreset(value = "latest") {
  if (value === "vnext") return "latest";
  if (value === "latest" || value === "paper-v1" || value === "experimental") return value;
  throw Error("Unknown preset. Choose latest, vnext, experimental or paper-v1.");
}
