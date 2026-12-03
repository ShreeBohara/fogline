import { MapLibreOverlay } from "@deck.gl/maplibre";
import { Map as GeoMap, MercatorCoordinate, setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { polygons } from "./polygons.js";
import { fit, polygon } from "./scene.js";

const baseZoom = 4;
const world = 512 * 2 ** baseZoom;
function location(x, y) {
  const p = new MercatorCoordinate(
    0.5 + (x - fit.x) / world,
    0.5 + (y - fit.y) / world,
    0,
  ).toLngLat();
  return [p.lng, p.lat];
}
export async function mount(el, didDraw) {
  setWorkerUrl(workerUrl);
  const map = new GeoMap({
    container: el,
    center: [0, 0],
    zoom: baseZoom,
    attributionControl: false,
    canvasContextAttributes: { antialias: false },
    interactive: false,
    renderWorldCopies: false,
    style: {
      version: 8,
      sources: {},
      layers: [{ id: "water", type: "background", paint: { "background-color": "#152a2b" } }],
    },
  });
  await new Promise((resolve, reject) => {
    map.once("load", resolve);
    map.once("error", (e) => reject(e.error));
  });
  const overlay = new MapLibreOverlay({ interleaved: true, layers: [] });
  let rows,
    errors = [];
  map.on("render", didDraw);
  map.on("error", (e) => errors.push(String(e.error)));
  return {
    setData(s, c) {
      rows = s.cells.map((d) => ({
        row: d.data.row,
        vertices: polygon(d).flatMap(([x, y]) => location(x, y)),
      }));
      // MapLibre owns static geometry and native label collision. The overlay
      // carries frequent colour changes without retiling the GeoJSON source.
      const features = rows.map((r, i) => {
        const ring = Array.from({ length: 4 }, (_, j) => r.vertices.slice(2 * j, 2 * j + 2));
        return {
          type: "Feature",
          id: i,
          properties: {},
          geometry: { type: "Polygon", coordinates: [[...ring, ring[0]]] },
        };
      });
      map.addSource("district-cells", {
        type: "geojson",
        data: { type: "FeatureCollection", features },
        tolerance: 0,
      });
      map.addLayer({
        id: "cell-base",
        type: "fill",
        source: "district-cells",
        paint: { "fill-color": "#476d72", "fill-antialias": false },
      });
      const markers = s.labels.map((l) => ({
        type: "Feature",
        properties: { name: l.name, level: l.zoom, group: l.group },
        geometry: { type: "Point", coordinates: location(l.x, l.y) },
      }));
      map.addSource("markers", {
        type: "geojson",
        data: { type: "FeatureCollection", features: markers },
      });
      map.addLayer({
        id: "labels",
        type: "symbol",
        source: "markers",
        filter: [">=", ["zoom"], ["+", baseZoom, ["get", "level"]]],
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["sans-serif"],
          "text-size": 12,
          "symbol-sort-key": ["case", ["get", "group"], 0, 1],
        },
        paint: { "text-color": ["case", ["get", "group"], "#eaf5f1", "#102b30"] },
      });
      map.addControl(overlay);
      this.setColors(c);
    },
    setColors(c) {
      overlay.setProps({ layers: [polygons(rows, c, { beforeId: "labels" })] });
      map.triggerRepaint();
    },
    flyTo(c) {
      map.jumpTo({ center: location(c.x, c.y), zoom: baseZoom + c.zoom });
    },
    pick(x, y) {
      return overlay.pickObject({ x, y })?.object?.row;
    },
    async settled() {
      const start = performance.now();
      while (
        !map.isSourceLoaded("district-cells") ||
        !map.isSourceLoaded("markers") ||
        !map.areTilesLoaded()
      ) {
        if (errors.length) throw Error(errors.join("\n"));
        if (performance.now() - start > 30000) throw Error("MapLibre source tiles timed out");
        await new Promise(requestAnimationFrame);
      }
      if (errors.length) throw Error(errors.join("\n"));
      map.getCanvas().getContext("webgl2").finish();
    },
    destroy() {
      map.remove();
    },
  };
}
