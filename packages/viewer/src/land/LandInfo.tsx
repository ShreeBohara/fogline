import { useEffect, useRef } from "react";
import type { Manifest } from "../bundle/data";
import type { GroundFacts } from "./ground";
import type { Parcel } from "./parcels";

/** How to read the map, and what it can't know. */
export function LandInfo({
  manifest,
  facts,
  bare,
  capped,
  onClose,
}: {
  manifest: Manifest;
  facts: GroundFacts;
  /** Nobody knows where the lines came from, so the ground shows nothing. */
  bare: boolean;
  /** Files that are drawn smaller than their length. */
  capped: Parcel[];
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes a dialog without any code.
    <dialog
      className="land-info"
      ref={dialog}
      aria-labelledby="land-info-title"
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && dialog.current?.close()}
    >
      <div>
        <h2 id="land-info-title">How to read this map</h2>
        <p>
          Every island is a folder, every field is a file, and every furrow is a line of code. A
          longer file is a larger field.
        </p>
        {bare && (
          <p>
            <b>On this map the ground is bare</b>, because the facts about its lines are missing.
            With them it would look like this.
          </p>
        )}
        <p>
          The ground follows the commit that last changed a line, because that is what git knows. It
          doesn’t say who wrote the line.
        </p>
        <dl>
          {facts.source !== "counts" && (
            <>
              <dt>Clear</dt>
              <dd>
                The commit is older than 29 June 2021, the day the preview of GitHub Copilot came
                out, and has no agent’s mark.
              </dd>
            </>
          )}
          <dt>Haze</dt>
          <dd>
            {facts.source !== "counts"
              ? "The commit has no agent’s mark and is from that day or later, or its date can’t be read. Many tools leave no mark, so nobody can tell."
              : `The commit has no agent’s mark. ${facts.datesLost ? "The dates in this bundle could not be read" : "This bundle holds no dates"}, so older code can’t be told apart.`}
          </dd>
          <dt>Fog</dt>
          <dd>
            The commit carries the mark of an AI agent. All lines of such a commit count, including
            any a person wrote.
          </dd>
        </dl>
        {manifest.repo.shallow && (
          <p>
            This clone holds only part of the history. Lines from before that part are drawn as
            haze.
          </p>
        )}
        <p>
          Binary, generated and vendored files are left out. A very short file is drawn larger than
          it is, so that you can see it.
          {capped.length > 0 &&
            ` ${capped.length === 1 ? `${capped[0]?.path} is` : `${capped.length} very long files are`} drawn smaller, to leave room for the rest.`}
        </p>
        <p className="land-keys">
          <kbd>Enter</kbd> or <kbd>+</kbd> goes down, <kbd>Esc</kbd> or <kbd>−</kbd> comes up,{" "}
          <kbd>0</kbd> shows everything, the arrow keys move.
        </p>
        <button type="button" onClick={() => dialog.current?.close()}>
          Close
        </button>
      </div>
    </dialog>
  );
}
