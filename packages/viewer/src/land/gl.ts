/** Small helpers around WebGL2, the browser's way to the graphics card. */

export interface Program {
  use(): Uniforms;
  /** False while the browser is still compiling in the background. */
  isReady(): boolean;
  program: WebGLProgram;
}
export type Uniforms = Record<string, WebGLUniformLocation>;

/** Starts compiling at once and asks for the result only when it is needed, so that several can compile side by side. */
export function program(gl: WebGL2RenderingContext, vertex: string, fragment: string): Program {
  const linked = gl.createProgram();
  const shaders = [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ].map(([type, text]) => {
    const shader = gl.createShader(type as number);
    if (!shader) throw Error("The graphics card gave no shader.");
    gl.shaderSource(shader, text as string);
    gl.compileShader(shader);
    gl.attachShader(linked, shader);
    return shader;
  });
  gl.linkProgram(linked);
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  let uniforms: Uniforms | null = null;
  return {
    program: linked,
    isReady: () =>
      !parallel || gl.getProgramParameter(linked, parallel.COMPLETION_STATUS_KHR) === true,
    use() {
      // biome-ignore lint/correctness/useHookAtTopLevel: useProgram is a WebGL method.
      gl.useProgram(linked);
      if (uniforms) return uniforms;
      if (!gl.getProgramParameter(linked, gl.LINK_STATUS) && !gl.isContextLost())
        throw Error(
          shaders.map((s) => gl.getShaderInfoLog(s)).join("\n") || "A shader did not link.",
        );
      uniforms = {};
      const count = gl.getProgramParameter(linked, gl.ACTIVE_UNIFORMS) ?? 0;
      for (let i = 0; i < count; i++) {
        const name = gl.getActiveUniform(linked, i)?.name.replace("[0]", "");
        const place = name && gl.getUniformLocation(linked, name);
        if (name && place) uniforms[name] = place;
      }
      return uniforms;
    },
  };
}

/** A picture the card can draw into and read from. */
export interface Target {
  texture: WebGLTexture;
  frame: WebGLFramebuffer;
  w: number;
  h: number;
}
export function target(
  gl: WebGL2RenderingContext,
  unit: number,
  w: number,
  h: number,
  smaller: boolean,
  old?: Target,
): Target {
  if (old) {
    gl.deleteTexture(old.texture);
    gl.deleteFramebuffer(old.frame);
  }
  const texture = gl.createTexture();
  const frame = gl.createFramebuffer();
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  // With smaller copies of itself (mipmaps), one look can average over a wide area.
  const levels = smaller ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1;
  gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, w, h);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(
    gl.TEXTURE_2D,
    gl.TEXTURE_MIN_FILTER,
    smaller ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR,
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { texture, frame, w, h };
}

/** Whether the processor stands in for a graphics card. These are the names of the common stand-ins. */
export function drawsInSoftware(gl: WebGL2RenderingContext): boolean {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
}
