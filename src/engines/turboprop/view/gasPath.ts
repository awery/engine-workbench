import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Cutaway } from '../../../core/Cutaway';
import { clamp01 } from '../../../core/mathx';
import { HEAT_GLSL, NOISE_GLSL } from '../../shared/gasColor';
import { latheZ } from '../../shared/blading';
import { sweepPipe } from '../../../core/geom';
import * as lay from '../model/layout';

/**
 * The air and gas inside the turboprop, coloured by temperature.
 *
 * In a straight-through jet engine the distance along the axis says where a
 * point is in the gas path. Here it does not: the gas doubles back twice, so
 * at one station along the axis there is compressed air outside the flame
 * tube, burning gas inside it going the other way, and gas passing through the
 * turbines underneath going forward again. So the (z, r) plane is mapped once,
 * when the view is built, into a picture of regions (see layout.ts), each
 * with its own measure of how far the gas has come. The shaders look a point
 * up in that picture and take its temperature from the region it is in.
 *
 * Three things are drawn, as for the jet: a plate in each section plane that
 * shows the true cross-section of the gas, a body for each region that shows
 * through casings turned to glass, and the gas leaving the stacks.
 */

const f = (x: number) => x.toFixed(4);
const TEX_W = 1024;
const TEX_H = 256;
const B = lay.GAS_BOX;

