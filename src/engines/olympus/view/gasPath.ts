import * as THREE from 'three';
import type { Cutaway } from '../../../core/Cutaway';
import { clamp, clamp01 } from '../../../core/mathx';
import { wallRadius } from '../../shared/blading';
import { HEAT_GLSL, NOISE_GLSL } from '../../shared/gasColor';
import * as m from '../model';

/**
 * The air and gas inside the engine, coloured by temperature, as on the
 * turbojet (see its `view/gasPath.ts`), with three things that engine does not
 * have: the square intake with its movable roof and its shock waves, the
 * reheat burning in the jet pipe, and a jet that widens between the walls of
 * the secondary nozzle.
 *
 * The shock pattern is not a picture laid over the intake: the shaders draw
 * it from the angles and Mach numbers the simulation has worked out, so it
 * moves with the speed of flight and with the ramps.
 *
 * The engine is drawn at m.SCALE: the shaders work out where they are in the
 * engine's own metres from the world position.
 */

const f = (x: number) => x.toFixed(4);
const DEG = Math.PI / 180;
const SAMPLES = 1024;

/** The walls of the round part of the stream at every station: inner and outer wall, and the inside of the combustor liner. */
function profileTexture(): THREE.DataTexture {
  const liner = m.linerProfile();
  const data = new Uint16Array(SAMPLES * 4);
  const half = THREE.DataUtils.toHalfFloat;
  for (let i = 0; i < SAMPLES; i++) {
    const z = m.GAS_PATH.zBack + ((m.GAS_PATH.zFront - m.GAS_PATH.zBack) * i) / (SAMPLES - 1);
    const inLiner = z < m.LINER.zDome - m.LINER.wall && z > m.LINER.zExit;
    data[4 * i] = half(m.innerR(z));
    data[4 * i + 1] = half(m.outerR(z) - 0.001);
    data[4 * i + 2] = half(inLiner ? wallRadius(liner.inner, z) : 0);
    data[4 * i + 3] = half(inLiner ? wallRadius(liner.outer, z) : 0);
  }
  const tex = new THREE.DataTexture(data, SAMPLES, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

const DEFINES = `
#define INV_SCALE ${f(1 / m.SCALE)}
#define Z_FACE ${f(m.FACE.z)}
#define R_FACE ${f(m.FACE.r)}
#define Z_BACK ${f(m.GAS_PATH.zBack)}
#define DUCT_HALF ${f(m.DUCT_HALF)}
#define ROOF_Z0 ${f(m.ROOF.z0)}
#define ROOF_Y0 ${f(m.ROOF.y0)}
#define ROOF_ZH ${f(m.ROOF.zHinge)}
#define ROOF_YH ${f(m.ROOF.yHinge)}
#define ROOF_ZR ${f(m.ROOF.zRear)}
#define ROOF_YR ${f(m.ROOF.yRear)}
#define LIP_Z ${f(m.FLOOR.zLip)}
#define LIP_Y ${f(m.FLOOR.yLip)}
#define DOOR_Z ${f(m.FLOOR.zDoor)}
#define DOOR_Y ${f(m.FLOOR.yDoor)}
#define FLOOR_Y ${f(m.FLOOR.yEnd)}
#define Z_LPC0 ${f(m.LPC.z0)}
#define Z_LPC1 ${f(m.LPC.z1)}
#define Z_HPC0 ${f(m.HPC.z0)}
#define Z_HPC1 ${f(m.HPC.z1)}
#define Z_DOME ${f(m.LINER.zDome)}
#define Z_LINER_EXIT ${f(m.LINER.zExit)}
#define Z_HPT0 ${f(m.HPT.discZ0)}
#define Z_HPT1 ${f(m.HPT.discZ1)}
#define Z_LPT0 ${f(m.LPT.discZ0)}
#define Z_LPT1 ${f(m.LPT.discZ1)}
#define Z_GUTTER ${f(m.REHEAT.zGutter - 0.03)}
#define R_GUTTER ${f(m.REHEAT.rGutter)}
#define Z_PETAL ${f(m.PRIMARY.zHinge)}
#define R_PETAL ${f(m.PRIMARY.rHinge)}
#define Z_RING0 ${f(m.SECONDARY.z0)}
#define Z_RING1 ${f(m.SECONDARY.zFront)}
#define R_RING ${f(m.SECONDARY.rFront)}
#define Z_END ${f(m.SECONDARY.zEnd)}
#define Z_PIVOT ${f(m.SECONDARY.zPivot)}
#define Y_PIVOT ${f(m.SECONDARY.yPivot)}
#define BUCKET_H ${f(m.SECONDARY.rExit - m.SECONDARY.yPivot)}
#define R_MID ${f(m.LINER.rMid)}
#define LINER_HALF ${f((m.LINER.rOuter - m.LINER.rInner) / 2)}
#define LINER_WALL ${f(m.LINER.wall)}
#define BURNERS ${m.LINER.burners}.0
`;

/** What the gas is doing at a point in the engine. Shared by the plates and the body. */
const FIELD_GLSL = `
/** the intake: static temperatures ahead of all shocks, behind the wedge's, ahead of the last, behind it, K */
uniform vec4 uTi;
/** tangents of the angles below the horizontal: wedge shock (0 when there is none), first and last wave from the ramp */
uniform vec3 uWaves;
/** end of the front ramp (z, y); how far ahead of the throat the last shock stands, m; 0..1 how clearly shocks show */
uniform vec4 uThroat;
/** temperatures, K: engine face, between the compressors, compressor delivery, turbine entry */
uniform vec4 uTa;
/** between the turbines, behind them, behind the reheat, in the throat of the primary nozzle */
uniform vec4 uTb;
/** at the end of the secondary nozzle, and of the cool air round the jet */
uniform vec2 uTc;
uniform float uTflame;
/** pressures as a 0..1 density: engine face, between the compressors, compressor delivery, between the turbines */
uniform vec4 uPa;
uniform vec2 uPb;
/** primary nozzle: station and radius of its throat; radius of the jet at the end of the secondary nozzle */
uniform vec3 uNozzle;
/** cosine and sine of the bucket angle, and 0..1 of the way to reverse */
uniform vec3 uBucket;
uniform float uLit;
uniform float uMist;
uniform float uTorch;
uniform float uSurge;
uniform float uReheat;
uniform float uTime;
uniform float uFlow;
uniform float uRun;
uniform sampler2D uProfile;
${HEAT_GLSL}

${NOISE_GLSL}

float along(float z, float z0, float z1) {
  return clamp((z0 - z) / (z0 - z1), 0.0, 1.0);
}

/** Height of the roof of the intake, with the ramps where they are. */
float roofAt(float z) {
  if (z > ROOF_ZH) return mix(ROOF_Y0, ROOF_YH, (ROOF_Z0 - z) / (ROOF_Z0 - ROOF_ZH));
  if (z > uThroat.x) return mix(ROOF_YH, uThroat.y, (ROOF_ZH - z) / (ROOF_ZH - uThroat.x));
  return mix(uThroat.y, ROOF_YR, (uThroat.x - z) / (uThroat.x - ROOF_ZR));
}
/** Height of the floor; ahead of the lip, of the edge of the tube of air that the mouth catches. */
float floorAt(float z) {
  if (z > LIP_Z) return mix(ROOF_Y0, LIP_Y, (ROOF_Z0 - z) / (ROOF_Z0 - LIP_Z));
  if (z > DOOR_Z) return mix(LIP_Y, DOOR_Y, (LIP_Z - z) / (LIP_Z - DOOR_Z));
  return mix(DOOR_Y, FLOOR_Y, (DOOR_Z - z) / (DOOR_Z - ROOF_ZR));
}
/** how far below the caught air the picture still goes, m: the wedge's shock is as often outside the tube as in it */
#define OUTSIDE 0.6
/** Is the point in the air of the intake, or just below its mouth? */
bool inIntake(vec3 p) {
  if (p.z > ROOF_ZR) return p.z < ROOF_Z0 && abs(p.x) < DUCT_HALF - 0.002 && p.y < roofAt(p.z) - 0.001 && p.y > floorAt(p.z) + (p.z > LIP_Z ? -OUTSIDE : 0.001);
  // the duct changes from square to round
  float k = clamp((ROOF_ZR - p.z) / (ROOF_ZR - Z_FACE), 0.0, 1.0);
  float rc = 0.012 + (R_FACE - 0.012) * k * k * (3.0 - 2.0 * k);
  vec2 q = abs(p.xy) - (mix(DUCT_HALF, R_FACE, k) - rc);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) < rc - 0.002;
}

/** how near the last point asked for is to a shock wave, 0..1 */
float shock = 0.0;

/** Temperature of the air in the intake; the second value is how near the point is to a shock wave. */
vec2 intakeAir(vec3 p) {
  float t = uTi.x;
  float line = 0.0;
  float d = ROOF_Z0 - p.z;
  float show = uThroat.w;
  if (uWaves.x > 0.0) {
    // below the shock from the wedge the stream is still undisturbed
    float s1 = p.y - (ROOF_Y0 - d * uWaves.x);
    float behind = smoothstep(-0.006, 0.006, s1);
    t = mix(uTi.x, uTi.y, behind);
    line = max(line, 1.0 - smoothstep(0.007, 0.016, abs(s1) / sqrt(1.0 + uWaves.x * uWaves.x)));
    // the fan of weak waves from the ramp
    float w0 = p.y - (ROOF_YH - (ROOF_ZH - p.z) * uWaves.y);
    float w1 = p.y - (uThroat.y - (uThroat.x - p.z) * uWaves.z);
    float k = clamp(w0 / max(1e-4, w0 - w1), 0.0, 1.0);
    if (w0 < 0.0) k = 0.0;
    t = mix(t, uTi.z, k * behind);
    float fan = uTi.z - uTi.y > 2.0 ? 1.0 : 0.0;
    float ripple = abs(fract(k * 5.0 + 0.5) - 0.5);
    if (k > 0.02 && k < 0.98) line = max(line, 0.5 * fan * (1.0 - smoothstep(0.04, 0.12, ripple)));
  }
  // the last shock stands from the end of the ramp to the lip
  float zs = mix(LIP_Z, uThroat.x, clamp((p.y - LIP_Y) / (uThroat.y - LIP_Y), 0.0, 1.0)) + uThroat.z + 0.03 * sin(3.1416 * clamp((p.y - LIP_Y) / (uThroat.y - LIP_Y), 0.0, 1.0));
  if (show > 0.0) {
    float past = 1.0 - smoothstep(zs - 0.012, zs + 0.012, p.z);
    float duct = along(p.z, zs, ROOF_ZR);
    t = mix(t, mix(uTi.w, uTa.x, duct), past * show);
    // it reaches down to the lip, and past it only as far as it stands out in front
    line = max(line, (1.0 - smoothstep(0.007, 0.018, abs(p.z - zs))) * smoothstep(LIP_Y - 0.02 - 0.5 * max(0.0, uThroat.z), LIP_Y, p.y));
  } else {
    t = mix(uTi.x, uTa.x, along(p.z, LIP_Z, ROOF_ZR));
  }
  return vec2(t, line * show);
}

/** Temperature and density of the stream at a station behind the engine's face. */
vec2 stream(float z) {
  if (z > Z_LPC0) return vec2(uTa.x, uPa.x);
  if (z > Z_LPC1) {
    float k = along(z, Z_LPC0, Z_LPC1);
    return vec2(mix(uTa.x, uTa.y, k), mix(uPa.x, uPa.y, k));
  }
  if (z > Z_HPC0) return vec2(uTa.y, uPa.y);
  if (z > Z_HPC1) {
    float k = along(z, Z_HPC0, Z_HPC1);
    return vec2(mix(uTa.y, uTa.z, k), mix(uPa.y, uPa.z, k));
  }
  if (z > Z_LINER_EXIT) return vec2(uTa.z, uPa.z);
  if (z > Z_HPT0) return vec2(uTa.w, uPa.z * 0.97);
  if (z > Z_HPT1) {
    float k = along(z, Z_HPT0, Z_HPT1);
    return vec2(mix(uTa.w, uTb.x, k), mix(uPa.z * 0.97, uPa.w, k));
  }
  if (z > Z_LPT0) return vec2(uTb.x, uPa.w);
  if (z > Z_LPT1) {
    float k = along(z, Z_LPT0, Z_LPT1);
    return vec2(mix(uTb.x, uTb.y, k), mix(uPa.w, uPb.x, k));
  }
  if (z > Z_PETAL) return vec2(uTb.y, uPb.x);
  if (z > uNozzle.x) {
    float k = along(z, Z_PETAL, uNozzle.x);
    return vec2(mix(uTb.z, uTb.w, k * k), mix(uPb.x, uPb.y, k * k));
  }
  float k = along(z, uNozzle.x, Z_END);
  return vec2(mix(uTb.w, uTc.x, sqrt(k)), mix(uPb.y, 0.0, k));
}

/**
 * Colour and opacity of the gas at a point, in the engine's metres. plate is 1
 * on a cut face, where even cold air is given some body, and 0 on the body of
 * gas seen from outside, which must not veil the blading: there only heat shows.
 */
vec4 gasAt(vec3 p, bool inLiner, float plate) {
  float z = p.z;
  float r = length(p.xy);
  float phi = atan(p.y, p.x);
  float glow = 0.0;
  float mist = 0.0;
  float line = 0.0;
  float ember = 0.0;
  float T;
  float dense;
  if (z > Z_FACE) {
    vec2 a = intakeAir(p);
    T = a.x;
    line = a.y;
    shock = line;
    dense = uPa.x * smoothstep(uTi.x, max(uTi.x + 1.0, uTa.x), T);
    float back = uSurge * (0.3 + 0.7 * noise2(vec2(z * 20.0 - uTime * 24.0, p.y * 9.0))) * (1.0 - smoothstep(Z_FACE, LIP_Z + 0.4, z));
    glow = back * 0.6;
  } else {
    vec2 st = stream(z);
    T = st.x;
    dense = st.y;
  }
  if (inLiner) {
    // 0 at the dome .. 1 at the exit; 0 in the middle of the ring .. 1 at its walls
    float x = (Z_DOME - z) / (Z_DOME - Z_LINER_EXIT);
    float s = clamp(abs(r - R_MID) / LINER_HALF, 0.0, 1.0);
    // the vapour leaves the burners toward the dome and burns on both sides of every tube; further back all is one ring of flame
    float lobes = 0.5 - 0.5 * cos(phi * BURNERS);
    float apart = 1.0 - smoothstep(0.05, 0.42, x);
    float shape = (1.0 - 0.8 * s * s) * mix(1.0, 0.35 + 0.65 * lobes, apart);
    float lick = noise2(vec2(z * 90.0 + uTime * 11.0, r * 150.0 + phi * 6.0 - uTime * 4.0));
    float flame = smoothstep(0.02, 0.12, x) * (1.0 - smoothstep(0.4 + 0.12 * lick, 0.9, x)) * shape;
    float diluted = mix(uTa.z, uTa.w, smoothstep(0.15, 0.9, x) * mix(1.0, 1.0 - 0.5 * s * s, 1.0 - x));
    T = mix(diluted, uTflame, flame * uLit);
    glow = flame * uLit * (0.75 + 0.5 * lick);
    mist = uMist * (1.0 - uLit) * (0.35 + 0.65 * (1.0 - x)) * (0.6 + 0.4 * lick);
  } else if (z < Z_LINER_EXIT) {
    mist = uMist * (1.0 - uLit) * 0.4;
  }
  // the reheat: flame spreads inward and outward from the gutter as the gas carries it aft
  if (uReheat > 0.001 && z < Z_GUTTER) {
    float x = Z_GUTTER - z;
    float wide = 0.02 + 0.3 * x;
    float lick = noise2(vec2(z * 26.0 + uTime * 26.0, r * 46.0 + phi * 5.0));
    float lee = 1.0 - smoothstep(0.55 * wide, wide * (0.85 + 0.4 * lick), abs(r - R_GUTTER));
    float burn = lee * smoothstep(0.0, 0.05, x);
    // past the throat it is a jet still burning a little at its middle, not a furnace
    float pipe = smoothstep(uNozzle.x - 0.25, uNozzle.x + 0.45, z);
    T = mix(T, max(T, uTflame), burn * uReheat * pipe);
    glow = max(glow, burn * uReheat * (0.45 + 0.45 * lick) * mix(0.12, 1.0, pipe));
    ember = burn * uReheat * (1.0 - pipe);
  }

  vec3 col = mix(gasHeat(T), vec3(1.35, 0.33, 0.04), 0.85 * ember);
  float heat = clamp((T - 330.0) / 900.0, 0.0, 1.0);

  // fuel burning where it should not: behind the turbines
  if (z < Z_HPT1) {
    float flick = noise2(vec2(z * 16.0 + uTime * 14.0, phi * 2.0 + r * 26.0));
    float flame = uTorch * (0.45 + 0.75 * flick);
    col = mix(col, vec3(1.25, 0.95, 0.4), clamp(flame, 0.0, 1.0));
    glow = max(glow, flame * 0.8);
  }
  // a surge: the flame comes forward through the compressors
  if (z > Z_HPC1 && z < Z_FACE) {
    float back = uSurge * (0.4 + 0.6 * noise2(vec2(z * 20.0 - uTime * 30.0, phi * 3.0))) * (1.0 - 0.4 * along(z, Z_HPC1, Z_FACE));
    glow = max(glow, back * 0.5);
  }
  if (z > Z_HPC1) col = mix(col, vec3(1.1, 0.6, 0.2), clamp(uSurge * glow * 1.4, 0.0, 1.0));
  col = mix(col, vec3(0.18, 0.84, 0.63), clamp(mist, 0.0, 0.75));

  // faint streaks carried along by the flow
  float across = z > Z_FACE ? p.y * 26.0 + p.x * 9.0 : r * 60.0 + phi * 4.0;
  float streak = noise2(vec2(z * 18.0 + uFlow, across));
  col *= 0.9 + 0.2 * streak;
  col += vec3(1.0, 0.82, 0.5) * glow * 0.55;

  float onPlate = 0.4 + 0.16 * dense + 0.1 * heat + 0.25 * mist;
  float onBody = 0.02 + 0.5 * heat + 0.4 * mist;
  float alpha = mix(onBody, onPlate, plate) + 0.3 * glow + 0.22 * ember;
  // shock waves: thin bright lines
  col = mix(col, vec3(1.0), line * 0.85);
  alpha = max(alpha, line * 0.95);
  return vec4(col, clamp(alpha, 0.0, 0.95));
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
  float r = length(p.xy);
  bool inLiner = false;
  float fade = 1.0;
  if (z > ROOF_Z0 || z < Z_END) discard;
  if (z > Z_FACE) {
    if (!inIntake(p)) discard;
  } else if (z > Z_BACK) {
    vec4 w = texture2D(uProfile, vec2((z - Z_BACK) / (Z_FACE - Z_BACK), 0.5));
    if (r < w.r || r > w.g) discard;
    if (w.a > 0.01) {
      if (r > w.b && r < w.a) inLiner = true;
      // the sheet metal of the liner itself
      else if (r > w.b - LINER_WALL && r < w.a + LINER_WALL) discard;
    }
  } else if (z > uNozzle.x) {
    if (r > mix(R_PETAL, uNozzle.y, (Z_BACK - z) / (Z_BACK - uNozzle.x)) - 0.002) discard;
  } else {
    // between the fixed walls and the buckets, wherever those stand
    float dz = (z - Z_PIVOT + BUCKET_H * uBucket.y) / uBucket.x;
    float edge = Y_PIVOT + dz * uBucket.y + BUCKET_H * uBucket.x;
    if (r > R_RING - 0.004 || (z < Z_RING1 && abs(p.y) > edge - 0.012)) discard;
    fade = uRun;
  }
  vec4 g = gasAt(p, inLiner, 1.0);
  if (z > LIP_Z) {
    // ahead of the lip the edge of the caught air is no wall: what passes below the mouth fades, its shock less so
    float below = clamp((floorAt(z) - p.y) / OUTSIDE, 0.0, 1.0);
    float wash = p.y > floorAt(z) ? 0.6 + 0.4 * smoothstep(0.0, 0.12, p.y - floorAt(z)) : 0.3 * (1.0 - below) * smoothstep(LIP_Z, LIP_Z + 0.25, z);
    fade = max(wash, shock * (1.0 - 0.9 * below));
  }
  if (z < uNozzle.x) {
    // the jet widening inside its cushion of cool air
    float k = clamp((uNozzle.x - z) / (uNozzle.x - Z_END), 0.0, 1.0);
    float rj = mix(uNozzle.y, uNozzle.z, sqrt(k));
    float cool = smoothstep(rj - 0.03, rj + 0.01, r);
    g.rgb = mix(g.rgb, gasHeat(uTc.y), cool);
    // turned round by the buckets it is no longer a jet, and the cushion is gone
    g.a = mix(g.a * (1.0 - 0.8 * uBucket.z), 0.34 * (1.0 - uBucket.z), cool);
  }
  gl_FragColor = vec4(g.rgb, g.a * uStrength * fade);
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
  vec3 p = vWorld * INV_SCALE;
  // seen from outside, the body shows what the middle of the stream is doing at each station
  float z = clamp(p.z, uNozzle.x + 0.001, Z_FACE - 0.001);
  bool inLiner = z < Z_DOME - 0.01 && z > Z_LINER_EXIT;
  float a = atan(p.y, p.x);
  float rc = inLiner ? R_MID + 0.3 * LINER_HALF : z < Z_GUTTER ? R_GUTTER : length(p.xy);
  vec4 g = gasAt(vec3(rc * cos(a), rc * sin(a), z), inLiner, 0.0);
  gl_FragColor = vec4(g.rgb, g.a * uStrength);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** The jets: a tube of unit radius and length whose width the shader works out from the state of the jet. */
const PLUME_VERT = /* glsl */ `
#include <common>
uniform float uLength;
/** half-widths across x and across y where it starts, at the end of the nozzle, and how fast it spreads after */
uniform vec4 uRadii;
uniform float uNeck;
varying float vAlong;
varying float vPhi;
varying float vRing;
varying vec3 vNormalV;
varying vec3 vView;
varying vec3 vAxis;
void main() {
  float d = -position.z * uLength;
  float k = clamp(d / max(uNeck, 1e-3), 0.0, 1.0);
  float grow = mix(uRadii.x, uRadii.y, sqrt(k)) + max(0.0, d - uNeck) * uRadii.w;
  vec3 q = vec3(position.x * grow, position.y * grow * uRadii.z, -d);
  vAlong = -position.z;
  vPhi = atan(position.y, position.x);
  vRing = length(position.xy);
  vec4 mv = modelViewMatrix * vec4(q, 1.0);
  vNormalV = normalMatrix * vec3(normal.x, normal.y / max(0.2, uRadii.z), normal.z);
  vAxis = normalMatrix * vec3(0.0, 0.0, 1.0);
  vView = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;

const PLUME_FRAG = /* glsl */ `
#include <common>
varying float vAlong;
varying float vPhi;
varying float vRing;
varying vec3 vNormalV;
varying vec3 vView;
varying vec3 vAxis;
uniform float uTj;
uniform float uLength;
uniform float uTorch;
uniform float uTime;
uniform float uJet;
uniform float uFire;
uniform float uCells;
uniform float uCell;
uniform float uNeck;
uniform float uInside;
${HEAT_GLSL}

${NOISE_GLSL}

void main() {
  float x = vAlong;
  float d = x * uLength;
  // denser through the middle than at the rim, and denser again seen along its length: as a body of gas looks
  vec3 axis = normalize(vAxis);
  vec3 view = normalize(vView);
  vec3 across = view - axis * dot(view, axis);
  vec3 n = normalize(vNormalV);
  n = normalize(n - axis * dot(n, axis) + 1e-5);
  float slant = max(length(across), 1e-3);
  float facing = abs(dot(n, across)) / slant;
  float body = pow(facing, 1.6) / max(0.5, slant);
  float fade = pow(1.0 - x, 1.5);
  float roll = noise2(vec2(x * 12.0 - uTime * 9.0, vPhi * 2.0));
  // under-expanded, the jet shows a row of bright cells, each a little fainter than the last
  float beat = 0.5 + 0.5 * cos(6.2832 * (d - uNeck) / uCell);
  float cells = uCells * pow(beat, 3.0) * exp(-1.1 * max(0.0, d - uNeck));
  float torch = uTorch * (0.5 + 0.8 * roll);
  vec3 col = mix(gasHeat(uTj), vec3(1.25, 0.9, 0.35), clamp(torch, 0.0, 1.0));
  // (the film tone curve pales whatever it is given: these are far deeper than what is seen)
  // the reheat's flame: orange, dying to a dull red along its rim and toward its end, yellow in the cells
  vec3 fire = mix(vec3(0.75, 0.07, 0.02), vec3(1.5, 0.36, 0.03), clamp(facing * 1.25 - 0.8 * x, 0.0, 1.0));
  fire = mix(fire, vec3(2.1, 0.95, 0.2), clamp(0.9 * cells * facing * facing, 0.0, 1.0));
  col = mix(col, fire, uFire);
  col += vec3(1.0, 0.75, 0.4) * cells * 0.25 * (1.0 - uFire);
  float alpha = body * fade * (uJet * (1.0 + 1.4 * cells) * (0.75 + 0.5 * roll) + uFire * (0.5 + 0.3 * roll + 0.6 * cells) + 0.9 * torch);
  alpha *= mix(uInside, 1.0, smoothstep(uNeck - 0.25, uNeck, d));
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** Figures the gas display is given every frame. */
export interface GasFrame {
  /** Mach number of flight, and what the shocks in the intake are doing */
  mach: number;
  beta: number;
  M1: number;
  M2: number;
  /** ramp angle, degrees */
  ramp: number;
  /** 0..1: the shocks are being thrown out of the mouth */
  buzz: number;
  /** temperatures along the gas path, K */
  Tamb: number;
  T2: number;
  T25: number;
  T3: number;
  T4: number;
  T45: number;
  T5: number;
  T7: number;
  /** static temperatures in the primary throat and as the jet leaves, K */
  T8: number;
  T9: number;
  /** of the cool air round the jet */
  Tcool: number;
  /** pressures, Pa */
  P2: number;
  P25: number;
  P3: number;
  P45: number;
  P5: number;
  pAmb: number;
  /** area of the primary throat, m2 */
  a8: number;
  /** bucket angle, degrees */
  buckets: number;
  /** 0..1 of the way from the take-off angle to reverse */
  reverse: number;
  /** pressure in the throat over the pressure outside, and Mach number of the jet as it leaves */
  under: number;
  /** 0..1: the flame is burning */
  lit: number;
  mist: number;
  torch: number;
  surge: number;
  /** 0..1: the reheat's flame */
  reheat: number;
  /** air through the engine as a fraction of its design flow; negative when it runs backwards */
  flow: number;
  /** 0..1: how strongly the jet shows */
  jet: number;
  /** seconds of animation to advance */
  dt: number;
}

/** Pressure as a 0..1 density for the display: atmospheric is 0, ninety atmospheres is 1. */
const density = (p: number, pAmb: number): number => clamp01(Math.log(Math.max(p, 1) / pAmb) / Math.log(90));
const staticT = (Tt: number, M: number): number => Tt / (1 + 0.2 * M * M);

const WAVES = 6;

export class GasPath {
  /** in world units: the plates follow the section planes, the rest is scaled to the engine */
  readonly group = new THREE.Group();
  private shared: Record<string, THREE.IUniform>;
  private plates: { mesh: THREE.Mesh; uOther: { value: THREE.Vector4 } }[] = [];
  private uCut = { value: 0 };
  private uStrength = { value: 1 };
  private body: THREE.Mesh;
  private plumes: { mesh: THREE.Mesh; u: Record<string, THREE.IUniform> }[] = [];
  private sheets: THREE.Mesh;
  private sheetPos: THREE.BufferAttribute;
  private sheetMat: THREE.MeshBasicMaterial;
  private materials: THREE.Material[] = [];
  private texture: THREE.DataTexture;
  private centre = new THREE.Vector3(0, 0, -0.2);
  private zAxis = new THREE.Vector3(0, 0, 1);

  constructor(private cutaway: Cutaway) {
    this.texture = profileTexture();
    this.shared = {
      uTi: { value: new THREE.Vector4(288, 288, 288, 288) },
      uWaves: { value: new THREE.Vector3() },
      uThroat: { value: new THREE.Vector4(3.75, 0.4, 0, 0) },
      uTa: { value: new THREE.Vector4(288, 288, 288, 288) },
      uTb: { value: new THREE.Vector4(288, 288, 288, 288) },
      uTc: { value: new THREE.Vector2(288, 288) },
      uTflame: { value: 2200 },
      uPa: { value: new THREE.Vector4() },
      uPb: { value: new THREE.Vector2() },
      uNozzle: { value: new THREE.Vector3(-4, 0.4, 0.5) },
      uBucket: { value: new THREE.Vector3(1, 0, 0) },
      uLit: { value: 0 },
      uMist: { value: 0 },
      uTorch: { value: 0 },
      uSurge: { value: 0 },
      uReheat: { value: 0 },
      uTime: { value: 0 },
      uFlow: { value: 0 },
      uRun: { value: 0 },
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

    // the body of gas, for glass casings and the view up the nozzles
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
    this.body = new THREE.Mesh(m.gasBodyGeometry(), bodyMat);
    this.body.scale.setScalar(m.SCALE);
    this.body.renderOrder = 2;
    this.group.add(this.body);
    this.materials.push(bodyMat);

    // the shock waves in the mouth as thin sheets between the side walls: the wedge's, a few of the ramp's, the last one
    const geo = new THREE.BufferGeometry();
    this.sheetPos = new THREE.BufferAttribute(new Float32Array(WAVES * 4 * 3), 3);
    this.sheetPos.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.sheetPos);
    const idx: number[] = [];
    for (let i = 0; i < WAVES; i++) idx.push(4 * i, 4 * i + 1, 4 * i + 2, 4 * i, 4 * i + 2, 4 * i + 3);
    geo.setIndex(idx);
    // strong for the wedge's shock and the last one, faint for the waves between
    const shade = new Float32Array(WAVES * 4 * 4);
    for (let i = 0; i < WAVES * 4; i++) shade.set([0.86, 0.94, 1, i < 4 || i >= (WAVES - 1) * 4 ? 1 : 0.4], 4 * i);
    geo.setAttribute('color', new THREE.BufferAttribute(shade, 4));
    this.sheetMat = cutaway.register(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }), 'fluid');
    this.sheetMat.userData.kind = 'fluid';
    this.sheets = new THREE.Mesh(geo, this.sheetMat);
    this.sheets.scale.setScalar(m.SCALE);
    this.sheets.frustumCulled = false;
    this.sheets.renderOrder = 2;
    this.sheets.visible = false;
    this.group.add(this.sheets);
    this.materials.push(this.sheetMat);

    // the jet, and the two it is turned into by the buckets
    const plumeGeo = m.plumeGeometry();
    for (let i = 0; i < 3; i++) {
      const u: Record<string, THREE.IUniform> = {
        uTj: { value: 288 },
        uLength: { value: i ? 2.6 : m.PLUME_LENGTH },
        uRadii: { value: new THREE.Vector4(0.4, 0.5, i ? 0.45 : 1, i ? 0.22 : 0.03) },
        uNeck: { value: 1.4 },
        uInside: { value: 1 },
        uTorch: { value: 0 },
        uTime: this.shared.uTime,
        uJet: { value: 0 },
        uFire: { value: 0 },
        uCells: { value: 0 },
        uCell: { value: 0.8 },
      };
      const mat = new THREE.ShaderMaterial({ uniforms: u, vertexShader: PLUME_VERT, fragmentShader: PLUME_FRAG, transparent: true, depthWrite: false, side: THREE.FrontSide });
      mat.userData.kind = 'fluid';
      const mesh = new THREE.Mesh(plumeGeo, mat);
      mesh.scale.setScalar(m.SCALE);
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;
      if (i) {
        // forward and outward, above and below: the tube runs along its own -Z
        const side = i === 1 ? 1 : -1;
        mesh.position.set(0, side * 0.45, -4.72).multiplyScalar(m.SCALE);
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, side * Math.cos(28 * DEG), Math.sin(28 * DEG)));
      }
      this.group.add(mesh);
      this.materials.push(mat);
      this.plumes.push({ mesh, u });
    }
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
    u.uTime.value = (u.uTime.value + g.dt) % 1000;
    this.updateIntake(g);
    (u.uTa.value as THREE.Vector4).set(g.T2, g.T25, g.T3, g.T4);
    (u.uTb.value as THREE.Vector4).set(g.T45, g.T5, g.T7, g.T8);
    (u.uTc.value as THREE.Vector2).set(g.T9, g.Tcool);
    u.uTflame.value = 2100 + 250 * clamp01(g.flow);
    const d = (p: number) => density(p, g.pAmb);
    (u.uPa.value as THREE.Vector4).set(d(g.P2), d(g.P25), d(g.P3), d(g.P45));
    (u.uPb.value as THREE.Vector2).set(d(g.P5), d(g.P5 * 0.54));
    u.uLit.value = g.lit;
    u.uMist.value = g.mist;
    u.uTorch.value = g.torch;
    u.uSurge.value = g.surge;
    u.uReheat.value = g.reheat;
    u.uRun.value = clamp01(Math.abs(g.flow) * 6);
    u.uFlow.value = (u.uFlow.value + g.dt * 22 * (0.25 + 1.4 * Math.sqrt(Math.abs(g.flow))) * Math.sign(g.flow)) % 4096;

    // ── the nozzles and the jet ──
    const zThroat = m.primaryExitZ(g.a8);
    const rThroat = m.primaryRadius(g.a8);
    // a jet with pressure in hand widens until it meets the walls
    const rExit = rThroat + (m.SECONDARY.rExit - 0.03 - rThroat) * clamp01((g.under - 0.9) / 4);
    (u.uNozzle.value as THREE.Vector3).set(zThroat, rThroat, rExit);
    const a = g.buckets * DEG;
    (u.uBucket.value as THREE.Vector3).set(Math.cos(a), Math.sin(a), g.reverse);

    const inside = this.cutaway.active ? 0.12 : 1;
    const [jet, up, down] = this.plumes;
    jet.mesh.position.z = zThroat * m.SCALE;
    const neck = zThroat - m.SECONDARY.zEnd;
    (jet.u.uRadii.value as THREE.Vector4).set(rThroat, rExit, 1, 0.035);
    jet.u.uNeck.value = neck;
    jet.u.uInside.value = inside;
    jet.u.uTj.value = g.T9 + 150;
    const open = 1 - g.reverse;
    jet.u.uJet.value = g.jet * open;
    jet.u.uFire.value = g.reheat * open;
    jet.u.uTorch.value = g.torch * open;
    jet.u.uCells.value = clamp01((g.under - 1.15) / 0.8) * (g.reheat > 0.05 ? 1 : 0.55) * clamp01(3 - g.mach * 1.5);
    // the cells are spaced by the pressure the jet still has to lose
    jet.u.uCell.value = 1.25 * 2 * rThroat * Math.sqrt(clamp(g.under - 0.85, 0.15, 3));
    jet.mesh.visible = open > 0.02 && (g.jet > 0.004 || g.torch > 0.01 || g.reheat > 0.01);
    for (const p of [up, down]) {
      p.u.uTj.value = g.T8 + 60;
      p.u.uJet.value = g.jet * 1.2 * g.reverse;
      (p.u.uRadii.value as THREE.Vector4).set(0.42, 0.58, 0.42, 0.24);
      p.u.uNeck.value = 0.5;
      p.mesh.visible = g.reverse > 0.05 && g.jet > 0.004;
    }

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

  /** The shocks in the mouth, for the plates and as sheets between the side walls. */
  private updateIntake(g: GasFrame): void {
    const u = this.shared;
    const R = m.ROOF;
    const F = m.FLOOR;
    const end = m.rampEnd(g.ramp);
    const show = clamp01((g.mach - 1.005) / 0.05);
    const attached = g.beta > 0;
    const tan = (deg: number) => Math.tan(Math.min(86, deg) * DEG);
    const mu = (M: number) => Math.asin(1 / Math.max(1.002, M)) / DEG;
    const wedgeTan = attached ? tan(g.beta) : 0;
    const firstTan = attached ? tan(mu(g.M1) + 7) : 0;
    const lastTan = attached ? tan(mu(g.M2) + 7 + g.ramp) : 0;
    // with the wedge's shock standing off, one shock stands ahead of the whole mouth, the farther out the slower the flight
    let ahead = attached ? 0 : 0.3 + 1.0 * clamp01((1.34 - g.mach) / 0.34);
    // surging: thrown forward and swallowed again ten times a second
    if (g.buzz > 0.02) ahead += g.buzz * (0.45 + 0.45 * Math.sin((u.uTime.value as number) * 26));
    (u.uTi.value as THREE.Vector4).set(g.Tamb, staticT(g.T2, g.M1), staticT(g.T2, g.M2), 0.9 * g.T2);
    (u.uWaves.value as THREE.Vector3).set(wedgeTan, firstTan, lastTan);
    (u.uThroat.value as THREE.Vector4).set(end.z, end.y, ahead, show);

    this.sheets.visible = show > 0 && this.uStrength.value > 0;
    if (!this.sheets.visible) return;
    this.sheetMat.opacity = 0.3 * show;
    const h = m.DUCT_HALF - 0.004;
    let n = 0;
    const sheet = (z0: number, y0: number, z1: number, y1: number) => {
      const p = this.sheetPos;
      p.setXYZ(n, -h, y0, z0);
      p.setXYZ(n + 1, h, y0, z0);
      p.setXYZ(n + 2, h, y1, z1);
      p.setXYZ(n + 3, -h, y1, z1);
      n += 4;
    };
    /** a wave from the roof down to the line of the lip, or as far as the last shock lets it run */
    const wave = (z0: number, y0: number, slope: number) => {
      const reach = Math.min((y0 - F.yLip) / slope, z0 - F.zLip);
      sheet(z0, y0, z0 - reach, y0 - reach * slope);
    };
    if (attached) wave(R.z0, R.y0, wedgeTan);
    else sheet(0, 0, 0, 0);
    const fan = attached && g.ramp > 0.3 && g.buzz < 0.3;
    for (let i = 0; i < WAVES - 2; i++) {
      const k = i / (WAVES - 3);
      if (fan) wave(R.zHinge + (end.z - R.zHinge) * k * 0.96, R.yHinge + (end.y - R.yHinge) * k * 0.96, firstTan + (lastTan - firstTan) * k);
      else sheet(0, 0, 0, 0);
    }
    const top = ahead > 0.05 ? Math.min(R.y0, m.roofY(Math.min(R.z0, end.z + ahead), g.ramp)) : end.y;
    sheet(end.z + ahead, top, F.zLip + ahead, F.yLip);
    this.sheetPos.needsUpdate = true;
  }

  dispose(): void {
    for (const mat of this.materials) mat.dispose();
    this.texture.dispose();
    this.body.geometry.dispose();
    this.sheets.geometry.dispose();
    this.plumes[0].mesh.geometry.dispose();
    this.plates[0].mesh.geometry.dispose();
  }
}
