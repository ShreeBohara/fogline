import { evidencePoints } from "../facts";
export type Layer = "fog" | "risk" | "ownership" | "surviving" | "share" | "churn";

const shareRamp = ["#e7edcf", "#c3dca9", "#8dbb91", "#589a85", "#327779", "#195a69", "#123c51"];

export const ramps = {
  fog: ["#65828a", "#6d8989", "#7d9589", "#91a28a", "#a7b38d", "#bac597", "#d0d5a4"],
  risk: ["#ebe9d5", "#ddd7b7", "#cfbf99", "#c4a17d", "#b18167", "#925c53", "#713e43"],
  ownership: ["#eceddf", "#cddbd3", "#abc5c1", "#8aafaf", "#729395", "#557679", "#38585d"],
  surviving: shareRamp,
  share: shareRamp,
  churn: ["#fbebcd", "#f4d69f", "#e9b977", "#d8945f", "#b86f53", "#944c4e", "#63384b"],
};
export const missingColor = "#caccce";

export function rgb(hex: string): readonly [number, number, number] {
  const color = Number.parseInt(hex.slice(1), 16);
  return [(color >> 16) & 255, (color >> 8) & 255, color & 255];
}

function luminance(hex: string): number {
  const linear = (channel: number) => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const [red, green, blue] = rgb(hex);
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

const ink = "#172e32";
const inkLuminance = luminance(ink);

export function fileLabelColor(fill: string): string {
  const background = luminance(fill) + 0.05;
  // Prefer the map's ink when it meets the 4.5:1 requirement for small text.
  if (background / (inkLuminance + 0.05) >= 4.5) return ink;
  return 1.05 / background >= background / 0.05 ? "#ffffff" : "#000000";
}

const captions: Record<Layer, string> = {
  fog: "estimated evidence",
  risk: "relative risk",
  churn: "churn intensity",
  ownership: "ownership concentration",
  surviving: "agent-attributed surviving share",
  share: "estimated agent-attributed additions",
};

export function metricSummary(layer: Layer, value?: number | null, folder = false) {
  if (value == null) return "No data";
  const units = layer === "fog" || layer === "risk" || layer === "churn" ? "/100" : "%";
  const points = layer === "fog" ? evidencePoints(value) : Math.round(value * 100);
  return `${folder ? "Area-weighted " : ""}${captions[layer]} ${points}${units}`;
}
