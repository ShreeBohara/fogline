import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import type { PracticeRange } from "./useProofs";
import "./scope.css";
import { num, quantity } from "./facts";
export type Counts = { scored: number; mapped: number; included: number; tracked: number };
export type EvidenceFile = { path: string; score: string; href: string; practice?: PracticeRange };

const PAGE_SIZE = 6;
export function EvidenceFiles({
  files,
  entry,
  onFollow,
}: {
  files: number[];
  entry: (file: number) => EvidenceFile;
  onFollow: (link: HTMLAnchorElement) => void;
}) {
  const [requested, setPage] = useState(0);
  const page = Math.min(requested, Math.max(0, Math.ceil(files.length / PAGE_SIZE) - 1));
  const start = page * PAGE_SIZE;
  return (
    <section className="recorded-files" aria-label="Files with recorded evidence">
      <strong>Files with recorded evidence</strong>
      <ul>
        {files.slice(start, start + PAGE_SIZE).map((id) => {
          const { href, path, score, practice } = entry(id);
          return (
            <li key={id}>
              <a
                href={href}
                onClick={(e) => {
                  if (
                    e.defaultPrevented ||
                    e.button !== 0 ||
                    e.metaKey ||
                    e.ctrlKey ||
                    e.shiftKey ||
                    e.altKey
                  )
                    return;
                  onFollow(e.currentTarget);
                  const disclosure = e.currentTarget.closest("details");
                  if (disclosure) disclosure.open = false;
                }}
              >
                <b>{path}</b>
                <small>
                  {practice ? (
                    <>
                      Practiced {practice.symbol && <>{practice.symbol}() · </>}L{practice.first}–
                      {practice.last}
                    </>
                  ) : (
                    "File evidence"
                  )}
                  {" · "}
                  {score}/100
                </small>
              </a>
            </li>
          );
        })}
      </ul>
      {files.length > PAGE_SIZE && (
        <nav aria-label="Recorded evidence pages">
          <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          <span role="status">
            {num(start + 1)}–{num(Math.min(files.length, start + PAGE_SIZE))} of {num(files.length)}
          </span>
          <button
            type="button"
            disabled={start + PAGE_SIZE >= files.length}
            onClick={() => setPage(page + 1)}
          >
            Next
          </button>
        </nav>
      )}
    </section>
  );
}

export function ScopeCounts({
  counts,
  label,
  zero = false,
  children,
  readerOpen = false,
}: {
  counts: Counts;
  label?: ReactNode;
  zero?: boolean;
  children?: ReactNode;
  readerOpen?: boolean;
}) {
  const { scored, mapped, included, tracked } = counts;
  const disclosure = useRef<HTMLDetailsElement>(null);
  const [visited, setVisited] = useState(false);
  useLayoutEffect(() => {
    // A history Forward visit can reopen a reader without a link click.
    if (readerOpen && disclosure.current) disclosure.current.open = false;
  }, [readerOpen]);
  return (
    <details
      className="scope-counts"
      ref={disclosure}
      onToggle={(e) => {
        // Keep its page and return-focus link after the first visit.
        if (e.currentTarget.open) setVisited(true);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !e.currentTarget.open) return;
        e.stopPropagation();
        e.currentTarget.open = false;
        e.currentTarget.querySelector("summary")?.focus();
      }}
    >
      <summary>
        {label ?? `${num(scored)} scored · ${num(included)} included · ${num(tracked)} tracked`}
      </summary>
      <div>
        {visited && children}
        {zero && (
          <section>
            <strong>How to add evidence</strong>
            <p>
              In a local map, choose <b>Practice this function</b> when a test is known, or{" "}
              <b>Check for an exercise</b> to look for one. A passing project test credits the
              practiced source range.
            </p>
            <p>
              Explicit human authorship and an independent review trailer also contribute to a
              file’s score.
            </p>
          </section>
        )}
        <strong>Files in the current tree</strong>
        <p>
          Of {quantity(tracked, "tracked path")} here, the active filters include {num(included)} in
          Files.
        </p>
        <p>
          {quantity(mapped, "nonempty text file")} {mapped === 1 ? "has" : "have"} map area.{" "}
          {num(scored)} {scored === 1 ? "has" : "have"} an evidence score.
        </p>
        {label && <p>Mist drifts across files. Each scored file has one evidence value.</p>}
        {included > mapped && (
          <p>
            {quantity(included - mapped, "included path")}{" "}
            {included - mapped === 1 ? "has" : "have"} no tile. Binary files, empty files and
            symbolic links appear in Files.
          </p>
        )}
      </div>
    </details>
  );
}
