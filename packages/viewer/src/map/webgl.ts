import { rgb } from "./colors";
import type { Cell } from "./layout";

const vertexSource = `#version 300 es
layout(location = 0) in vec2 corner;
layout(location = 1) in vec4 rect;
layout(location = 2) in vec3 fill;
uniform vec4 camera;
uniform float scale;
out vec3 tint;

void main() {
  vec2 size = rect.zw * scale;
  float gap = min(0.8, min(size.x, size.y) * 0.07);
  vec2 pixel = camera.xy + rect.xy * scale + corner * max(vec2(0.15), size - gap);
  vec2 clip = 2.0 * pixel / camera.zw - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  tint = fill;
}`;

const fragmentSource = `#version 300 es
precision mediump float;
in vec3 tint;
out vec4 color;
void main() {
  color = vec4(tint, 1.0);
}`;

export class WebGLFills {
  private indices: number[] = [];
  private buffers: WebGLBuffer[] = [];
  private program: WebGLProgram | null = null;
  private rects!: WebGLBuffer;
  private colors!: WebGLBuffer;
  private camera: WebGLUniformLocation | null = null;
  private scale: WebGLUniformLocation | null = null;

  private constructor(private gl: WebGL2RenderingContext) {}

  static create(canvas: HTMLCanvasElement): WebGLFills | null {
    let fills: WebGLFills | undefined;
    try {
      const gl = canvas.getContext("webgl2", {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        failIfMajorPerformanceCaveat: true,
      });
      if (!gl || gl.isContextLost()) return null;
      fills = new WebGLFills(gl);
      fills.initialize();
      return fills;
    } catch {
      fills?.destroy();
      return null;
    }
  }

  private initialize() {
    const { gl } = this;
    const program = gl.createProgram();
    if (!program) throw Error("Cannot create WebGL program");
    this.program = program;
    for (const [kind, source] of [
      [gl.VERTEX_SHADER, vertexSource],
      [gl.FRAGMENT_SHADER, fragmentSource],
    ] as const) {
      const shader = gl.createShader(kind);
      if (!shader) throw Error("Cannot create WebGL shader");
      try {
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
          throw Error("Cannot compile WebGL shader");
        gl.attachShader(program, shader);
      } finally {
        gl.deleteShader(shader);
      }
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error("Cannot link WebGL program");
    // biome-ignore lint/correctness/useHookAtTopLevel: useProgram is a WebGL method.
    gl.useProgram(program);
    this.camera = gl.getUniformLocation(program, "camera");
    this.scale = gl.getUniformLocation(program, "scale");
    this.attribute(0, 2, gl.FLOAT, false, 0);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    this.rects = this.attribute(1, 4, gl.FLOAT, false, 1);
    this.colors = this.attribute(2, 3, gl.UNSIGNED_BYTE, true, 1);
    if (gl.getError() !== gl.NO_ERROR) throw Error("Cannot initialize WebGL buffers");
  }

  private attribute(
    location: number,
    size: number,
    type: number,
    normalized: boolean,
    divisor: number,
  ) {
    const { gl } = this;
    const buffer = gl.createBuffer();
    if (!buffer) throw Error("Cannot create WebGL buffer");
    this.buffers.push(buffer);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, type, normalized, 0, 0);
    gl.vertexAttribDivisor(location, divisor);
    return buffer;
  }

  setCells(cells: Cell[]) {
    const { gl } = this;
    const rects = new Float32Array(cells.length * 4);
    this.indices = [];
    for (const { x, y, w, h, node } of cells) {
      if (node.index === null) continue;
      rects.set([x, y, w, h], this.indices.length * 4);
      this.indices.push(node.index);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.rects);
    gl.bufferData(gl.ARRAY_BUFFER, rects.subarray(0, this.indices.length * 4), gl.STATIC_DRAW);
  }

  setColors(steps: Int8Array, palette: readonly string[], missing: string) {
    const { gl } = this;
    const colors = new Uint8Array(this.indices.length * 3);
    const ramp = palette.map(rgb);
    const missingRgb = rgb(missing);
    for (const [i, index] of this.indices.entries()) {
      colors.set(ramp[steps[index] ?? -1] ?? missingRgb, i * 3);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.colors);
    gl.bufferData(gl.ARRAY_BUFFER, colors, gl.DYNAMIC_DRAW);
  }

  draw(
    canvas: HTMLCanvasElement,
    x: number,
    y: number,
    w: number,
    h: number,
    scale: number,
    background: string,
  ) {
    const { gl } = this;
    const [r, g, b] = rgb(background);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(r / 255, g / 255, b / 255, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform4f(this.camera, x, y, w, h);
    gl.uniform1f(this.scale, scale);
    if (this.indices.length) gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.indices.length);
  }

  destroy() {
    for (const buffer of this.buffers) this.gl.deleteBuffer(buffer);
    this.gl.deleteProgram(this.program);
  }
}
