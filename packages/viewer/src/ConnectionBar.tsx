import { useEffect, useId, useRef, useState } from "react";
import type { Connection } from "./map/canvas";
import { Search } from "./Search";
import { OUTLINE_PAGE } from "./structure";

export function ConnectionBar({
  file,
  other,
  incoming,
  paths,
  related,
  filter,
  connection,
  loading,
  onBack,
  onChange,
}: {
  file: string;
  other: string;
  incoming: boolean;
  paths: string[];
  related: number[];
  filter: string;
  connection: Connection | null;
  loading: boolean;
  onBack: () => void;
  onChange: (path: string, filter?: string) => void;
}) {
  const back = useRef<HTMLButtonElement>(null);
  const fullPathsButton = useRef<HTMLButtonElement>(null);
  const [fullPaths, setFullPaths] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const detailId = useId();
  useEffect(() => {
    back.current?.focus();
  }, []);
  function display(path: string) {
    const slash = path.lastIndexOf("/");
    return slash < 0 ? path : `${path.slice(slash + 1)} · ${path.slice(0, slash)}`;
  }
  const selected = <strong title={file}>{display(file)}</strong>;
  const choices =
    related.length > OUTLINE_PAGE ? (
      <button
        type="button"
        className="choose-connection"
        aria-haspopup="dialog"
        aria-label={incoming ? "Choose importing file" : "Choose imported file"}
        title={other}
        onClick={() => setChoosing(true)}
      >
        {display(other)} ▾
      </button>
    ) : (
      <select
        aria-label={incoming ? "Importing file" : "Imported file"}
        title={other}
        value={other}
        onChange={(e) => onChange(e.target.value)}
      >
        {!connection && <option value={other}>{other}</option>}
        {related.map((id) => (
          <option key={id} value={paths[id]}>
            {display(paths[id] ?? "")}
          </option>
        ))}
      </select>
    );
  const endpointLabel = (label: string, canChoose: boolean) =>
    canChoose && related.length > 1 ? (
      <button
        type="button"
        className="path-choice"
        aria-haspopup="dialog"
        aria-label={`Choose ${label.toLowerCase()}`}
        onClick={() => setChoosing(true)}
      >
        {label}
      </button>
    ) : (
      label
    );
  return (
    <section
      className="connection-bar"
      aria-label="Import connection"
      onKeyDown={(event) => {
        if (choosing) {
          event.stopPropagation();
          return;
        }
        if (event.key === "Escape" && fullPaths) {
          event.preventDefault();
          event.stopPropagation();
          setFullPaths(false);
          fullPathsButton.current?.focus();
        }
      }}
    >
      <button type="button" ref={back} onClick={onBack}>
        ← Structure
      </button>
      <button
        type="button"
        aria-expanded={fullPaths}
        aria-controls={detailId}
        ref={fullPathsButton}
        onClick={() => setFullPaths(!fullPaths)}
      >
        Full paths <span aria-hidden="true">{fullPaths ? "▴" : "▾"}</span>
      </button>
      {fullPaths ? (
        <section
          id={detailId}
          className="connection-paths"
          aria-label="Full connection paths"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: This reading region can scroll when height is limited.
          tabIndex={0}
        >
          <dl>
            <dt>{endpointLabel("Importing file", incoming)}</dt>
            <dd>{incoming ? other : file}</dd>
            <dt>{endpointLabel("Imported file", !incoming)}</dt>
            <dd>{incoming ? file : other}</dd>
          </dl>
        </section>
      ) : (
        <div id={detailId} className="connection-names">
          {incoming ? choices : selected}
          <span>
            imports <b aria-hidden="true">→</b>
          </span>
          {incoming ? selected : choices}
        </div>
      )}
      {choosing && (
        <Search
          scope={incoming ? "importing files" : "imported files"}
          initial={filter}
          items={related.map((id) => {
            const path = paths[id] ?? "";
            return { path, name: path.split("/").at(-1) ?? path, kind: "File", folder: false };
          })}
          onClose={() => setChoosing(false)}
          onPick={(d, query) => {
            setChoosing(false);
            onChange(d.path, query);
          }}
        />
      )}
      {connection && (connection.from.noArea || connection.to.noArea) && (
        <small role="status" className="connection-area-note">
          {[
            connection.from.noArea && `Importing file: ${connection.from.noArea}. No map area.`,
            connection.to.noArea && `Imported file: ${connection.to.noArea}. No map area.`,
          ]
            .filter(Boolean)
            .join(" ")}
        </small>
      )}
      {!connection && (
        <small role="status">
          {loading ? "Reading local imports…" : "No resolved import between these files."}
        </small>
      )}
    </section>
  );
}
