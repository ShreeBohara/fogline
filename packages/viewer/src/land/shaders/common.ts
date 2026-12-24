/**
 * What all shaders share. They run on the graphics card, once for every corner (vertex) or every
 * pixel (fragment). Two kinds of position appear:
 *
 * - a "place" is where the layout put something,
 * - a "spot" is where the gentle bend moves it, so that borders curve like real ones.
 *
 * Distances on the screen are in device pixels, with y pointing down. This is the same camera as
 * in ../camera.ts.
 */
export const COMMON = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler3D;
uniform vec2 uCentre;     // the spot in the middle of the screen
uniform vec2 uView;       // size of the picture
uniform vec2 uTilt;       // cosine and sine of the tilt
uniform vec2 uLand;       // size of the land
uniform float uScale;     // pixels per unit of land
uniform float uFocal;     // distance from the eye, in pixels
uniform float uBend;
uniform float uTime;      // seconds of wind
uniform float uDawn;      // 0 to 1 while the picture lights up on opening
uniform float uDpr;       // device pixels per CSS pixel
uniform float uThrough;   // 0 above the clouds, 1 below them
uniform float uClose;     // 0 to 1 on the last part of the way down, where single lines appear
uniform float uShaped;    // 0 to 1 once the length of every line is there
uniform float uKnown;     // 0 to 1 once the facts about the lines are there

vec2 bendBy(vec2 p) {
  return vec2(
    sin(p.y * 5.3 + 1.1) + 0.50 * sin(p.y * 11.7 + p.x * 4.1 + 0.4) + 0.22 * sin(p.x * 19.0 - p.y * 13.0),
    sin(p.x * 4.7 + 2.6) + 0.50 * sin(p.x * 10.3 - p.y * 5.2 + 1.9) + 0.22 * sin(p.y * 21.0 + p.x * 9.0)) * uBend;
}
// A phone gets finer lines and smaller clouds.
float small() { return clamp(uView.x / uDpr / 1300.0, 0.46, 1.0); }
`;

/** For the shaders that draw the ground: noise, soft edges and the light of the rising sun. */
export const GROUND = `
uniform sampler2D uNoise;
float n1(vec2 p) { return texture(uNoise, p).r; }
// Distance inside a parcel with round corners, in units of land. Positive is inside.
float inside(vec2 at, vec2 size, float r) {
  vec2 q = abs(at - size * 0.5) - size * 0.5 + r;
  return r - length(max(q, 0.0)) - min(max(q.x, q.y), 0.0);
}
// The same texture at every height: one size fades into the next on the way down.
float grain(vec2 w, float k) {
  float z = log2(max(uScale / (900.0 * uDpr), 0.25)), b = floor(z), f = z - b;
  return mix(n1(w * k * exp2(b)), n1(w * k * exp2(b + 1.0) + 0.31), f);
}
vec3 air(vec3 c, float far) { return mix(c, vec3(0.420, 0.520, 0.560), far); }
// The sun is about to come up behind the far right corner: 1 there, 0 in the near left one.
float sunrise() {
  vec2 uv = gl_FragCoord.xy / uView;
  return smoothstep(1.20, 0.0, length((uv - vec2(0.94, 1.02)) * vec2(1.0, 0.92))) * min(uTilt.y * 1.62, 1.0);
}
vec3 firstLight(vec3 c) { return c * mix(vec3(1.0), vec3(1.72, 1.36, 0.98), sunrise()); }
`;

/** Every piece of land is one rectangle. The card draws all of them with a single call. */
export const PIECE_VERTEX = `${COMMON}
layout(location=0) in vec2 aCell;    // a corner inside the rectangle, 0 to 1
layout(location=1) in vec4 aRect;    // x, y, width, height
layout(location=2) in vec4 aText;    // where the text begins, width of a character, characters per column
layout(location=3) in vec4 aLines;   // first line in the tables, number of lines, columns, lines per column
layout(location=4) in vec4 aLook;    // kind of crop, a random number, depth, end of an even line
layout(location=5) in vec4 aRoom;    // how far each side may move out: left, top, right, bottom
layout(location=6) in vec4 aShare;   // share of fog, haze and sun in the whole file, unused
uniform float uHome;                 // the scale with the whole land in view
uniform float uApron;                // for folders: how much water around an island is drawn too, in pixels
out vec2 vAt, vPlace;
flat out vec4 vRect, vText, vLines, vLook, vShare;
void main() {
  // On the way down the gaps stop growing, so that there is always code in view: every side moves
  // out until half the gap is a few pixels, or a few dozen where there is water.
  vec4 gap = max(aRoom, 0.0) * uScale;
  vec4 most = clamp(aRoom * uHome * 4.5, 5.0 * uDpr, 70.0 * uDpr);
  vec4 grow = (gap - most * (1.0 - exp(-gap / most))) / uScale;
  // At the shore the gaps of all folders add up. A file (it has lines) doesn't take all of that, or
  // its ground would say it is much longer than it is. The rest stays woodland.
  if (aLines.y > 0.0) grow = min(grow, 0.15 * min(aRect.z, aRect.w));
  vec4 rect = vec4(aRect.xy - grow.xy, aRect.zw + grow.xy + grow.zw);
  float apron = aLook.z < 0.5 ? uApron / uScale : 0.0;
  vAt = aCell * (rect.zw + 2.0 * apron) - apron;
  vec2 place = rect.xy + vAt;
  vPlace = place;
  vRect = rect; vText = vec4(aText.xy + grow.xy, aText.zw); vLines = aLines; vLook = aLook; vShare = aShare;
  vec2 g = (place + bendBy(place) - uCentre) * uScale;
  gl_Position = vec4(g.x * uFocal / (uView.x * 0.5), -g.y * uTilt.x * uFocal / (uView.y * 0.5), 0.0, uFocal - g.y * uTilt.y);
}`;

/** One triangle that is larger than the screen. */
export const SCREEN_VERTEX = `${COMMON}
out vec2 vUv;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 2.0 : 0.0, gl_VertexID == 2 ? 2.0 : 0.0);
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
