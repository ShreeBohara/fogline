/**
 * Repository text (names, paths, code) is shown exactly as written and never
 * acts on the page. React already keeps it from becoming markup. This makes
 * the characters that are invisible or that reorder what is shown visible
 * as escapes, the way the terminal shows them: control characters, and the
 * direction marks a file can use to make code read differently from how it
 * runs. Line feeds and tabs stay, and so does the carriage return of a CRLF
 * line ending.
 */
function hidden(code: number) {
  return (
    (code < 0x20 && code !== 0x09 && code !== 0x0a) ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x061c ||
    code === 0x200e ||
    code === 0x200f ||
    code === 0x2028 ||
    code === 0x2029 ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}

export function inert(text: string): string {
  let shown = "";
  let index = 0;
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    const lineEnding = code === 0x0d && text[index + 1] === "\n";
    shown += hidden(code) && !lineEnding ? `\\u{${code.toString(16)}}` : character;
    index += character.length;
  }
  return shown;
}
