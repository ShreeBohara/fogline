import { useEffect, useMemo, useState } from "react";
import { readStructure, type Structure } from "../structure";
import type { Bundle, SurvivingColumns } from "./data";
import { loadSurviving } from "./load";

/** Large optional indices arrive after the core map. Each request belongs to this pinned bundle. */
export function useMapIndices(data: Bundle, bundleUrl: URL, wantStructure: boolean) {
  const { manifest: m, timeline } = data;
  const [origins, setOrigins] = useState<SurvivingColumns | "error" | null>(null);
  const [structure, setStructure] = useState<Structure | null>(null);
  const [structureError, setStructureError] = useState(false);
  const options = m.options;
  const indexing = options.structure === true && wantStructure && !structure && !structureError;
  const guidePending = !!timeline.regions && indexing;
  const files = useMemo(
    () => (origins && origins !== "error" ? { ...data.files, ...origins } : data.files),
    [data.files, origins],
  );
  useEffect(() => {
    const a = new AbortController();
    if (options.live_origins)
      loadSurviving(bundleUrl, data.files.lines, a.signal).then(
        (v) => {
          if (!a.signal.aborted) setOrigins(v);
        },
        () => {
          if (!a.signal.aborted) setOrigins("error");
        },
      );
    return () => a.abort();
  }, [options.live_origins, bundleUrl, data.files.lines]);
  useEffect(() => {
    if (!indexing) return;
    const a = new AbortController();
    let structureFrame = 0;
    const request = () =>
      fetch(new URL("structure.json", bundleUrl), { signal: a.signal, redirect: "error" })
        .then(async (r) => {
          if (!r.ok) throw Error();
          return readStructure(await r.json(), m.repo.head.sha, data.files.lines);
        })
        .then(
          (s) => {
            if (!a.signal.aborted) setStructure(s);
          },
          () => {
            if (!a.signal.aborted) setStructureError(true);
          },
        );
    // Leave the first paint to the map, including when a link opens the Files view.
    structureFrame = requestAnimationFrame(() => {
      structureFrame = requestAnimationFrame(request);
    });
    return () => {
      cancelAnimationFrame(structureFrame);
      a.abort();
    };
  }, [indexing, bundleUrl, data.files.lines, m.repo.head.sha]);
  useEffect(() => {
    if (!files.surviving_agent) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if (window.__fogline) {
          window.__fogline.origins = true;
          window.dispatchEvent(new Event("fogline:origins"));
        }
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [files.surviving_agent]);
  return {
    files,
    structure,
    indexing,
    guidePending,
    structureError,
    originsError: origins === "error",
  };
}
