import * as THREE from 'three';
import type { Cutaway } from '../../../core/Cutaway';
import { HEAT_GLSL, NOISE_GLSL } from '../../shared/gasColor';
import { machAt, machSubsonicAt, temperatureRatio } from '../cycle';
import { gasGeometry } from '../model/chamber';
import { R_THROAT, Y } from '../model/layout';
import { gasGeneratorGeometry } from '../model/turbopump';

/**
 * The fire of the rocket engine: the exhaust plume, drawn as a glowing gas
 * that the eye looks through, the dark plume of the gas generator, the gas
 * inside the chamber where a cut shows it, and the puffs and clouds of the
 * start and shutdown.
 *
 * The plume is a volume. Each pixel follows its line of sight through a
 * cylinder round the jet and adds up the light the gas gives off and the
 * light its soot takes away, step by step. The shape of the gas comes from
 * the state of the nozzle: at sea level the exhaust leaves below the pressure
 * of the air, which squeezes it into a string of shock diamonds; high up it
 * leaves above the outside pressure and goes on spreading, wider and fainter
 * the thinner the air.
 */

const PLUME_VERT = /* glsl */ `
varying vec3 vPos;
uniform float uRadius;
uniform float uLength;
void main() {
  // the proxy is a cylinder of unit size scaled to the jet: the march works in the stretched coordinates
  vPos = position * vec3(uRadius, uLength, uRadius);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const PLUME_COMMON = /* glsl */ `
varying vec3 vPos;
uniform vec3 uCam;
uniform float uRadius;
uniform float uLength;
uniform float uTime;
${HEAT_GLSL}
${NOISE_GLSL}

/** Where the line of sight from the eye to this pixel crosses the bounding cylinder (top at y = 0, down to -uLength). */
vec2 span(vec3 ro, vec3 rd, float tFar) {
  float a = dot(rd.xz, rd.xz);
  float b = dot(ro.xz, rd.xz);
  float c = dot(ro.xz, ro.xz) - uRadius * uRadius;
  float t0 = 0.0;
  float t1 = tFar;
  if (a > 1e-8) {
    float h = b * b - a * c;
    if (h < 0.0) return vec2(1.0, 0.0);
    h = sqrt(h);
    t0 = max(t0, (-b - h) / a);
    t1 = min(t1, (-b + h) / a);
  }
  if (abs(rd.y) > 1e-6) {
    float ta = (0.0 - ro.y) / rd.y;
    float tb = (-uLength - ro.y) / rd.y;
    t0 = max(t0, min(ta, tb));
    t1 = min(t1, max(ta, tb));
  }
  return vec2(t0, t1);
}
`;

const PLUME_FRAG = /* glsl */ `
${PLUME_COMMON}
uniform float uRe;
uniform float uRn;
uniform float uP;
uniform float uCell;
uniform float uTe;
uniform float uPower;
uniform float uSoot;
uniform float uAir;
uniform float uGreen;
uniform float uMist;
uniform vec2 uLean;
uniform float uFlicker;

/** Radius of the jet's edge at s below the exit (jetEdge, which sizes the proxy, is the same less the pinch). */
float edge(float s) {
  float over = clamp(1.0 - uP, 0.0, 1.0);
  float b = clamp(log2(max(uP, 1.0)), 0.0, 9.0);
  // over-expanded: the air pinches the jet at every shock cell; under-expanded: it goes on spreading
  float pinch = 1.0 - 0.3 * over * pow(sin(3.14159 * s / uCell), 2.0) * exp(-s / (5.0 * uCell));
  float swell = 1.0 + 0.42 * b * (1.0 - exp(-s / (1.1 * uRe)));
  return uRe * pinch * swell + (0.035 + 0.05 * uAir) * s;
}

