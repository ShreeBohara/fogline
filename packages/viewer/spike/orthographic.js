import { COORDINATE_SYSTEM, Deck, OrthographicView } from "@deck.gl/core";
import { CollisionFilterExtension } from "@deck.gl/extensions";
import { TextLayer } from "@deck.gl/layers";
import { polygons } from "./polygons.js";
import { fit, polygon } from "./scene.js";

export async function mount(el, didDraw) {
  const canvas = el.appendChild(document.createElement("canvas"));
  const view = (c) => ({ target: [c.x, c.y, 0], zoom: c.zoom });
  let ready;
  const boot = new Promise((resolve) => {
    ready = resolve;
  });
  const deck = new Deck({
    canvas,
    views: new OrthographicView({ flipY: true }),
    viewState: view(fit),
    controller: false,
    onLoad: ready,
    onAfterRender: didDraw,
    useDevicePixels: true,
  });
  await boot;
  const extension = new CollisionFilterExtension();
  let scene,
    rows,
    colors,
    labels,
    level = -1;
  function update(c) {
    if (level !== Math.floor(c.zoom)) {
      level = Math.floor(c.zoom);
      labels = new TextLayer({
        id: "labels",
        data: scene.labels.filter((d) => d.zoom <= level),
        coordinateSystem: COORDINATE_SYSTEM.CARTESIAN,
        getPosition: (d) => [d.x, d.y],
        getText: (d) => d.name,
        getSize: 12,
        getColor: (d) => (d.group ? [234, 245, 241] : [16, 43, 48]),
        characterSet: "auto",
        fontFamily: "system-ui",
        extensions: [extension],
        collisionEnabled: true,
        getCollisionPriority: (d) => (d.group ? 100 : 0),
      });
    }
    deck.setProps({
      viewState: view(c),
      layers: [polygons(rows, colors, { coordinateSystem: COORDINATE_SYSTEM.CARTESIAN }), labels],
    });
    deck.redraw("spike");
  }
  let camera = fit;
  return {
    setData(s, c) {
      scene = s;
      rows = s.cells.map((d) => ({ row: d.data.row, vertices: polygon(d).flat() }));
      colors = c;
      update(camera);
    },
    setColors(c) {
      colors = c;
      update(camera);
    },
    flyTo(c) {
      camera = c;
      update(c);
    },
    pick(x, y) {
      return deck.pickObject({ x, y, layerIds: ["files"] })?.object?.row;
    },
    settled() {
      canvas.getContext("webgl2").finish();
    },
    destroy() {
      deck.finalize();
      canvas.remove();
    },
  };
}
