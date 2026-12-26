import * as THREE from 'three';
import type { GasShared } from '../../shared/cylinderGas';
import type { ChargeLook } from '../../shared/petrolCharge';
import { ECC, FLANKS, FLANK_C, FLANK_R, RECESS, R_GEN, TIP } from '../params';

/**
 * The gas in one rotor housing.
 *
 * All three chambers are drawn with a single prism that fills the bore. Each
 * pixel works out which point of the gas it shows (on the section plane where
 * there is one), and from the place and angle of the rotor which of the three
 * chambers that point is in, or that it is inside the rotor and there is no gas
 * at all. So the chambers change their shape with the rotor without any
 * geometry being rebuilt.
 */
export interface RotaryGas {
  mesh: THREE.Mesh;
  /** where the rotor is: its centre, and the direction of its first corner (rad, clockwise from up) */
  place(x: number, y: number, turn: number): void;
  /** what each chamber looks like, in the form the shared petrol charge sets it; the flame's radius counts from 0 to 1 */
  looks: ChargeLook[];
  /** the stretch of a chamber that each plug's flame has burned, as directions from the middle of the flank (rad): from, to; nothing when `to` is less than `from` */
  flame(chamber: number, leading: [number, number], trailing: [number, number]): void;
  /** hand the looks over to the shader, once per frame */
  commit(): void;
}

const VERT = /* glsl */ `
#include <common>
#include <clipping_planes_pars_vertex>
varying vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <clipping_planes_vertex>
}
`;

const f = (x: number): string => x.toFixed(6);

const FRAG = /* glsl */ `
#include <common>
#include <clipping_planes_pars_fragment>
varying vec3 vWorld;
uniform mat4 projectionMatrix;
uniform vec3 uFresh[${FLANKS}];
uniform vec3 uBurned[${FLANKS}];
/** burned gas mixed in, glow of the flame, detonation, opacity */
uniform vec4 uState[${FLANKS}];
uniform vec4 uFlame[${FLANKS}];
/** centre of the rotor, direction of its first corner, middle of its housing along z */
uniform vec4 uRotor;
uniform vec4 uPlaneA;
uniform vec4 uPlaneB;
uniform float uCut;
uniform float uTime;

const float THIRD = 2.0943951;

/** Whether a point is inside the bore: the point of the bore in the same direction from the shaft is found first. */
bool inBore(vec2 p) {
  float want = atan(p.x, p.y);
  float a = want;
  vec2 q = vec2(0.0);
  for (int k = 0; k < 4; k++) {
    q = ${f(ECC)} * vec2(sin(3.0 * a), cos(3.0 * a)) + ${f(R_GEN)} * vec2(sin(a), cos(a));
    float d = want - atan(q.x, q.y);
    a += 0.9 * (d - 6.2831853 * floor(d / 6.2831853 + 0.5));
  }
  return length(p) < length(q) + ${f(TIP - 0.0002)};
}

void main() {
  #include <clipping_planes_fragment>

  // where does this line of sight enter the gas?
  vec3 p = vWorld;
  float section = 0.0;
  if (!gl_FrontFacing && uCut > 0.5) {
    float a0 = dot(uPlaneA.xyz, cameraPosition) + uPlaneA.w;
    float a1 = dot(uPlaneA.xyz, vWorld) + uPlaneA.w;
    float b0 = dot(uPlaneB.xyz, cameraPosition) + uPlaneB.w;
    float b1 = dot(uPlaneB.xyz, vWorld) + uPlaneB.w;
    float tA = (a0 < 0.0 && a1 > 0.0) ? a0 / (a0 - a1) : -1.0;
    float tB = (b0 < 0.0 && b1 > 0.0) ? b0 / (b0 - b1) : -1.0;
    float t = -1.0;
    if (uCut < 1.5) t = max(tA, tB);
    else if (a0 < 0.0 && b0 < 0.0) t = tA < 0.0 ? tB : (tB < 0.0 ? tA : min(tA, tB));
    if (t > 0.0) {
      p = mix(cameraPosition, vWorld, t);
      section = 1.0;
    }
  }
  if (section > 0.5 && (abs(p.z - uRotor.w) > 0.0399 || !inBore(p.xy))) discard;

  // which chamber is it in?
  vec2 d = p.xy - uRotor.xy;
  float r = length(d);
  float turn = atan(d.x, d.y) - uRotor.z;
  turn -= 6.2831853 * floor(turn / 6.2831853);
  int k = int(min(2.0, floor(turn / THIRD)));
  float g = turn - THIRD * (float(k) + 0.5);
  float s = ${f(FLANK_C)} * sin(g);
  float flank = -${f(FLANK_C)} * cos(g) + sqrt(${f(FLANK_R * FLANK_R)} - s * s);
  bool tub = abs(p.z - uRotor.w) < ${f(RECESS.width / 2)} && abs(r * sin(g)) < ${f(RECESS.half)} && r * cos(g) > ${f(RECESS.floor)};
  if (r < flank && !tub) discard;
  // the seals stand out from the corners
  if (r * sin(THIRD * 0.5 - abs(g)) < ${f(TIP)}) discard;

  vec3 fresh = k == 0 ? uFresh[0] : k == 1 ? uFresh[1] : uFresh[2];
  vec3 burned = k == 0 ? uBurned[0] : k == 1 ? uBurned[1] : uBurned[2];
  vec4 state = k == 0 ? uState[0] : k == 1 ? uState[1] : uState[2];
  vec4 flame = k == 0 ? uFlame[0] : k == 1 ? uFlame[1] : uFlame[2];

  // the flame spreads both ways along the chamber from each plug that fired; it trails a little at the walls
  float bow = 0.05 * sin(clamp((r - flank) / 0.012, 0.0, 1.0) * 3.14159);
  float at = max(min(g - flame.x, flame.y - g), min(g - flame.z, flame.w - g)) + bow - 0.03;
  float wobble = sin(p.y * 310.0 + uTime * 31.0) * sin(p.z * 270.0 - uTime * 27.0) * sin(p.x * 290.0 + uTime * 23.0);
  float b = at * 0.085 + wobble * 0.005 * state.y;
  float behind = smoothstep(-0.0025, 0.0025, b) * step(0.001, state.y);
  float front = exp(-abs(b) / 0.004) * state.y;

  vec3 col = mix(fresh, burned, max(behind, state.x));
  col += vec3(1.0, 0.86, 0.55) * front * 1.6;
  // detonation: the end gas goes off at once
  float flicker = 0.5 + 0.5 * sin(uTime * 190.0 + p.y * 400.0);
  col = mix(col, vec3(1.3, 1.25, 1.5), state.z * flicker * (1.0 - behind * 0.6));

  float alpha = mix(state.w * 0.75, min(1.0, state.w + 0.3), section);
  gl_FragColor = vec4(col, min(1.0, alpha + front * 0.4));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>

  // the rotor stands in the midst of the gas: what is in front of it must be drawn over it
  gl_FragDepth = gl_FragCoord.z;
  if (section > 0.5) {
    vec4 clip = projectionMatrix * (viewMatrix * vec4(p, 1.0));
    gl_FragDepth = clamp(0.5 * clip.z / clip.w + 0.5, 0.0, 1.0);
  }
}
`;

