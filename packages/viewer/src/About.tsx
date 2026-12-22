import { useEffect, useRef, useState } from "react";
import caveats from "./bundle/caveats.json";
import { formatDate } from "./facts";

export function About({
  caveatIds,
  date,
  onClose,
}: {
  caveatIds: string[];
  date: number;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [copyStatus, setCopyStatus] = useState("");
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog className="about" ref={ref} onCancel={onClose} aria-label="About this data">
      <header>
        <h2>About this data</h2>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </header>
      <h3>What the fog measures</h3>
      <p>
        A pass records one tested behavior for the selected function. A human authorship record
        gives partial credit for those lines. An independent review gives weaker file-wide evidence
        that fades with age. Unsigned edits contribute zero. The clock for reviews is the scanned
        revision on {formatDate(date)} UTC. Someone may understand code without leaving a record.
      </p>
      <h3>Reading history</h3>
      <p>
        Playback colours today’s paths by the cumulative share of agent-attributed additions through
        the selected month. Lines later removed are included. Source shows the pinned revision.
      </p>
      <h3>Explore with the keyboard</h3>
      <p>
        Press / to find a folder, file or symbol. Use the arrow keys and Enter to open a result. Tab
        to the map and use the arrow keys to browse its visible territories. Enter opens one. Escape
        closes the reader or moves up. Press 0 to return to the repository. Keys 1–6 select added
        lines, churn, surviving lines, evidence, risk and ownership.
      </p>
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(location.href);
            setCopyStatus("Link copied.");
          } catch {
            setCopyStatus("Copy this view’s URL from your address bar.");
          }
        }}
      >
        Copy link to this view
      </button>{" "}
      <span role="status">{copyStatus}</span>
      <h3>Scan caveats</h3>
      <ul>
        {caveatIds.map((c) => (
          <li key={c}>{Object.hasOwn(caveats, c) ? caveats[c as keyof typeof caveats] : c}</li>
        ))}
      </ul>
    </dialog>
  );
}
