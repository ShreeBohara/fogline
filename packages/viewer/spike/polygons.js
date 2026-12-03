import { SolidPolygonLayer } from "@deck.gl/layers";

// Four corners per file, no extrusion or outlines. Geometry stays resident on
// camera and colour changes. Both deck adapters use the same polygon layer.
export function polygons(rows, colors, options = {}) {
  return new SolidPolygonLayer({
    id: "files",
    data: rows,
    getPolygon: (d) => d.vertices,
    getFillColor: (_d, { index }) => colors.subarray(index * 4, index * 4 + 4),
    updateTriggers: { getFillColor: [colors] },
    pickable: true,
    positionFormat: "XY",
    _normalize: false,
    ...options,
  });
}
