import * as THREE from 'three';
import { clamp01 } from '../../../core/mathx';

/**
 * Clouds of steam and smoke in the open air: from the chimney, the safety
 * valves, the cylinder cocks, the whistle. Each is a soft ball that is thrown
 * out, slowed by the air, grows as it mixes with it and fades away.
 */

const MAX = 620;

export interface Puff {
  /** where it starts, and how fast it is thrown, in the world of the bench */
  at: THREE.Vector3;
  v: THREE.Vector3;
  /** diameter at the start and at the end of its life */
  size: number;
  grow: number;
  life: number;
  /** 0 white steam, 1 black smoke; 2 flame */
  tone: number;
  alpha: number;
  /** how far the start is scattered */
  spread?: number;
  /** how strongly the air holds it back, 1/s */
  drag?: number;
  /** how strongly it rises when it has slowed down */
  rise?: number;
}

const VERT = /* glsl */ `
  attribute vec4 aLook; // size, tone, alpha, seed
  uniform float uScale;
  varying vec4 vLook;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(aLook.x * uScale / max(0.05, -mv.z), 0.0, 480.0);
    gl_Position = projectionMatrix * mv;
    vLook = aLook;
  }
`;
const FRAG = /* glsl */ `
  uniform float uPale;
  varying vec4 vLook;
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r = length(d) * 2.0;
    float n = noise(gl_PointCoord * 3.2 + vLook.w * 61.0) * 0.65 + noise(gl_PointCoord * 7.1 + vLook.w * 23.0) * 0.35;
    float a = smoothstep(1.0, 0.1, r + 0.55 * (n - 0.5));
    if (a < 0.004) discard;
    // lit from above, in its own shadow below
    float lit = 0.72 + 0.34 * clamp(-d.y * 1.6 + 0.35 * (n - 0.5), -0.6, 0.6);
    vec3 white = mix(vec3(0.93, 0.95, 0.97), vec3(0.78, 0.81, 0.85), uPale) * lit;
    vec3 black = vec3(0.055, 0.05, 0.047) * (0.6 + lit);
    vec3 fire = mix(vec3(1.35, 0.30, 0.02), vec3(1.7, 0.8, 0.14), smoothstep(0.6, 0.1, r));
    vec3 c = vLook.y > 1.5 ? fire : mix(white, black, clamp(vLook.y, 0.0, 1.0));
    gl_FragColor = vec4(c, a * vLook.z);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class Clouds {
  readonly object: THREE.Points;
  private pos = new Float32Array(MAX * 3);
  private look = new Float32Array(MAX * 4);
  private v = new Float32Array(MAX * 3);
  private age = new Float32Array(MAX).fill(1);
  private life = new Float32Array(MAX).fill(1);
  private spec = new Float32Array(MAX * 5); // start size, end size, alpha, drag, rise
  private next = 0;
  private uScale = { value: 800 };
  private uPale = { value: 0 };
  /** in a cut-away part of the scene nothing is shown */
  removed: ((p: THREE.Vector3) => boolean) | null = null;
  private seed = 1;

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aLook', new THREE.BufferAttribute(this.look, 4).setUsage(THREE.DynamicDrawUsage));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 50);
    const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: { uScale: this.uScale, uPale: this.uPale }, transparent: true, depthWrite: false });
    this.object = new THREE.Points(g, mat);
    this.object.frustumCulled = false;
    this.object.renderOrder = 22;
    const size = new THREE.Vector2();
    this.object.onBeforeRender = (renderer, _scene, camera) => {
      const cam = camera as THREE.PerspectiveCamera;
      renderer.getDrawingBufferSize(size);
      if (cam.isPerspectiveCamera) this.uScale.value = (size.y * 0.5) / Math.tan((cam.fov * Math.PI) / 360);
    };
  }

  private rnd(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  add(p: Puff): void {
    const i = this.next;
    this.next = (i + 1) % MAX;
    const s = p.spread ?? 0;
    const r = () => (this.rnd() * 2 - 1) * s;
    this.pos[i * 3] = p.at.x + r();
    this.pos[i * 3 + 1] = p.at.y + r();
    this.pos[i * 3 + 2] = p.at.z + r();
    const wild = 0.16 * p.v.length();
    const w = () => (this.rnd() * 2 - 1) * wild;
    this.v[i * 3] = p.v.x + w();
    this.v[i * 3 + 1] = p.v.y + w();
    this.v[i * 3 + 2] = p.v.z + w();
    this.age[i] = 0;
    this.life[i] = p.life * (0.75 + 0.5 * this.rnd());
    this.spec.set([p.size, p.grow, p.alpha, p.drag ?? 2.2, p.rise ?? 0.05], i * 5);
    this.look[i * 4 + 1] = p.tone;
    this.look[i * 4 + 3] = this.rnd();
  }

  update(dt: number, pale: number): void {
    this.uPale.value = pale;
    const at = new THREE.Vector3();
    for (let i = 0; i < MAX; i++) {
      const L = this.life[i];
      if (this.age[i] >= L) {
        this.look[i * 4] = 0;
        continue;
      }
      this.age[i] += dt;
      const u = clamp01(this.age[i] / L);
      const [s0, s1, alpha, drag, rise] = this.spec.subarray(i * 5, i * 5 + 5);
      const k = Math.exp(-drag * dt);
      for (let a = 0; a < 3; a++) {
        this.v[i * 3 + a] *= k;
        this.pos[i * 3 + a] += this.v[i * 3 + a] * dt;
      }
      this.pos[i * 3 + 1] += rise * dt;
      this.look[i * 4] = s0 + (s1 - s0) * Math.pow(u, 0.6);
      this.look[i * 4 + 2] = alpha * Math.min(1, u * 14) * (1 - u) ** 1.35;
      if (this.removed?.(at.fromArray(this.pos, i * 3))) this.look[i * 4] = 0;
    }
    const g = this.object.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.aLook.needsUpdate = true;
  }

  clear(): void {
    this.age.fill(1);
    this.life.fill(1);
  }

  dispose(): void {
    this.object.geometry.dispose();
    (this.object.material as THREE.Material).dispose();
  }
}
