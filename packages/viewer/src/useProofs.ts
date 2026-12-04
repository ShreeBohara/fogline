import { useEffect, useMemo, useState } from "react";

export const proofChanged = "fogline:proof-changed";
export type PracticeRange = {
  first: number;
  last: number;
  symbol?: string;
  test?: string;
  selector?: string;
  testLine?: number;
  assertion?: string;
};
export type Starter = { file: number; symbol: string };
export type SourceStarter = Starter & { first: number };
export type AlternateSource = { symbol: string; path: string; href: string };
type Proof = PracticeRange & { file: number };

// Live URLs are loopback capabilities minted by the local server. Public and
// source-enabled static exports have no exercise execution endpoint.
export function liveDrillUrl(bundle: URL, endpoint: string) {
  if (
    bundle.origin !== window.location.origin ||
    bundle.protocol !== "http:" ||
    !["127.0.0.1", "localhost"].includes(bundle.hostname) ||
    !/^\/[a-f0-9]{32}\/bundle\/$/.test(bundle.pathname)
  )
    return null;
  return new URL(`../drill/${endpoint}`, bundle);
}

function isProof(p: Proof) {
  return (
    Number.isSafeInteger(p?.file) &&
    p.file >= 0 &&
    Number.isSafeInteger(p.first) &&
    p.first > 0 &&
    Number.isSafeInteger(p.last) &&
    p.last >= p.first &&
    [p.symbol, p.test, p.selector, p.assertion].every(
      (s) => s === undefined || typeof s === "string",
    ) &&
    (p.testLine === undefined || (Number.isSafeInteger(p.testLine) && p.testLine > 0))
  );
}

export function useProofs(bundleUrl: URL, head: string) {
  const [proofsUnavailable, setProofsUnavailable] = useState(false);
  const [starters, setStarters] = useState<Starter[]>([]);
  const [proofs, setProofs] = useState<Proof[]>([]);
  useEffect(() => {
    const endpoint = liveDrillUrl(bundleUrl, "proofs");
    const controller = new AbortController();
    setProofsUnavailable(false);
    setProofs([]);
    setStarters([]);
    if (!endpoint) return;
    let generation = 0;
    const refresh = async () => {
      const request = ++generation;
      try {
        const response = await fetch(endpoint, { signal: controller.signal, redirect: "error" });
        if (!response.ok) throw Error("Local practice history unavailable");
        const body = await response.json();
        if (controller.signal.aborted || request !== generation) return;
        if (body?.head !== head || !Array.isArray(body.proofs) || !body.proofs.every(isProof))
          throw Error("Local practice history does not match this map");
        setProofsUnavailable(false);
        setProofs(body.proofs);
        if (Array.isArray(body.starters))
          setStarters(
            body.starters.filter(
              (s: Starter) =>
                Number.isSafeInteger(s?.file) && s.file >= 0 && typeof s.symbol === "string",
            ),
          );
      } catch {
        if (!controller.signal.aborted && request === generation) setProofsUnavailable(true);
      }
    };
    void refresh();
    window.addEventListener(proofChanged, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      window.removeEventListener(proofChanged, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [bundleUrl, head]);
  return useMemo(() => {
    const ranges = new Map<number, PracticeRange[]>();
    for (const { file, ...practice } of proofs) {
      const list = ranges.get(file) ?? [];
      list.push(practice);
      ranges.set(file, list);
    }
    const verifiedByFile = new Map<number, number>();
    for (const [id, list] of ranges) {
      list.sort((a, b) => a.first - b.first || a.last - b.last);
      let through = 0;
      let count = 0;
      for (const { first, last } of list) {
        if (last <= through) continue;
        count += last - Math.max(first, through + 1) + 1;
        through = last;
      }
      verifiedByFile.set(id, count);
    }
    return { ranges, verifiedByFile, starters, proofsUnavailable };
  }, [proofs, starters, proofsUnavailable]);
}
