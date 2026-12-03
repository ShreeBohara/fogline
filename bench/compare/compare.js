const byId = (id) => document.getElementById(id);
const kinds = {
  A: "Added",
  D: "Deleted",
  M: "Modified",
  R: "Renamed",
  T: "Type changed",
  P: "Provenance",
};
const number = (value) => value.toLocaleString();
const pageSize = 40;
let comparison;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function address(patch) {
  const params = new URLSearchParams(location.hash.slice(1));
  for (const [key, value] of Object.entries(patch)) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  return `#${params}`;
}

function link(label, href, className) {
  const node = element("a", label, className);
  node.href = href;
  return node;
}

function pathOf(row) {
  return row.after ?? row.before;
}
function directory(row) {
  const path = pathOf(row);
  const slash = path.indexOf("/");
  return slash < 0 ? "/" : path.slice(0, slash);
}
function directoryName(value) {
  return value === "/" ? "Repository root" : `${value}/`;
}

function counts(rows) {
  const result = { count: rows.length, added: 0, removed: 0, agentDelta: 0 };
  for (const row of rows) {
    result.added += row.added ?? 0;
    result.removed += row.removed ?? 0;
    result.agentDelta += (row.head?.agent ?? 0) - (row.base?.agent ?? 0);
  }
  return result;
}

function metric(label, value, className) {
  const block = element("div", undefined, "total");
  block.append(element("b", number(value), className), element("span", label));
  return block;
}

function segment(className, count, total) {
  const seg = element("span", undefined, className);
  seg.style.width = `${total ? (100 * count) / total : 0}%`;
  return seg;
}

function directories(rows, selected) {
  const groups = new Map();
  for (const row of rows) {
    const name = directory(row);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(row);
  }
  const sorted = Array.from(groups, ([name, items]) => ({ name, ...counts(items) }));
  sorted.sort(
    (a, b) => b.added + b.removed - (a.added + a.removed) || a.name.localeCompare(b.name),
  );
  const max = sorted.length ? sorted[0].added + sorted[0].removed : 0;
  const cards = sorted.slice(0, 6).map((group) => {
    const card = link("", address({ folder: group.name, file: "", page: "" }), "folder");
    if (selected === group.name) card.setAttribute("aria-current", "true");
    const count = element("span", `+${number(group.added)} / −${number(group.removed)}`, "count");
    const track = element("span", undefined, "track");
    track.setAttribute("aria-hidden", "true");
    track.append(segment("plus", group.added, max), segment("minus", group.removed, max));
    card.append(element("strong", directoryName(group.name)), count, track);
    return card;
  });
  byId("directories").replaceChildren(...cards);
  byId("directory-title").parentElement.hidden = !rows.length;
  const selector = byId("folder");
  selector.replaceChildren(new Option("All directories", ""));
  for (const key of Array.from(groups.keys()).sort())
    selector.add(new Option(directoryName(key), key));
  selector.value = selected;
}

function snapshot(which, data, path) {
  const box = element("div", undefined, "snapshot");
  const sha = comparison[which];
  const title = which === "base" ? "Base" : "Head";
  box.append(element("b", `${title} · ${sha.slice(0, 10)}`));
  if (!path) {
    box.append(element("p", "Absent from this tree."));
    return box;
  }
  if (!data) {
    box.append(element("p", "Outside the atlas inventory (for example, a submodule)."));
    return box;
  }
  if (data.lines === null) {
    box.append(element("p", data.flags & 8 ? "Symbolic link." : "Binary file."));
  } else if (data.lines === 0) {
    box.append(element("p", "Empty text file."));
  } else {
    const unsigned = data.lines - data.agent - data.bot;
    box.append(element("p", `${number(data.lines)} surviving lines`));
    const mix = element("div", undefined, "mix");
    mix.setAttribute("aria-hidden", "true");
    mix.append(
      segment("agent", data.agent, data.lines),
      segment("bot", data.bot, data.lines),
      segment("unsigned", unsigned, data.lines),
    );
    box.append(
      mix,
      element(
        "p",
        `${number(data.agent)} agent-attributed · ${number(data.bot)} bot · ${number(unsigned)} unsigned`,
      ),
    );
  }
  const params = new URLSearchParams({ file: path, panel: "facts", layer: "surviving" });
  box.append(link(`Open in ${which} atlas`, `${which}/#${params}`));
  return box;
}

function rowView(row, selected) {
  const path = pathOf(row);
  const open = path === selected;
  const box = element("div", undefined, open ? "row open" : "row");
  const summary = link("", address({ file: open ? "" : path }), "summary");
  summary.dataset.path = path;
  summary.setAttribute("aria-expanded", String(open));
  const names = element("span", undefined, "names");
  names.append(element("span", path, "path"));
  if (row.kind === "R") names.append(element("span", `from ${row.before}`, "old"));
  const change = element("span", undefined, "delta");
  if (row.added === null) change.textContent = "Binary diff";
  else
    change.append(
      element("span", `+${number(row.added)}`, "added"),
      element("span", `−${number(row.removed)}`, "removed"),
    );
  const kind = element("span", undefined, "kind");
  const arrow = element("span", open ? "▾ " : "▸ ");
  arrow.setAttribute("aria-hidden", "true");
  kind.append(arrow, document.createTextNode(kinds[row.kind] ?? row.kind));
  summary.append(kind, names, change);
  box.append(summary);
  if (open) {
    const detail = element("div", undefined, "detail");
    const pair = element("div", undefined, "pair");
    pair.append(snapshot("base", row.base, row.before), snapshot("head", row.head, row.after));
    detail.append(pair);
    box.append(detail);
  }
  return box;
}