/** The region map as a texture: red is the region, green how far along it the point is. */
function regionTexture(): THREE.DataTexture {
  const map = new lay.RegionMap();
  const data = new Uint8Array(TEX_W * TEX_H * 4);
  for (let j = 0; j < TEX_H; j++) {
    const r = (B.r1 * (j + 0.5)) / TEX_H;
    for (let i = 0; i < TEX_W; i++) {
      const z = B.z0 + ((B.z1 - B.z0) * (i + 0.5)) / TEX_W;
      const g = map.at(z, r);
      if (!g) continue;
      const k = (j * TEX_W + i) * 4;
      data[k] = g.id;
      data[k + 1] = Math.round(255 * clamp01(g.stream(z, r)));
      data[k + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, TEX_W, TEX_H, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

const STACK_POINTS = 6;
const stackVectors = (side: 1 | -1) => lay.stackPath(side).map((p) => p.clone());

const DEFINES = `
#define Z0 ${f(B.z0)}
#define Z1 ${f(B.z1)}
#define R1 ${f(B.r1)}
#define R_MID ${f(lay.LINER.rMid)}
#define LINER_HALF ${f((lay.LINER.rOut - lay.LINER.rIn) / 2)}
#define NOZZLES ${lay.LINER.nozzles}.0
#define STACK_R ${f(lay.STACK.rIn)}
#define STACK_FLARE ${f(lay.STACK.flare)}
#define STACK_POINTS ${STACK_POINTS}
`;

/** What the gas is doing at a point. Shared by the plates and the bodies. */
const FIELD_GLSL = `
uniform float uT2;
uniform float uT3;
uniform float uTflame;
uniform float uT4;
uniform float uT45;
uniform float uT5;
uniform float uT8;
/** pressures at the compressor face, compressor delivery, between the turbines and in the exhaust, as fractions of 8 bar */
uniform vec4 uP;
uniform float uLit;
uniform float uMist;
uniform float uTorch;
uniform float uSurge;
uniform float uTime;
uniform float uFlow;
${HEAT_GLSL}

${NOISE_GLSL}

/** Rough length of each region along the flow, m, so the streaks keep one size throughout. */
float regionLength(float id) {
  if (id < 1.5) return 0.15;
  if (id < 2.5) return 0.155;
  if (id < 3.5) return 0.1;
  if (id < 4.5) return 0.05;
  if (id < 5.5) return 0.35;
  if (id < 6.5) return 0.22;
  if (id < 7.5) return 0.15;
  if (id < 8.5) return 0.08;
  if (id < 9.5) return 0.02;
  if (id < 10.5) return 0.055;
  if (id < 11.5) return 0.32;
  return 0.3;
}

/** Temperature (K) and pressure (fraction of 8 bar) of the main stream in a region, s of the way along it. */
vec2 stream(float id, float s) {
  float T25 = uT2 + 0.45 * (uT3 - uT2);
  if (id < 1.5) return vec2(uT2, uP.x);
  if (id < 2.5) return vec2(mix(uT2, T25, s), mix(uP.x, uP.x + 0.3 * (uP.y - uP.x), s));
  if (id < 3.5) return vec2(mix(T25, uT3, s), mix(uP.x + 0.3 * (uP.y - uP.x), uP.y * 0.9, s));
  if (id < 5.5) return vec2(uT3, uP.y);
  if (id < 7.5) return vec2(uT4, uP.y * 0.95);
  if (id < 8.5) return vec2(mix(uT4, uT45, s), mix(uP.y * 0.95, uP.z, s));
  if (id < 9.5) return vec2(uT45, uP.z);
  if (id < 10.5) return vec2(mix(uT45, uT5, s), mix(uP.z, uP.w, s));
  return vec2(mix(uT5, uT8, s), uP.w);
}

/**
 * Colour and opacity of the gas at point p, in region id, s of the way along
 * it. plate is 1 on a cut face, where even cold air is given some body, and 0
 * on the bodies seen from outside, which must not veil the blading: there only
 * heat shows.
 */
vec4 gasAt(vec3 p, float id, float s, float plate) {
  float r = length(p.xy);
  float phi = atan(p.y, p.x);
  vec2 st = stream(id, s);
  float T = st.x;
  float glow = 0.0;
  float mist = 0.0;
  if (id > 5.5 && id < 6.5) {
    // in the flame tube: s is 0 at the dome and 1 at the exit; sr is 0 in the middle of the ring and 1 at its walls
    float sr = clamp(abs(r - R_MID) / LINER_HALF, 0.0, 1.0);
    float lobes = 0.5 + 0.5 * cos(phi * NOZZLES);
    float apart = 1.0 - smoothstep(0.0, 0.45, s);
    float shape = (1.0 - 0.8 * sr * sr) * mix(1.0, 0.3 + 0.7 * lobes, apart);
    float lick = noise2(vec2(p.z * 80.0 - uTime * 9.0, r * 120.0 + phi * 3.0 - uTime * 4.0));
    float core = smoothstep(0.02, 0.14, s) * (1.0 - smoothstep(0.32 + 0.12 * lick, 0.82, s)) * shape;
    float diluted = mix(uT3, uT4, smoothstep(0.12, 0.85, s) * mix(1.0, 1.0 - 0.5 * sr * sr, 1.0 - s));
    T = mix(diluted, uTflame, core * uLit);
    glow = core * uLit * (0.75 + 0.5 * lick);
    // unburned spray fanning out from the nozzles
    mist = uMist * (1.0 - uLit) * (0.35 + 0.65 * (1.0 - s)) * (0.6 + 0.4 * lick);
  } else if (id > 6.5) {
    mist = uMist * (1.0 - uLit) * 0.4;
  }

  vec3 col = gasHeat(T);
  float heat = clamp((T - 330.0) / 800.0, 0.0, 1.0);

  // fuel burning where it should not: beyond the compressor turbine
  if (id > 7.5) {
    float flick = noise2(vec2(s * 20.0 - uTime * 14.0, phi * 2.0 + r * 40.0));
    float flame = uTorch * (0.45 + 0.75 * flick);
    col = mix(col, vec3(1.25, 0.95, 0.4), clamp(flame, 0.0, 1.0));
    glow = max(glow, flame * 0.8);
  }
  // a surge: the air in the compressor and the case surges back
  if (id > 1.5 && id < 5.5) {
    float back = uSurge * (0.4 + 0.6 * noise2(vec2(s * 30.0 + uTime * 30.0, phi * 3.0)));
    col = mix(col, vec3(1.1, 0.6, 0.2), clamp(back, 0.0, 1.0));
    glow = max(glow, back * 0.5);
  }
  col = mix(col, vec3(0.18, 0.84, 0.63), clamp(mist, 0.0, 0.75));

  // faint streaks carried along by the flow
  float streak = noise2(vec2(s * regionLength(id) * 46.0 - uFlow, r * 150.0 + phi * 4.0));
  col *= 0.9 + 0.2 * streak;
  col += vec3(1.0, 0.82, 0.5) * glow * 0.55;

  float dense = clamp(st.y, 0.0, 1.0);
  float onPlate = 0.42 + 0.12 * dense + 0.1 * heat + 0.25 * mist;
  float onBody = 0.02 + 0.5 * heat + 0.4 * mist;
  float alpha = mix(onBody, onPlate, plate) + 0.3 * glow;
  return vec4(col, clamp(alpha, 0.0, 0.92));
}
`;

const PLATE_VERT = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const PLATE_FRAG = /* glsl */ `
#include <common>
${DEFINES}
varying vec3 vWorld;
/** the other section plane, and how the two combine: 1 either cuts, 2 only both together */
uniform vec4 uOther;
uniform float uCut;
uniform float uStrength;
uniform sampler2D uRegions;
uniform vec3 uStackA[STACK_POINTS];
uniform vec3 uStackB[STACK_POINTS];
${FIELD_GLSL}

/** Inside one of the stacks: returns how far along it (0..1), or -1. */
float inStack(vec3 p, vec3 pts[STACK_POINTS]) {
  float total = 0.0;
  for (int i = 1; i < STACK_POINTS; i++) total += distance(pts[i], pts[i - 1]);
  float run = 0.0;
  float best = 1e3;
  float bestT = -1.0;
  for (int i = 1; i < STACK_POINTS; i++) {
    vec3 a = pts[i - 1];
    vec3 ab = pts[i] - a;
    float len = length(ab);
    float u = clamp(dot(p - a, ab) / (len * len), 0.0, 1.0);
    float d = length(p - a - ab * u);
    if (d < best) {
      best = d;
      bestT = (run + u * len) / total;
    }
    run += len;
  }
  float radius = STACK_R + STACK_FLARE * bestT * bestT;
  return best < radius - 0.001 ? bestT : -1.0;
}

void main() {
  float d = dot(uOther.xyz, vWorld) + uOther.w;
  // this plate is the cut face only where the other plane has not already removed it
  if (uCut < 1.5 ? d < 0.0 : d >= 0.0) discard;
  float z = vWorld.z;
  float r = length(vWorld.xy);
  float id = 0.0;
  float s = 0.0;
  // the stacks are not round the axis: they are found by their centre lines
  float t = -1.0;
  if (vWorld.x > 0.2) t = inStack(vWorld, uStackA);
  else if (vWorld.x < -0.2) t = inStack(vWorld, uStackB);
  if (t >= 0.0) {
    id = 12.0;
    s = t;
  } else {
    if (z < Z0 || z > Z1 || r > R1) discard;
    vec4 w = texture2D(uRegions, vec2((z - Z0) / (Z1 - Z0), r / R1));
    if (w.a < 0.5) discard;
    id = floor(w.r * 255.0 + 0.5);
    s = w.g;
  }
  vec4 g = gasAt(vWorld, id, s, 1.0);
  gl_FragColor = vec4(g.rgb, g.a * uStrength);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const BODY_VERT = /* glsl */ `
#include <common>
#include <clipping_planes_pars_vertex>
attribute float aRegion;
attribute float aS;
varying vec3 vWorld;
varying float vRegion;
varying float vS;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vRegion = aRegion;
  vS = aS;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <clipping_planes_vertex>
}
`;

const BODY_FRAG = /* glsl */ `
#include <common>
#include <clipping_planes_pars_fragment>
${DEFINES}
varying vec3 vWorld;
varying float vRegion;
varying float vS;
uniform float uStrength;
${FIELD_GLSL}

void main() {
  #include <clipping_planes_fragment>
  float id = floor(vRegion + 0.5);
  // seen from outside, the flame tube shows what its core is doing
  vec3 p = vWorld;
  if (id > 5.5 && id < 6.5) {
    float a = atan(p.y, p.x);
    float rc = R_MID + 0.3 * LINER_HALF;
    p = vec3(rc * cos(a), rc * sin(a), p.z);
  }
  vec4 g = gasAt(p, id, clamp(vS, 0.0, 1.0), 0.0);
  gl_FragColor = vec4(g.rgb, g.a * uStrength);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const PLUME_VERT = /* glsl */ `
uniform float uLength;
varying float vX;
varying vec3 vNormal;
varying vec3 vView;
varying vec3 vLocal;
void main() {
  vX = clamp(position.z / uLength, 0.0, 1.0);
  vLocal = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vNormal = normalMatrix * normal;
  vView = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;

const PLUME_FRAG = /* glsl */ `
#include <common>
varying float vX;
varying vec3 vNormal;
varying vec3 vView;
varying vec3 vLocal;
uniform float uT8;
uniform float uTorch;
uniform float uTime;
uniform float uJet;
${HEAT_GLSL}

${NOISE_GLSL}

void main() {
  float x = vX;
  float facing = abs(dot(normalize(vNormal), normalize(vView)));
  float body = pow(facing, 1.6);
  float fade = pow(1.0 - x, 1.8);
  float phi = atan(vLocal.y, vLocal.x);
  float roll = noise2(vec2(x * 7.0 - uTime * 5.0, phi * 2.0));
  float torch = uTorch * (0.5 + 0.8 * roll);
  vec3 col = mix(gasHeat(uT8 + 80.0), vec3(1.25, 0.9, 0.35), clamp(torch, 0.0, 1.0));
  float alpha = body * fade * (uJet * (0.7 + 0.6 * roll) + 0.9 * torch);
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.85));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** How far the visible exhaust reaches beyond each stack. */
export const PLUME_LENGTH = 0.9;

/** The region bodies, each with its region number and stream measure on every vertex. */
function bodyGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, id: number, s: (p: THREE.Vector3) => number) => {
    const pos = g.attributes.position;
    const region = new Float32Array(pos.count).fill(id);
    const along = new Float32Array(pos.count);
    const p = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i);
      along[i] = clamp01(s(p));
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', pos.clone());
    out.setAttribute('aRegion', new THREE.BufferAttribute(region, 1));
    out.setAttribute('aS', new THREE.BufferAttribute(along, 1));
    if (g.index) out.setIndex(g.index.clone());
    parts.push(out.index ? out.toNonIndexed() : out);
  };
  for (const g of lay.gasRegions()) {
    if (g.id === lay.REGION.none) continue;
    add(latheZ(g.polygon, 48), g.id, (p) => g.stream(p.z, Math.hypot(p.x, p.y)));
  }
  for (const side of [1, -1] as const) {
    const tube = sweepPipe(lay.stackPath(side), (t) => lay.stackRadius(t) - 0.002, 0.001, 24, 20);
    add(tube, lay.REGION.stack, (p) => lay.stackDistance(p, side).t);
  }
  const g = mergeGeometries(parts, false);
  if (!g) throw new Error('gas bodies would not merge');
  return g;
}

