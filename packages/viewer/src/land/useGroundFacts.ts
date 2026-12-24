import { useEffect, useMemo, useState } from "react";
import type { Bundle } from "../bundle/data";
import { loadSurviving } from "../bundle/load";
import { type Land, loadLand, offersLand } from "./data";
import { factsFromCounts, factsFromLand, type GroundFacts } from "./ground";

export interface GroundState {
  facts: GroundFacts;
  /** The origins of the lines, if this bundle has them. */
  land: Land | null;
  /** The facts are on their way. Until then `facts` knows nothing. */
  reading: boolean;
  /** They should have come and did not. */
  failed: boolean;
  /** They did not come because the program that draws this page no longer answers. */
  stopped?: boolean;
}

/**
 * Fetches what the ground shows, after the land itself. `land.json` knows every line. Bundles
 * without it, or with a damaged one, have at least the agent-attributed lines of every file, which
 * is enough for the fog.
 */
export function useGroundFacts({ files, manifest }: Bundle, bundleUrl: URL): GroundState {
  const [state, setState] = useState<GroundState | null>(null);
  // A static export carries the totals per file in files.json already.
  const known = useMemo(() => factsFromCounts(files), [files]);
  const { options } = manifest;
  const byLine = offersLand(options);
  const byFile = options.live_origins === true;
  useEffect(() => {
    if (!byLine && !byFile) return;
    const end = new AbortController();
    const { signal } = end;
    const counts = async (): Promise<GroundState> => {
      if (known.source === "counts")
        return { facts: known, land: null, reading: false, failed: false };
      if (!byFile) throw Error("There are no totals per file.");
      const columns = await loadSurviving(bundleUrl, files.lines, signal);
      const facts = factsFromCounts({ ...files, ...columns });
      return { facts, land: null, reading: false, failed: false };
    };
    const lines = async (): Promise<GroundState> => {
      const land = await loadLand(bundleUrl, files, signal);
      return { facts: factsFromLand(files, land), land, reading: false, failed: false };
    };
    // The counts per file are true as well. They only know less, and the words around the map say so.
    const countsInstead = async (): Promise<GroundState> => {
      const state = await counts();
      return { ...state, facts: { ...state.facts, datesLost: true } };
    };
    (byLine ? lines().catch(countsInstead) : counts())
      .catch((error: unknown): GroundState => {
        // fetch() throws a TypeError if nobody answers. An answer that is wrong gives other errors.
        const stopped = byFile && error instanceof TypeError;
        return { facts: known, land: null, reading: false, failed: true, stopped };
      })
      .then((next) => {
        if (!signal.aborted) setState(next);
      });
    return () => end.abort();
  }, [byLine, byFile, bundleUrl, files, known]);
  return state ?? { facts: known, land: null, reading: byLine || byFile, failed: false };
}
