import * as THREE from 'three';
import type { Cutaway } from '../../../core/Cutaway';
import { clamp01 } from '../../../core/mathx';
import { NOZZLE_RADIUS } from '../cycle';
import * as m from '../model';

/**
 * The air and gas inside the engine, coloured by temperature.
 *
 * A turbojet has no strokes to watch: compression, burning and expansion all
 * go on at once, each in its own place. What tells the story is how the gas
 * changes along the way, so the whole gas path is drawn as a coloured volume.
 *
 * Three things are drawn. A plate lying in each section plane shows the true
 * cross-section of the gas where the engine has been cut open: every pixel of
 * it works out where it is in the engine and takes the colour of the gas
 * there. A body filling the gas path shows the same colours through casings
 * that have been turned to glass, and up the jet pipe. And a cone behind the
 * nozzle shows the jet.
 */

/** Colour of air and gas by temperature in kelvin: [T, r, g, b]. */
const STOPS: [number, number, number, number][] = [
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
  const first = STOPS[0];
  if (!(T > first[0])) return out.setRGB(first[1], first[2], first[3]);
  for (let i = 1; i < STOPS.length; i++) {
    const b = STOPS[i];
    if (T <= b[0]) {
      const a = STOPS[i - 1];
      const k = (T - a[0]) / (b[0] - a[0]);
      return out.setRGB(a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k);
    }
  }
  const l = STOPS[STOPS.length - 1];
  return out.setRGB(l[1], l[2], l[3]);
}

const f = (x: number) => x.toFixed(4);
const HEAT_GLSL = `
vec3 gasHeat(float T) {
  vec3 c = vec3(${f(STOPS[0][1])}, ${f(STOPS[0][2])}, ${f(STOPS[0][3])});
${STOPS.slice(1)
  .map((s, i) => `  c = mix(c, vec3(${f(s[1])}, ${f(s[2])}, ${f(s[3])}), clamp((T - ${f(STOPS[i][0])}) / ${f(s[0] - STOPS[i][0])}, 0.0, 1.0));`)
  .join('\n')}
  return c;
}
`;

/** Radius of a wall at z, from its profile running front to back. */
function radiusAt(profile: [number, number][], z: number): number {
  if (z >= profile[0][0]) return profile[0][1];
  for (let i = 1; i < profile.length; i++) {
    if (z >= profile[i][0]) {
      const [z0, r0] = profile[i - 1];
      const [z1, r1] = profile[i];
      return z0 === z1 ? r1 : r0 + ((r1 - r0) * (z - z0)) / (z1 - z0);
    }
  }
  return profile[profile.length - 1][1];
}

const SAMPLES = 1024;

/**
 * The shape of the gas path as a strip of numbers the shaders can look up:
 * for every station along the axis, the radius of the inner and outer wall,
 * and of the inside of the flame tube where there is one.
 */
