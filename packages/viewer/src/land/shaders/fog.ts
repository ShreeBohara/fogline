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

// How large the clouds are on the screen. All lengths are in CSS pixels.
const float BAY = 28.0;            // the circle that counts as the neighbourhood of a spot
const float BANK = 13.0;           // the same for the haze, which follows the fields more closely
const float HEDGE = 7.0;           // wide enough to see the fields on both sides of a hedge
const float LAMP = 165.0;          // how far the lamp at the pointer shines
const float SHADOW = 40.0;         // how far the clouds throw their shadow
// How much light the clouds let through. Larger is thicker.
const float THICKNESS = 13.0;
const float DECK_TOP = 0.42;       // the flat deck ends here, the billows go up to 1
const vec2 TO_SUN = vec2(0.62, -0.78);

// The clouds keep their size on the screen, so their noise is read at two sizes, the second twice as
// fine. gSize says which two, gFiner how far the second one has taken over. main() sets them first.
float gSize, gFiner;

// 1. The noise.

float cloud(vec2 w, float h) {
  float k = exp2(gSize) * 1.42;
  vec2 wind = vec2(0.0185, 0.0066) * uTime - vec2(0.42, 0.10) * (1.0 - uArrive) * (1.0 - uArrive);
  w *= vec2(0.82, 1.12);
  float a = texture(uCloud, vec3(w * k + wind, h * 0.26 + uTime * 0.0045)).r;
  float b = texture(uCloud, vec3(w * k * 2.0 + wind * 1.7 + 0.37, h * 0.36 + uTime * 0.0075 + 0.2)).r;
  float c = texture(uCloud, vec3(w * k * 4.0 + wind * 2.6 + 0.71, h * 0.50 + uTime * 0.0110 + 0.5)).r;
  return a * 0.62 * (1.0 - gFiner) + b * (0.62 * gFiner + 0.38 * (1.0 - gFiner)) + c * 0.38 * gFiner;
}
// How dense the cloud is: "n" is the noise, "share" how much of the ground it has to hide, "h" the
// height. There are two parts. Billows rise where the noise is high and give the cloud its shape.
// A flat deck lies beneath them. The noise is spread evenly between 0 and 1, so "n > 1 - share"
// is true for just that share of the ground: this is what makes the cover match the field.
float billow(float n, float share, float h) {
  return clamp((n - mix(1.02, 0.16, share) - h * h * 0.62) * mix(2.7, 0.9, uClose), 0.0, 1.0) * smoothstep(0.0, 0.06, share);
}
float deck(float n, float share, float h) {
  return clamp((n - mix(1.02, -0.10, share)) * mix(7.0, 1.3, max(uClose, 0.6 * uThrough)), 0.0, 1.0) * smoothstep(DECK_TOP, 0.16, h) * smoothstep(0.0, 0.06, share);
}
// The noise for the deck. A field with a bit of everything gets many small patches, because with a
// few large ones its cover would be a matter of luck. From nearby they would look like spots.
float patches(float n, vec2 w, float h, float share) {
  n = smoothstep(0.06, 0.94, n);
  float mixed = 4.0 * share * (1.0 - share);
  if (mixed < 0.02) return n;
  vec3 at = vec3(w * vec2(0.9, 1.1) * exp2(gSize) * 8.0, h * 0.5 + uTime * 0.012);
  float fine = mix(texture(uCloud, at).r, texture(uCloud, vec3(at.xy * 2.0, at.z)).r, gFiner);
  return mix(n, clamp((fine - 0.12) / 0.76, 0.0, 1.0), min(mixed * 1.4, 0.92) * (1.0 - 0.85 * uThrough));
}

// 2. What the cover picture says about a pixel.

