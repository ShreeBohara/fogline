const d3 = window.d3;
const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(location.search);
const modes = ["atlas", "orbit", "sections"];
const mode = modes.includes(query.get("design")) ? query.get("design") : "atlas";
const repo = ["django", "graphify", "codegraph", "codebaseqa"].includes(query.get("repo"))
  ? query.get("repo")
  : "codegraph";
const titles = {
  atlas: "Territory atlas",
  orbit: "Directory orbits",
  sections: "Repository sections",
};
const eyebrow = {
  atlas: "Field atlas",
  orbit: "Radial survey",
  sections: "Directory cross-section",
};
document.body.className = mode;
$("repo").value = repo;
$("repo").onchange = () => {
  const p = new URLSearchParams(location.search);
  p.set("repo", $("repo").value);
  location.search = p;
};
for (const link of document.querySelectorAll("[data-design]")) {
  const p = new URLSearchParams({ design: link.dataset.design, repo });
  link.href = `?${p}${location.hash}`;
  if (link.dataset.design === mode) {
    link.className = "active";
    link.setAttribute("aria-current", "page");
  }
}
document.querySelector(".brand").href = location.pathname + location.search;
$("eyebrow").textContent = eyebrow[mode];
$("name").textContent = titles[mode];
document.title = `${titles[mode]} · ${repo} · Fogline`;
const SVG = "http://www.w3.org/2000/svg";
function make(tag, attrs = {}, str = "") {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (str) el.textContent = str;
  return el;
}
function html(tag, str = "") {
  const el = document.createElement(tag);
  el.textContent = str;
  return el;
}
const number = new Intl.NumberFormat();
const fmt = (x) => number.format(x);
const pct = (x) => `${Math.round(100 * x)}%`;
let tree,
  here,
  db,
  svg,
  tip,
  detailID = 0,
  snapshotAt,
  activeLayer = "evidence";