/** A cone for the gas leaving a stack, in its own frame: from the stack mouth along +Z. */
function plumeGeometry(): THREE.BufferGeometry {
  const r0 = lay.stackRadius(1);
  return latheZ(
    [
      [0, 0],
      [0, r0 - 0.002],
      [0.5 * PLUME_LENGTH, r0 * 1.35],
      [PLUME_LENGTH, r0 * 1.8],
      [PLUME_LENGTH, 0],
    ],
    32,
  );
}

/** Figures the gas display is given every frame. */
export interface GasFrame {
  /** temperatures along the gas path, K */
  T2: number;
  T3: number;
  T4: number;
  T45: number;
  T5: number;
  T8: number;
  /** pressures, Pa */
  P2: number;
  P3: number;
  P45: number;
  P5: number;
  /** 0..1: the flame is burning */
  lit: number;
  /** 0..1: unburned fuel in the flame tube */
  mist: number;
  /** 0..1: flames beyond the compressor turbine */
  torch: number;
  /** 0..1: the compressor is surging */
  surge: number;
  /** air flow as a fraction of the design flow; negative when it runs backwards */
  flow: number;
  /** 0..1: how strongly the exhaust shows */
  jet: number;
  /** seconds of animation to advance */
  dt: number;
}

export class GasPath {
  readonly group = new THREE.Group();
  private shared: Record<string, THREE.IUniform>;
  private plates: { mesh: THREE.Mesh; uOther: { value: THREE.Vector4 } }[] = [];
  private uCut = { value: 0 };
  private uStrength = { value: 1 };
  private body: THREE.Mesh;
  private plumes: THREE.Mesh[] = [];
  private plumeU: Record<string, THREE.IUniform>;
  private materials: THREE.ShaderMaterial[] = [];
  private texture: THREE.DataTexture;
  private centre = new THREE.Vector3(0, 0, -0.2);
  private zAxis = new THREE.Vector3(0, 0, 1);