struct Ground {
  float field;     // 1 on a field, 0 between fields
  vec3 own;        // share of fog and haze in the field itself
  vec3 near;       // the same for the neighbourhood
  float hedge;     // fog of the fields on both sides of a hedge
  float inland;    // 0 at the shore, 1 further in
  float hood;      // the fog that every field moves towards on the way down
  float closed;    // how far it has done so: 0 from above, 1 below the clouds
};
// How much the cover picture has to be blurred for a circle of so many CSS pixels.
float blurFor(float pixels) { return log2(pixels * uCoverDpr); }
// The cover around a spot, averaged over a wide circle, so that it says nothing about single fields.
vec3 around(vec2 uv, float blur) {
  vec4 m = textureLod(uCover, uv, blur);
  return m.rgb / max(m.a, 0.30) * smoothstep(0.02, 0.22, m.a);
}
// The field under this pixel. Where a field with less fog is only a few pixels away, that one
// decides. So a gap in the clouds never closes over its own field: its soft and ragged edge lies
// outside, over the hedge.
vec3 ownCover(vec4 here, float rag) {
  vec3 own = here.rgb / max(here.a, 0.01);
  vec2 step = (2.3 + 4.0 * rag) * uDpr / uView;
  for (int i = 0; i < 4; i++) {
    vec4 next = textureLod(uCover, vUv + step * vec2(i % 2 * 2 - 1, i / 2 * 2 - 1), 0.0);
    if (next.a > 0.6) own.r = min(own.r, next.r / next.a);
  }
  return own;
}
// "rag" is noise that makes all borders uneven.
Ground groundUnder(vec2 rag) {
  Ground g;
  vec2 uneven = rag * uDpr / uView;
  float bay = blurFor(BAY * small()), hedge = blurFor(HEDGE);
  vec4 here = textureLod(uCover, vUv, 0.0);
  g.field = smoothstep(0.05, 0.40, here.a);
  g.own = ownCover(here, rag.x);
  g.near = around(vUv + uneven * 26.0, bay);
  // Between two fields the fog of both closes over the hedge.
  vec4 beside = textureLod(uCover, vUv + uneven * 8.0, hedge);
  g.hedge = smoothstep(0.0, 0.60, beside.r / max(beside.a, 0.02));
  g.inland = smoothstep(0.12, 0.50, textureLod(uCover, vUv, hedge + 1.0).a);
  // On the way down the clouds stop following the borders, or they would break along them like a
  // brick wall: the share of the whole neighbourhood takes over, and the hedges close. A field
  // without fog stays without it at every height.
  vec4 wider = textureLod(uCover, vUv + uneven * 20.0, bay + 1.6);
  g.hood = wider.r / max(wider.a, 0.20) * mix(1.0, smoothstep(0.0, 0.06, g.own.r), g.field);
  g.closed = smoothstep(0.0, 0.5, uThrough) * smoothstep(0.25, 0.60, wider.a);
  return g;
}

// 3. The light, the lamp and the arrival.

// Clouds have a lit and a shaded side. Both are warmer towards the sun, which is behind the far
// right corner.
struct Light { float side; vec3 warm; vec3 cool; };
Light lightHere() {
  Light l;
  l.side = smoothstep(1.30, 0.05, length((vUv - vec2(0.88, 1.02)) * vec2(1.0, 0.92))) * (1.0 - 0.75 * uThrough);
  l.warm = mix(vec3(0.905, 0.945, 0.945), vec3(1.050, 0.880, 0.700), l.side);
  l.cool = mix(vec3(0.250, 0.375, 0.440), vec3(0.420, 0.450, 0.505), l.side);
  return l;
}
float lampAt(vec2 screen, float rag) {
  return uLantern * smoothstep(1.15, 0.15, length(screen - uPointer) / (LAMP * uDpr) + rag * 0.75);
}
// On opening, the fog comes in from the water on the sun's side and settles where it belongs.
float arrivalAt(vec2 low, float rag) {
  return uArrive >= 1.0 ? 1.0 : smoothstep(0.0, 0.55, uArrive * 2.15 - (1.0 - low.x) * 0.95 - (rag + 0.5) * 0.65);
}

// 4. The fog: a walk down through the layer of cloud, from "top" to "low".

// How much light comes from the clouds, and how much of the ground's own light is left.
struct Walk { vec3 light; float through; };
Walk walkDown(vec2 top, vec2 low, Ground g, Light l, float come, float lamp) {
  float one = uDpr / uScale;                     // one CSS pixel, on the land
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float keep = (1.0 - 0.92 * lamp) * come;
  float open = 1.0 - 0.52 * uThrough;            // on the way down through the clouds they open up
  float airy = mix(1.0, open, mix(0.74 + 0.26 * g.field, 1.0, smoothstep(0.0, 0.5, uThrough)));   // at first the mist holds on longest in the hedges
  // Past the shore only the billows go on, over the water, further in one place than in another.
  vec2 reach = (texture(uNoise, low * exp2(gSize) * 1.3 + 0.2).gb - 0.5) * 150.0 * small() * uDpr / uView;
  float bay = blurFor(BAY * small()), land = max(g.field, g.inland);
  Walk walk = Walk(vec3(0.0), 1.0);
  for (int i = 0; i < uSteps; i++) {
    float t = (float(i) + jitter) / float(uSteps), h = 1.0 - t;
    vec2 w = mix(top, low, t);
    float water = around(uvOf(w) + reach, bay + 0.9).r * 0.96;
    float share = mix(mix(mix(water, g.hedge, g.inland), g.own.r, g.field), g.hood, g.closed) * come;
    if (share < 0.004) continue;
    // The billows take their height from the whole neighbourhood, so that they roll on over the
    // borders of fields. Only a field with less fog than its neighbours holds them down.
    float high = mix(water * come, min(g.near.r * come + 0.04, mix(share * share, share, smoothstep(0.7, 1.0, share))), land);
    high = mix(high, g.hood * come, g.closed) * airy;
    float n = cloud(w, h), dense = billow(n, high, h) * keep * 0.70;
    if (h < DECK_TOP) dense = max(dense, deck(patches(n, w, h, share), share * airy, h) * keep * max(land, g.closed));
    if (dense <= 0.0) continue;
    // How much cloud stands between here and the sun.
    float block = billow(cloud(w + TO_SUN * 34.0 * one, h + 0.2), high, min(h + 0.12, 1.0)) * 0.65
                + billow(cloud(w + TO_SUN * 82.0 * one, h + 0.4), high, min(h + 0.26, 1.0)) * 0.50;
    float sunlight = exp(-block * 2.1) * (0.30 + 0.70 * h) + 0.45 * (n - 0.5) * (1.0 - h);
    float stop = 1.0 - exp(-dense * THICKNESS / float(uSteps));
    walk.light += walk.through * stop * mix(l.cool, l.warm, clamp(sunlight * 1.35, 0.0, 1.0));
    walk.through *= 1.0 - stop;
    if (walk.through < 0.02) break;
  }
  return walk;
}

