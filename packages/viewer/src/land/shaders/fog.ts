import { COMMON } from "./common";

/**
 * The fog and the haze, drawn into a smaller picture that is laid over the land.
 *
 * For every pixel a ray goes down through the layer of cloud in a few steps. At each step the
 * noise says how dense the cloud is there, and a look towards the sun says how much light arrives.
 *
 * How much fog there is does not come from the noise. Over a field it is the field's own share,
 * read from the cover picture (see COVER_FRAGMENT). The noise only decides where in the field the
 * gaps are. Over water and hedges there is no code, so there the clouds may billow past the edges.
 */
export const FOG_FRAGMENT = `${COMMON}
in vec2 vUv;
out vec4 colour;
uniform sampler2D uCover, uNoise;
uniform sampler3D uCloud;
uniform vec2 uPointer, uSway;
uniform float uLantern;    // the lamp at the pointer, 0 to 1
uniform float uDepth;      // height of the clouds, in pixels
uniform float uArrive;     // 0 to 1 while the fog rolls in
uniform float uCoverDpr;   // pixels of the cover picture per CSS pixel
uniform int uSteps;
uniform float uMeasure;    // 1: write the bare amounts of fog and haze instead of colours

// Pixels from the middle of the screen, and a height -> a spot.
vec2 spotAt(vec2 screen, float h) {
  float below = max(uFocal * uTilt.x + screen.y * uTilt.y, uFocal * 0.04);
  float y = (screen.y * (uFocal - h * uTilt.x) + h * uFocal * uTilt.y) / below;
  return vec2(screen.x * (uFocal - y * uTilt.y - h * uTilt.x) / uFocal, y) / uScale + uCentre;
}
// A spot on the ground -> where it is in the cover picture.
vec2 uvOf(vec2 spot) {
  vec2 g = (spot - uCentre) * uScale;
  float k = uFocal / max(uFocal - g.y * uTilt.y, uFocal * 0.05);
  return vec2(g.x, -g.y * uTilt.x) * k / uView + 0.5;
}
float gB, gF;
// Cloud noise that keeps its size on the screen: each size fades into the next on the way down.
float cloud(vec2 w, float h) {
  float k = exp2(gB) * 1.42;
  vec2 wind = vec2(0.0185, 0.0066) * uTime - vec2(0.42, 0.10) * (1.0 - uArrive) * (1.0 - uArrive);
  w *= vec2(0.82, 1.12);
  float a = texture(uCloud, vec3(w * k + wind, h * 0.26 + uTime * 0.0045)).r;
  float b = texture(uCloud, vec3(w * k * 2.0 + wind * 1.7 + 0.37, h * 0.36 + uTime * 0.0075 + 0.2)).r;
  float c = texture(uCloud, vec3(w * k * 4.0 + wind * 2.6 + 0.71, h * 0.50 + uTime * 0.0110 + 0.5)).r;
  return a * 0.62 * (1.0 - gF) + b * (0.62 * gF + 0.38 * (1.0 - gF)) + c * 0.38 * gF;
}
// How dense the cloud is: "n" is the noise, "share" how much of the ground it has to hide, "h" the
// height. There are two parts. Billows rise where the noise is high and give the cloud its shape.
// A flat deck lies beneath them. The noise is spread evenly between 0 and 1, so "n > 1 - share"
// is true for just that share of the ground: this is what makes the cover match the field.
float billow(float n, float share, float h) {
  return clamp((n - mix(1.02, 0.15, share) - h * h * 0.80) * 3.2, 0.0, 1.0) * smoothstep(0.0, 0.06, share);
}
float deck(float n, float share, float h) {
  return clamp((n - mix(1.02, -0.10, share)) * 7.0, 0.0, 1.0) * smoothstep(0.42, 0.16, h) * smoothstep(0.0, 0.06, share);
}
// The noise for the deck. A field with a bit of everything gets many small patches, because with a
// few large ones its cover would be a matter of luck.
float patches(float n, vec2 w, float h, float share) {
  n = smoothstep(0.06, 0.94, n);
  float mixed = 4.0 * share * (1.0 - share);
  if (mixed < 0.02) return n;
  vec3 at = vec3(w * vec2(0.9, 1.1) * exp2(gB) * 8.0, h * 0.5 + uTime * 0.012);
  float fine = mix(texture(uCloud, at).r, texture(uCloud, vec3(at.xy * 2.0, at.z)).r, gF);
  return mix(n, fine, min(mixed * 1.4, 0.85));
}
// The cover around a spot, averaged over a wide circle, so that it says nothing about single fields.
vec3 around(vec2 uv, float blur) {
  vec4 m = textureLod(uCover, uv, blur);
  return m.rgb / max(m.a, 0.30) * smoothstep(0.03, 0.30, m.a);
}

void main() {
  vec2 screen = (vec2(vUv.x, 1.0 - vUv.y) - 0.5) * uView;
  float z = log2(max(uScale / uDpr, 1.0) / (1100.0 * small()));
  gB = floor(z); gF = z - gB;
  // The clouds are nearer than the ground, so they shift against it as the pointer moves.
  vec2 top = spotAt(screen, uDepth) + uSway / uScale, low = spotAt(screen, 0.0);
  float one = uDpr / uScale;                     // one CSS pixel, on the land
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float wide = log2(28.0 * small() * uCoverDpr), narrow = log2(7.0 * uCoverDpr);
  vec2 rag = texture(uNoise, low * exp2(gB) * 2.6 + uTime * 0.002).gb - 0.5;

  // This pixel's own field. Where a field with less fog is only a few pixels away, that one
  // decides. So a gap in the clouds never closes over its own field: its soft and ragged edge lies
  // outside, over the hedge.
  vec2 uneven = rag * uDpr / uView, step = (2.3 + 4.0 * rag.x) * uDpr / uView;
  vec4 here = textureLod(uCover, vUv, 0.0);
  float field = smoothstep(0.05, 0.40, here.a);
  vec3 own = here.rgb / max(here.a, 0.01), near = around(vUv + uneven * 26.0, wide);
  for (int i = 0; i < 4; i++) {
    vec4 next = textureLod(uCover, vUv + step * vec2(i % 2 * 2 - 1, i / 2 * 2 - 1), 0.0);
    if (next.a > 0.6) own.r = min(own.r, next.r / next.a);
  }
  // Between two fields the fog of both closes over the hedge.
  vec4 beside = textureLod(uCover, vUv + uneven * 8.0, narrow);
  float hedge = smoothstep(0.0, 0.60, beside.r / max(beside.a, 0.02)), inland = smoothstep(0.20, 0.45, beside.a);

  float lamp = uLantern * smoothstep(1.15, 0.15, length(screen - uPointer) / (165.0 * uDpr) + rag.x * 0.75);
  // On opening, the fog comes in from the water on the sun's side and settles where it belongs.
  float come = uArrive >= 1.0 ? 1.0 : smoothstep(0.0, 0.55, uArrive * 2.15 - (1.0 - low.x) * 0.95 - (rag.x + 0.5) * 0.65);
  float keep = (1.0 - 0.92 * lamp) * come;

  float side = smoothstep(1.30, 0.05, length((vUv - vec2(0.88, 1.02)) * vec2(1.0, 0.92))) * (1.0 - 0.75 * uThrough);
  vec3 warm = mix(vec3(0.905, 0.945, 0.945), vec3(1.050, 0.880, 0.700), side);
  vec3 cool = mix(vec3(0.250, 0.375, 0.440), vec3(0.420, 0.450, 0.505), side);
  float open = 1.0 - 0.52 * uThrough;            // on the way down through the clouds they open up

  vec2 toSun = vec2(0.62, -0.78);
  vec3 light = vec3(0.0);
  float through = 1.0;
  for (int i = 0; i < uSteps; i++) {
    float t = (float(i) + jitter) / float(uSteps), h = 1.0 - t;
    vec2 w = mix(top, low, t);
    // Past the shore the fog frays out over the water.
    float water = max(around(uvOf(w) + uneven * 48.0 * small(), wide).r, near.r) * 0.94;
    float share = mix(mix(water, hedge, inland), own.r, field) * come;
    if (share < 0.004) continue;
    // The billows take their height from the whole neighbourhood, so that they roll on over the
    // borders of fields. Only a field with less fog than its neighbours holds them down.
    float high = min(near.r * come + 0.04, mix(share * share, share, smoothstep(0.7, 1.0, share))) * open;
    float n = cloud(w, h), dense = max(billow(n, high, h), h < 0.42 ? deck(patches(n, w, h, share), share * open, h) : 0.0) * keep;
    if (dense <= 0.0) continue;
    // How much cloud stands between here and the sun.
    float block = billow(cloud(w + toSun * 34.0 * one, h + 0.2), high, min(h + 0.12, 1.0)) * 0.65
                + billow(cloud(w + toSun * 82.0 * one, h + 0.4), high, min(h + 0.26, 1.0)) * 0.50;
    float sunlight = exp(-block * 2.1) * (0.30 + 0.70 * h) + 0.45 * (n - 0.5) * (1.0 - h);
    float stop = 1.0 - exp(-dense * 13.0 / float(uSteps));
    light += through * stop * mix(cool, warm, clamp(sunlight * 1.35, 0.0, 1.0));
    through *= 1.0 - stop;
    if (through < 0.02) break;
  }
  float fog = 1.0 - through;

  // Haze is a thin sheet of mist low on the ground, in long streaks. Cooler and flatter than fog.
  float streak = smoothstep(0.20, 0.80, cloud(low * vec2(0.55, 1.25) + 0.4, 0.1));
  float misty = mix(near.g * 0.55, own.g, field) * come;
  float haze = misty * (0.20 + 0.42 * streak) * (1.0 - 0.80 * lamp) * (1.0 - 0.72 * uThrough);
  if (uMeasure > 0.5) { colour = vec4(fog, haze, own.r * field, field); return; }
  light += through * haze * mix(vec3(0.610, 0.715, 0.770), vec3(0.840, 0.785, 0.750), side);
  through *= 1.0 - haze;

  float a = 1.0 - through, stay = mix(1.0, 0.80, uThrough) * (1.0 - 0.86 * uClose);
  light *= stay; a *= stay;

  // The clouds' shadow on the ground, away from the sun.
  float shadow = 0.42 * smoothstep(0.30, 0.95, around(uvOf(low + toSun * 40.0 * one), wide).r) * smoothstep(0.30, 0.60, cloud(low + toSun * 40.0 * one, 0.1));
  // A gap in the clouds lets the light in, or a field without fog would look like a dark hole.
  shadow *= (1.0 - uThrough) * (1.0 - 0.6 * lamp) * come * (1.0 - 0.75 * field * (1.0 - own.r));
  colour = vec4(light * mix(0.30, 1.0, uDawn), 1.0 - (1.0 - a) * (1.0 - shadow));
}`;

/** Lays the small fog picture over the land. A soft filter hides that it is small. */
export const LAY_FRAGMENT = `${COMMON}
in vec2 vUv;
uniform sampler2D uFrom;
out vec4 colour;
void main() {
  vec2 p = 0.85 / vec2(textureSize(uFrom, 0));
  colour = texture(uFrom, vUv) * 0.25
    + (texture(uFrom, vUv + vec2(p.x, 0.0)) + texture(uFrom, vUv - vec2(p.x, 0.0)) + texture(uFrom, vUv + vec2(0.0, p.y)) + texture(uFrom, vUv - vec2(0.0, p.y))) * 0.125
    + (texture(uFrom, vUv + p) + texture(uFrom, vUv - p) + texture(uFrom, vUv + vec2(p.x, -p.y)) + texture(uFrom, vUv + vec2(-p.x, p.y))) * 0.0625;
}`;
