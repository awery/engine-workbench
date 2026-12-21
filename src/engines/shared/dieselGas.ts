import * as THREE from 'three';
import type { GasShared } from './cylinderGas';

/**
 * Material for the gas inside a diesel cylinder.
 *
 * Like the spark-ignition one (`cylinderGas.ts`) it is drawn on simple
 * surfaces but shaded as a volume, so a section plane shows a true cross
 * section of the charge. What it shows is different: no flame front crossing
 * a mixture, but jets of fuel from a nozzle in the middle of the head, each
 * wrapped in the flame that burns it as fast as it finds air.
 *
 * The cylinder frame has +X along the cylinder axis, toward the head.
 */
export interface DieselGasUniforms {
  [name: string]: THREE.IUniform;
  /** colour of the air charge */
  uFresh: { value: THREE.Color };
  /** colour of burned gas, set from its temperature */
  uBurned: { value: THREE.Color };
  /** fraction of burned gas in the charge */
  uResidual: { value: number };
  /** 0..1: fuel is leaving the nozzle */
  uSpray: { value: number };
  /** 0..1: how hard the fuel is burning */
  uFlame: { value: number };
  /** how far the jets have got from the nozzle, in bore radii */
  uReach: { value: number };
  /** the nozzle, in the cylinder frame */
  uNozzle: { value: THREE.Vector3 };
  /** bore radius, m */
  uBore: { value: number };
  /** number of holes in the nozzle */
  uJets: { value: number };
  /** how steeply the jets point away from the head: tangent of the angle below the flame face */
  uCone: { value: number };
  /** where the nozzles stand, in bore radii from the axis: 0 for one in the middle spraying outward, more for nozzles at the side spraying inward */
  uRing: { value: number };
  uAlpha: { value: number };
  /** world to cylinder-frame transform */
  uToCyl: { value: THREE.Matrix4 };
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
uniform float uSpray;
uniform float uFlame;
uniform float uReach;
uniform vec3 uNozzle;
uniform float uBore;
uniform float uJets;
uniform float uCone;
uniform float uRing;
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

  // the jets leave the nozzle like the ribs of an umbrella
  vec3 d = p - uNozzle;
  float r = abs(length(d.yz) / uBore - uRing);
  float ang = atan(d.z, d.y);
  float lobe = 0.5 + 0.5 * cos(ang * uJets);
  lobe *= lobe;
  float off = d.x / uBore + r * uCone;
  float width = 0.035 + 0.15 * r;
  float sheet = exp(-(off * off) / (width * width));
  float spray = uSpray * lobe * lobe * sheet * smoothstep(uReach + 0.05, uReach - 0.12, r);

  // each jet burns in a flame wrapped round it, where fuel meets air
  float flick = sin(ang * 5.0 + uTime * 23.0) * sin(r * 13.0 - uTime * 31.0);
  float fw = width * 2.4 + 0.1;
  float flame = uFlame * exp(-(off * off) / (fw * fw)) * (0.3 + 0.7 * lobe) * smoothstep(uReach + 0.3, uReach - 0.05, r) * (0.86 + 0.14 * flick);
  flame = clamp(flame, 0.0, 1.0);

  vec3 col = mix(uFresh, uBurned, uResidual);
  col = mix(col, vec3(1.25, 0.8, 0.28), flame);
  col += vec3(1.0, 0.92, 0.62) * flame * flame * 0.55;
  col = mix(col, vec3(0.2, 1.0, 0.74), clamp(spray, 0.0, 1.0));

  float alpha = mix(uAlpha * 0.75, min(1.0, uAlpha + 0.3), section);
  alpha = min(1.0, alpha + flame * 0.35 + spray * 0.45);
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function makeDieselGasMaterial(shared: GasShared, bore: number, jets: number, cone: number): { material: THREE.ShaderMaterial; uniforms: DieselGasUniforms } {
  const uniforms: DieselGasUniforms = {
    uFresh: { value: new THREE.Color(0x3b8fe8) },
    uBurned: { value: new THREE.Color(0x555555) },
    uResidual: { value: 0 },
    uSpray: { value: 0 },
    uFlame: { value: 0 },
    uReach: { value: 0 },
    uNozzle: { value: new THREE.Vector3() },
    uBore: { value: bore },
    uJets: { value: jets },
    uCone: { value: cone },
    uRing: { value: 0 },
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