const NONE: [number, number] = [9, -9];

export function makeRotaryGas(geometry: THREE.BufferGeometry, shared: GasShared, z: number): RotaryGas {
  const three = <T>(make: () => T): T[] => Array.from({ length: FLANKS }, make);
  const fresh = three(() => new THREE.Color(0x3b8fe8));
  const burned = three(() => new THREE.Color(0x555555));
  const state = three(() => new THREE.Vector4(0, 0, 0, 0.4));
  const flames = three(() => new THREE.Vector4(...NONE, ...NONE));
  const rotor = new THREE.Vector4(0, 0, 0, z);
  const looks: ChargeLook[] = fresh.map((color, k) => ({
    uFresh: { value: color },
    uBurned: { value: burned[k] },
    uResidual: { value: 0 },
    uFlameR: { value: new THREE.Vector2(-1, -1) },
    uGlow: { value: 0 },
    uKnock: { value: 0 },
    uAlpha: { value: 0.4 },
  }));
  const material = new THREE.ShaderMaterial({
    uniforms: { uFresh: { value: fresh }, uBurned: { value: burned }, uState: { value: state }, uFlame: { value: flames }, uRotor: { value: rotor }, ...shared },
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    clipping: true,
  });
  material.userData.kind = 'fluid';
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 2;
  return {
    mesh,
    looks,
    place: (x, y, turn) => void rotor.set(x, y, turn, z),
    flame: (k, a, b) => void flames[k].set(a[0], a[1], b[0], b[1]),
    commit: () => looks.forEach((l, k) => state[k].set(l.uResidual.value, l.uGlow.value, l.uKnock.value, l.uAlpha.value)),
  };
}

/** Ends of a chamber, as directions from the middle of its flank. */
const END = Math.PI / 3;

/**
 * How far a plug's flame has spread, for the shader: `from` is where the plug
 * was over the flank when it fired. The charge is swept toward the corner
 * ahead, so the flame gets there first, and creeps back toward the other.
 */
export function flameSpread(from: number, reach: number): [number, number] {
  if (reach < 0) return NONE;
  // a little beyond the ends, so that the last of the charge is seen to burn
  const ahead = Math.min(1, 1.25 * reach);
  const back = reach * reach;
  return [from - (END + 0.1 + from) * back, from + (END + 0.1 - from) * ahead];
}