function render() {
  if (!comparison) return;
  const state = new URLSearchParams(location.hash.slice(1));
  const query = state.get("q") ?? "";
  const selected = state.get("file");
  const kind = state.get("kind") ?? "";
  const folder = state.get("folder") ?? "";
  const generated = state.get("all") === "1";
  const scope = comparison.changes.filter(
    (row) => generated || !(((row.base?.flags ?? 0) | (row.head?.flags ?? 0)) & 6),
  );
  const total = counts(scope);
  byId("totals").replaceChildren(
    metric("Changed paths in scope", total.count),
    metric("Lines added", total.added, "added"),
    metric("Lines removed", total.removed, "removed"),
    metric("Net agent-attributed lines", total.agentDelta, "agent-total"),
  );
  directories(scope, folder);
  byId("query").value = query;
  byId("kind").value = kind;
  byId("generated").checked = generated;
  const needle = query.toLocaleLowerCase();
  const matches = scope.filter(
    (row) =>
      (!folder || directory(row) === folder) &&
      (!kind || row.kind === kind) &&
      [row.before, row.after].some((path) => path?.toLocaleLowerCase().includes(needle)),
  );
  const pages = Math.ceil(matches.length / pageSize);
  const requested = Number(state.get("page"));
  const page = Math.max(0, Math.min(pages - 1, Number.isSafeInteger(requested) ? requested : 0));
  byId("matches").textContent =
    number(matches.length) + (matches.length === 1 ? " match" : " matches");
  byId("rows").replaceChildren(
    ...matches.slice(page * pageSize, (page + 1) * pageSize).map((row) => rowView(row, selected)),
  );
  if (!matches.length)
    byId("rows").append(
      element(
        "p",
        comparison.changes.length
          ? "No paths match these filters."
          : "The two trees are identical.",
        "empty",
      ),
    );
  const nav = byId("pages");
  nav.replaceChildren();
  if (pages > 1) {
    if (page > 0) nav.append(link("Previous", address({ page: page - 1, file: "" })));
    nav.append(element("span", `Page ${page + 1} of ${pages}`));
    if (page + 1 < pages) nav.append(link("Next", address({ page: page + 1, file: "" })));
  }
}

function revealSelection() {
  const selected = document.querySelector(".row.open");
  if (!selected) return;
  const rect = selected.getBoundingClientRect();
  if (rect.top < 0 || rect.bottom > innerHeight) selected.scrollIntoView({ block: "start" });
}

function apply(patch, replace) {
  const hash = address({ ...patch, file: "", page: "" });
  history[replace ? "replaceState" : "pushState"](null, "", hash);
  render();
}

window.addEventListener("hashchange", () => {
  const focused = document.activeElement;
  const origin = focused?.dataset.path;
  const onPageControl = byId("pages").contains(focused);
  const onDirectory = byId("directories").contains(focused);
  render();
  if (origin)
    Array.from(document.querySelectorAll(".summary"))
      .find((row) => row.dataset.path === origin)
      ?.focus({ preventScroll: true });
  if (onPageControl) document.querySelector(".summary")?.focus();
  if (onDirectory) byId("folder").focus();
  revealSelection();
});
byId("query").addEventListener("input", (event) => apply({ q: event.target.value }, true));
byId("kind").addEventListener("change", (event) => apply({ kind: event.target.value }, false));
byId("folder").addEventListener("change", (event) => apply({ folder: event.target.value }, false));
byId("generated").addEventListener("change", (event) =>
  apply({ all: event.target.checked ? "1" : "" }, false),
);
byId("filters").addEventListener("submit", (event) => event.preventDefault());
(async () => {
  try {
    const result = await fetch("comparison.json");
    if (!result.ok) throw new Error("unavailable");
    comparison = await result.json();
    document.title = `${comparison.name} · Revision comparison · Fogline`;
    byId("name").textContent = comparison.name;
    const revisions = `${comparison.base.slice(0, 10)} → ${comparison.head.slice(0, 10)}`;
    byId("revisions").textContent = comparison.mergeBase ? `Merge base ${revisions}` : revisions;
    for (const [value, label] of Object.entries(kinds)) byId("kind").add(new Option(label, value));
    byId("status").hidden = true;
    byId("report").hidden = false;
    render();
    revealSelection();
  } catch {
    byId("status").textContent =
      "The comparison could not be loaded. Serve this directory over local HTTP and reload.";
  }
})();
