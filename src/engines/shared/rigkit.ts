import * as THREE from 'three';
import type { CutKind } from '../../core/Cutaway';
import type { MaterialKit, MatParams, PresetName } from '../../core/materials';
import { incandescence, thermalColor, thermalPosition } from '../../core/thermal';
import type { BenchContext, UnitSystem } from '../../core/types';
import { formatValue } from '../../core/units';

/** What the operator is told about a part when pointing at it. */
export interface PartText {
  name: string;
  system: string;
  description: string;
}

/** Ties a material to the temperature of the part it is on, for the thermal view and for the glow of hot metal. */
export interface ThermalBinding<S> {
  mat: THREE.MeshPhysicalMaterial;
  /** temperature of the part in deg C, read from the simulation */
  temp: (sim: S) => number;
  metalness: number;
  roughness: number;
  /** glows when hot in the normal view too */
  glows: boolean;
}

const tmp = new THREE.Color();

/**
 * The small tools every engine model is put together with: materials that
 * know the temperature of their part, meshes that cast shadows, parts that can
 * be pointed at, and name tags.
 */
export class RigKit<S> {
  readonly thermal: ThermalBinding<S>[] = [];
  private thermalOn = false;

  constructor(
    readonly ctx: BenchContext,
    readonly kit: MaterialKit,
    readonly sim: S,
    readonly root: THREE.Object3D,
    private text: Record<string, PartText>,
    private ambient: (sim: S) => number,
  ) {}

  /** A material from the library, bound to a temperature. */
  M = (preset: PresetName, kind: CutKind = 'casing', temp: (sim: S) => number = this.ambient, overrides: Partial<MatParams> = {}, glows = false): THREE.MeshPhysicalMaterial => {
    const mat = this.kit.make(preset, kind, overrides);
    this.thermal.push({ mat, temp, metalness: mat.metalness, roughness: mat.roughness, glows });
    return mat;
  };

  mesh = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = this.root, shadow = true): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = shadow;
    m.receiveShadow = shadow;
    parent.add(m);
    return m;
  };

  /** Declare that an object is the part described under `key`. */
  part = (object: THREE.Object3D, key: string, id: string = key, extra: { name?: string; live?: (u: UnitSystem) => string } = {}): THREE.Object3D => {
    const t = this.text[key];
    if (!t) throw new Error(`no part text for "${key}"`);
    this.ctx.parts.add(object, { id, name: extra.name ?? t.name, system: t.system, description: t.description, live: extra.live });
    return object;
  };

  tag = (pos: THREE.Vector3, key: string, id: string = key, text?: string): void => {
    this.ctx.parts.addLabel(this.root, pos, text ?? this.text[key].name, id);
  };

  liveTemp =
    (label: string, fn: (sim: S) => number) =>
    (u: UnitSystem): string =>
      `${label} ${formatValue(fn(this.sim), 'temperature', u)}`;

  setThermalView(on: boolean): void {
    if (this.thermalOn === on) return;
    this.thermalOn = on;
    if (on) return;
    for (const b of this.thermal) {
      const m = b.mat;
      m.color.copy(m.userData.baseColor as THREE.Color);
      m.emissive.copy(m.userData.baseEmissive as THREE.Color);
      m.emissiveIntensity = m.userData.baseEmissiveIntensity as number;
      m.metalness = b.metalness;
      m.roughness = b.roughness;
    }
  }

  /** Colour every part by its temperature, or just let the hot ones glow. Call once per frame. */
  updateThermal(range: [number, number]): void {
    const sim = this.sim;
    if (this.thermalOn) {
      const [lo, hi] = range;
      for (const b of this.thermal) {
        thermalColor(thermalPosition(b.temp(sim), lo, hi), tmp);
        b.mat.color.copy(tmp);
        b.mat.emissive.copy(tmp).multiplyScalar(0.5);
        b.mat.emissiveIntensity = 1;
        b.mat.metalness = 0;
        b.mat.roughness = 0.9;
      }
    } else {
      for (const b of this.thermal) {
        if (!b.glows) continue;
        incandescence(b.temp(sim), b.mat.emissive);
        b.mat.emissiveIntensity = 1.6;
      }
    }
  }
}

/** An arrow with a read-out riding on it, for showing a force at the point where it acts. */
export function makeForceArrow(): { group: THREE.Group; shaft: THREE.Mesh; head: THREE.Mesh; material: THREE.MeshBasicMaterial } {
  const material = new THREE.MeshBasicMaterial({ color: 0xefefef, transparent: true, opacity: 0.92, depthTest: false });
  const group = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 16).rotateX(Math.PI / 2).translate(0, 0, 0.5), material);
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.034, 0.09, 20).rotateX(Math.PI / 2).translate(0, 0, 0.045), material);
  shaft.renderOrder = head.renderOrder = 6;
  group.add(shaft, head);
  group.visible = false;
  return { group, shaft, head, material };
}

/** Flow colours common to every engine, so air is always blue and oil always gold. */
export const FLOW = {
  air: 0x4da3ff,
  fuel: 0x2fd6a0,
  exhaust: 0xff7a3d,
  oil: 0xe6a817,
  coolant: 0x38c6e8,
  spark: 0xb39cff,
  bleed: 0xa9d6ff,
};

export const css = (hex: number): string => `#${hex.toString(16).padStart(6, '0')}`;
