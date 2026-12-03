import {
  type Bundle,
  isFiles,
  isManifest,
  isSurvivingColumns,
  isTimeline,
  type SurvivingColumns,
} from "./data";
/** The bundle format this viewer reads (spec section 5.5). */
import { SUPPORTED_SCHEMA } from "./generated";

export { SUPPORTED_SCHEMA } from "./generated";

/** The part of `manifest.json` the viewer relies on so far. */
export interface Manifest {
  schema: string;
}

/** What loading a bundle can end in. */
export type LoadResult =
  /** There is no bundle next to the viewer. */
  | { kind: "none" }
  /** There is a bundle, in a format this viewer does not read. */
  | { kind: "unsupported"; schema: string }
  | { kind: "error"; message: string }
  | { kind: "ready"; manifest: Manifest };

export type LoadState =
  | { kind: "loading" }
  | Exclude<LoadResult, { kind: "ready" }>
  | { kind: "ready"; bundle: Bundle };

/** The slice of `fetch` the loader uses, so tests can stand in for the network. */
export type FetchManifest = (url: URL) => Promise<Pick<Response, "ok" | "status" | "json">>;

/**
 * Loads `manifest.json` from a bundle folder and decides what the viewer can
 * do with it. `bundleUrl` must end with a slash.
 *
 * It never rejects: every failure becomes a result the UI can show.
 */
export async function loadManifest(
  bundleUrl: URL,
  fetchManifest: FetchManifest = (url) => fetch(url),
): Promise<LoadResult> {
  let response: Awaited<ReturnType<FetchManifest>>;
  try {
    response = await fetchManifest(new URL("manifest.json", bundleUrl));
  } catch (cause) {
    return { kind: "error", message: `The bundle could not be reached: ${describe(cause)}.` };
  }

  if (response.status === 404) {
    return { kind: "none" };
  }
  if (!response.ok) {
    return { kind: "error", message: `The server answered ${response.status} for manifest.json.` };
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { kind: "error", message: "manifest.json is not valid JSON." };
  }

  const schema = readSchema(body);
  if (schema === undefined) {
    return { kind: "error", message: "manifest.json does not say which format it uses." };
  }
  if (schema !== SUPPORTED_SCHEMA) {
    return { kind: "unsupported", schema };
  }
  return { kind: "ready", manifest: body as Manifest };
}

function readSchema(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || !("schema" in body)) {
    return undefined;
  }
  return typeof body.schema === "string" ? body.schema : undefined;
}

function describe(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export async function loadBundle(bundleUrl: URL, signal?: AbortSignal): Promise<LoadState> {
  // Keep requests in this bundle folder, even for malformed input.
  const request = (url: URL) => fetch(url, { signal, redirect: "error" });
  const result = await loadManifest(bundleUrl, request);
  if (result.kind !== "ready") return result;
  const manifest = result.manifest;
  if (!isManifest(manifest))
    return {
      kind: "error",
      message: "manifest.json has missing or invalid repository, totals, options or file links.",
    };
  async function read(link: { href: string; sha256: string }): Promise<unknown> {
    const response = await request(new URL(link.href, bundleUrl));
    if (!response.ok) throw Error(`The server answered ${response.status} for ${link.href}.`);
    const bytes = await response.arrayBuffer();
    if (globalThis.crypto?.subtle) {
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      const hex = Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
      if (hex !== link.sha256)
        throw Error(`${link.href} differs from the checksum in manifest.json.`);
    }
    try {
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw Error(`${link.href} is not valid JSON.`);
    }
  }
  try {
    const [files, timeline] = await Promise.all([read(manifest.files), read(manifest.timeline)]);
    if (!isFiles(files, manifest.totals.files))
      throw Error("files.json has invalid values or inconsistent column lengths.");
    if (!isTimeline(timeline, files))
      throw Error("timeline.json has invalid values or inconsistent column lengths.");
    return { kind: "ready", bundle: { manifest, files, timeline } };
  } catch (error) {
    return { kind: "error", message: describe(error) };
  }
}

export async function loadSurviving(
  bundleUrl: URL,
  lines: number[],
  signal: AbortSignal,
): Promise<SurvivingColumns> {
  const response = await fetch(new URL("surviving.json", bundleUrl), {
    signal,
    redirect: "error",
  });
  if (!response.ok) throw Error("Surviving-line counts could not be loaded.");
  const body: unknown = await response.json();
  if (!isSurvivingColumns(body, lines)) throw Error("Surviving-line counts are invalid.");
  return { surviving_agent: body.surviving_agent, surviving_automation: body.surviving_automation };
}
