import { COMMON, GROUND } from "./common";

/** Still water around and between the islands. It holds the light of the sky. */
export const WATER_FRAGMENT = `${COMMON}${GROUND}
in vec2 vUv;
out vec4 colour;
void main() {
  vec2 screen = (vec2(vUv.x, 1.0 - vUv.y) - 0.5) * uView;
  float y = screen.y * uFocal / max(uFocal * uTilt.x + screen.y * uTilt.y, uFocal * 0.04);
  vec2 g = vec2(screen.x * (uFocal - y * uTilt.y) / uFocal, y), spot = g / uScale + uCentre;
  float slope = min(uTilt.y * 1.62, 1.0);
  float far = smoothstep(0.74, 1.36, 1.0 - y * uTilt.y / uFocal) * slope;
  float ripple = grain(spot * vec2(1.0, 3.0) + uTime * vec2(0.0006, 0.0009), 9.0) - 0.5;
  vec3 c = mix(vec3(0.028, 0.082, 0.094), vec3(0.135, 0.245, 0.275), far);
  float glow = exp(-length((vUv - vec2(0.97, 1.10)) * vec2(max(uView.x / uView.y, 1.25), 1.35)) * 2.15) * slope;
  c = mix(c, vec3(0.640, 0.520, 0.480), smoothstep(0.05, 0.50, glow) * 0.85);
  c = mix(c, vec3(1.000, 0.790, 0.560), smoothstep(0.30, 0.95, glow));
  c *= 1.0 + ripple * 0.42 * (1.0 - far) * (1.0 - smoothstep(0.02, 0.26, glow));
  // Glitter below the sun, where small waves catch the light.
  float wave = grain(spot * vec2(1.0, 4.2) + uTime * vec2(-0.0011, 0.0016), 33.0) * 0.6 + grain(spot * vec2(1.3, 3.1) - uTime * vec2(0.0009, 0.0005), 19.0) * 0.4;
  c += vec3(1.0, 0.72, 0.44) * smoothstep(0.60, 0.80, wave) * smoothstep(0.03, 0.34, glow) * (1.0 - smoothstep(0.45, 0.9, glow)) * 0.30;
  colour = vec4(c * mix(0.30, 1.0, uDawn), 1.0);
}`;

/** The ground of a folder: a shore around an island, woodland between its fields. */
export const FOLDER_FRAGMENT = `${COMMON}${GROUND}
in vec2 vAt, vPlace;
flat in vec4 vRect, vText, vLines, vLook, vShare;
out vec4 colour;
void main() {
  float px = 0.5 * (fwidth(vAt.y) + fwidth(vAt.x));
  float depth = vLook.z, thin = min(vRect.z, vRect.w);
  float r = min(min(thin * 0.24, depth < 0.5 ? 0.026 : 0.012), (depth < 0.5 ? 13.0 : 7.0) * uDpr * px);
  float d = inside(vAt, vRect.zw, r) + (grain(vPlace, 1.7) - 0.5) * r * 0.55;
  float land = smoothstep(-0.6 * px, 0.6 * px, d);
  // Hedges and woodland: what shows between the fields.
  float canopy = grain(vPlace, 12.0), tall = n1(vPlace * 3.1 + 0.37);
  vec3 wood = mix(vec3(0.060, 0.122, 0.104), vec3(0.132, 0.205, 0.145), smoothstep(0.25, 0.78, canopy) * 0.8 + tall * 0.2) * (1.0 - 0.10 * uThrough);
  if (depth > 0.5) { colour = vec4(firstLight(wood) * mix(0.45, 1.0, uDawn), land); return; }
  // The shore is a thin pale line, as on a printed map. The shallow water in front of it glows a little.
  float line = px * uDpr * small();
  float shore = smoothstep(3.6 * line, 0.0, d) * 0.66;
  vec3 ground = mix(wood, vec3(0.590, 0.600, 0.480), shore);
  float away = max(-d, 0.0) / line;
  float shallow = exp(-away / 5.5) * 0.52 + smoothstep(1.7, 0.0, abs(away - 7.0 - 3.0 * canopy)) * 0.10;
  vec3 sea = mix(vec3(0.120, 0.330, 0.335), vec3(0.330, 0.520, 0.480), exp(-away / 2.6));
  colour = vec4(firstLight(mix(sea, ground, land)) * mix(0.45, 1.0, uDawn), max(land, shallow * smoothstep(22.0, 12.0, away) * (1.0 - 0.6 * uThrough)));
}`;
