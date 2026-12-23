import { COMMON, GROUND } from "./common";

/** Finds the line of code under a pixel, and what is known about it. Used by both shaders below. */
const LINES = `
in vec2 vAt, vPlace;
flat in vec4 vRect, vText, vLines, vLook, vShare;
uniform sampler2D uFurrows;
uniform int uStarts[8];
uniform int uFinest;
out vec4 colour;

struct Line { bool text; float at; float row; float across; float wide; float high; };
// "per" is how much land one pixel covers, across and down.
Line lineAt(vec2 per) {
  Line l;
  float cw = vText.z, lineHeight = cw * 2.25;
  vec2 q = vAt - vText.xy;
  float column = floor(q.x / (vText.w * cw));
  l.across = q.x / cw - column * vText.w - 3.0;       // characters from the column's left edge, after a small margin
  l.row = q.y / lineHeight;
  l.at = clamp(column, 0.0, vLines.z - 1.0) * vLines.w + clamp(l.row, 0.0, vLines.w - 0.001);
  l.text = column >= 0.0 && column < vLines.z && l.row >= 0.0 && l.row < vLines.w && l.at < vLines.y;
  l.at = clamp(l.at, 0.0, vLines.y - 0.001);
  l.high = lineHeight / per.y;                        // pixels per line
  l.wide = vText.w * cw / per.x;                      // pixels per column
  return l;
}
// One entry of the tables: a furrow that stands for 2^level lines.
vec4 furrow(float line, int level) {
  int l = max(level, uFinest), i = uStarts[l] + ((int(vLines.x) + int(line)) >> l);
  return texelFetch(uFurrows, ivec2(i & 2047, i >> 11), 0);
}
vec2 fogAndHaze(vec4 f) {
  int both = int(f.b * 255.0 + 0.5);
  return vec2(float(both >> 4), float(both & 15)) / 15.0;
}
// Fog and haze here. Lines are read in blocks of about "block" pixels. If even the largest block
// is smaller, "whole" is the answer: what is known about the file as a whole. "roomy" is 0 in a field
// that has no room for several blocks, where they would say nothing about places either.
vec2 groundHere(Line l, float block, vec2 whole, float roomy) {
  float level = clamp(log2(block / l.high), 0.0, 7.0);
  float blockHigh = l.high * exp2(floor(level));
  float detail = smoothstep(0.42, 0.8, min(blockHigh, l.wide) / block) * step(0.001, uKnown) * roomy;
  if (detail <= 0.0) return whole;
  float f = fract(level);
  vec2 lines = mix(fogAndHaze(furrow(l.at, int(level))), fogAndHaze(furrow(l.at, min(int(level) + 1, 7))), smoothstep(0.3, 0.7, f));
  return mix(whole, lines, detail);
}
vec2 landPerPixel() {
  return max(vec2(length(vec2(dFdx(vAt.x), dFdy(vAt.x))), length(vec2(dFdx(vAt.y), dFdy(vAt.y)))), 1e-9);
}
`;

/**
 * A small hidden picture of the same view that tells the fog where it belongs: red is fog, green
 * is haze, blue is sun, and alpha says that a field is here at all.
 */
export const COVER_FRAGMENT = `${COMMON}${LINES}
uniform float uCoverDpr;      // pixels of this small picture per CSS pixel
// A small field has room for two or three clouds, so with noise alone its fog would be a matter of
// luck. Instead one bank of fog lies over one side of it and covers just its share. Every field has
// its own side. "size" is the field's size in CSS pixels.
float bankOver(float share, vec2 size) {
  if (share <= 0.0 || share >= 1.0) return share;
  float seed = vLook.y;
  vec2 at = vAt / vRect.zw;
  if (fract(seed * 7.0) < 0.5) at.x = 1.0 - at.x;
  if (fract(seed * 13.0) < 0.5) at.y = 1.0 - at.y;
  // How far away the bank's corner is: a mix of across and down. The places in between are more
  // frequent than the ends, so turn it into a rank. Then a third of the field ranks below a third.
  float part = 0.2 + 0.6 * fract(seed * 29.0), few = min(part, 1.0 - part), most = 1.0 - few;
  float far = mix(at.x, at.y, part);
  float rank = far < few ? far * far / (2.0 * few * most)
    : far > most ? 1.0 - (1.0 - far) * (1.0 - far) / (2.0 * few * most)
    : (far - few * 0.5) / most;
  // Two whole waves along the edge, so that it isn't straight. They give and take the same.
  rank += 0.07 * sin(12.566 * (part > 0.5 ? at.x : at.y) + seed * 40.0);
  // The fog keeps a little distance to fields with less (see ownCover). This makes up for it.
  float covered = share + 0.8 / min(size.x, size.y);
  float soft = min(0.30, min(share, 1.0 - share));
  float bank = smoothstep(-soft, soft, covered - rank);
  // A hole for the last few percent would only be a crumb.
  return mix(bank, share, smoothstep(0.85, 1.0, share));
}
void main() {
  vec2 per = landPerPixel();
  vec2 size = vRect.zw / per / uCoverDpr;
  float side = sqrt(size.x * size.y);                 // of a square as large as the field
  float bank = mix(bankOver(vShare.x, size), vShare.x, smoothstep(80.0, 160.0, side));
  vec2 g = groundHere(lineAt(per), 15.0 * uCoverDpr, vec2(bank, vShare.y), smoothstep(45.0, 90.0, side));
  colour = vec4(g, vShare.z, 1.0);
}`;

