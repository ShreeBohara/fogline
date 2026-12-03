import { expect, it } from "vitest";
import { fileLabelColor, missingColor, ramps, rgb } from "./colors";

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

it("keeps the label and selection mark legible on every file fill", () => {
  for (const fill of [...ramps.share, ...ramps.churn, missingColor]) {
    const a = luminance(fill);
    const b = luminance(fileLabelColor(fill));
    expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), fill).toBeGreaterThanOrEqual(4.5);
  }
});
