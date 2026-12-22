import { useLayoutEffect, useRef } from "react";
import { SyntaxLine } from "./SyntaxLine";
import type { SymbolSpan } from "./structure";
import "./declaration-preview.css";

export type CallSelection = {
  declaration: SymbolSpan;
  from: number;
  anchor: HTMLButtonElement;
};

export function DeclarationPreview({
  selection,
  lines,
  language,
  onClose,
  onOpen,
}: {
  selection: CallSelection;
  lines: string[];
  language: string;
  onClose: () => void;
  onOpen: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { declaration, anchor } = selection;
  useLayoutEffect(() => {
    const sheet = dialog.current;
    if (!sheet) return;
    sheet.showModal();
    const position = () => {
      const source = anchor.getBoundingClientRect();
      const box = sheet.getBoundingClientRect();
      const left = Math.max(8, Math.min(source.left, window.innerWidth - box.width - 8));
      const below = source.bottom + 6;
      const top =
        below + box.height <= window.innerHeight - 8 ? below : source.top - box.height - 6;
      sheet.style.left = `${left}px`;
      sheet.style.top = `${Math.max(8, top)}px`;
    };
    position();
    window.addEventListener("resize", position);
    return () => {
      window.removeEventListener("resize", position);
      sheet.close();
    };
  }, [anchor]);
  const excerpt = [];
  for (
    let line = declaration.start;
    line <= Math.min(declaration.end, declaration.start + 4);
    line++
  ) {
    excerpt.push(
      <code key={line}>
        <SyntaxLine text={lines[line - 1] ?? ""} language={language} />
      </code>,
    );
  }
  return (
    <dialog
      ref={dialog}
      className="declaration-preview"
      aria-label={`Local declaration of ${declaration.name}`}
      onCancel={onClose}
      onKeyDown={(event) => {
        if (event.key === "Escape") event.stopPropagation();
      }}
    >
      <header>
        <strong>{declaration.name}</strong>
        <span>
          L{declaration.start}–{declaration.end}
        </span>
        <button type="button" aria-label="Close declaration preview" onClick={onClose}>
          ×
        </button>
      </header>
      <pre>{excerpt}</pre>
      <button type="button" onClick={onOpen}>
        Open declaration at line {declaration.start}
      </button>
    </dialog>
  );
}