// 5. The haze: thin mist low on the ground. Unlike fog it ignores borders: its banks lie over several
// fields and the hedges between them, denser where more lines are hazy. Only a field without any
// hazy line holds them back, so that little more than their edge drifts in.
float hazeAt(vec2 low, vec2 rag, Ground g, float come, float lamp) {
  vec4 about = textureLod(uCover, vUv + rag * uDpr / uView * 14.0, blurFor(BANK * small()));
  float hazy = about.g / max(about.a, 0.25);
  float share = mix(hazy, g.near.g, 0.35) * smoothstep(0.05, 0.40, about.a);
  share = mix(share, g.own.g, 0.30 * g.field) * mix(1.0, smoothstep(0.0, 0.10, g.own.g) * 0.88 + 0.12, g.field) * come;
  float bank = mix(cloud(low * vec2(0.75, 1.25) + 0.4, 0.1), cloud(low * vec2(2.1, 3.6) + 0.7, 0.3), 0.30);
  // A larger share gives wider banks, not only denser ones. So a little haze is still a wisp that
  // catches the eye, and not an even grey.
  bank = smoothstep(0.18, 0.82, bank);
  float edge = 1.0 - 0.95 * share;
  float haze = smoothstep(edge - 0.30, edge + 0.30, bank) * smoothstep(0.0, 0.15, share) * mix(0.36, 0.80, bank);
  haze = max(haze, 0.36 * share * share);             // between two banks a hazy field is still a little pale
  // In a hole in the clouds the mist rises at the edge, so that the hole looks like a thin spot.
  haze = mix(haze, max(haze, 0.68), smoothstep(0.05, 0.50, g.near.r) * mix(hazy * g.inland, g.own.g, g.field) * come * (1.0 - uThrough));
  return haze * ((1.0 - 0.80 * lamp) * (1.0 - 0.60 * uThrough));
}

// 6. The clouds' shadow on the ground, away from the sun.
float shadowAt(vec2 low, Ground g, float come, float lamp) {
  vec2 from = low + TO_SUN * SHADOW * uDpr / uScale;
  float shadow = 0.42 * smoothstep(0.30, 0.95, around(uvOf(from), blurFor(BAY * small())).r) * smoothstep(0.30, 0.60, cloud(from, 0.1));
  // A gap in the clouds lets the light in, or a field without fog would look like a dark hole.
  return shadow * ((1.0 - uThrough) * (1.0 - 0.6 * lamp) * come * (1.0 - 0.75 * g.field * (1.0 - g.own.r)));
}

void main() {
  vec2 screen = (vec2(vUv.x, 1.0 - vUv.y) - 0.5) * uView;
  float size = log2(max(uScale / uDpr, 1.0) / (1100.0 * small()));
  gSize = floor(size); gFiner = size - gSize;
  // The clouds are nearer than the ground, so they shift against it as the pointer moves.
  vec2 top = spotAt(screen, uDepth) + uSway / uScale, low = spotAt(screen, 0.0);
  vec2 rag = texture(uNoise, low * exp2(gSize) * 2.6 + uTime * 0.002).gb - 0.5;
  Ground g = groundUnder(rag);
  Light l = lightHere();
  float lamp = lampAt(screen, rag.x), come = arrivalAt(low, rag.x);

  Walk walk = walkDown(top, low, g, l, come, lamp);
  float haze = hazeAt(low, rag, g, come, lamp);
  if (uMeasure > 0.5) { colour = vec4(1.0 - walk.through, haze, g.own.r * g.field, g.field); return; }

  // The haze lies under the fog.
  vec3 mist = mix(vec3(0.590, 0.720, 0.830), vec3(0.820, 0.790, 0.810), l.side);
  vec3 light = walk.light + walk.through * haze * mix(mist, mix(l.cool, l.warm, 0.62), 0.8 * smoothstep(0.10, 0.75, g.near.r));
  float cover = 1.0 - walk.through * (1.0 - haze);
  // Near the code only a dim shimmer is left of the clouds.
  float stay = mix(1.0, 0.80, uThrough) * (1.0 - 0.30 * uClose);
  light *= stay; cover *= stay;
  light = mix(light, vec3(dot(light, vec3(0.333))) * vec3(0.330, 0.450, 0.480), uClose);
  colour = vec4(light * mix(0.30, 1.0, uDawn), 1.0 - (1.0 - cover) * (1.0 - shadowAt(low, g, come, lamp)));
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