function profileTexture(): THREE.DataTexture {
  const gas = m.gasPathProfile();
  const liner = m.linerProfile();
  const data = new Uint16Array(SAMPLES * 4);
  const half = THREE.DataUtils.toHalfFloat;
  for (let i = 0; i < SAMPLES; i++) {
    const z = m.GAS_PATH.zBack + ((m.GAS_PATH.zFront - m.GAS_PATH.zBack) * i) / (SAMPLES - 1);
    const inLiner = z < m.LINER.zDome - m.LINER.wall && z > m.LINER.zExit;
    data[i * 4] = half(radiusAt(gas.inner, z));
    data[i * 4 + 1] = half(radiusAt(gas.outer, z));
    data[i * 4 + 2] = half(inLiner ? radiusAt(liner.inner, z) : 0);
    data[i * 4 + 3] = half(inLiner ? radiusAt(liner.outer, z) : 0);
  }
  const tex = new THREE.DataTexture(data, SAMPLES, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

const DEFINES = `
#define Z_FRONT ${f(m.GAS_PATH.zFront)}
#define Z_BACK ${f(m.GAS_PATH.zBack)}
#define Z_COMP0 ${f(m.COMP.z0)}
#define Z_COMP1 ${f(m.COMP.z1)}
#define Z_DOME ${f(m.LINER.zDome)}
#define Z_LINER_EXIT ${f(m.LINER.zExit)}
#define Z_TURB0 ${f(m.TURBINE.discZ0)}
#define Z_TURB1 ${f(m.TURBINE.discZ1)}
#define Z_PIPE ${f(m.EXHAUST.zPipe)}
#define R_MID ${f(m.LINER.rMid)}
#define LINER_HALF ${f((m.LINER.rOuter - m.LINER.rInner) / 2)}
#define LINER_WALL ${f(m.LINER.wall)}
#define BURNERS ${m.LINER.burners}.0
#define PLUME_LENGTH ${f(m.PLUME_LENGTH)}
#define NOZZLE_R ${f(NOZZLE_RADIUS)}
`;

/** What the gas is doing at a point in the engine. Shared by the plate and the body. */
const FIELD_GLSL = `
uniform float uT2;
uniform float uT3;
uniform float uTflame;
uniform float uT4;
uniform float uT5;
uniform float uT8;
/** pressures at the compressor face, the compressor delivery, the jet pipe and outside, as fractions of 6 bar */
uniform vec4 uP;
uniform float uLit;
uniform float uMist;
uniform float uTorch;
uniform float uSurge;
uniform float uTime;
uniform float uFlow;
uniform sampler2D uProfile;
${HEAT_GLSL}

float hash2(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 u = fract(p);
  u = u * u * (3.0 - 2.0 * u);
  return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), u.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), u.x), u.y);
}

/** Temperature of the main stream at a station along the axis, and its pressure (x: K, y: fraction of 6 bar). */
vec2 stream(float z) {
  if (z > Z_COMP0) return vec2(uT2, uP.x);
  if (z > Z_COMP1) {
    float k = (Z_COMP0 - z) / (Z_COMP0 - Z_COMP1);
    return vec2(mix(uT2, uT3, k), mix(uP.x, uP.y, k));
  }
  if (z > Z_LINER_EXIT) return vec2(uT3, uP.y);
  if (z > Z_TURB0) return vec2(uT4, uP.y * 0.95);
  if (z > Z_TURB1) {
    float k = (Z_TURB0 - z) / (Z_TURB0 - Z_TURB1);
    return vec2(mix(uT4, uT5, k), mix(uP.y * 0.95, uP.z, k));
  }
  if (z > Z_PIPE) return vec2(uT5, uP.z);
  float k = clamp((Z_PIPE - z) / (Z_PIPE - Z_BACK), 0.0, 1.0);
  return vec2(mix(uT5, uT8, k * k), mix(uP.z, uP.w, k));
}

/**
 * Colour and opacity of the gas at a point. inLiner says the point is inside
 * the flame tube. plate is 1 on a cut face, where even cold air is given some
 * body, and 0 on the body of gas seen from outside, which must not veil the
 * blading: there only heat shows.
 */
vec4 gasAt(vec3 p, bool inLiner, float plate) {
  float z = p.z;
  float r = length(p.xy);
  float phi = atan(p.y, p.x);
  vec2 st = stream(z);
  float T = st.x;
  float glow = 0.0;
  float mist = 0.0;
  if (inLiner) {
    // 0 at the dome .. 1 at the exit; 0 in the middle of the ring .. 1 at its walls
    float x = (Z_DOME - z) / (Z_DOME - Z_LINER_EXIT);
    float s = clamp(abs(r - R_MID) / LINER_HALF, 0.0, 1.0);
    // a flame stands behind each burner; further back they merge into one ring
    float lobes = 0.5 + 0.5 * cos(phi * BURNERS);
    float apart = 1.0 - smoothstep(0.0, 0.5, x);
    float shape = (1.0 - 0.8 * s * s) * mix(1.0, 0.25 + 0.75 * lobes, apart);
    float lick = noise2(vec2(z * 70.0 + uTime * 9.0, r * 120.0 + phi * 3.0 - uTime * 4.0));
    float core = smoothstep(0.015, 0.1, x) * (1.0 - smoothstep(0.28 + 0.12 * lick, 0.8, x)) * shape;
    float diluted = mix(uT3, uT4, smoothstep(0.15, 0.9, x) * mix(1.0, 1.0 - 0.5 * s * s, 1.0 - x));
    T = mix(diluted, uTflame, core * uLit);
    glow = core * uLit * (0.75 + 0.5 * lick);
    // unburned spray fanning out from the burners
    mist = uMist * (1.0 - uLit) * (0.35 + 0.65 * (1.0 - x)) * (0.6 + 0.4 * lick);
  } else if (z < Z_LINER_EXIT) {
    mist = uMist * (1.0 - uLit) * 0.4;
  }

  vec3 col = gasHeat(T);
  float heat = clamp((T - 330.0) / 800.0, 0.0, 1.0);

  // fuel burning where it should not: in the jet pipe
  if (z < Z_TURB1) {
    float flick = noise2(vec2(z * 26.0 + uTime * 14.0, phi * 2.0 + r * 40.0));
    float flame = uTorch * (0.45 + 0.75 * flick);
    col = mix(col, vec3(1.25, 0.95, 0.4), clamp(flame, 0.0, 1.0));
    glow = max(glow, flame * 0.8);
  }
  // a surge: the flame comes forward through the compressor
  if (z > Z_COMP1) {
    float back = uSurge * (0.4 + 0.6 * noise2(vec2(z * 30.0 - uTime * 30.0, phi * 3.0)));
    col = mix(col, vec3(1.1, 0.6, 0.2), clamp(back, 0.0, 1.0));
    glow = max(glow, back * 0.5);
  }
  col = mix(col, vec3(0.18, 0.84, 0.63), clamp(mist, 0.0, 0.75));

  // faint streaks carried along by the flow
  float streak = noise2(vec2(z * 46.0 + uFlow, r * 150.0 + phi * 4.0));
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
${FIELD_GLSL}

void main() {
  float d = dot(uOther.xyz, vWorld) + uOther.w;
  // this plate is the cut face only where the other plane has not already removed it
  if (uCut < 1.5 ? d < 0.0 : d >= 0.0) discard;
  float z = vWorld.z;
  if (z < Z_BACK || z > Z_FRONT) discard;
  float r = length(vWorld.xy);
  vec4 w = texture2D(uProfile, vec2((z - Z_BACK) / (Z_FRONT - Z_BACK), 0.5));
  if (r < w.r || r > w.g) discard;
  bool inLiner = false;
  if (w.a > 0.01) {
    if (r > w.b && r < w.a) inLiner = true;
    // the sheet metal of the flame tube itself
    else if (r > w.b - LINER_WALL && r < w.a + LINER_WALL) discard;
  }
  vec4 g = gasAt(vWorld, inLiner, 1.0);
  gl_FragColor = vec4(g.rgb, g.a * uStrength);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const BODY_VERT = /* glsl */ `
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

const BODY_FRAG = /* glsl */ `
#include <common>
#include <clipping_planes_pars_fragment>
${DEFINES}
varying vec3 vWorld;
uniform float uStrength;
${FIELD_GLSL}

void main() {
  #include <clipping_planes_fragment>
  // seen from outside, the body shows what the core of the stream is doing at each station
  float z = clamp(vWorld.z, Z_BACK + 0.001, Z_FRONT - 0.001);
  bool inLiner = z < Z_DOME - 0.01 && z > Z_LINER_EXIT;
  float a = atan(vWorld.y, vWorld.x);
  float rc = inLiner ? R_MID + 0.3 * LINER_HALF : length(vWorld.xy);
  vec4 g = gasAt(vec3(rc * cos(a), rc * sin(a), z), inLiner, 0.0);
  gl_FragColor = vec4(g.rgb, g.a * uStrength);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const PLUME_VERT = /* glsl */ `
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vView;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vec4 mv = viewMatrix * wp;
  vNormal = normalMatrix * normal;
  vView = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;

const PLUME_FRAG = /* glsl */ `
#include <common>
${DEFINES}
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vView;
uniform float uT8;
uniform float uTorch;
uniform float uTime;
uniform float uJet;
uniform float uChoked;
uniform float uCell;
${HEAT_GLSL}

float hash2(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 u = fract(p);
  u = u * u * (3.0 - 2.0 * u);
  return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), u.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), u.x), u.y);
}

void main() {
  float x = clamp((Z_BACK - vWorld.z) / PLUME_LENGTH, 0.0, 1.0);
  // denser through the middle than at the rim, as a body of gas looks
  float facing = abs(dot(normalize(vNormal), normalize(vView)));
  float body = pow(facing, 1.6);
  float fade = pow(1.0 - x, 1.5);
  float phi = atan(vWorld.y, vWorld.x);
  float roll = noise2(vec2(x * 9.0 - uTime * 7.0, phi * 2.0));
  // a jet that leaves faster than sound shows a row of bright cells
  float cells = 1.0 + 0.5 * uChoked * cos(6.2832 * x * PLUME_LENGTH / uCell) * exp(-x * 3.5);
  float torch = uTorch * (0.5 + 0.8 * roll);
  vec3 col = mix(gasHeat(uT8 + 150.0), vec3(1.25, 0.9, 0.35), clamp(torch, 0.0, 1.0));
  float alpha = body * fade * (uJet * cells * (0.75 + 0.5 * roll) + 0.9 * torch);
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.9));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** Figures the gas display is given every frame. */
export interface GasFrame {
  /** temperatures along the gas path, K */
  T2: number;
  T3: number;
  T4: number;
  T5: number;
  T8: number;
  /** pressures, Pa */
  P2: number;
  P3: number;
  P5: number;
  pAmb: number;
  /** 0..1: the flame is burning */
  lit: number;
  /** 0..1: unburned fuel in the chamber */
  mist: number;
  /** 0..1: flames in the jet pipe */
  torch: number;
  /** 0..1: the compressor is surging */
  surge: number;
  /** air flow as a fraction of the design flow; negative when it runs backwards */
  flow: number;
  /** 0..1: how strongly the jet shows */
  jet: number;
  choked: boolean;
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
  private plume: THREE.Mesh;
  private plumeU: Record<string, THREE.IUniform>;
  private materials: THREE.ShaderMaterial[] = [];
  private texture: THREE.DataTexture;
  private centre = new THREE.Vector3(0, 0, -0.15);
  private zAxis = new THREE.Vector3(0, 0, 1);

  constructor(private cutaway: Cutaway) {
    this.texture = profileTexture();
    this.shared = {
      uT2: { value: 288 },
      uT3: { value: 288 },
      uTflame: { value: 2200 },
      uT4: { value: 288 },
      uT5: { value: 288 },
      uT8: { value: 288 },
      uP: { value: new THREE.Vector4(0.17, 0.17, 0.17, 0.17) },
      uLit: { value: 0 },
      uMist: { value: 0 },
      uTorch: { value: 0 },
      uSurge: { value: 0 },
      uTime: { value: 0 },
      uFlow: { value: 0 },
      uProfile: { value: this.texture },
    };

    // the cut faces
    const plateGeo = new THREE.PlaneGeometry(6, 6);
    for (let i = 0; i < 2; i++) {
      const uOther = { value: new THREE.Vector4(0, -1, 0, 1e5) };
      const mat = new THREE.ShaderMaterial({
        uniforms: { ...this.shared, uOther, uCut: this.uCut, uStrength: this.uStrength },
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

    // the body of gas, for glass casings and for the view up the jet pipe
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
    this.body = new THREE.Mesh(m.gasPathGeometry(), bodyMat);
    this.body.renderOrder = 2;
    this.group.add(this.body);
    this.materials.push(bodyMat);

    this.plumeU = {
      uT8: this.shared.uT8,
      uTorch: this.shared.uTorch,
      uTime: this.shared.uTime,
      uJet: { value: 0 },
      uChoked: { value: 0 },
      uCell: { value: 0.4 },
    };
    const plumeMat = new THREE.ShaderMaterial({
      uniforms: this.plumeU,
      vertexShader: PLUME_VERT,
      fragmentShader: PLUME_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    plumeMat.userData.kind = 'fluid';
    this.plume = new THREE.Mesh(m.plumeGeometry(), plumeMat);
    this.plume.renderOrder = 2;
    this.group.add(this.plume);
    this.materials.push(plumeMat);
  }

  /** Show or hide the colouring; the jet stays either way. */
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
    u.uT5.value = g.T5;
    u.uT8.value = g.T8;
    u.uTflame.value = 2050 + 250 * clamp01(g.flow);
    (u.uP.value as THREE.Vector4).set(g.P2 / 6e5, g.P3 / 6e5, g.P5 / 6e5, g.pAmb / 6e5);
    u.uLit.value = g.lit;
    u.uMist.value = g.mist;
    u.uTorch.value = g.torch;
    u.uSurge.value = g.surge;
    u.uTime.value = (u.uTime.value + g.dt) % 1000;
    u.uFlow.value = (u.uFlow.value + g.dt * 46 * (0.25 + 1.4 * Math.sqrt(Math.abs(g.flow))) * Math.sign(g.flow)) % 4096;
    this.plumeU.uJet.value = g.jet;
    this.plumeU.uChoked.value = g.choked ? 1 : 0;
    // spacing of the shock cells grows with the pressure the jet still has to lose
    const npr = g.P5 / Math.max(1, g.pAmb);
    this.plumeU.uCell.value = 1.3 * 2 * NOZZLE_RADIUS * Math.sqrt(Math.max(0.15, npr - 1));
    this.plume.visible = g.jet > 0.004 || g.torch > 0.01;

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
    this.plume.geometry.dispose();
    this.plates[0].mesh.geometry.dispose();
  }
}