const files = [];
const view = new Map();
let lastSize = "";
const palette = {
  atlas: ["#c2bfac", "#d8d7c3", "#b5ccb0", "#80aa8f", "#d5d3c9"],
  orbit: ["#394d55", "#436367", "#537d79", "#83b29c", "#4d5158"],
  sections: ["#777c88", "#a0a7af", "#afc2c6", "#98b3bd", "#c2bfc2"],
};
const strongText = mode === "orbit" ? "#edf6ea" : "#22372c";
function normalize(n) {
  n.score = n.lines ? n.signal / n.lines : null;
  n.origin = n.lines ? n.marked / n.lines : null;
  return n;
}
function leaf(path, i) {
  const lines = Math.max(db.lines[i], 0),
    marked = Math.max(0, db.surviving_agent[i]),
    bot = Math.max(0, db.surviving_automation[i]);
  const unsigned = Math.max(0, lines - marked - bot);
  const year = 365.25 * 24 * 3600;
  // Exploratory design proxy until Phase 3 provides reviewed, explicit evidence.
  const decay =
    db.last_at[i] > 0 ? 2 ** (-Math.max(0, snapshotAt - db.last_at[i]) / (2 * year)) : 0;
  return normalize({
    name: path.split("/").at(-1),
    path,
    count: 1,
    lines,
    marked,
    commits: db.commits[i],
    signal: unsigned * decay,
  });
}
function branch(name, path) {
  return {
    name,
    path,
    children: [],
    byName: new Map(),
    count: 0,
    lines: 0,
    marked: 0,
    commits: 0,
    signal: 0,
  };
}
function parse() {
  tree = branch(repo, "");
  view.set("", tree);
  for (let i = 0; i < db.path.length; i++) {
    const path = db.path[i];
    let parent = tree;
    const parts = path.split("/");
    for (const name of parts.slice(0, -1)) {
      const childPath = parent.path ? `${parent.path}/${name}` : name;
      let child = parent.byName.get(name);
      if (!child) {
        child = branch(name, childPath);
        parent.byName.set(name, child);
        parent.children.push(child);
        view.set(childPath, child);
      }
      parent = child;
    }
    const node = leaf(path, i);
    parent.children.push(node);
    files.push(node);
    view.set(path, node);
  }
  function total(n) {
    if (!n.children) return;
    n.children.sort(
      (a, b) => Number(!!b.children) - Number(!!a.children) || a.name.localeCompare(b.name, "en"),
    );
    for (const child of n.children) {
      total(child);
      for (const k of ["count", "lines", "marked", "commits", "signal"]) n[k] += child[k];
    }
    normalize(n);
  }
  total(tree);
}
function params() {
  return new URLSearchParams(location.hash.slice(1));
}
function activate(path, layer = activeLayer) {
  const p = new URLSearchParams();
  if (path) p.set("path", path);
  if (layer !== "evidence") p.set("layer", layer);
  const hash = p.size ? `#${p}` : "";
  if (location.hash !== hash) {
    history.pushState(null, "", location.pathname + location.search + hash);
  }
  sync();
}
function branchOf(path) {
  return path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
}
function bucket(n) {
  const v = activeLayer === "evidence" ? n.score : n.origin === null ? null : 1 - n.origin;
  return v === null ? 4 : v < 0.1 ? 0 : v < 0.4 ? 1 : v < 0.72 ? 2 : 3;
}
function fill(n) {
  const k = bucket(n);
  return k === 0 || k === 4 ? `url(#h${k})` : palette[mode][k];
}
function setup() {
  const w = $("map").clientWidth,
    h = $("map").clientHeight;
  svg = make("svg", { viewBox: `0 0 ${w} ${h}`, role: "group", "aria-label": titles[mode] });
  const defs = make("defs");
  for (const k of [0, 4]) {
    const s = k === 0 ? 8 : 5,
      p = make("pattern", { id: `h${k}`, width: s, height: s, patternUnits: "userSpaceOnUse" });
    p.append(make("rect", { width: s, height: s, fill: palette[mode][k] }));
    p.append(
      make("path", {
        d: k === 0 ? "M-2,2 L2,-2 M0,8 L8,0 M6,10 L10,6" : "M0,2 h1",
        stroke: mode === "orbit" ? "#70818a" : "#898c7b",
        "stroke-opacity": 0.5,
        "stroke-width": 1,
      }),
    );
    defs.append(p);
  }
  svg.append(defs);
  tip = html("div");
  tip.className = "tooltip";
  tip.hidden = true;
  $("map").replaceChildren(svg, tip);
  return [w, h];
}
function hit(shape, n, tab = false) {
  const g = make("g", {
    role: "button",
    "aria-label": (n.children ? "Open folder " : "Open file ") + n.path,
    ...(tab ? { tabindex: "0" } : {}),
  });
  shape.setAttribute("class", "shape");
  g.append(shape);
  g.onclick = () => activate(n.path);
  g.onkeydown = (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      activate(n.path);
    }
  };
  g.onpointerenter = (e) => {
    tip.hidden = false;
    tip.textContent = `${n.path} · ${n.children ? `${fmt(n.count)} files` : `${fmt(n.lines)} lines`}`;
    move(e);
  };
  g.onpointermove = move;
  g.onpointerleave = () => {
    tip.hidden = true;
  };
  svg.append(g);
  return g;
}
function move(e) {
  const r = $("map").getBoundingClientRect();
  tip.style.left = `${Math.max(3, Math.min(r.width - tip.offsetWidth - 4, e.clientX - r.left + 12))}px`;
  tip.style.top = `${Math.max(3, Math.min(r.height - tip.offsetHeight - 4, e.clientY - r.top + 14))}px`;
}
function caption(parent, x, y, str, size = 13, extra = {}) {
  parent.append(
    make(
      "text",
      {
        x,
        y,
        fill: strongText,
        "font-family": mode === "atlas" ? "-apple-system, sans-serif" : "ui-monospace, monospace",
        "font-size": size,
        "pointer-events": "none",
        ...extra,
      },
      str,
    ),
  );
}
function shorten(name, width, size) {
  const max = Math.floor(width / (size * 0.62));
  return max < 3 ? "" : name.length > max ? `${name.slice(0, max - 1)}…` : name;
}
function metric(n) {
  return n.children ? `${fmt(n.count)} files` : `${fmt(n.lines)} lines`;
}
function atlas(w, h) {
  const cut = 3,
    r = d3.hierarchy(here, (n) => n.children).sum((n) => (n.children ? 0 : 1));
  r.eachBefore((n) => {
    if (n.depth === cut) n.children = undefined;
  });
  d3
    .treemap()
    .tile(d3.treemapBinary)
    .size([w, h])
    .paddingOuter((n) => (n.depth === 0 ? 6 : 3))
    .paddingTop((n) => (n.depth === 0 ? 6 : n.depth === 1 ? 25 : 18))
    .paddingInner(3)(r);
  for (const n of r.descendants().slice(1)) {
    const W = n.x1 - n.x0,
      H = n.y1 - n.y0,
      d = n.data;
    if (
      W < 3 ||
      H < 3 ||
      n.ancestors().some((a) => a !== r && a !== n && (a.x1 - a.x0 < 50 || a.y1 - a.y0 < 35))
    )
      continue;
    const group = hit(
      make("rect", {
        x: n.x0 + 0.5,
        y: n.y0 + 0.5,
        width: W - 1,
        height: H - 1,
        rx: n.depth === 1 ? 3 : 1,
        fill: fill(d),
        stroke: mode === "atlas" ? "#738774" : "#899",
        "stroke-width": n.depth === 1 ? 1.2 : 0.6,
      }),
      d,
      n.depth === 1 && W > 52 && H > 24,
    );
    const size = n.depth === 1 ? 15 : n.depth === 2 ? 12 : 10;
    if (W > size * 3 && H > size + 6)
      caption(group, n.x0 + 5, n.y0 + size + 3, shorten(d.name, W - 9, size), size, {
        "font-weight": n.depth === 1 ? "680" : "500",
      });
    if (n.depth === 1 && W > 175 && H > 46)
      caption(group, n.x1 - 6, n.y0 + 17, metric(d), 11, { "text-anchor": "end", opacity: 0.8 });
  }
}
function orbit(w, h) {
  const R = Math.min(w * 0.47, h * 0.465),
    cx = w / 2,
    cy = h / 2,
    inner = R * 0.21,
    levels = 3;
  const root = d3.hierarchy(here, (n) => n.children).sum((n) => (n.children ? 0 : 1));
  d3.partition().size([Math.PI * 2, 1])(root);
  const rad = (k) => inner + ((R - inner) * k) / levels;
  const pt = (r, a) => [cx + r * Math.sin(a), cy - r * Math.cos(a)];
  for (let depth = 1; depth <= levels; depth++) {
    for (const n of root.descendants().filter((n) => n.depth === depth)) {
      const b = rad(depth - 1) + 2,
        r = rad(depth) - 2,
        delta = n.x1 - n.x0;
      if (delta * r < 3) continue;
      const gap = Math.min(0.012, 1.6 / r),
        a0 = n.x0 + gap / 2,
        a1 = n.x1 - gap / 2;
      if (a1 <= a0) continue;
      const at = (q, a) => pt(q, a).join(" ");
      const arc = (q, r1, r2, sw) => ` A ${q} ${q} 0 ${r2 - r1 > Math.PI ? 1 : 0} ${sw} `;
      const path =
        "M " +
        at(b, a0) +
        " L " +
        at(r, a0) +
        arc(r, a0, a1, 1) +
        at(r, a1) +
        " L " +
        at(b, a1) +
        arc(b, a0, a1, 0) +
        at(b, a0) +
        " Z";
      const g = hit(
        make("path", { d: path, fill: fill(n.data), stroke: "#111a1e", "stroke-width": 0.7 }),
        n.data,
        depth === 1 && delta > 0.08,
      );
      const mid = (a0 + a1) / 2,
        rr = (r + b) / 2,
        span = delta * rr;
      if (span > 38 && r - b > 18) {
        let angle = (mid * 180) / Math.PI;
        if (angle > 90 && angle < 270) angle += 180;
        const [x, y] = pt(rr, mid);
        const size = depth === 1 ? 14 : 11;
        caption(g, x, y, shorten(n.data.name, Math.min(span - 5, 100), size), size, {
          "dominant-baseline": "middle",
          "text-anchor": "middle",
          transform: `rotate(${angle} ${x} ${y})`,
        });
      }
    }
  }
  caption(svg, cx, cy - 1, shorten(here.name, inner * 1.7, 14), 14, {
    "text-anchor": "middle",
    "font-weight": "600",
  });
  caption(svg, cx, cy + 16, metric(here), 10, { "text-anchor": "middle", fill: "#99adaf" });
}
function sections(w, h) {
  const gap = 4,
    headers = 34,
    depths = 4,
    col = (w - 10) / depths;
  const r = d3.hierarchy(here, (n) => n.children).sum((n) => (n.children ? 0 : 1));
  d3.partition().size([h - headers - 8, 1])(r);
  for (let i = 1; i <= depths; i++) {
    caption(svg, 8 + (i - 1) * col, 21, `DEPTH 0${i}`, 10, {
      fill: "#536475",
      "letter-spacing": 1.2,
    });
    for (const n of r.descendants().filter((n) => n.depth === i)) {
      const H = n.x1 - n.x0;
      if (H < 2) continue;
      const x = 5 + (i - 1) * col,
        y = headers + n.x0,
        W = col - gap;
      const group = hit(
        make("rect", {
          x,
          y,
          width: W,
          height: Math.max(1, H - 1),
          rx: 1,
          fill: fill(n.data),
          stroke: "#54667a",
          "stroke-width": 0.45,
        }),
        n.data,
        i === 1 && H > 14,
      );
      if (H >= 16) {
        const size = H > 40 ? 15 : 11;
        caption(
          group,
          x + 7,
          y + Math.min(23, H * 0.5 + 4),
          shorten(n.data.name, W - 14, size),
          size,
          { "font-weight": i === 1 ? "650" : "500" },
        );
      }
      if (H >= 60) caption(group, x + 7, y + 41, metric(n.data), 11, { fill: "#374957" });
    }
  }
}
function render() {
  if (!here) return;
  const [w, h] = setup();
  if (mode === "atlas") atlas(w, h);
  else if (mode === "orbit") orbit(w, h);
  else sections(w, h);
  const p = here.path.split("/").filter(Boolean),
    nav = $("crumb");
  nav.replaceChildren();
  [repo, ...p].forEach((name, i) => {
    if (i) nav.append(html("span", "/"));
    const btn = html("button", name);
    btn.onclick = () => activate(p.slice(0, i).join("/"));
    nav.append(btn);
  });
  $("up").disabled = !here.path;
  $("up").onclick = () => activate(branchOf(here.path));
  const legend = $("legend");
  legend.replaceChildren();
  for (const [color, label] of activeLayer === "evidence"
    ? [
        [0, "No / little signal"],
        [2, "Indirect signal"],
        [4, "No text"],
      ]
    : [
        [0, "Mostly agent-attributed"],
        [3, "Mostly unsigned"],
        [4, "No text"],
      ]) {
    const sw = html("i");
    sw.className = "swatch";
    sw.style.backgroundColor = palette[mode][color];
    if (color === 0)
      sw.style.backgroundImage =
        "repeating-linear-gradient(-45deg,transparent 0 4px,#64796966 5px 6px)";
    legend.append(sw, html("span", label));
  }
  $("status").textContent = `${fmt(here.count)} visible files · ${fmt(db.hidden)} excluded at root`;
  const tops = files
    .filter((n) => n.lines && (!here.path || n.path.startsWith(`${here.path}/`)))
    .sort(
      (a, b) =>
        (1 - b.score) * Math.log1p(b.commits) - (1 - a.score) * Math.log1p(a.commits) ||
        a.path.localeCompare(b.path),
    )
    .slice(0, 3);
  $("hot").replaceChildren(
    ...tops.map((n) => {
      const li = html("li"),
        b = html("button");
      b.append(
        html("strong", n.name),
        html("span", branchOf(n.path) || repo),
        html("span", `${fmt(n.commits)} commits · ${pct(n.origin)} agent-attributed lines`),
      );
      b.onclick = () => activate(n.path);
      li.append(b);
      return li;
    }),
  );
  $("explain").textContent =
    "Hatching marks little indirect evidence. The design trial uses unsigned surviving lines weighted by recency of the file’s last change (two-year half-life). Unsigned commits can contain agent work. This proxy cannot establish that anyone understands a file.";
}
async function showFile(n) {
  const id = ++detailID;
  $("file-context").textContent = [repo, branchOf(n.path)].filter(Boolean).join(" / ");
  $("file-name").textContent = n.name;
  $("file-data").textContent =
    fmt(n.lines) +
    " lines · " +
    fmt(n.commits) +
    " commits · " +
    (n.origin === null ? "No text" : `${pct(n.origin)} of surviving lines agent-attributed`);
  $("code").textContent = "Reading the pinned revision…";
  $("code-caption").textContent = "";
  if (!$("detail").open) $("detail").showModal();
  try {
    const res = await fetch(`/source?${new URLSearchParams({ repo, path: n.path })}`, {
      headers: { "X-Fogline-Read": "preview" },
    });
    if (!res.ok) throw Error();
    const data = await res.json();
    if (id !== detailID) return;
    $("code").textContent = data.text
      .split("\n")
      .map((s, i) => `${String(i + 1).padStart(4)}   ${s}`)
      .join("\n");
    $("code-caption").textContent =
      "Local source at " +
      db.head.slice(0, 8) +
      " · " +
      (data.total > 180 ? `first 180 of ${fmt(data.total)} lines` : "complete file");
  } catch {
    if (id === detailID) $("code").textContent = "The local source preview is unavailable.";
  }
}
function sync() {
  if (!tree) return;
  const p = params(),
    n = view.get(p.get("path") || "") || tree;
  activeLayer = p.get("layer") === "origins" ? "origins" : "evidence";
  $("layer").value = activeLayer;
  here = n.children ? n : view.get(branchOf(n.path));
  render();
  if (n.children) {
    ++detailID;
    if ($("detail").open) $("detail").close();
  } else showFile(n);
}
$("detail").onclose = () => {
  const n = view.get(params().get("path"));
  if (n && !n.children) activate(branchOf(n.path));
};
$("layer").onchange = () => activate(params().get("path") || "", $("layer").value);
function results() {
  const q = $("query").value.trim().toLowerCase();
  const hits = (q ? files.filter((n) => n.path.toLowerCase().includes(q)) : files).slice(0, 35);
  $("matches").replaceChildren(
    ...hits.map((n) => {
      const li = html("li"),
        b = html("button", n.path);
      b.onclick = () => {
        $("search").close();
        activate(n.path);
      };
      li.append(b);
      return li;
    }),
  );
  if (!hits.length) $("matches").append(html("li", "No matching visible paths."));
}
$("search-btn").onclick = () => {
  $("query").value = "";
  results();
  $("search").showModal();
  $("query").focus();
};
$("query").oninput = results;
$("query").onkeydown = (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    $("matches").querySelector("button")?.click();
  }
  if (e.key === "ArrowDown") {
    e.preventDefault();
    $("matches").querySelector("button")?.focus();
  }
};
document.addEventListener("keydown", (e) => {
  if (
    e.key === "/" &&
    !document.querySelector("dialog[open]") &&
    !/INPUT|SELECT/.test(e.target.tagName)
  ) {
    e.preventDefault();
    $("search-btn").click();
  }
});
window.addEventListener("hashchange", sync);
new ResizeObserver((entries) => {
  const { width, height } = entries[0].contentRect;
  const key = `${width}x${height}`;
  if (key !== lastSize) {
    lastSize = key;
    render();
  }
}).observe($("map"));
(async () => {
  db = await fetch(`/data/${repo}.json`).then((r) => r.json());
  snapshotAt = db.last_at.reduce((newest, time) => Math.max(newest, time), 0);
  parse();
  sync();
})();
