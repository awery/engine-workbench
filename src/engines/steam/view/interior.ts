import * as THREE from 'three';
import type { Cutaway } from '../../../core/Cutaway';
import { BLAST, DRY_PIPE, TUBES } from '../model/boiler';
import { BOILER as B, FIREBOX as F, RAIL_Y, SCALE } from '../model/layout';

/**
 * What is inside the boiler, shown wherever a section lets it be seen: water
 * boiling round the firebox and the tubes, steam above it, the fire, the gas
 * cooling on its way through the tubes, and the jets of exhaust steam in the
 * smokebox.
 *
 * It is painted on the section planes themselves. One function in the shader
 * knows for any point of the locomotive what fills it, so the picture fits
 * whatever plane cuts the engine. The water has its own surface as well, for
 * looking down on.
 */

/** Section through the tubes: red where there is gas, green where there is metal or gas. */
function tubeMap(): THREE.CanvasTexture {
  const n = 1024;
  const cv = document.createElement('canvas');
  cv.width = cv.height = n;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, n, n);
  g.globalCompositeOperation = 'lighter';
  const px = (x: number) => (x / MAP + 0.5) * n;
  const py = (y: number) => n - ((y - F.chamber.y) / MAP + 0.5) * n;
  for (const t of [...TUBES.flues, ...TUBES.small]) {
    for (const [r, c] of [
      [t.r, '#00ff00'],
      [t.r - 0.004, '#ff0000'],
    ] as [number, string][]) {
      g.fillStyle = c;
      g.beginPath();
      g.arc(px(t.x), py(t.y), (r / MAP) * n, 0, Math.PI * 2);
      g.fill();
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 4;
  return tex;
}
/** width of the picture of the tubes, m */
const MAP = 1.6;

const num = (x: number) => (Number.isInteger(x) ? `${x}.0` : `${x}`);

const COMMON = /* glsl */ `
  uniform float uTime;
  uniform float uLevel;
  uniform float uBoil;
  uniform float uBed;
  uniform float uFlame;
  uniform float uGasT;
  uniform float uBoxT;
  uniform float uBurn;
  uniform float uSmoke;
  uniform float uJet;
  uniform float uBlower;
  uniform float uSuper;
  uniform float uPale;
  uniform float uOn;
  uniform vec4 uPlane0;
  uniform vec4 uPlane1;
  uniform float uWedge;
  uniform float uActive;
  uniform float uSkip;
  uniform float uSurface;
  uniform sampler2D uTubes;
  varying vec3 vP;
  varying vec3 vW;

  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) { return 0.5 * noise(p) + 0.3 * noise(p * 2.1 + 7.3) + 0.2 * noise(p * 4.3 + 2.1); }

  const float YB = ${num(B.y)};

  float barrel(float z) { return mix(${num(B.rFront)}, ${num(B.rBack)}, clamp((z - ${num(B.taper[0])}) / ${num(B.taper[1] - B.taper[0])}, 0.0, 1.0)); }
  /** half width of the wrapper and of the copper box at a height */
  float shellHalf(float y) {
    if (y > YB) return sqrt(max(0.0, ${num(B.rBack * B.rBack)} - (y - YB) * (y - YB)));
    return ${num(F.halfShell)} - ${num(F.halfShell - B.rBack)} * smoothstep(${num(F.ringY)}, YB, y);
  }
  float boxHalf(float y) {
    if (y > ${num(F.crown)}) return -1.0;
    if (y > 2.85) { float t = (y - 2.85) / ${num(F.crown - 2.85)}; return 0.4 + 0.42 * sqrt(max(0.0, 1.0 - t * t)); }
    return ${num(F.halfBox)} - ${num(F.halfBox - 0.82)} * smoothstep(${num(F.ringY)}, 2.85, y);
  }
  float chamberHalf(float y) {
    if (y > ${num(F.crown)}) return -1.0;
    float d = y - ${num(F.chamber.y)};
    float w = sqrt(max(0.0, ${num(F.chamber.r ** 2)} - d * d));
    if (y > 3.24) w = mix(w, 0.32, smoothstep(3.24, ${num(F.crown)}, y));
    return d < -${num(F.chamber.r)} ? -1.0 : w;
  }
  float grateY(float z) { return mix(${num(F.grateY[0])}, ${num(F.grateY[1])}, clamp((z - ${num(F.box[0])}) / ${num(F.box[1] - F.box[0])}, 0.0, 1.0)); }

  /** 1 water space, 2 fire, 3 gas in the tubes, 4 smokebox, 5 steam pipe, 0 metal or nothing */
  int regionAt(vec3 p) {
    float ax = abs(p.x);
    vec2 r = vec2(p.x, p.y - YB);
    if (p.z < ${num(B.tubePlateFront)}) {
      if (p.z > ${num(B.smokebox.front + 0.02)} && length(r) < ${num(B.smokebox.r - B.smokebox.plate)}) return 4;
      return 0;
    }
    // the copper box and the chamber, with the fire in them
    const float cu = ${num(F.copper)};
    float half_ = p.z > ${num(F.box[0])} && p.z < ${num(F.box[1])} ? boxHalf(p.y) : (p.z > ${num(B.tubePlateBack)} && p.z <= ${num(F.box[0])} ? chamberHalf(p.y) : -1.0);
    if (ax < half_ && p.y < ${num(F.crown)}) {
      bool inBox = ax < half_ - cu && p.y < ${num(F.crown - F.copper)} && p.z < ${num(F.box[1] - F.copper)};
      if (p.z < ${num(F.box[0] + F.copper)} && p.z > ${num(F.box[0])} && ax > chamberHalf(p.y) - cu) inBox = false;
      if (inBox && (p.z < ${num(F.box[0])} || p.y > grateY(p.z) + uBed)) return 2;
      return 0;
    }
    if (length(vec2(p.x, p.y - ${num(DRY_PIPE.y)})) < ${num(DRY_PIPE.r)} && p.z < ${num(B.dome.z)}) return length(vec2(p.x, p.y - ${num(DRY_PIPE.y)})) < ${num(DRY_PIPE.r - 0.009)} ? 5 : 0;
    if (p.z < ${num(B.tubePlateBack)} && p.z > ${num(B.tubePlateFront)}) {
      vec2 t = texture2D(uTubes, vec2(p.x, p.y - ${num(F.chamber.y)}) / ${num(MAP)} + 0.5).rg;
      if (t.r > 0.5) return 3;
      if (t.g > 0.5 || p.z > ${num(B.tubePlateBack - 0.026)} && ax < chamberHalf(p.y) || p.z < ${num(B.tubePlateFront + 0.026)}) return 0;
    }
    // steam in the dome
    if (length(vec2(p.x, p.z - ${num(B.dome.z)})) < ${num(B.dome.r - 0.09)} && p.y > YB && p.y < 3.915) return 1;
    if (p.z < ${num(F.shell[0])}) return length(r) < barrel(p.z) - ${num(B.plate)} ? 1 : 0;
    return p.z < ${num(F.shell[1] - B.plate)} && ax < shellHalf(p.y) - ${num(B.plate)} && p.y > ${num(F.ringY + 0.07)} && length(vec2(ax, max(0.0, p.y - YB))) < ${num(B.rBack - B.plate)} + step(p.y, YB) ? 1 : 0;
  }

  bool removed(vec3 w) {
    if (uActive < 0.5) return false;
    // a plate lies in one of the planes and is only cut by the other
    bool a = uSkip == 0.0 ? false : dot(uPlane0.xyz, w) + uPlane0.w < 0.0;
    bool b = uSkip == 1.0 ? false : dot(uPlane1.xyz, w) + uPlane1.w < 0.0;
    if (uWedge > 0.5) {
      // the faces of a wedge end where the wedge does
      if (uSkip == 0.0) return !b;
      if (uSkip == 1.0) return !a;
      return a && b;
    }
    return a || b;
  }
`;

const VERT = /* glsl */ `
  varying vec3 vP;
  varying vec3 vW;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    vP = vec3(w.x, w.y - ${num(RAIL_Y)}, w.z) / ${num(SCALE)};
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const FRAG = /* glsl */ `
  ${COMMON}

  /** coordinates on the section that run across and up it */
  vec2 flat_(vec3 p) { return uSurface > 0.5 ? p.zx : vec2(p.z + p.x * 1.7, p.y); }

  vec4 waterColor(vec3 p) {
    vec2 q = flat_(p);
    float wave = 0.012 * (noise(vec2(q.x * 4.0 - uTime * 1.3, uTime * 0.9)) - 0.5) + uBoil * 0.05 * (noise(vec2(q.x * 9.0, uTime * 3.1)) - 0.5);
    float top = uLevel + wave;
    float d = top - p.y;
    if (d < 0.0) {
      // steam: next to nothing, a little thicker just above the water
      float a = 0.05 + 0.13 * exp(d * 14.0) * (0.4 + uBoil);
      return vec4(mix(vec3(0.86, 0.92, 0.97), vec3(0.5, 0.6, 0.68), uPale), a);
    }
    vec3 deep = vec3(0.03, 0.17, 0.30);
    vec3 lit = vec3(0.07, 0.34, 0.52);
    vec3 c = mix(lit, deep, smoothstep(0.0, 1.5, d));
    // bubbles rise from everything that is hot, thickest near the fire and just under the surface
    float near = 0.35 + 0.65 * smoothstep(0.5, 4.2, p.z);
    float bub = 0.0;
    for (int k = 0; k < 2; k++) {
      float s = k == 0 ? 11.0 : 19.0;
      vec2 u = vec2(q.x * s, (p.y - uTime * (k == 0 ? 0.34 : 0.5)) * s);
      u.x += 0.35 * sin(p.y * 9.0 + floor(q.x * s) * 2.1);
      vec2 id = floor(u);
      vec2 f = fract(u) - 0.5;
      float h = hash(id + float(k) * 17.0);
      vec2 off = (vec2(hash(id + 3.1), hash(id + 5.7)) - 0.5) * 0.5;
      float rr = 0.1 + 0.26 * hash(id + 9.2);
      float on = step(1.0 - uBoil * near * (0.45 + 0.35 * exp(-d * 3.0)), h);
      float e = length(f - off);
      bub += on * (smoothstep(rr, rr * 0.8, e) * 0.35 + smoothstep(0.05, 0.0, abs(e - rr * 0.85)) * 0.4);
    }
    c = mix(c, vec3(0.75, 0.9, 1.0), clamp(bub, 0.0, 1.0) * 0.6);
    float line = smoothstep(0.022, 0.0, d);
    c = mix(c, vec3(0.8, 0.95, 1.0), line * 0.8);
    return vec4(c, mix(0.66, 0.9, line));
  }

  vec3 fireColor(float t) {
    // deep colours: the film curve of the renderer pales what is bright
    vec3 c = mix(vec3(0.04, 0.01, 0.004), vec3(0.62, 0.065, 0.006), smoothstep(450.0, 900.0, t));
    c = mix(c, vec3(1.25, 0.24, 0.014), smoothstep(850.0, 1350.0, t));
    return mix(c, vec3(1.7, 0.66, 0.08), smoothstep(1350.0, 2050.0, t));
  }

  vec4 flameColor(vec3 p) {
    vec2 q = vec2(p.z, p.y);
    // the way of the gas: up from the bed, back round the edge of the arch, then forward above it to the tubes
    float along = clamp((p.z - ${num(F.arch.z0)}) / ${num(F.arch.z1 - F.arch.z0)}, -0.6, 1.4);
    float archY = ${num(F.arch.y0)} + ${num(F.arch.y1 - F.arch.y0)} * along;
    float above = smoothstep(-0.05, 0.25, p.y - archY);
    float speed = 0.35 + 1.5 * uBurn;
    vec2 up = vec2(q.x * 3.2 - uTime * speed * 0.7 + 0.5 * p.x, q.y * 1.7 - uTime * speed * 2.6);
    vec2 fwd = vec2(q.x * 1.5 + uTime * speed * 3.0, q.y * 4.2 - p.x * 1.4);
    float n = mix(fbm(up), fbm(fwd), above);
    float bedTop = p.z > ${num(F.box[0])} ? p.y - grateY(p.z) - uBed : 1.0;
    float low = exp(-bedTop * 2.6);
    float t = uFlame * (0.62 + 0.62 * n) + 260.0 * low * uBurn;
    // the chamber: the flames thin out on their way to the tubes
    float thin = smoothstep(${num(B.tubePlateBack)}, ${num(F.box[0] + 0.5)}, p.z);
    vec3 c = fireColor(t);
    float body = smoothstep(0.32, 0.72, n + 0.35 * low);
    float a = uOn * (0.18 + 0.66 * body * mix(0.55, 1.0, thin)) * smoothstep(300.0, 900.0, uFlame);
    // gas that does not burn drifts through as dark streaks
    float dark = uSmoke * smoothstep(0.45, 0.7, fbm(mix(up, fwd, above) * 0.8 + 11.0));
    c = mix(c, vec3(0.02, 0.018, 0.016), dark * 0.85);
    a = max(a, dark * 0.75 * uOn);
    return vec4(c, a);
  }

  vec4 tubeColor(vec3 p) {
    float x = (${num(B.tubePlateBack)} - p.z) / ${num(B.tubePlateBack - B.tubePlateFront)};
    float t = uBoxT + (uGasT - uBoxT) * exp(-3.1 * x);
    float n = fbm(vec2(p.z * 2.2 + uTime * (1.0 + 5.0 * uBurn), p.y * 30.0));
    vec3 c = mix(mix(vec3(0.23, 0.15, 0.12), vec3(0.42, 0.13, 0.045), smoothstep(250.0, 480.0, t)), fireColor(t), smoothstep(430.0, 800.0, t));
    c = mix(c, vec3(0.03), uSmoke * 0.6);
    return vec4(c * (0.75 + 0.5 * n), uOn * (0.42 + 0.35 * smoothstep(300.0, 900.0, t)));
  }

  vec4 boxColor(vec3 p) {
    vec4 c = vec4(mix(vec3(0.30, 0.22, 0.17), vec3(0.03), uSmoke), 0.22 * uOn);
    // the jets, one over each nozzle: from the nozzle to the throat they widen as they carry gas along
    for (int k = 0; k < 2; k++) {
      float z = k == 0 ? ${num(B.chimney.z[0])} : ${num(B.chimney.z[1])};
      vec2 off = vec2(p.x, p.z - z);
      float y = p.y;
      if (y < ${num(BLAST.nozzle)} || y > ${num(B.chimney.top)}) continue;
      float s = (y - ${num(BLAST.nozzle)}) / ${num(BLAST.choke - BLAST.nozzle)};
      float w = s < 1.0 ? mix(${num(BLAST.rNozzle)}, ${num(BLAST.rChoke)}, s) : mix(${num(BLAST.rChoke)}, 0.215, (y - ${num(BLAST.choke)}) / ${num(B.chimney.top - BLAST.choke)});
      float d = length(off) / w;
      float n = fbm(vec2(length(off) * 18.0 + 4.0 * float(k), y * 6.0 - uTime * (3.0 + 16.0 * uJet)));
      float body = smoothstep(1.05, 0.45, d) * (0.55 + 0.6 * n);
      float a = body * clamp(uJet * 1.3, 0.0, 0.92) * mix(1.0, 0.7, clamp(s, 0.0, 1.0));
      // the blower: a thin ring round the nozzle that closes in above it
      float ring = smoothstep(0.03, 0.0, abs(length(off) - mix(0.135, 0.09, clamp(s * 1.5, 0.0, 1.0))) - 0.012) * uBlower * (1.0 - smoothstep(0.5, 1.0, s)) * (0.5 + 0.7 * n);
      a = max(a, ring * 0.7);
      c = mix(c, vec4(mix(vec3(0.93, 0.95, 0.97), vec3(0.62, 0.66, 0.72), uPale), 1.0), a);
    }
    return c;
  }

  void main() {
    if (removed(vW)) discard;
    int k = regionAt(vP);
    if (k == 0) discard;
    vec4 c;
    if (uSurface > 0.5) {
      if (k != 1) discard;
      vec2 q = vP.zx * 5.0;
      float n = fbm(q + vec2(uTime * 0.5, uTime * 0.3)) + uBoil * 0.7 * fbm(q * 2.4 - uTime * vec2(0.9, 1.4));
      c = vec4(mix(vec3(0.05, 0.27, 0.42), vec3(0.62, 0.85, 0.97), smoothstep(0.35, 1.05, n)), 0.82);
    } else if (k == 1) c = waterColor(vP);
    else if (k == 2) c = flameColor(vP);
    else if (k == 3) c = tubeColor(vP);
    else if (k == 4) c = boxColor(vP);
    else c = vec4(mix(vec3(0.86, 0.92, 0.97), vec3(0.5, 0.6, 0.68), uPale), 0.25 + 0.4 * uSuper);
    if (c.a < 0.01) discard;
    gl_FragColor = c;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export interface InteriorState {
  /** height of the water above the rail, m */
  waterY: number;
  /** how hard it boils, 0 to 1 */
  boil: number;
  /** thickness of the fire on the grate, m */
  bed: number;
  flameT: number;
  tubeT: number;
  smokeboxT: number;
  /** burning, share of the most the grate can do */
  burn: number;
  smoke: number;
  /** strength of the exhaust jet and of the blower, 0 to 1 */
  jet: number;
  blower: number;
  steam: number;
  /** 1 on a pale backdrop */
  pale: number;
  dt: number;
}

export class Interior {
  readonly group = new THREE.Group();
  visible = true;
  private plates: THREE.Mesh[] = [];
  private surface: THREE.Mesh;
  private materials: THREE.ShaderMaterial[] = [];
  private shared: Record<string, THREE.IUniform>;
  private map: THREE.Texture;

  constructor(private cutaway: Cutaway) {
    this.map = tubeMap();
    this.shared = {
      uTime: { value: 0 },
      uLevel: { value: 3.5 },
      uBoil: { value: 0 },
      uBed: { value: 0.3 },
      uFlame: { value: 20 },
      uGasT: { value: 20 },
      uBoxT: { value: 20 },
      uBurn: { value: 0 },
      uSmoke: { value: 0 },
      uJet: { value: 0 },
      uBlower: { value: 0 },
      uSuper: { value: 0 },
      uPale: { value: 0 },
      uOn: { value: 1 },
      uPlane0: { value: new THREE.Vector4() },
      uPlane1: { value: new THREE.Vector4() },
      uWedge: { value: 0 },
      uActive: { value: 0 },
      uTubes: { value: this.map },
    };
    const make = (skip: number, surface: number): THREE.Mesh => {
      const mat = new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms: { ...this.shared, uSkip: { value: skip }, uSurface: { value: surface } },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      this.materials.push(mat);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
      m.frustumCulled = false;
      m.renderOrder = surface ? 4 : 5;
      this.group.add(m);
      return m;
    };
    this.plates = [make(0, 0), make(1, 0)];
    this.surface = make(9, 1);
    this.surface.rotation.x = -Math.PI / 2;
    this.surface.scale.set(2.1 * SCALE, 9.2 * SCALE, 1);
  }

  update(s: InteriorState): void {
    const u = this.shared;
    u.uTime.value += s.dt;
    // the noise loses its grain far from zero
    if (u.uTime.value > 600) u.uTime.value -= 600;
    u.uLevel.value = s.waterY;
    u.uBoil.value = s.boil;
    u.uBed.value = s.bed;
    u.uFlame.value = s.flameT;
    u.uGasT.value = s.tubeT;
    u.uBoxT.value = s.smokeboxT;
    u.uBurn.value = s.burn;
    u.uSmoke.value = s.smoke;
    u.uJet.value = s.jet;
    u.uBlower.value = s.blower;
    u.uSuper.value = s.steam;
    u.uPale.value = s.pale;
    const cut = this.cutaway;
    const glass = !cut.active && cut.ghost < 0.6;
    u.uActive.value = cut.active ? 1 : 0;
    u.uWedge.value = cut.wedge ? 1 : 0;
    cut.planes.forEach((p, i) => (u[i ? 'uPlane1' : 'uPlane0'].value as THREE.Vector4).set(p.normal.x, p.normal.y, p.normal.z, p.constant));
    const used = cut.active ? (cut.preset?.planes.length ?? 0) : 0;
    this.plates.forEach((plate, i) => {
      plate.visible = this.visible && (i < used || (glass && i === 0));
      if (!plate.visible) return;
      if (glass) {
        this.lay(plate, new THREE.Vector3(1, 0, 0), 0);
        return;
      }
      const p = cut.planes[i];
      // a hair to the open side of the section, so that it lies over the metal behind it
      this.lay(plate, p.normal.clone().negate(), p.constant + 0.0004);
    });
    this.surface.visible = this.visible && (cut.active || glass);
    this.surface.position.set(0, RAIL_Y + s.waterY * SCALE, 1.42 * SCALE);
  }

  /** Lay a plate across the boiler in the plane at `offset` along `normal`, one of the main axes. */
  private lay(plate: THREE.Mesh, normal: THREE.Vector3, offset: number): void {
    const cy = RAIL_Y + 2.7 * SCALE;
    const x = Math.abs(normal.x) > 0.5;
    const z = Math.abs(normal.z) > 0.5;
    plate.visible = plate.visible && (x || z || Math.abs(normal.y) > 0.5);
    if (x) {
      plate.rotation.set(0, Math.PI / 2, 0);
      plate.scale.set(12.2 * SCALE, 2.8 * SCALE, 1);
      plate.position.set(offset * Math.sign(normal.x), cy, 0);
    } else if (z) {
      plate.rotation.set(0, 0, 0);
      plate.scale.set(2.4 * SCALE, 2.8 * SCALE, 1);
      plate.position.set(0, cy, offset * Math.sign(normal.z));
    } else {
      plate.rotation.set(-Math.PI / 2, 0, 0);
      plate.scale.set(2.4 * SCALE, 12.2 * SCALE, 1);
      plate.position.set(0, offset * Math.sign(normal.y), 0);
    }
  }

  dispose(): void {
    for (const m of this.materials) m.dispose();
    this.plates[0].geometry.dispose();
    this.plates[1].geometry.dispose();
    this.surface.geometry.dispose();
    this.map.dispose();
  }
}
