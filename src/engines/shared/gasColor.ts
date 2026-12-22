import * as THREE from 'three';

/**
 * One colour scale for air and gas by temperature, shared by every gas
 * turbine so that 600 °C looks the same in each: blue for cold air, violet as
 * it is compressed, red and orange through the turbines, yellow-white in the
 * flame.
 */

/** Colour of air and gas by temperature in kelvin: [T, r, g, b]. */
export const GAS_STOPS: [number, number, number, number][] = [
  [250, 0.16, 0.42, 0.86],
  [300, 0.23, 0.56, 0.91],
  [520, 0.58, 0.46, 0.88],
  [680, 0.85, 0.32, 0.4],
  [820, 0.95, 0.36, 0.14],
  [1150, 1.0, 0.56, 0.12],
  [1700, 1.1, 0.84, 0.34],
  [2300, 1.28, 1.14, 0.8],
];

/** Colour of gas at a temperature in kelvin. */
export function gasColor(T: number, out: THREE.Color): THREE.Color {
  const first = GAS_STOPS[0];
  if (!(T > first[0])) return out.setRGB(first[1], first[2], first[3]);
  for (let i = 1; i < GAS_STOPS.length; i++) {
    const b = GAS_STOPS[i];
    if (T <= b[0]) {
      const a = GAS_STOPS[i - 1];
      const k = (T - a[0]) / (b[0] - a[0]);
      return out.setRGB(a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k);
    }
  }
  const l = GAS_STOPS[GAS_STOPS.length - 1];
  return out.setRGB(l[1], l[2], l[3]);
}

/**
 * The same colour for particles. They are drawn without the film tone curve
 * that the gas display goes through, which would leave them pastel beside it:
 * deepen them to match.
 */
export function particleGasColor(T: number, out: THREE.Color): THREE.Color {
  gasColor(T, out);
  out.r = Math.pow(out.r, 1.5);
  out.g = Math.pow(out.g, 1.5);
  out.b = Math.pow(out.b, 1.5);
  return out;
}

/** CSS colour of a THREE colour, clipped to the displayable range. */
export const cssColor = (c: THREE.Color): string => `rgb(${Math.round(255 * Math.min(1, c.r))}, ${Math.round(255 * Math.min(1, c.g))}, ${Math.round(255 * Math.min(1, c.b))})`;

const f = (x: number) => x.toFixed(4);

/** `vec3 gasHeat(float T)`: the colour scale in GLSL. */
export const HEAT_GLSL = `
vec3 gasHeat(float T) {
  vec3 c = vec3(${f(GAS_STOPS[0][1])}, ${f(GAS_STOPS[0][2])}, ${f(GAS_STOPS[0][3])});
${GAS_STOPS.slice(1)
  .map((s, i) => `  c = mix(c, vec3(${f(s[1])}, ${f(s[2])}, ${f(s[3])}), clamp((T - ${f(GAS_STOPS[i][0])}) / ${f(s[0] - GAS_STOPS[i][0])}, 0.0, 1.0));`)
  .join('\n')}
  return c;
}
`;

/** `float noise2(vec2 p)`: smooth value noise, 0..1, for flames and streaks. */
export const NOISE_GLSL = `
float hash2(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 u = fract(p);
  u = u * u * (3.0 - 2.0 * u);
  return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), u.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), u.x), u.y);
}
`;