void main() {
  vec3 ro = uCam;
  vec3 dir = vPos - uCam;
  float tFar = length(dir);
  vec3 rd = dir / tFar;
  vec2 t = span(ro, rd, tFar);
  if (t.y <= t.x) discard;
  const int N = 48;
  float dt = (t.y - t.x) / float(N);
  float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  vec3 col = vec3(0.0);
  float trans = 1.0;
  for (int i = 0; i < N; i++) {
    vec3 p = ro + rd * (t.x + (float(i) + jitter) * dt);
    float s = -p.y;
    vec2 q = p.xz - uLean * s;
    float r = length(q);
    float R = edge(s);
    // in air the jet keeps a sharp edge; spreading into thin air it fades out softly
    float inside = 1.0 - smoothstep(mix(0.35, 0.72, uAir) * R, R, r);
    float puff = uGreen * exp(-dot(vec2(r, s - 0.45), vec2(r, s - 0.45)) / 0.32);
    float mist = uMist * exp(-r * r / (0.5 + 0.5 * s)) * exp(-s / 1.6);
    if (inside <= 0.001 && puff < 0.002 && mist < 0.002) continue;
    float phi = atan(q.y, q.x);
    float turb = noise2(vec2(s * 2.2 - uTime * 9.0, phi * 2.5 + r * 3.0));
    // the gas thins as it spreads: the same light over a larger area
    float spread = uRe / max(R, uRe);
    float dens = inside * spread * spread * exp(-s / (9.0 + 6.0 * uAir));
    // shock diamonds: the gas is heated again where each cell's shocks meet near the axis
    float cellPos = fract(s / uCell);
    float disk = uAir * step(uP, 1.8) * exp(-pow(cellPos - 0.6, 2.0) / 0.018) * exp(-r * r / (0.12 * R * R)) * exp(-s / (4.0 * uCell));
    // spreading into thin air the gas cools as it expands; in air it is the mixing that widens the jet, and the shocks heat it again
    float cool = mix(pow(spread, 0.4), 1.0, uAir);
    // behind each disk the gas is nearly back at chamber temperature: it shines white
    float T = uTe * cool + 1500.0 * disk;
    // round the edge, kerosene-rich exhaust burns again as the air mixes in: an orange sheath that thickens downstream
    float sheath = uAir * smoothstep(0.3 * R, 0.95 * R, r) * smoothstep(0.0, 2.5, s) * inside * (0.5 + 0.7 * turb);
    // hot soot shines brighter than the gas alone, yellow to orange
    vec3 glow = gasHeat(T) * (0.45 + 3.2 * disk) + vec3(1.25, 0.5, 0.1) * sheath * (0.6 + 1.0 * uSoot);
    glow *= 0.75 + 0.5 * turb;
    // hot gas gives off light as the fourth power of its temperature: the cooled spreading gas high up barely glows
    float e = dens * uPower * uFlicker * mix(cool * cool * cool * cool, 1.0, uAir);
    // soot: kerosene burned rich leaves carbon, which glows yellow while hot and turns to smoke as it cools
    float smoke = uPower * uAir * uSoot * inside * smoothstep(1.5, 7.0, s) * (0.5 + turb);
    vec3 emit = glow * e * 2.0 + vec3(0.22, 1.0, 0.45) * puff * 2.2 + vec3(0.8, 0.88, 0.95) * mist * 0.25;
    col += trans * emit * dt;
    // the sooty flame is nearly opaque at sea level; the thin, clean jet high up is not
    float absorb = e * (0.1 + 1.0 * uAir) + smoke * 0.5 + puff * 0.8 + mist * 0.9;
    trans *= exp(-absorb * dt);
    if (trans < 0.02) break;
  }
  float a = clamp(1.0 - trans, 0.0, 1.0);
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const GG_FRAG = /* glsl */ `
${PLUME_COMMON}
uniform float uFlow;
uniform float uHot;
uniform float uAir;
uniform float uGreen;

void main() {
  vec3 ro = uCam;
  vec3 dir = vPos - uCam;
  float tFar = length(dir);
  vec3 rd = dir / tFar;
  vec2 t = span(ro, rd, tFar);
  if (t.y <= t.x) discard;
  const int N = 32;
  float dt = (t.y - t.x) / float(N);
  float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(39.3468, 11.135))) * 43758.5453);
  vec3 col = vec3(0.0);
  float trans = 1.0;
  for (int i = 0; i < N; i++) {
    vec3 p = ro + rd * (t.x + (float(i) + jitter) * dt);
    float s = -p.y;
    float R = 0.11 + (0.12 + 0.25 * (1.0 - uAir)) * s + 0.05 * s * s;
    float r = length(p.xz);
    float phi = atan(p.z, p.x);
    float turb = noise2(vec2(s * 3.0 - uTime * 5.0, phi * 2.0 + r * 6.0));
    float inside = 1.0 - smoothstep(0.55 * R, R * (0.9 + 0.3 * turb), r);
    if (inside <= 0.001) continue;
    float d = inside * uFlow * exp(-s / (1.6 + 1.2 * uAir)) * (0.11 / R);
    // fuel-rich gas meeting the air catches fire a little way out
    float burn = uAir * uHot * smoothstep(0.1, 0.5, s) * exp(-s / 1.4) * (0.4 + 0.8 * turb);
    vec3 emit = gasHeat(900.0 + 500.0 * burn) * burn * 1.4 + vec3(0.25, 1.0, 0.45) * uGreen * exp(-s / 0.4) * 3.0;
    col += trans * emit * d * dt * 2.5;
    trans *= exp(-d * (1.6 + 1.5 * uAir) * dt * (0.6 + 0.8 * turb));
    if (trans < 0.03) break;
  }
  gl_FragColor = vec4(col, clamp(1.0 - trans, 0.0, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const GAS_VERT = /* glsl */ `
#include <common>
#include <clipping_planes_pars_vertex>
attribute float heat;
varying float vHeat;
varying vec3 vObj;
void main() {
  vHeat = heat;
  vObj = position;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <clipping_planes_vertex>
}
`;

const GAS_FRAG = /* glsl */ `
#include <common>
#include <clipping_planes_pars_fragment>
varying float vHeat;
varying vec3 vObj;
uniform float uT;
uniform float uLit;
uniform float uMist;
uniform float uGreen;
uniform float uTime;
${HEAT_GLSL}
${NOISE_GLSL}
void main() {
  #include <clipping_planes_fragment>
  float T = mix(300.0, uT * vHeat, uLit);
  float n = noise2(vec2(vObj.y * 9.0 - uTime * 14.0, atan(vObj.z, vObj.x) * 3.0));
  vec3 c = gasHeat(T) * (0.85 + 0.3 * n);
  c = mix(c, vec3(0.75, 0.86, 0.98), uMist * (1.0 - uLit));
  c = mix(c, vec3(0.3, 1.0, 0.45), clamp(uGreen, 0.0, 1.0));
  float a = max(uLit * 0.86, max(uMist * 0.55, uGreen * 0.9));
  gl_FragColor = vec4(c, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** What the effects need to know each frame. */
export interface FireFrame {
  /** eye position, in the model's own coordinates (metres, before scaling) */
  eye: THREE.Vector3;
  time: number;
  /** height of the nozzle exit and the radius of the jet leaving it, m */
  exitY: number;
  exitR: number;
  jetR: number;
  /** exit pressure over outside pressure */
  pRatio: number;
  exitMach: number;
  /** exit temperature of the gas, K */
  exitT: number;
  /** 0..1 */
  power: number;
  soot: number;
  /** outside pressure over sea level */
  air: number;
  green: number;
  mist: number;
  lean: THREE.Vector2;
  flicker: number;
  /** the chamber */
  chamberT: number;
  lit: number;
  chamberMist: number;
  chamberGreen: number;
  /** the gas generator */
  ggFlow: number;
  ggHot: number;
  ggGreen: number;
  ggT: number;
  ggLit: number;
}

/** The widest the jet gets within `len` of the exit, m: the edge in the plume's shader, without the pinch of the shock cells. */
function jetEdge(jetR: number, pRatio: number, air: number, len: number): number {
  const b = Math.min(9, Math.max(0, Math.log2(Math.max(pRatio, 1))));
  const swell = 1 + 0.42 * b * (1 - Math.exp(-len / (1.1 * jetR)));
  return jetR * swell + (0.035 + 0.05 * air) * len;
}

/** The temperature of the gas along the chamber and the bell, as a share of the chamber temperature, for each vertex of the gas body. */
function heatAttribute(g: THREE.BufferGeometry, contour: (y: number) => number): THREE.BufferGeometry {
  const pos = g.attributes.position;
  const heat = new Float32Array(pos.count);
  const At = Math.PI * R_THROAT * R_THROAT;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const A = Math.PI * contour(y) ** 2;
    const eps = Math.max(1, A / At);
    const M = y > Y.throat ? machSubsonicAt(eps) : machAt(eps);
    heat[i] = temperatureRatio(M);
  }
  g.setAttribute('heat', new THREE.BufferAttribute(heat, 1));
  return g;
}

export class Fire {
  readonly group = new THREE.Group();
  /** the plume and the gas generator's plume hang from the engine; the chamber gas is part of the engine itself */
  readonly plume: THREE.Mesh;
  readonly ggPlume: THREE.Mesh;
  readonly chamberGas: THREE.Mesh;
  readonly ggGas: THREE.Mesh;
  private plumeU: Record<string, THREE.IUniform>;
  private ggU: Record<string, THREE.IUniform>;
  private gasU: Record<string, THREE.IUniform>;
  private ggGasU: Record<string, THREE.IUniform>;
  private materials: THREE.Material[] = [];

  constructor(
    cutaway: Cutaway,
    contour: (y: number) => number,
    /** how far the jet may run before the flame deflector, from the bell exit, m */
    private reach: (exitY: number) => number,
    ggExit: THREE.Vector3,
  ) {
    this.plumeU = {
      uCam: { value: new THREE.Vector3() },
      uRadius: { value: 1 },
      uLength: { value: 4 },
      uTime: { value: 0 },
      uRe: { value: 0.5 },
      uRn: { value: 0.5 },
      uP: { value: 1 },
      uCell: { value: 1.2 },
      uTe: { value: 1800 },
      uPower: { value: 0 },
      uSoot: { value: 0.5 },
      uAir: { value: 1 },
      uGreen: { value: 0 },
      uMist: { value: 0 },
      uLean: { value: new THREE.Vector2() },
      uFlicker: { value: 1 },
    };
    const plumeMat = new THREE.ShaderMaterial({
      uniforms: this.plumeU,
      vertexShader: PLUME_VERT,
      fragmentShader: PLUME_FRAG,
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
      side: THREE.BackSide,
    });
    // like every fluid, the pointer passes through it to the parts behind
    plumeMat.userData.kind = 'fluid';
    this.plume = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 32, 1).translate(0, -0.5, 0), plumeMat);
    this.plume.renderOrder = 4;
    this.plume.frustumCulled = false;
    this.plume.visible = false;
    this.group.add(this.plume);
    this.materials.push(plumeMat);

    const gR = 1.4;
    this.ggU = {
      uCam: { value: new THREE.Vector3() },
      uRadius: { value: gR },
      uLength: { value: 3.6 },
      uTime: { value: 0 },
      uFlow: { value: 0 },
      uHot: { value: 0 },
      uAir: { value: 1 },
      uGreen: { value: 0 },
    };
    const ggMat = new THREE.ShaderMaterial({
      uniforms: this.ggU,
      vertexShader: PLUME_VERT,
      fragmentShader: GG_FRAG,
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
      side: THREE.BackSide,
    });
    ggMat.userData.kind = 'fluid';
    this.ggPlume = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 24, 1).translate(0, -0.5, 0), ggMat);
    this.ggPlume.position.copy(ggExit);
    this.ggPlume.scale.set(gR, 3.6, gR);
    this.ggPlume.renderOrder = 4;
    this.ggPlume.frustumCulled = false;
    this.ggPlume.visible = false;
    this.group.add(this.ggPlume);
    this.materials.push(ggMat);

    // the gas inside the chamber, seen only where a cut opens the chamber
    this.gasU = { uT: { value: 300 }, uLit: { value: 0 }, uMist: { value: 0 }, uGreen: { value: 0 }, uTime: { value: 0 } };
    const gasMat = new THREE.ShaderMaterial({
      uniforms: this.gasU,
      vertexShader: GAS_VERT,
      fragmentShader: GAS_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      clipping: true,
    });
    gasMat.userData.kind = 'fluid';
    cutaway.register(gasMat, 'fluid');
    this.chamberGas = new THREE.Mesh(heatAttribute(gasGeometry(), contour), gasMat);
    this.chamberGas.renderOrder = 3;
    this.chamberGas.visible = false;
    this.materials.push(gasMat);

    this.ggGasU = { uT: { value: 300 }, uLit: { value: 0 }, uMist: { value: 0 }, uGreen: { value: 0 }, uTime: { value: 0 } };
    const ggGasMat = new THREE.ShaderMaterial({
      uniforms: this.ggGasU,
      vertexShader: GAS_VERT,
      fragmentShader: GAS_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      clipping: true,
    });
    ggGasMat.userData.kind = 'fluid';
    cutaway.register(ggGasMat, 'fluid');
    const gg = gasGeneratorGeometry().gas;
    gg.setAttribute('heat', new THREE.BufferAttribute(new Float32Array(gg.attributes.position.count).fill(1), 1));
    this.ggGas = new THREE.Mesh(gg, ggGasMat);
    this.ggGas.renderOrder = 3;
    this.ggGas.visible = false;
    this.materials.push(ggGasMat);
  }

  update(f: FireFrame): void {
    const u = this.plumeU;
    const showPlume = f.power > 0.002 || f.green > 0.01 || f.mist > 0.01;
    this.plume.visible = showPlume;
    if (showPlume) {
      this.plume.position.set(0, f.exitY, 0);
      const len = Math.max(0.5, this.reach(f.exitY));
      // the proxy is drawn just wide enough for the jet, so the march spends its steps inside the gas
      const radius = jetEdge(f.jetR, f.pRatio, f.air, len) + f.lean.length() * len + 0.12;
      this.plume.scale.set(radius, len, radius);
      u.uRadius.value = radius;
      u.uLength.value = len;
      // the eye in the plume's own coordinates: the cylinder hangs from the exit
      (u.uCam.value as THREE.Vector3).set(f.eye.x, f.eye.y - f.exitY, f.eye.z);
      u.uTime.value = f.time;
      u.uRe.value = f.jetR;
      u.uRn.value = f.exitR;
      u.uP.value = f.pRatio;
      // shock cells: their spacing grows with the exit Mach number and with how hard the jet pushes against the air
      u.uCell.value = 2 * f.jetR * (0.55 + 0.45 * Math.sqrt(Math.max(0.2, f.exitMach * f.exitMach - 1))) * (0.7 + 0.3 * Math.min(2, f.pRatio));
      u.uTe.value = f.exitT;
      u.uPower.value = f.power;
      u.uSoot.value = f.soot;
      u.uAir.value = f.air;
      u.uGreen.value = f.green;
      u.uMist.value = f.mist;
      (u.uLean.value as THREE.Vector2).copy(f.lean);
      u.uFlicker.value = f.flicker;
    }

    const g = this.ggU;
    const showGG = f.ggFlow > 0.01 || f.ggGreen > 0.01;
    this.ggPlume.visible = showGG;
    if (showGG) {
      const p = this.ggPlume.position;
      (g.uCam.value as THREE.Vector3).set(f.eye.x - p.x, f.eye.y - p.y, f.eye.z - p.z);
      g.uTime.value = f.time;
      g.uFlow.value = f.ggFlow;
      g.uHot.value = f.ggHot;
      g.uAir.value = f.air;
      g.uGreen.value = f.ggGreen;
    }

    const c = this.gasU;
    this.chamberGas.visible = f.lit > 0.01 || f.chamberMist > 0.01 || f.chamberGreen > 0.01;
    c.uT.value = f.chamberT;
    c.uLit.value = f.lit;
    c.uMist.value = f.chamberMist;
    c.uGreen.value = f.chamberGreen;
    c.uTime.value = f.time;
    const gg = this.ggGasU;
    this.ggGas.visible = f.ggLit > 0.01 || f.ggGreen > 0.01;
    gg.uT.value = f.ggT;
    gg.uLit.value = f.ggLit;
    gg.uGreen.value = f.ggGreen;
    gg.uTime.value = f.time;
  }

  dispose(): void {
    for (const m of this.materials) m.dispose();
    this.plume.geometry.dispose();
    this.ggPlume.geometry.dispose();
    this.chamberGas.geometry.dispose();
    this.ggGas.geometry.dispose();
  }
}

