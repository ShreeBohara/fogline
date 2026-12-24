import { useEffect, useMemo, useRef, useState } from "react";
import type { Bundle } from "../bundle/data";
import { Engine, type Outlook } from "./engine";
import type { GroundFacts, Tally } from "./ground";
import "./land.css";
import { LandInfo } from "./LandInfo";
import { Legend } from "./Legend";
import type { Parcel } from "./parcels";
import { useGroundFacts } from "./useGroundFacts";
import { details, sentence, spoken } from "./words";

/** The repository as land seen from the air. The engine draws; this puts the words around it. */
export function Land({ data, bundleUrl }: { data: Bundle; bundleUrl: URL }) {
  const { files, manifest } = data;
  const ground = useRef<HTMLCanvasElement>(null);
  const paper = useRef<HTMLCanvasElement>(null);
  const engine = useRef<Engine | null>(null);
  const [outlook, setOutlook] = useState<Outlook>({ path: [], depth: 0, still: false });
  const [info, setInfo] = useState(false);
  const [broken, setBroken] = useState<{ error: unknown } | null>(null);
  const { facts, land, reading, failed, stopped } = useGroundFacts(data, bundleUrl);
  // An error between two frames is out of React's sight. Thrown again here, it ends in Trouble.tsx.
  if (broken) throw broken.error;

  useEffect(() => {
    if (!ground.current || !paper.current) return;
    const made = new Engine(ground.current, paper.current, files, setOutlook, (error) =>
      setBroken({ error }),
    );
    engine.current = made;
    window.__kenmapLand = made;
    return () => {
      engine.current = null;
      made.dispose();
    };
  }, [files]);
  useEffect(() => {
    // Without any facts the land stays bare. The sentence says why.
    if (!reading && facts.source !== "none") engine.current?.setFacts(facts, land);
  }, [facts, land, reading]);

  const withoutHistory = manifest.options.history === "none";
  const words = useMemo(
    () => sentence(facts, { reading, failed, stopped, withoutHistory }),
    [facts, reading, failed, stopped, withoutHistory],
  );
  const { path, depth, still } = outlook;
  const go = (act: (e: Engine) => void) => {
    if (!engine.current) return;
    act(engine.current);
    engine.current.wake();
    ground.current?.focus({ preventScroll: true });
  };

  return (
    <main className="land" data-depth={depth}>
      {/* biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: the map takes keys of its own. */}
      <canvas
        className="land-ground"
        ref={ground}
        tabIndex={0}
        role="application"
        aria-label={`Map of ${manifest.repo.name}. Enter or plus goes down, Escape goes back up, the arrow keys move.`}
      />
      {/* biome-ignore lint/a11y/noAriaHiddenOnFocusable: without a tabindex nothing can focus it. */}
      <canvas className="land-names" ref={paper} aria-hidden="true" />
      <div className="land-shade top" />
      <div className="land-shade foot" />
      <header>
        <h1 data-words>{manifest.repo.name}</h1>
        <p data-words role="status" aria-label={spoken(words)}>
          {words.before}
          <b>{words.number}</b>
          {words.after}
        </p>
        {depth > 0 && (
          <nav data-words aria-label="Where you are">
            <button type="button" onClick={() => go((e) => e.mover.flyHome())}>
              {manifest.repo.name}
            </button>
            {path.map((parcel) => (
              <span key={parcel.path}>
                <i aria-hidden="true">/</i>
                <button type="button" onClick={() => go((e) => e.mover.flyTo(parcel))}>
                  {parcel.name}
                </button>
              </span>
            ))}
            <Details parcel={path.at(-1)} facts={reading ? null : facts} />
          </nav>
        )}
      </header>
      <div className="land-corner" data-words>
        <button type="button" onClick={() => setInfo(true)} aria-label="How to read this map">
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <circle cx="10" cy="10" r="8.2" />
            <path d="M10 9.2v5M10 6v.2" />
          </svg>
        </button>
        <span className="land-mark">
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M3 6.2q3.5-3 7 0t7 0M3 10.4q3.5-3 7 0t7 0M3 14.6q3.5-3 7 0t7 0" />
          </svg>
          Kenmap
        </span>
      </div>
      <footer>
        <Legend facts={facts} reading={reading} />
        <p className="land-hint" data-words>
          {still ? (
            <>
              A still picture. The moving map
              <br />
              needs WebGL2, which is off here.
            </>
          ) : facts.total.every((lines) => lines === 0) ? null : depth === 0 ? (
            <>
              Scroll or click
              <br />
              to go down
            </>
          ) : (
            <>
              Scroll back or press Esc
              <br />
              to come up
            </>
          )}
        </p>
      </footer>
      {info && (
        <LandInfo
          manifest={manifest}
          facts={facts}
          bare={!reading && facts.source === "none"}
          capped={engine.current?.capped() ?? []}
          onClose={() => setInfo(false)}
        />
      )}
    </main>
  );
}

/** Numbers for the folder or file in view, and a word if its area isn't its length. */
function Details({ parcel, facts }: { parcel: Parcel | undefined; facts: GroundFacts | null }) {
  if (!parcel) return null;
  const tally = facts && facts.source !== "none" ? tallyOf(parcel, facts) : null;
  return (
    <small>
      {details(parcel.lines, tally, facts?.source === "counts")}
      {parcel.capped && " · drawn smaller than its length, so that it leaves room for the rest"}
    </small>
  );
}

function tallyOf(parcel: Parcel, facts: GroundFacts): Tally {
  if (parcel.file !== null) return facts.files[parcel.file] ?? [0, 0, 0];
  const sum: Tally = [0, 0, 0];
  for (const kid of parcel.kids) {
    const [clear, haze, fog] = tallyOf(kid, facts);
    sum[0] += clear;
    sum[1] += haze;
    sum[2] += fog;
  }
  return sum;
}
