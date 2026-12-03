import { fit, inside } from "./scene.js";

const vertex = `#version 300 es
in vec2 corner; in vec4 rect; in vec4 fill;
uniform vec4 camera; uniform float zoom;
out vec4 tint;
void main() {
  vec2 pos = (mix(rect.xy,rect.zw,corner)-camera.xy)*exp2(zoom)*2.0/camera.zw;
  gl_Position=vec4(pos.x,-pos.y,0.,1.); tint=fill;
}`;
const fragment = `#version 300 es
precision mediump float; in vec4 tint; out vec4 color;
void main() { color=tint; }`;

export async function mount(el, didDraw) {
  const canvas = el.appendChild(document.createElement("canvas"));
  const overlay = el.appendChild(document.createElement("canvas"));
  overlay.style.cssText = "position:absolute;inset:0;pointer-events:none";
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false });
  if (!gl) throw new Error("WebGL2 unavailable");
  const ctx = overlay.getContext("2d");
  const program = gl.createProgram();
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ]) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const buffers = [];
  function attribute(name, size, type, normalized, divisor) {
    const buffer = gl.createBuffer();
    buffers.push(buffer);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    const location = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, type, normalized, 0, 0);
    gl.vertexAttribDivisor(location, divisor);
    return buffer;
  }
  attribute("corner", 2, gl.FLOAT, false, 0);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const rect = attribute("rect", 4, gl.FLOAT, false, 1);
  const fill = attribute("fill", 4, gl.UNSIGNED_BYTE, true, 1);
  const cam = gl.getUniformLocation(program, "camera"),
    zoom = gl.getUniformLocation(program, "zoom");
  let data,
    camera = fit,
    eligible = [],
    level = -1;
  function render() {
    const w = el.clientWidth,
      h = el.clientHeight,
      r = devicePixelRatio;
    if (canvas.width !== Math.round(w * r) || canvas.height !== Math.round(h * r)) {
      for (const c of [canvas, overlay]) {
        c.width = Math.round(w * r);
        c.height = Math.round(h * r);
        c.style.width = w + "px";
        c.style.height = h + "px";
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
    }
    gl.clearColor(0.082, 0.165, 0.169, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform4f(cam, camera.x, camera.y, w, h);
    gl.uniform1f(zoom, camera.zoom);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, data.cells.length);
    ctx.setTransform(r, 0, 0, r, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.font = "12px system-ui";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const scale = 2 ** camera.zoom;
    if (level !== Math.floor(camera.zoom)) {
      level = Math.floor(camera.zoom);
      eligible = data.labels.filter((l) => l.zoom <= level);
    }
    for (const l of eligible) {
      const x = (l.x - camera.x) * scale + w / 2,
        y = (l.y - camera.y) * scale + h / 2;
      if (x < 0 || x > w || y < 0 || y > h) continue;
      ctx.fillStyle = l.group ? "#eef5f2" : "#102b30";
      ctx.fillText(l.name, x, y);
    }
    didDraw();
  }
  return {
    setData(s, c) {
      data = s;
      gl.bindBuffer(gl.ARRAY_BUFFER, rect);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array(s.cells.flatMap((d) => [d.x0, d.y0, d.x1, d.y1])),
        gl.STATIC_DRAW,
      );
      this.setColors(c);
    },
    setColors(c) {
      gl.bindBuffer(gl.ARRAY_BUFFER, fill);
      gl.bufferData(gl.ARRAY_BUFFER, c, gl.DYNAMIC_DRAW);
      render();
    },
    flyTo(c) {
      camera = c;
      render();
    },
    pick(x, y) {
      const px = (x - el.clientWidth / 2) / 2 ** camera.zoom + camera.x,
        py = (y - el.clientHeight / 2) / 2 ** camera.zoom + camera.y;
      let d = data.tree;
      while (d?.children) d = d.children.find((c) => inside(c, px, py));
      return d?.data.row;
    },
    settled() {
      gl.finish();
    },
    destroy() {
      for (const b of buffers) gl.deleteBuffer(b);
      gl.deleteProgram(program);
      canvas.remove();
      overlay.remove();
    },
  };
}
