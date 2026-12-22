import { memo } from "react";
import { inert } from "./inert";
import type { SymbolSpan } from "./structure";

const keywords = new Set(
  (
    "as async await break case catch class const continue def default defer del do else enum " +
    "except export extends false False finally fn for from func function go if impl import in " +
    "interface let match mod move mut new nil None nonlocal null package pass private pub public " +
    "raise range ref return self Self static struct super switch throw trait true True try type " +
    "use val var void where while with yield"
  ).split(" "),
);
const tokens =
  /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\/.*|#.*|\/\*.*?\*\/|\b(?:0[xX][\da-fA-F_]+|\d[\d_]*(?:\.\d[\d_]*)?)\b|[\p{L}_$][\p{L}\p{N}_$]*)/gu;

function tokenClass(token: string, python: boolean, rest: string) {
  const first = token[0] ?? "";
  if ((first === "#" && python) || (first === "/" && !python)) return "comment";
  if (first === '"' || first === "'" || first === "`") return "string";
  if (/\d/u.test(first)) return "number";
  if (keywords.has(token)) return "keyword";
  if (/^\s*\(/u.test(rest)) return "call";
  return "";
}

/** Colour ordinary lexical tokens in the visible lines. All source remains
 * plain React text, including markup, unfamiliar syntax and binary escapes,
 * and characters that would be invisible or reorder the line are shown as
 * escapes (see `inert`). */
export const SyntaxLine = memo(function SyntaxLine({
  text,
  language,
  number,
  names,
  onPreview,
}: {
  text: string;
  language: string;
  number?: number;
  names?: ReadonlyMap<string, SymbolSpan | null>;
  onPreview?: (declaration: SymbolSpan, anchor: HTMLButtonElement) => void;
}) {
  const line = inert(text.replace(/\r$/u, "")) || " ";
  if (
    line.length > 8192 ||
    !["JavaScript", "TypeScript", "Rust", "Go", "Python", "Java"].includes(language)
  )
    return line;
  const python = language === "Python";
  const spans = [];
  let end = 0;
  for (const match of line.matchAll(tokens)) {
    const word = match[0],
      at = match.index;
    const kind = tokenClass(word, python, line.slice(at + word.length, at + word.length + 12));
    if (!kind) continue;
    if (end < at) spans.push(line.slice(end, at));
    const declaration = kind === "call" && names?.get(word);
    if (
      declaration &&
      declaration.start !== number &&
      onPreview &&
      !/(?:(?<!\.)\.|::)\s*$/u.test(line.slice(0, at))
    ) {
      spans.push(
        <button
          type="button"
          key={at}
          className="source-call"
          title={`Preview local declaration at L${declaration.start}`}
          aria-label={`Preview local declaration of ${word}`}
          onClick={(e) => onPreview(declaration, e.currentTarget)}
        >
          {word}
        </button>,
      );
    } else
      spans.push(
        <span key={at} className={`syntax-${kind}`}>
          {word}
        </span>,
      );
    end = at + word.length;
  }
  spans.push(line.slice(end));
  return spans;
});
