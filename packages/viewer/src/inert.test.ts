import { describe, expect, it } from "vitest";
import { inert } from "./inert";

describe("inert", () => {
  it("shows control characters and direction marks as escapes", () => {
    const hostile = "a\u001b[2J\u009b31m\u202ereversed\u2066\u007f";
    expect(inert(hostile)).toBe("a\\u{1b}[2J\\u{9b}31m\\u{202e}reversed\\u{2066}\\u{7f}");
  });

  it("keeps ordinary text, tabs, line feeds and CRLF line endings", () => {
    const code = "if x:\r\n\treturn 'é ✓ 日本'\n";
    expect(inert(code)).toBe(code);
    expect(inert("lone\rreturn")).toBe("lone\\u{d}return");
  });
});