  constructor(private cutaway: Cutaway) {
    this.texture = regionTexture();
    this.shared = {
      uT2: { value: 288 },
      uT3: { value: 288 },
      uTflame: { value: 2200 },
      uT4: { value: 288 },
      uT45: { value: 288 },
      uT5: { value: 288 },
      uT8: { value: 288 },
      uP: { value: new THREE.Vector4(0.13, 0.13, 0.13, 0.13) },
      uLit: { value: 0 },
      uMist: { value: 0 },
      uTorch: { value: 0 },
      uSurge: { value: 0 },
      uTime: { value: 0 },
      uFlow: { value: 0 },
    };

    // the cut faces
    const plateGeo = new THREE.PlaneGeometry(6, 6);
    for (let i = 0; i < 2; i++) {
      const uOther = { value: new THREE.Vector4(0, -1, 0, 1e5) };
      const mat = new THREE.ShaderMaterial({
        uniforms: { ...this.shared, uOther, uCut: this.uCut, uStrength: this.uStrength, uRegions: { value: this.texture }, uStackA: { value: stackVectors(1) }, uStackB: { value: stackVectors(-1) } },
        vertexShader: PLATE_VERT,
        fragmentShader: PLATE_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      // like every fluid, the pointer passes through it to the parts behind
      mat.userData.kind = 'fluid';
      const mesh = new THREE.Mesh(plateGeo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      mesh.visible = false;
      this.group.add(mesh);
      this.materials.push(mat);
      this.plates.push({ mesh, uOther });
    }

    // the bodies of gas, for glass casings
    const bodyMat = new THREE.ShaderMaterial({
      uniforms: { ...this.shared, uStrength: this.uStrength },
      vertexShader: BODY_VERT,
      fragmentShader: BODY_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      clipping: true,
    });
    bodyMat.userData.kind = 'fluid';
    cutaway.register(bodyMat, 'fluid');
    this.body = new THREE.Mesh(bodyGeometry(), bodyMat);
    this.body.renderOrder = 2;
    this.group.add(this.body);
    this.materials.push(bodyMat);

    // the gas leaving the stacks
    this.plumeU = { uT8: this.shared.uT8, uTorch: this.shared.uTorch, uTime: this.shared.uTime, uJet: { value: 0 }, uLength: { value: PLUME_LENGTH } };
    const plumeMat = new THREE.ShaderMaterial({ uniforms: this.plumeU, vertexShader: PLUME_VERT, fragmentShader: PLUME_FRAG, transparent: true, depthWrite: false, side: THREE.FrontSide });
    plumeMat.userData.kind = 'fluid';
    this.materials.push(plumeMat);
    const plumeGeo = plumeGeometry();
    for (const side of [1, -1] as const) {
      const pts = lay.stackPath(side);
      const end = pts[pts.length - 1];
      const dir = end.clone().sub(pts[pts.length - 2]).normalize();
      const m = new THREE.Mesh(plumeGeo, plumeMat);
      m.position.copy(end);
      m.quaternion.setFromUnitVectors(this.zAxis, dir);
      m.renderOrder = 2;
      this.group.add(m);
      this.plumes.push(m);
    }
  }

  /** Show or hide the colouring; the exhaust stays either way. */
  set visible(on: boolean) {
    this.uStrength.value = on ? 1 : 0;
  }
  get visible(): boolean {
    return this.uStrength.value > 0;
  }

  update(g: GasFrame): void {
    const u = this.shared;
    u.uT2.value = g.T2;
    u.uT3.value = g.T3;
    u.uT4.value = g.T4;
    u.uT45.value = g.T45;
    u.uT5.value = g.T5;
    u.uT8.value = g.T8;
    u.uTflame.value = 2050 + 250 * clamp01(g.flow);
    (u.uP.value as THREE.Vector4).set(g.P2 / 8e5, g.P3 / 8e5, g.P45 / 8e5, g.P5 / 8e5);
    u.uLit.value = g.lit;
    u.uMist.value = g.mist;
    u.uTorch.value = g.torch;
    u.uSurge.value = g.surge;
    u.uTime.value = (u.uTime.value + g.dt) % 1000;
    u.uFlow.value = (u.uFlow.value + g.dt * 46 * (0.25 + 1.4 * Math.sqrt(Math.abs(g.flow))) * Math.sign(g.flow)) % 4096;
    this.plumeU.uJet.value = g.jet;
    const plumeOn = g.jet > 0.004 || g.torch > 0.01;
    for (const p of this.plumes) p.visible = plumeOn;

    // lay a plate in each section plane
    const cut = this.cutaway;
    const shown = cut.active && this.uStrength.value > 0;
    this.uCut.value = !cut.active ? 0 : cut.wedge ? 2 : 1;
    for (let i = 0; i < 2; i++) {
      const plane = cut.planes[i];
      const other = cut.planes[1 - i];
      const plate = this.plates[i];
      const used = shown && Math.abs(plane.constant) < 1e4;
      plate.mesh.visible = used;
      if (!used) continue;
      plate.uOther.value.set(other.normal.x, other.normal.y, other.normal.z, other.constant);
      plate.mesh.position.copy(this.centre).addScaledVector(plane.normal, -plane.distanceToPoint(this.centre));
      plate.mesh.quaternion.setFromUnitVectors(this.zAxis, plane.normal);
    }
    this.body.visible = this.uStrength.value > 0;
  }

  dispose(): void {
    for (const mat of this.materials) mat.dispose();
    this.texture.dispose();
    this.body.geometry.dispose();
    this.plumes[0].geometry.dispose();
    this.plates[0].mesh.geometry.dispose();
  }
}
