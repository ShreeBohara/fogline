import type { ReactNode } from "react";
import { num, quantity } from "./facts";
export type Counts = { scored: number; mapped: number; included: number; tracked: number };
export function ScopeCounts({
  counts,
  label,
  zero = false,
}: {
  counts: Counts;
  label?: ReactNode;
  zero?: boolean;
}) {
  const { scored, mapped, included, tracked } = counts;
  return (
    <details className="scope-counts">
      <summary>
        {label ?? `${num(scored)} scored · ${num(included)} included · ${num(tracked)} tracked`}
      </summary>
      <div>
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
