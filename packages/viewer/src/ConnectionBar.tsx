import { useEffect, useRef } from "react";

export function ConnectionBar({
  file,
  other,
  incoming,
  paths,
  related,
  valid,
  loading,
  onBack,
  onChange,
}: {
  file: string;
  other: string;
  incoming: boolean;
  paths: string[];
  related: number[];
  valid: boolean;
  loading: boolean;
  onBack: () => void;
  onChange: (path: string) => void;
}) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    back.current?.focus();
  }, []);
  function display(path: string) {
    const slash = path.lastIndexOf("/");
    return slash < 0 ? path : `${path.slice(slash + 1)} · ${path.slice(0, slash)}`;
  }
  const selected = <strong title={file}>{display(file)}</strong>;
  const choices = (
    <select
      aria-label={incoming ? "Importing file" : "Imported file"}
      title={other}
      value={other}
      onChange={(e) => onChange(e.target.value)}
    >
      {!valid && <option value={other}>{other}</option>}
      {related.map((id) => (
        <option key={id} value={paths[id]}>
          {display(paths[id] ?? "")}
        </option>
      ))}
    </select>
  );
  return (
    <section className="connection-bar" aria-label="Import connection">
      <button type="button" ref={back} onClick={onBack}>
        ← Structure
      </button>
      <div className="connection-names">
        {incoming ? choices : selected}
        <span>
          imports <b aria-hidden="true">→</b>
        </span>
        {incoming ? selected : choices}
      </div>
      {!valid && (
        <small role="status">
          {loading ? "Reading local imports…" : "No resolved import between these files."}
        </small>
      )}
    </section>
  );
}
