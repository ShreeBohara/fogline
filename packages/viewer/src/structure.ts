export interface SymbolSpan {
  name: string;
  kind: string;
  start: number;
  end: number;
}
export interface StructureFile {
  id: number;
  symbols: SymbolSpan[];
  imports: { line: number; targets: number[] }[];
  partial: boolean;
}
export interface Structure {
  byFile: Map<number, StructureFile>;
  incoming: Map<number, number[]>;
  counts: Uint32Array;
}

export const OUTLINE_PAGE = 40;

export function relatedFiles(structure: Structure | null, id: number, incoming: boolean): number[] {
  if (incoming) return structure?.incoming.get(id) ?? [];
  const targets = new Set(structure?.byFile.get(id)?.imports.flatMap((site) => site.targets));
  targets.delete(id);
  return [...targets];
}

export function filterPaths(ids: number[], paths: string[], query: string) {
  const needle = query.trim().toLowerCase();
  return needle ? ids.filter((id) => paths[id]?.toLowerCase().includes(needle)) : ids;
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}
function within(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}
export function readStructure(value: unknown, head: string, lines: number[]): Structure {
  if (!object(value) || value.head !== head || !Array.isArray(value.files))
    throw Error("Structure belongs to a different map.");
  const byFile = new Map<number, StructureFile>();
  const incoming = new Map<number, number[]>();
  const counts = new Uint32Array(lines.length);
  for (const row of value.files) {
    if (
      !object(row) ||
      !within(row.id, 0, lines.length - 1) ||
      byFile.has(row.id) ||
      typeof row.partial !== "boolean" ||
      !Array.isArray(row.symbols) ||
      !Array.isArray(row.imports)
    )
      throw Error("Invalid structure entry.");
    const last = lines[row.id] ?? 0;
    for (const s of row.symbols) {
      if (
        !object(s) ||
        typeof s.name !== "string" ||
        typeof s.kind !== "string" ||
        !within(s.start, 1, last) ||
        !within(s.end, s.start, last)
      )
        throw Error("Invalid symbol range.");
    }
    const targets = new Set<number>();
    for (const imp of row.imports) {
      if (!object(imp) || !within(imp.line, 1, last) || !Array.isArray(imp.targets))
        throw Error("Invalid import entry.");
      for (const target of imp.targets) {
        if (!within(target, 0, lines.length - 1)) throw Error("Invalid import target.");
        if (target !== row.id) targets.add(target);
      }
    }
    byFile.set(row.id, row as unknown as StructureFile);
    for (const target of targets) {
      const ids = incoming.get(target) ?? [];
      ids.push(row.id);
      incoming.set(target, ids);
      counts[target] = ids.length;
    }
  }
  return { byFile, incoming, counts };
}