/** The fields, with their furrows. */
export const FIELD_FRAGMENT = `${COMMON}${GROUND}${LINES}
// Fields before sunrise, cool and quiet. Gold is kept for what somebody has shown they understand.
vec3 crop(float kind, float seed) {
  if (kind < 0.5) {                                   // code
    vec3 a = vec3(0.190, 0.370, 0.245), b = vec3(0.330, 0.490, 0.265), c = vec3(0.395, 0.510, 0.290), e = vec3(0.200, 0.405, 0.315);
    float s = seed * 3.0;
    return s < 1.0 ? mix(a, b, s) : s < 2.0 ? mix(b, c, s - 1.0) : mix(c, e, s - 2.0);
  }
  if (kind < 1.5) return mix(vec3(0.170, 0.410, 0.340), vec3(0.235, 0.450, 0.285), seed);     // tests, styles and pages
  if (kind < 2.5) return mix(vec3(0.285, 0.380, 0.310), vec3(0.345, 0.430, 0.340), seed);     // documents, like olive trees. Never gold: that is Sun
  return mix(vec3(0.245, 0.295, 0.275), vec3(0.290, 0.325, 0.295), seed);                     // settings and data, like bare stony ground. Not gold either
}
void main() {
  vec2 per = landPerPixel();
  float px = max(per.x, per.y);
  float r = min(min(min(vRect.z, vRect.w) * 0.14, 0.006), 13.0 * px);
  float d = inside(vAt, vRect.zw, r) + (grain(vPlace, 15.0) - 0.5) * r * 0.7;
  float a = smoothstep(-0.6 * px, 0.6 * px, d);
  if (a <= 0.0) discard;
  Line l = lineAt(per);
  float cssHigh = l.high / uDpr;                      // CSS pixels per line
  // On the way down evening falls: the fields darken into pages, all of them into nearly the same
  // deep green, and the lines begin to glow.
  float dusk = max(smoothstep(1.7, 4.4, cssHigh), 0.80 * uThrough * smoothstep(0.3, 1.5, cssHigh));

  // At every height one furrow stands for as many lines as fit, and splits in two on the way down.
  float want = clamp(log2(3.1 / cssHigh), 0.0, 6.0);
  int lo = int(floor(want)), hi = lo + 1;
  float t = smoothstep(0.25, 0.75, fract(want));
  vec4 f0 = furrow(l.at, lo), f1 = furrow(l.at, hi);
  // Until the real lengths are known, all lines are equally long. Then they grow into their shape.
  vec2 even = vec2(0.0, vLook.w), x0 = mix(even, f0.rg * 127.5, uShaped), x1 = mix(even, f1.rg * 127.5, uShaped);
  float s0 = exp2(float(lo)), s1 = exp2(float(hi)), ax = per.x / vText.z;
  float y0 = fract(l.at / s0), y1 = fract(l.at / s1), e0 = 0.7 / (s0 * l.high), e1 = 0.7 / (s1 * l.high);
  float in0 = smoothstep(x0.x - ax, x0.x + ax, l.across) * smoothstep(x0.y + ax, x0.y - ax, l.across);
  float in1 = smoothstep(x1.x - ax, x1.x + ax, l.across) * smoothstep(x1.y + ax, x1.y - ax, l.across);
  float b0 = smoothstep(0.20 - e0, 0.20 + e0, y0) * smoothstep(0.74 + e0, 0.74 - e0, y0);
  float b1 = smoothstep(0.20 - e1, 0.20 + e1, y1) * smoothstep(0.74 + e1, 0.74 - e1, y1);
  float ink = l.text ? mix(in0 * b0, in1 * b1, t) : 0.0;
  // In a field of a few pixels furrows would only flicker.
  float room = smoothstep(5.0, 11.0, min(vRect.z, vRect.w) / (px * uDpr));
  ink = mix(0.34, ink, room);

  float seed = vLook.y;
  vec3 base = crop(vLook.x, seed);
  base *= 0.80 + 0.36 * n1(vPlace * 1.3 + seed * 3.0) + 0.14 * (n1(vPlace * 7.0 + seed) - 0.5);
  // The soil gets dark first, while the furrows keep their light.
  float evening = smoothstep(0.0, 0.55, uThrough);
  base = mix(base, mix(vec3(dot(base, vec3(0.333))), vec3(0.200, 0.330, 0.255), 0.6), 0.20 * evening);
  vec3 soil = base * mix(0.74, 0.52, evening), crest = mix(base * vec3(1.52, 1.50, 1.40), vec3(0.800, 0.800, 0.600), 0.24);
  vec3 col = mix(soil, crest, ink * 0.92);

  // A low sun behind the far right corner: each hedge throws its shadow into the field.
  float w = min(min(vRect.z, vRect.w) * 0.10, 5.0 * uDpr * px);
  float shade = max(smoothstep(w * 1.6, 0.0, vRect.z - vAt.x), smoothstep(w * 1.3, 0.0, vAt.y)) * room;
  shade *= 1.0 - 0.6 * uThrough;                      // below the clouds the light is even
  float lit = max(smoothstep(w, 0.0, vAt.x), smoothstep(w, 0.0, vRect.w - vAt.y)) * room;
  col *= 1.0 - 0.42 * shade + 0.22 * lit * (1.0 - shade);
  // Room for the fourth ground: lines that a passed exercise covers lie in the sun.
  float sunny = max(mix(f0.a, f1.a, t), vShare.z);
  col = mix(col, mix(vec3(0.700, 0.470, 0.160), vec3(1.000, 0.830, 0.470), ink * 0.8 + 0.2), sunny);

  if (dusk > 0.0) {
    float near = smoothstep(2.0, 7.0, cssHigh);
    vec3 page = mix(vec3(0.046, 0.128, 0.108), base * 0.42, mix(0.36, 0.12, near)) * (1.0 - 0.30 * shade + 0.30 * lit * (1.0 - shade));
    page *= mix(1.50, 1.05, near);
    // Around the code the ground stays ground: rough grass, so that a short file doesn't lie in the dark.
    vec2 q = vAt - vText.xy, past = max(max(-q, q - vec2(vLines.z * vText.w * vText.z, vLines.w * vText.z * 2.25)), 0.0);
    float verge = smoothstep(1.0, 9.0, length(past) / vText.z), tuft = grain(vPlace, 12.0) * 0.5 + grain(vPlace, 31.0) * 0.5;
    page *= 1.0 + verge * (0.40 * (smoothstep(0.25, 0.75, tuft) * 0.6 + grain(vPlace, 2.2) * 0.4) - 0.10);
    // Down here every single line shows its ground: a soft band behind it and a thread in the margin.
    vec2 own = fogAndHaze(furrow(l.at, 0)) * uKnown;
    float clear = max(1.0 - own.x - own.y, 0.0) * uKnown;
    vec3 band = vec3(0.560, 0.660, 0.690) * own.x + vec3(0.270, 0.350, 0.400) * own.y;
    if (l.text) page += band * 0.075 * uKnown;
    vec3 who = vec3(0.900, 0.945, 0.950) * own.x + vec3(0.470, 0.570, 0.620) * own.y + vec3(0.400, 0.600, 0.340) * clear;
    float thread = l.text ? smoothstep(-2.30, -2.15, l.across) * smoothstep(-1.45, -1.60, l.across) : 0.0;
    page = mix(page, who, thread * 0.85 * uKnown);
    // The light of a line falls on the ground around it.
    vec2 off = vec2(max(max(x0.x - l.across, l.across - x0.y), 0.0) * 0.35, abs(y0 - 0.47) * s0);
    float glow = l.text && x0.y > x0.x ? exp(-dot(off, off) * 1.6) : 0.0;
    vec3 word = mix(base * 1.7 + 0.14, vec3(0.800, 0.900, 0.790), 0.72);
    page += word * glow * 0.115 * (1.0 - ink);
    page = mix(page, word, ink * 0.84);
    col = mix(col, page, dusk);
  }
  float far = clamp((1.0 / max(gl_FragCoord.w, 1e-6) / uFocal - 0.98) * 1.5, 0.0, 0.55) * uTilt.y * 1.5;
  col = mix(vec3(dot(col, vec3(0.333))), col, 1.0 + 0.10 * (1.0 - uThrough) * (1.0 - dusk) * (1.0 - 1.5 * ink));
  col = firstLight(air(col, far * 0.7)) * mix(0.35, 1.0, uDawn) * (1.0 + 0.17 * (1.0 - uThrough) * (1.0 - dusk)) * (1.0 - 0.16 * uThrough * (1.0 - dusk));
  colour = vec4(col, a);
}`;