/** A soft round texture for puffs of vapour, smoke and flame. */
function puffTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface Puff {
  sprite: THREE.Sprite;
  age: number;
  life: number;
  vel: THREE.Vector3;
  size: number;
}

/**
 * A source of short-lived puffs: the white cloud of oxygen boiling off at the
 * chill-down bleed, the fog of an oxygen lead pouring from the nozzle, flame
 * and smoke from a burning engine.
 */
export class Puffs {
  readonly group = new THREE.Group();
  private pool: Puff[] = [];
  private acc = 0;
  private next = 0;
  private static texture: THREE.Texture | null = null;
  private material: THREE.SpriteMaterial;

  constructor(
    count: number,
    color: number,
    private additive: boolean,
    private spawn: (out: { pos: THREE.Vector3; vel: THREE.Vector3; size: number; life: number }) => void,
  ) {
    Puffs.texture ??= puffTexture();
    this.material = new THREE.SpriteMaterial({
      map: Puffs.texture,
      color,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      toneMapped: !additive,
    });
    this.material.userData.kind = 'fluid';
    for (let i = 0; i < count; i++) {
      const sprite = new THREE.Sprite(this.material.clone());
      sprite.material.userData.kind = 'fluid';
      sprite.visible = false;
      sprite.renderOrder = 5;
      this.group.add(sprite);
      this.pool.push({ sprite, age: 0, life: 1, vel: new THREE.Vector3(), size: 0.1 });
    }
  }

  /** Advance by dt seconds, emitting at `rate` puffs a second with opacity `alpha`. */
  update(dt: number, rate: number, alpha: number): void {
    const tmp = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), size: 0.1, life: 1 };
    this.acc += rate * dt;
    while (this.acc >= 1) {
      this.acc -= 1;
      const p = this.pool[this.next];
      this.next = (this.next + 1) % this.pool.length;
      this.spawn(tmp);
      p.sprite.position.copy(tmp.pos);
      p.vel.copy(tmp.vel);
      p.size = tmp.size;
      p.life = tmp.life;
      p.age = 0;
      p.sprite.visible = true;
    }
    for (const p of this.pool) {
      if (!p.sprite.visible) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.sprite.visible = false;
        continue;
      }
      const k = p.age / p.life;
      p.sprite.position.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.exp(-dt * 0.8));
      p.sprite.scale.setScalar(p.size * (0.5 + 1.8 * k));
      (p.sprite.material as THREE.SpriteMaterial).opacity = alpha * Math.sin(Math.PI * Math.min(1, k * 1.4)) * (this.additive ? 1 : 0.8);
    }
  }

  dispose(): void {
    this.material.dispose();
    for (const p of this.pool) (p.sprite.material as THREE.Material).dispose();
  }
}
