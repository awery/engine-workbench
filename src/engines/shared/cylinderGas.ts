import * as THREE from 'three';
import type { Cutaway } from '../../core/Cutaway';

/**
 * Material for the gas inside a cylinder.
 *
 * The gas is drawn as a simple cylinder between the piston crown and the
 * chamber roof, but shaded as if it were a volume: where a section plane has
 * opened the cylinder, each pixel works out the point where its line of sight
 * crosses the section plane and colours that point, so the cut shows a true
 * cross-section of the charge, with the flame spreading from the spark plugs.
 */
export interface GasUniforms {
  [name: string]: THREE.IUniform;
  /** colour of the unburned charge */
  uFresh: { value: THREE.Color };
  /** colour of burned gas, set from its temperature */
  uBurned: { value: THREE.Color };
  /** fraction of burned gas mixed evenly into the charge (residuals; 1 after combustion) */
  uResidual: { value: number };
  /** radius of the burned zone round each plug, m; negative when that plug has not fired */
  uFlameR: { value: THREE.Vector2 };
  uPlugA: { value: THREE.Vector3 };
  uPlugB: { value: THREE.Vector3 };
  /** brightness of the flame front, 0..1 */
  uGlow: { value: number };
  /** white flicker of detonation, 0..1 */
  uKnock: { value: number };
  uAlpha: { value: number };
  /** world to cylinder-frame transform */
  uToCyl: { value: THREE.Matrix4 };
}

/** Uniforms shared by all cylinders: the section planes and the clock. */
export interface GasShared {
  uPlaneA: { value: THREE.Vector4 };
  uPlaneB: { value: THREE.Vector4 };
  /** 0 no cut, 1 cut where either plane cuts, 2 cut only where both do */
  uCut: { value: number };
  uTime: { value: number };
}

export function makeGasShared(): GasShared {
  return {
    uPlaneA: { value: new THREE.Vector4(0, -1, 0, 1e5) },
    uPlaneB: { value: new THREE.Vector4(0, -1, 0, 1e5) },
    uCut: { value: 0 },
    uTime: { value: 0 },
  };
}

/** Bring them up to date with the section that is being shown, once per frame; `dt` is zero while paused. */
export function updateGasShared(shared: GasShared, cut: Cutaway, dt: number): void {
  for (const [u, plane] of [
    [shared.uPlaneA, cut.planes[0]],
    [shared.uPlaneB, cut.planes[1]],
  ] as const)
    u.value.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
  shared.uCut.value = !cut.active ? 0 : cut.wedge ? 2 : 1;
  shared.uTime.value += dt;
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

const FRAG = /* glsl */ `
#include <common>
#include <clipping_planes_pars_fragment>
varying vec3 vWorld;
uniform vec3 uFresh;
uniform vec3 uBurned;
uniform float uResidual;
uniform vec2 uFlameR;
uniform vec3 uPlugA;
uniform vec3 uPlugB;
uniform float uGlow;
uniform float uKnock;
uniform float uAlpha;
uniform mat4 uToCyl;
uniform vec4 uPlaneA;
uniform vec4 uPlaneB;
uniform float uCut;
uniform float uTime;

void main() {
  #include <clipping_planes_fragment>

  // where does this line of sight enter the gas?
  vec3 pw = vWorld;
  float section = 0.0;
  if (!gl_FrontFacing && uCut > 0.5) {
    float a0 = dot(uPlaneA.xyz, cameraPosition) + uPlaneA.w;
    float a1 = dot(uPlaneA.xyz, vWorld) + uPlaneA.w;
    float b0 = dot(uPlaneB.xyz, cameraPosition) + uPlaneB.w;
    float b1 = dot(uPlaneB.xyz, vWorld) + uPlaneB.w;
    float tA = (a0 < 0.0 && a1 > 0.0) ? a0 / (a0 - a1) : -1.0;
    float tB = (b0 < 0.0 && b1 > 0.0) ? b0 / (b0 - b1) : -1.0;
    float t = -1.0;
    if (uCut < 1.5) {
      t = max(tA, tB);
    } else if (a0 < 0.0 && b0 < 0.0) {
      t = tA < 0.0 ? tB : (tB < 0.0 ? tA : min(tA, tB));
    }
    if (t > 0.0) {
      pw = mix(cameraPosition, vWorld, t);
      section = 1.0;
    }
  }
  vec3 p = (uToCyl * vec4(pw, 1.0)).xyz;

  // the flame spreads as a ball from each plug that fired
  float f = max(uFlameR.x - distance(p, uPlugA), uFlameR.y - distance(p, uPlugB));
  float wobble = sin(p.y * 310.0 + uTime * 31.0) * sin(p.z * 270.0 - uTime * 27.0) * sin(p.x * 290.0 + uTime * 23.0);
  f += wobble * 0.005 * uGlow;
  float behind = smoothstep(-0.0025, 0.0025, f);
  float front = exp(-abs(f) / 0.005) * uGlow;

  vec3 col = mix(uFresh, uBurned, max(behind, uResidual));
  col += vec3(1.0, 0.86, 0.55) * front * 1.6;
  // detonation: the end gas goes off at once
  float flicker = 0.5 + 0.5 * sin(uTime * 190.0 + p.y * 400.0);
  col = mix(col, vec3(1.3, 1.25, 1.5), uKnock * flicker * (1.0 - behind * 0.6));

  float alpha = mix(uAlpha * 0.75, min(1.0, uAlpha + 0.3), section);
  alpha = min(1.0, alpha + front * 0.4);
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function makeGasMaterial(shared: GasShared): { material: THREE.ShaderMaterial; uniforms: GasUniforms } {
  const uniforms: GasUniforms = {
    uFresh: { value: new THREE.Color(0x3b8fe8) },
    uBurned: { value: new THREE.Color(0x555555) },
    uResidual: { value: 0 },
    uFlameR: { value: new THREE.Vector2(-1, -1) },
    uPlugA: { value: new THREE.Vector3() },
    uPlugB: { value: new THREE.Vector3() },
    uGlow: { value: 0 },
    uKnock: { value: 0 },
    uAlpha: { value: 0.4 },
    uToCyl: { value: new THREE.Matrix4() },
    ...shared,
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    clipping: true,
  });
  material.userData.kind = 'fluid';
  return { material, uniforms };
}

const STOPS: [number, number, number, number][] = [
  // temperature K, r, g, b (linear-ish display colours of burned gas)
  [450, 0.3, 0.3, 0.32],
  [800, 0.42, 0.2, 0.16],
  [1200, 0.85, 0.27, 0.07],
  [1700, 1.0, 0.55, 0.12],
  [2200, 1.15, 0.85, 0.35],
  [2700, 1.3, 1.15, 0.8],
];

/** Colour of burned gas at a temperature: grey when cool, through red and orange to yellow-white. */
export function burnedGasColor(T: number, out: THREE.Color): THREE.Color {
  if (T <= STOPS[0][0]) return out.setRGB(STOPS[0][1], STOPS[0][2], STOPS[0][3]);
  for (let i = 1; i < STOPS.length; i++) {
    if (T <= STOPS[i][0]) {
      const a = STOPS[i - 1];
      const b = STOPS[i];
      const k = (T - a[0]) / (b[0] - a[0]);
      return out.setRGB(a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k);
    }
  }
  const l = STOPS[STOPS.length - 1];
  return out.setRGB(l[1], l[2], l[3]);
}
