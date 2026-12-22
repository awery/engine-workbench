import * as THREE from 'three';
import type { Cutaway } from '../../../core/Cutaway';
import { clamp01 } from '../../../core/mathx';
import { wallRadius } from '../../shared/blading';
import { HEAT_GLSL, NOISE_GLSL } from '../../shared/gasColor';
import * as m from '../model';

/**
 * The air and gas inside the engine, coloured by temperature, as on the
 * turbojet (see its `view/gasPath.ts`), but with two streams: the cold bypass
 * air that leaves through the fan nozzle, and the core stream that is
 * compressed, burned and expanded through the turbines. Each has its own body
 * and its own jet; the plates in the section planes show both.
 *
 * The engine is drawn at m.SCALE: the shaders work out where they are in the
 * engine's own metres from the world position.
 */

const f = (x: number) => x.toFixed(4);

const SAMPLES = 1024;

/**
 * The shape of both streams as a strip of numbers the shaders can look up.
 * Row 0, the bypass stream: inner and outer wall at every station along the
 * axis (ahead of the splitter it is the whole stream). Row 1, the core
 * stream: its inner and outer wall, and the inside of the combustor liner.
 */
function profileTexture(): THREE.DataTexture {
  const by = m.bypassProfile();
  const core = m.coreProfile();
  const liner = m.linerProfile();
  const data = new Uint16Array(SAMPLES * 2 * 4);
  const half = THREE.DataUtils.toHalfFloat;
  for (let i = 0; i < SAMPLES; i++) {
    const z = m.GAS_PATH.zBack + ((m.GAS_PATH.zFront - m.GAS_PATH.zBack) * i) / (SAMPLES - 1);
    const inBypass = z > m.BYPASS_EXIT.z;
    const inCore = z < m.SPLITTER.z;
    const inLiner = z < m.LINER.zDome - m.LINER.wall && z > m.LINER.zExit;
    const a = i * 4;
    data[a] = half(inBypass ? wallRadius(by.inner, z) : 0);
    data[a + 1] = half(inBypass ? wallRadius(by.outer, z) : 0);
    const b = (SAMPLES + i) * 4;
    data[b] = half(inCore ? wallRadius(core.inner, z) : 0);
    data[b + 1] = half(inCore ? wallRadius(core.outer, z) : 0);
    data[b + 2] = half(inLiner ? wallRadius(liner.inner, z) : 0);
    data[b + 3] = half(inLiner ? wallRadius(liner.outer, z) : 0);
  }
  const tex = new THREE.DataTexture(data, SAMPLES, 2, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

const DEFINES = `
#define INV_SCALE ${f(1 / m.SCALE)}
#define Z_FRONT ${f(m.GAS_PATH.zFront)}
#define Z_BACK ${f(m.GAS_PATH.zBack)}
#define Z_FAN0 ${f(m.FAN.zLE)}
#define Z_FAN1 ${f(m.FAN.zTE)}
#define Z_BYPASS_EXIT ${f(m.BYPASS_EXIT.z)}
#define Z_BOOST0 ${f(m.BOOSTER.z0)}
#define Z_BOOST1 ${f(m.BOOSTER.z1)}
#define Z_HPC0 ${f(m.HPC.z0)}
#define Z_HPC1 ${f(m.HPC.z1)}
#define Z_DOME ${f(m.LINER.zDome)}
#define Z_LINER_EXIT ${f(m.LINER.zExit)}
#define Z_HPT0 ${f(m.HPT.discZ0)}
#define Z_HPT1 ${f(m.HPT.discZ1)}
#define Z_LPT0 ${f(m.LPT.nozzleZ[0] + 0.02)}
#define Z_LPT1 ${f(m.LPT.rotorZ[m.LPT.stages - 1] - 0.02)}
#define R_MID ${f(m.LINER.rMid)}
#define LINER_HALF ${f((m.LINER.rOuter - m.LINER.rInner) / 2)}
#define LINER_WALL ${f(m.LINER.wall)}
#define BURNERS ${m.LINER.nozzles}.0
`;

/** What the gas is doing at a point in the engine. Shared by the plates and the bodies. */
const FIELD_GLSL = `
/** temperatures, K: fan face, fan delivery, booster delivery, compressor delivery */
uniform vec4 uTa;
/** turbine entry, between the turbines, behind them, and the two jets */
uniform vec4 uTb;
uniform float uT18;
uniform float uTflame;
/** pressures as a 0..1 density: fan face, fan delivery, booster delivery, compressor delivery */
uniform vec4 uPa;
/** between the turbines, behind them, outside */
uniform vec3 uPb;
uniform float uLit;
uniform float uMist;
uniform float uTorch;
uniform float uSurge;
uniform float uTime;
uniform float uFlowBy;
uniform float uFlowCore;
uniform sampler2D uProfile;
${HEAT_GLSL}

${NOISE_GLSL}

float along(float z, float z0, float z1) {
  return clamp((z0 - z) / (z0 - z1), 0.0, 1.0);
}

/** Temperature and density of the bypass stream at a station along the axis. */
vec2 bypassStream(float z) {
  if (z > Z_FAN0) return vec2(uTa.x, uPa.x);
  if (z > Z_FAN1) {
    float k = along(z, Z_FAN0, Z_FAN1);
    return vec2(mix(uTa.x, uTa.y, k), mix(uPa.x, uPa.y, k));
  }
  // the air speeds up toward the nozzle and its static temperature falls
  float k = along(z, -0.1, Z_BYPASS_EXIT);
  return vec2(mix(uTa.y, uT18, k * k), mix(uPa.y, uPb.z, k * k));
}

/** Temperature and density of the core stream at a station along the axis. */
vec2 coreStream(float z) {
  if (z > Z_BOOST0) return vec2(uTa.y, uPa.y);
  if (z > Z_BOOST1) {
    float k = along(z, Z_BOOST0, Z_BOOST1);
    return vec2(mix(uTa.y, uTa.z, k), mix(uPa.y, uPa.z, k));
  }
  if (z > Z_HPC0) return vec2(uTa.z, uPa.z);
  if (z > Z_HPC1) {
    float k = along(z, Z_HPC0, Z_HPC1);
    return vec2(mix(uTa.z, uTa.w, k), mix(uPa.z, uPa.w, k));
  }
  if (z > Z_LINER_EXIT) return vec2(uTa.w, uPa.w);
  if (z > Z_HPT0) return vec2(uTb.x, uPa.w * 0.96);
  if (z > Z_HPT1) {
    float k = along(z, Z_HPT0, Z_HPT1);
    return vec2(mix(uTb.x, uTb.y, k), mix(uPa.w * 0.96, uPb.x, k));
  }
  if (z > Z_LPT0) return vec2(uTb.y, uPb.x);
  if (z > Z_LPT1) {
    float k = along(z, Z_LPT0, Z_LPT1);
    return vec2(mix(uTb.y, uTb.z, k), mix(uPb.x, uPb.y, k));
  }
  float k = along(z, Z_LPT1, Z_BACK);
  return vec2(mix(uTb.z, uTb.w, k * k), mix(uPb.y, uPb.z, k * k));
}

/**
 * Colour and opacity of the gas at a point, in the engine's metres. core says
 * which stream it is in, inLiner that it is inside the combustor liner. plate
 * is 1 on a cut face, where even cold air is given some body, and 0 on the
 * body of gas seen from outside, which must not veil the blading: there only
 * heat shows.
 */
vec4 gasAt(vec3 p, bool core, bool inLiner, float plate) {
  float z = p.z;
  float r = length(p.xy);
  float phi = atan(p.y, p.x);
  vec2 st = core ? coreStream(z) : bypassStream(z);
  float T = st.x;
  float glow = 0.0;
  float mist = 0.0;
  if (inLiner) {
    // 0 at the dome .. 1 at the exit; 0 in the middle of the ring .. 1 at its walls
    float x = (Z_DOME - z) / (Z_DOME - Z_LINER_EXIT);
    float s = clamp(abs(r - R_MID) / LINER_HALF, 0.0, 1.0);
    // a flame stands in front of each nozzle; further back they merge into one ring
    float lobes = 0.5 + 0.5 * cos(phi * BURNERS);
    float apart = 1.0 - smoothstep(0.0, 0.5, x);
    float shape = (1.0 - 0.8 * s * s) * mix(1.0, 0.25 + 0.75 * lobes, apart);
    float lick = noise2(vec2(z * 120.0 + uTime * 11.0, r * 200.0 + phi * 6.0 - uTime * 4.0));
    float flame = smoothstep(0.02, 0.12, x) * (1.0 - smoothstep(0.32 + 0.12 * lick, 0.85, x)) * shape;
    float diluted = mix(uTa.w, uTb.x, smoothstep(0.15, 0.9, x) * mix(1.0, 1.0 - 0.5 * s * s, 1.0 - x));
    T = mix(diluted, uTflame, flame * uLit);
    glow = flame * uLit * (0.75 + 0.5 * lick);
    // unburned spray fanning out from the nozzles
    mist = uMist * (1.0 - uLit) * (0.35 + 0.65 * (1.0 - x)) * (0.6 + 0.4 * lick);
  } else if (core && z < Z_LINER_EXIT) {
    mist = uMist * (1.0 - uLit) * 0.4;
  }

  vec3 col = gasHeat(T);
  float heat = clamp((T - 330.0) / 800.0, 0.0, 1.0);

  if (core) {
    // fuel burning where it should not: behind the turbines
    if (z < Z_HPT1) {
      float flick = noise2(vec2(z * 26.0 + uTime * 14.0, phi * 2.0 + r * 40.0));
      float flame = uTorch * (0.45 + 0.75 * flick);
      col = mix(col, vec3(1.25, 0.95, 0.4), clamp(flame, 0.0, 1.0));
      glow = max(glow, flame * 0.8);
    }
    // a surge: the flame comes forward through the compressors
    if (z > Z_HPC1) {
      float back = uSurge * (0.4 + 0.6 * noise2(vec2(z * 30.0 - uTime * 30.0, phi * 3.0))) * (1.0 - 0.5 * along(z, Z_HPC1, Z_BOOST0));
      col = mix(col, vec3(1.1, 0.6, 0.2), clamp(back, 0.0, 1.0));
      glow = max(glow, back * 0.5);
    }
    col = mix(col, vec3(0.18, 0.84, 0.63), clamp(mist, 0.0, 0.75));
  }

  // faint streaks carried along by the flow
  float streak = noise2(vec2(z * 30.0 + (core ? uFlowCore : uFlowBy), r * 90.0 + phi * 4.0));
  col *= 0.9 + 0.2 * streak;
  col += vec3(1.0, 0.82, 0.5) * glow * 0.55;

  float dense = clamp(st.y, 0.0, 1.0);
  float onPlate = 0.4 + 0.16 * dense + 0.1 * heat + 0.25 * mist;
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
  vec3 p = vWorld * INV_SCALE;
  float z = p.z;
  if (z < Z_BACK || z > Z_FRONT) discard;
  float r = length(p.xy);
  float u = (z - Z_BACK) / (Z_FRONT - Z_BACK);
  vec4 by = texture2D(uProfile, vec2(u, 0.25));
  vec4 co = texture2D(uProfile, vec2(u, 0.75));
  bool core = false;
  bool inLiner = false;
  if (r > by.r && r < by.g) {
    core = false;
  } else if (r > co.r && r < co.g) {
    core = true;
    if (co.a > 0.01) {
      if (r > co.b && r < co.a) inLiner = true;
      // the sheet metal of the liner itself
      else if (r > co.b - LINER_WALL && r < co.a + LINER_WALL) discard;
    }
  } else discard;
  vec4 g = gasAt(p, core, inLiner, 1.0);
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
uniform float uCore;
${FIELD_GLSL}

void main() {
  #include <clipping_planes_fragment>
  vec3 p = vWorld * INV_SCALE;
  // seen from outside, the body shows what the middle of the stream is doing at each station
  float z = clamp(p.z, Z_BACK + 0.001, Z_FRONT - 0.001);
  bool core = uCore > 0.5;
  bool inLiner = core && z < Z_DOME - 0.01 && z > Z_LINER_EXIT;
  float a = atan(p.y, p.x);
  float rc = inLiner ? R_MID + 0.3 * LINER_HALF : length(p.xy);
  vec4 g = gasAt(vec3(rc * cos(a), rc * sin(a), z), core, inLiner, 0.0);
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
uniform float uTj;
uniform float uZ0;
uniform float uLength;
uniform float uTorch;
uniform float uTime;
uniform float uJet;
uniform float uChoked;
uniform float uCell;
${HEAT_GLSL}

${NOISE_GLSL}

void main() {
  vec3 p = vWorld * INV_SCALE;
  float x = clamp((uZ0 - p.z) / uLength, 0.0, 1.0);
  // denser through the middle than at the rim, as a body of gas looks
  float facing = abs(dot(normalize(vNormal), normalize(vView)));
  float body = pow(facing, 1.6);
  float fade = pow(1.0 - x, 1.5);
  float phi = atan(p.y, p.x);
  float roll = noise2(vec2(x * 9.0 - uTime * 7.0, phi * 2.0));
  // a jet that leaves faster than sound shows a row of bright cells
  float cells = 1.0 + 0.5 * uChoked * cos(6.2832 * x * uLength / uCell) * exp(-x * 3.5);
  float torch = uTorch * (0.5 + 0.8 * roll);
  vec3 col = mix(gasHeat(uTj), vec3(1.25, 0.9, 0.35), clamp(torch, 0.0, 1.0));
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
  T13: number;
  T25: number;
  T3: number;
  T4: number;
  T45: number;
  T5: number;
  /** static temperatures of the two jets as they leave, K */
  T8: number;
  T18: number;
  /** pressures, Pa */
  P2: number;
  P13: number;
  P25: number;
  P3: number;
  P45: number;
  P5: number;
  pAmb: number;
  /** 0..1: the flame is burning */
  lit: number;
  /** 0..1: unburned fuel in the combustor */
  mist: number;
  /** 0..1: flames behind the turbines */
  torch: number;
  /** 0..1: the compressors are surging */
  surge: number;
  /** air through each stream as a fraction of its design flow; negative when it runs backwards */
  flowBypass: number;
  flowCore: number;
  /** 0..1: how strongly each jet shows */
  jetBypass: number;
  jetCore: number;
  coreChoked: boolean;
  /** seconds of animation to advance */
  dt: number;
}

/** Pressure as a 0..1 density for the display: atmospheric is 0, thirty atmospheres is 1. */
const density = (p: number, pAmb: number): number => clamp01(Math.log(Math.max(p, 1) / pAmb) / Math.log(30));

/** Radius of a round nozzle with the core nozzle's area, m: sets the spacing of the shock cells. */
const CORE_NOZZLE_R = Math.sqrt(m.CORE_EXIT.rOuter ** 2 - m.CORE_EXIT.rPlug ** 2);

export class GasPath {
  /** in world units: the plates follow the section planes, the bodies and jets are scaled to the engine */
  readonly group = new THREE.Group();
  private shared: Record<string, THREE.IUniform>;
  private plates: { mesh: THREE.Mesh; uOther: { value: THREE.Vector4 } }[] = [];
  private uCut = { value: 0 };
  private uStrength = { value: 1 };
  private bodies: THREE.Mesh[] = [];
  private plumes: { mesh: THREE.Mesh; u: Record<string, THREE.IUniform> }[] = [];
  private materials: THREE.ShaderMaterial[] = [];
  private texture: THREE.DataTexture;
  private centre = new THREE.Vector3(0, 0, -0.2);
  private zAxis = new THREE.Vector3(0, 0, 1);

  constructor(private cutaway: Cutaway) {
    this.texture = profileTexture();
    this.shared = {
      uTa: { value: new THREE.Vector4(288, 288, 288, 288) },
      uTb: { value: new THREE.Vector4(288, 288, 288, 288) },
      uT18: { value: 288 },
      uTflame: { value: 2200 },
      uPa: { value: new THREE.Vector4() },
      uPb: { value: new THREE.Vector3() },
      uLit: { value: 0 },
      uMist: { value: 0 },
      uTorch: { value: 0 },
      uSurge: { value: 0 },
      uTime: { value: 0 },
      uFlowBy: { value: 0 },
      uFlowCore: { value: 0 },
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

    // the bodies of gas, for glass casings and the view up the nozzles
    for (const [geo, core] of [
      [m.bypassBodyGeometry(), 0],
      [m.coreBodyGeometry(), 1],
    ] as const) {
      const mat = new THREE.ShaderMaterial({
        uniforms: { ...this.shared, uStrength: this.uStrength, uCore: { value: core } },
        vertexShader: BODY_VERT,
        fragmentShader: BODY_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.FrontSide,
        clipping: true,
      });
      mat.userData.kind = 'fluid';
      cutaway.register(mat, 'fluid');
      const mesh = new THREE.Mesh(geo, mat);
      mesh.scale.setScalar(m.SCALE);
      mesh.renderOrder = 2;
      this.group.add(mesh);
      this.materials.push(mat);
      this.bodies.push(mesh);
    }

    // the two jets
    for (const [geo, z0, length] of [
      [m.bypassPlumeGeometry(), m.BYPASS_EXIT.z, m.PLUME_LENGTH.bypass],
      [m.corePlumeGeometry(), m.CORE_EXIT.z, m.PLUME_LENGTH.core],
    ] as const) {
      const u: Record<string, THREE.IUniform> = {
        uTj: { value: 288 },
        uZ0: { value: z0 },
        uLength: { value: length },
        uTorch: { value: 0 },
        uTime: this.shared.uTime,
        uJet: { value: 0 },
        uChoked: { value: 0 },
        uCell: { value: 0.4 },
      };
      const mat = new THREE.ShaderMaterial({ uniforms: u, vertexShader: PLUME_VERT, fragmentShader: PLUME_FRAG, transparent: true, depthWrite: false, side: THREE.FrontSide });
      mat.userData.kind = 'fluid';
      const mesh = new THREE.Mesh(geo, mat);
      mesh.scale.setScalar(m.SCALE);
      mesh.renderOrder = 2;
      this.group.add(mesh);
      this.materials.push(mat);
      this.plumes.push({ mesh, u });
    }
  }

  /** Show or hide the colouring; the jets stay either way. */
  set visible(on: boolean) {
    this.uStrength.value = on ? 1 : 0;
  }
  get visible(): boolean {
    return this.uStrength.value > 0;
  }

  update(g: GasFrame): void {
    const u = this.shared;
    (u.uTa.value as THREE.Vector4).set(g.T2, g.T13, g.T25, g.T3);
    (u.uTb.value as THREE.Vector4).set(g.T4, g.T45, g.T5, g.T8);
    u.uT18.value = g.T18;
    u.uTflame.value = 2100 + 250 * clamp01(g.flowCore);
    const d = (p: number) => density(p, g.pAmb);
    (u.uPa.value as THREE.Vector4).set(d(g.P2), d(g.P13), d(g.P25), d(g.P3));
    (u.uPb.value as THREE.Vector3).set(d(g.P45), d(g.P5), 0);
    u.uLit.value = g.lit;
    u.uMist.value = g.mist;
    u.uTorch.value = g.torch;
    u.uSurge.value = g.surge;
    u.uTime.value = (u.uTime.value + g.dt) % 1000;
    const advance = (flow: number) => g.dt * 30 * (0.25 + 1.4 * Math.sqrt(Math.abs(flow))) * Math.sign(flow);
    u.uFlowBy.value = (u.uFlowBy.value + advance(g.flowBypass)) % 4096;
    u.uFlowCore.value = (u.uFlowCore.value + advance(g.flowCore)) % 4096;

    const [by, core] = this.plumes;
    by.u.uTj.value = g.T18;
    by.u.uJet.value = g.jetBypass;
    by.mesh.visible = g.jetBypass > 0.004;
    core.u.uTj.value = g.T8 + 150;
    core.u.uJet.value = g.jetCore;
    core.u.uTorch.value = g.torch;
    core.u.uChoked.value = g.coreChoked ? 1 : 0;
    // spacing of the shock cells grows with the pressure the jet still has to lose
    const npr = g.P5 / Math.max(1, g.pAmb);
    core.u.uCell.value = 1.3 * 2 * CORE_NOZZLE_R * Math.sqrt(Math.max(0.15, npr - 1));
    core.mesh.visible = g.jetCore > 0.004 || g.torch > 0.01;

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
    for (const b of this.bodies) b.visible = this.uStrength.value > 0;
  }

  dispose(): void {
    for (const mat of this.materials) mat.dispose();
    this.texture.dispose();
    for (const b of this.bodies) b.geometry.dispose();
    for (const p of this.plumes) p.mesh.geometry.dispose();
    this.plates[0].mesh.geometry.dispose();
  }
}
