import * as THREE from 'three';
import { box, cylinder, extrude, gear, merge, placed, rodBetween, roundedRect, subtract, sweepPipe, sweepRod, union, v3 } from '../../../core/geom';
import { DEG } from '../../../core/mathx';
import { beltRound } from '../../shared/loop';
import { block, latheY } from '../../shared/solids';
import * as cell from '../../shared/testCell';
import * as tm from '../../shared/turboModel';
import { CLEAR, END, EXHAUST_OUT, INTAKES, INTAKE_OUT, type PlugKind, ROTOR_Z, bar, exhaustPoint, intakePoint, oilNozzle, plugCap } from './housings';
import { FLYWHEEL, PULLEY } from './moving';

/**
 * What is bolted to the housings, in engine coordinates: the intake manifold
 * and the turbocharger on the -x side, where both ports are, the ignition coils
 * and the starter on the +x side with the plugs, and in front the belt with
 * water pump and alternator, the radiator, the oil cooler and the intercooler.
 */

// ───────────────────────────── intake ─────────────────────────────

export const PLENUM = { x0: -0.165, x1: -0.075, y0: 0.222, y1: 0.294, z0: -0.15, z1: 0.15, wall: 0.0035 };
const PX = (PLENUM.x0 + PLENUM.x1) / 2;
const PY = (PLENUM.y0 + PLENUM.y1) / 2;
export const THROTTLE = { x: PX, y: PY, z0: PLENUM.z1, z1: PLENUM.z1 + 0.05, bore: 0.03, outer: 0.0365 };

/** Radius of a runner, inside and outside: the two that feed the ports of the middle housing are narrow, for speed at low revs, the outer two wide. */
export const runnerR = (k: number): { inner: number; outer: number } => (INTAKES[k].primary ? { inner: 0.0095, outer: 0.0121 } : { inner: 0.0165, outer: 0.0195 });

/** Centre line of a runner, from inside the plenum down to its flange on the side housing. */
export function runnerPath(k: number): THREE.Vector3[] {
  const { z, primary } = INTAKES[k];
  const f = intakePoint(INTAKE_OUT.flange, z);
  const zp = primary ? Math.sign(z) * 0.03 : z * 0.86;
  const n = INTAKE_OUT.n;
  return [v3(PX - 0.004, PLENUM.y0 + 0.006, zp), v3(PX - 0.022, PLENUM.y0 - 0.02, zp), v3(-0.196, 0.165, 0.7 * z + 0.3 * zp), v3(f.x + n[0] * 0.03, f.y + n[1] * 0.03 + 0.012, z), f];
}

function plenumBox(inset: number): THREE.BufferGeometry {
  const p = PLENUM;
  return extrude(roundedRect(p.x1 - p.x0 - 2 * inset, p.y1 - p.y0 - 2 * inset, 0.02 - inset), p.z1 - p.z0 - 2 * inset, 0, 10).translate(PX, PY, p.z0 + inset);
}

export function intakeManifoldGeometry(): THREE.BufferGeometry {
  const runners = INTAKES.map((_, k) => sweepRod(runnerPath(k), runnerR(k).outer, 36, 18));
  const bores = INTAKES.map((_, k) => {
    const p = runnerPath(k);
    const n = INTAKE_OUT.n;
    return sweepRod([p[0].clone().add(v3(0.004, 0.012, 0)), ...p.slice(1), p[p.length - 1].clone().add(v3(-n[0] * 0.004, -n[1] * 0.004, 0))], runnerR(k).inner, 36, 16);
  });
  const { at, n, flange } = INTAKE_OUT;
  const plate = (w: number, z: number) => bar(roundedRect(w, 0.058, 0.006), at, n, flange + 0.0005, flange + 0.0085, z);
  const flanges = [plate(0.042, INTAKES[0].z), plate(0.048, 0), plate(0.042, INTAKES[3].z)];
  const outer = union(plenumBox(0), merge([runners[0], runners[1], runners[3]]), runners[2], merge(flanges));
  const mouth = placed(cylinder(THROTTLE.bore, 0.03, 'z', 32), [THROTTLE.x, THROTTLE.y, PLENUM.z1]);
  return subtract(outer, plenumBox(PLENUM.wall), merge([bores[0], bores[1], bores[3]]), bores[2], mouth);
}

export function throttleBodyGeometry(): THREE.BufferGeometry {
  const t = THROTTLE;
  return merge([
    sweepPipe([v3(t.x, t.y, t.z0), v3(t.x, t.y, t.z1)], t.outer, t.bore, 1, 40),
    sweepPipe([v3(t.x, t.y, t.z0), v3(t.x, t.y, t.z0 + 0.007)], t.outer + 0.008, t.outer - 0.001, 1, 40),
    // the quadrant the accelerator cable pulls on
    placed(cylinder(0.02, 0.004, 'x', 24), [t.x - t.outer - 0.01, t.y, (t.z0 + t.z1) / 2]),
    placed(box(0.03, 0.03, 0.03), [t.x + t.outer + 0.013, t.y, (t.z0 + t.z1) / 2]),
  ]);
}

/** Throttle plate with its spindle along X, centred on the origin, shut when it stands upright. */
export const throttlePlateGeometry = (): THREE.BufferGeometry => merge([cylinder(THROTTLE.bore - 0.0006, 0.002, 'z', 40), cylinder(0.0035, 2 * THROTTLE.outer + 0.016, 'x', 10)]);

// ───────────────────────────── fuel ─────────────────────────────

export const RAIL = { x: -0.232, y: 0.148, z0: -0.16, z1: 0.16, r: 0.009 };
/** Where each injector's nozzle looks into its runner. */
export const injectorTip = (k: number): THREE.Vector3 => {
  const p = runnerPath(k);
  return p[3].clone().lerp(p[2], 0.35);
};
/** Where it is plugged into the rail. */
const injectorHead = (k: number): THREE.Vector3 => v3(RAIL.x + 0.006, RAIL.y - 0.004, INTAKES[k].primary ? Math.sign(INTAKES[k].z) * 0.026 : INTAKES[k].z);

export function railGeometry(): { rail: THREE.BufferGeometry; injectors: THREE.BufferGeometry } {
  const r = RAIL;
  const rail = merge([rodBetween(v3(r.x, r.y, r.z0), v3(r.x, r.y, r.z1), r.r, 14), placed(cylinder(0.016, 0.026, 'z', 18), [r.x, r.y, r.z1 + 0.013])]);
  const injectors = merge(
    INTAKES.flatMap((_, k) => {
      const tip = injectorTip(k);
      const head = injectorHead(k);
      const mid = tip.clone().lerp(head, 0.45);
      return [rodBetween(tip, mid, 0.0052, 12), rodBetween(mid, head, 0.0085, 14)];
    }),
  );
  return { rail, injectors };
}

// ───────────────────────────── turbocharger and exhaust ─────────────────────────────

/**
 * The turbocharger lies beside the engine, below the intake manifold, turned a
 * quarter turn on its side: so the turbine's inlet faces the exhaust ports and
 * the compressor blows outward.
 */
export const TURBO = { x: -0.268, y: -0.05, zT: -0.026, zC: 0.06 };
/** A point given about the turbocharger's own axis, in engine coordinates. */
export const onTurbo = (p: THREE.Vector3): THREE.Vector3 => v3(TURBO.x + p.y, TURBO.y - p.x, p.z);
export const TURBINE_INLET = onTurbo(tm.turbineMouth(TURBO));

const collector = (d: number): THREE.Vector3 => TURBINE_INLET.clone().add(v3(d, 0, 0));

/** Centre line of the exhaust from one rotor, from its flange to the turbine. */
export function exhaustPath(rotor: number): THREE.Vector3[] {
  const z = ROTOR_Z[rotor];
  const f = exhaustPoint(EXHAUST_OUT.flange, rotor);
  const e = exhaustPoint(EXHAUST_OUT.flange + 0.016, rotor);
  return [f, v3(e.x, e.y, z * 0.93 + 0.07 * TURBO.zT), v3((e.x + TURBINE_INLET.x) / 2 - 0.002, -0.066, z * 0.36 + 0.64 * TURBO.zT), collector(0.002)];
}

/** The cast manifold: a short, wide passage from each port, joined at the turbine. */
export function exhaustManifoldGeometry(): THREE.BufferGeometry {
  const { at, n, flange } = EXHAUST_OUT;
  const outer = ROTOR_Z.map((_, r) => sweepRod(exhaustPath(r), (t) => 0.0245 - 0.002 * t, 28, 18));
  const inner = ROTOR_Z.map((_, r) => {
    const p = exhaustPath(r);
    const back = p[0].clone().add(v3(-n[0] * 0.006, -n[1] * 0.006, 0));
    return sweepRod([back, ...p.slice(1, 3), collector(-0.006)], (t) => 0.02 - 0.0025 * t, 28, 16);
  });
  const flanges = ROTOR_Z.map((z) => bar(roundedRect(0.077, 0.05, 0.007), at, n, flange + 0.0005, flange + 0.0095, z));
  const mouth = placed(box(0.012, 0.06, 0.05), [TURBINE_INLET.x + 0.0125, TURBINE_INLET.y, TURBO.zT]);
  // the ports are wide and low: the passages take that shape at the flange
  const ports = ROTOR_Z.map((z) => bar(roundedRect(0.06, EXHAUST_OUT.height, 0.005), at, n, flange - 0.002, flange + 0.0125, z));
  return subtract(union(outer[0], outer[1], merge(flanges), mouth), inner[0], inner[1], merge(ports));
}

/** From the turbine's outlet back and down under the bed. */
export const CAT = { x: -0.25, y: -0.17, z0: -0.34, z1: -0.54, r: 0.052 };
export const SILENCER = { x: -0.34, y: -0.2, z0: -0.95, z1: -1.3, r: 0.068 };
export function downPipePath(): THREE.Vector3[] {
  const t = TURBO;
  return [v3(t.x, t.y, t.zT - 0.048), v3(t.x, t.y - 0.004, t.zT - 0.09), v3(t.x + 0.004, t.y - 0.05, -0.2), v3(CAT.x - 0.003, CAT.y + 0.02, -0.28), v3(CAT.x, CAT.y, CAT.z0 + 0.004)];
}
export const EXHAUST: cell.ExhaustSystem = { outlet: v3(TURBO.x, TURBO.y, TURBO.zT - 0.05), down: downPipePath(), cat: CAT, silencer: SILENCER };

/** The probe that measures how much oxygen the exhaust has left, in the down pipe. */
export function lambdaSensorGeometry(): THREE.BufferGeometry {
  const p = downPipePath()[2];
  return merge([rodBetween(p.clone().add(v3(-0.02, 0.02, 0)), p.clone().add(v3(-0.045, 0.045, 0)), 0.009, 6), rodBetween(p.clone().add(v3(-0.045, 0.045, 0)), p.clone().add(v3(-0.065, 0.065, 0)), 0.006, 10)]);
}

// ───────────────────────────── charge air ─────────────────────────────

export const AIRBOX = { x0: -0.45, x1: -0.28, y0: 0.15, y1: 0.26, z0: 0.12, z1: 0.35, outZ: 0.2 };
export const INTERCOOLER = { z: 0.7, t: 0.05, x: 0.26, y0: -0.13, y1: -0.02, tank: 0.04 };

export function inletHosePath(): THREE.Vector3[] {
  const b = AIRBOX;
  const x = (b.x0 + b.x1) / 2;
  // its end stands a hair proud of the air box's floor: level with it, the two would flicker
  return [v3(x, b.y0 + 0.0045, b.outZ), v3(x, 0.1, b.outZ), v3(x + 0.012, 0.035, 0.205), v3(-0.315, -0.03, 0.2), v3(TURBO.x, TURBO.y, 0.15), v3(TURBO.x, TURBO.y, TURBO.zC + 0.04)];
}
export function inletHoseGeometry(): { hose: THREE.BufferGeometry; meter: THREE.BufferGeometry } {
  const p = inletHosePath();
  const x = p[0].x;
  return {
    hose: sweepPipe(p, 0.034, 0.03, 60, 24),
    meter: merge([sweepPipe([v3(x, 0.108, p[0].z), v3(x, 0.136, p[0].z)], 0.039, 0.0335, 1, 24), placed(box(0.03, 0.026, 0.034), [x - 0.05, 0.122, p[0].z])]),
  };
}

const coolerY = (INTERCOOLER.y0 + INTERCOOLER.y1) / 2;
/** Hot air from the compressor forward to the intercooler. */
export function hotPipePath(): THREE.Vector3[] {
  const c = INTERCOOLER;
  const out = onTurbo(tm.compressorVolutePath(TURBO).slice(-1)[0]);
  return [out.clone().add(v3(0.004, 0, 0)), out.clone().add(v3(-0.036, -0.004, 0.004)), v3(-0.375, -0.115, 0.13), v3(-0.38, -0.12, 0.28), v3(-0.35, coolerY, 0.5), v3(-c.x - c.tank - 0.03, coolerY, c.z - 0.05), v3(-c.x - c.tank + 0.002, coolerY, c.z)];
}
/** Cooled air from the intercooler round the other side and over the engine to the throttle. */
export function coldPipePath(): THREE.Vector3[] {
  const t = THROTTLE;
  const c = INTERCOOLER;
  return [v3(c.x + c.tank - 0.002, coolerY, c.z), v3(c.x + c.tank + 0.03, coolerY, c.z - 0.01), v3(0.37, -0.05, 0.57), v3(0.375, 0.09, 0.43), v3(0.29, 0.25, 0.35), v3(0.09, 0.305, 0.32), v3(-0.07, 0.28, 0.29), v3(t.x, t.y, t.z1 + 0.05), v3(t.x, t.y, t.z1 - 0.004)];
}
export const chargePipeGeometry = (path: THREE.Vector3[]): THREE.BufferGeometry => sweepPipe(path, 0.03, 0.026, 84, 22);

// ───────────────────────────── cooling ─────────────────────────────

export const RADIATOR = { z: 0.56, t: 0.036, x: 0.29, y0: -0.02, y1: 0.33, tank: 0.032 };
export const RAD_INLET = v3(-RADIATOR.x - 0.016, 0.25, RADIATOR.z - 0.04);
export const RAD_OUTLET = v3(RADIATOR.x + 0.016, 0.03, RADIATOR.z - 0.04);
export const FAN = { y: 0.155, z: RADIATOR.z - 0.07, r: 0.165, blades: 7 };
export const BOTTLE = { x: 0.42, y0: 0.2, h: 0.13, z: 0.54, r: 0.046 };

/** Water pump on top of the front housing, with the thermostat beside it under the outlet to the radiator. */
export const WATER_PUMP = { x: 0.052, y: 0.132, r: 0.034, z0: END, z1: PULLEY.z - 0.015, pulleyR: 0.036 };
export const THERMOSTAT = { x: -0.03, y: 0.142, z: END + 0.018, r: 0.022 };
export const PUMP_INLET = v3(WATER_PUMP.x + 0.055, WATER_PUMP.y + 0.036, END + 0.022);
export const THERMOSTAT_OUTLET = v3(-0.05, 0.176, END + 0.07);

export function waterPumpGeometry(): { body: THREE.BufferGeometry; housing: THREE.BufferGeometry } {
  const w = WATER_PUMP;
  const zc = (w.z0 + w.z1) / 2;
  const t = THERMOSTAT;
  return {
    body: merge([placed(cylinder(w.r, w.z1 - w.z0, 'z', 36), [w.x, w.y, zc]), placed(cylinder(0.018, 0.012, 'z', 20), [w.x, w.y, w.z1 + 0.004]), sweepPipe([v3(w.x + 0.02, w.y + 0.012, zc), PUMP_INLET], 0.019, 0.015, 1, 18)]),
    housing: merge([
      placed(cylinder(t.r, t.z - END + 0.014, 'z', 26), [t.x, t.y, (END + t.z + 0.014) / 2]),
      // the passage between the two, by which cold water goes round again without seeing the radiator
      placed(box(0.05, 0.022, 0.022), [(t.x + w.x) / 2, t.y - 0.006, END + 0.0115]),
      sweepPipe([v3(t.x, t.y, t.z + 0.01), v3(t.x - 0.004, t.y + 0.014, t.z + 0.03), THERMOSTAT_OUTLET], 0.0185, 0.015, 16, 18),
    ]),
  };
}

export const upperHosePath = (): THREE.Vector3[] => [THERMOSTAT_OUTLET, v3(-0.075, 0.19, 0.27), v3(-0.18, 0.2, 0.37), v3(-0.28, 0.235, 0.46), RAD_INLET];
export const lowerHosePath = (): THREE.Vector3[] => [RAD_OUTLET, v3(0.3, 0.055, 0.45), v3(0.29, 0.13, 0.34), v3(0.21, 0.19, 0.24), PUMP_INLET];

/** The oil cooler, below and behind the intercooler: a third of the engine's cooling is done by its oil. */
export const OIL_COOLER = { z: 0.6, t: 0.04, x: 0.19, y0: -0.26, y1: -0.17, tank: 0.024 };
const oilFace = (s: number): THREE.Vector3 => v3(s * (OIL_COOLER.x + OIL_COOLER.tank / 2), -0.2, OIL_COOLER.z - OIL_COOLER.t / 2);
/** Hoses from the front housing to the cooler, and from there back to the filter. */
export function oilHosePaths(): { out: THREE.Vector3[]; back: THREE.Vector3[] } {
  return {
    out: [v3(-0.088, -0.125, END - 0.012), v3(-0.112, -0.13, END + 0.005), v3(-0.15, -0.19, 0.3), v3(-0.19, -0.2, 0.46), oilFace(-1)],
    back: [oilFace(1), v3(0.2, -0.21, 0.46), v3(0.18, -0.2, 0.3), v3(0.14, -0.14, 0.17), v3(0.139, -0.105, 0.0), v3(0.137, -0.03, -0.11), v3(0.1, 0.11, -0.142), v3(OIL_FILTER.x + 0.02, OIL_FILTER.y - 0.012, OIL_FILTER.z)],
  };
}

/** The oil filter stands on top of the rear housing. */
export const OIL_FILTER = { x: 0.05, y: 0.152, z: -END + 0.024, r: 0.035, length: 0.082 };
export function oilFilterGeometry(): { can: THREE.BufferGeometry; base: THREE.BufferGeometry } {
  const f = OIL_FILTER;
  const can = latheY(
    [
      [0, 0],
      [0, f.r - 0.005],
      [0.005, f.r],
      [f.length - 0.004, f.r],
      [f.length, f.r - 0.003],
      [f.length, 0],
    ],
    32,
  ).translate(f.x, f.y + 0.004, f.z);
  const base = merge([placed(cylinder(f.r - 0.002, 0.024, 'y', 28), [f.x, f.y - 0.008, f.z]), block(f.x - 0.02, f.x + 0.02, f.y - 0.05, f.y - 0.012, f.z - 0.018, f.z + 0.018)]);
  return { can, base };
}

/** Oil to the turbocharger's bearings, from the front housing, and back down into the pan. */
export const turboFeedPath = (): THREE.Vector3[] => [v3(-0.098, 0.03, 0.128), v3(-0.15, 0.022, 0.125), v3(-0.2, 0.03, 0.07), v3(-0.248, 0.006, 0.02), v3(TURBO.x, TURBO.y + 0.022, 0.016)];
export const turboDrainPath = (): THREE.Vector3[] => [v3(TURBO.x, TURBO.y - 0.02, 0.016), v3(TURBO.x + 0.004, -0.12, 0.018), v3(-0.2, -0.19, 0.03), v3(-0.094, -0.2, 0.03)];

/** The metering pump on the side of the front cover, and the thin line to each rotor housing. */
export const METERING = { x: 0.104, y: -0.034, z: END + 0.02 };
export function meteringPumpGeometry(): THREE.BufferGeometry {
  const m = METERING;
  return merge([
    placed(cylinder(0.0155, 0.036, 'x', 20), [m.x, m.y, m.z]),
    placed(box(0.02, 0.034, 0.024), [m.x + 0.022, m.y + 0.004, m.z]),
    // the lever the throttle's linkage turns, and the stubs of the two lines
    placed(box(0.003, 0.03, 0.006), [m.x + 0.034, m.y + 0.016, m.z]),
    ...[-1, 1].map((s) => placed(cylinder(0.004, 0.016, 'y', 8), [m.x + 0.02, m.y + 0.026, m.z + s * 0.007])),
  ]);
}
export function meteringLinePath(rotor: number): THREE.Vector3[] {
  const m = METERING;
  const s = rotor === 0 ? -1 : 1;
  const top = oilNozzle(rotor, 0.048);
  const end = oilNozzle(rotor, 0.026);
  return [v3(m.x + 0.02, m.y + 0.032, m.z + s * 0.007), v3(0.136, 0.05, END - 0.01 + s * 0.004), v3(0.121, 0.115, ROTOR_Z[0] + 0.01 + s * 0.004), v3(0.07, 0.166, ROTOR_Z[0] - 0.012 + s * 0.006), v3(0.01, 0.176, top.z * 0.7 + 0.3 * ROTOR_Z[0]), top, end];
}
export const meteringNozzleGeometry = (rotor: number): THREE.BufferGeometry => rodBetween(oilNozzle(rotor, 0.024), oilNozzle(rotor, 0.04), 0.006, 6);

// ───────────────────────────── belt drive ─────────────────────────────

export const ALTERNATOR = { x: 0.19, y: 0.06, z0: 0.12, z1: 0.19, r: 0.052, pulleyR: 0.029 };
export function alternatorGeometry(): { body: THREE.BufferGeometry; bracket: THREE.BufferGeometry } {
  const a = ALTERNATOR;
  const zc = (a.z0 + a.z1) / 2;
  const parts: THREE.BufferGeometry[] = [placed(cylinder(a.r, a.z1 - a.z0, 'z', 36), [a.x, a.y, zc])];
  for (let k = 0; k < 12; k++) {
    const t = (k / 12) * 2 * Math.PI;
    parts.push(placed(box(0.007, 0.011, a.z1 - a.z0 - 0.012), [a.x + (a.r + 0.001) * Math.cos(t), a.y + (a.r + 0.001) * Math.sin(t), zc], [0, 0, t]));
  }
  parts.push(placed(cylinder(0.015, PULLEY.z - a.z1 - 0.008, 'z', 16), [a.x, a.y, (a.z1 + PULLEY.z - 0.008) / 2]));
  const bracket = merge([rodBetween(v3(0.108, 0.0, 0.13), v3(a.x - 0.02, a.y - 0.052, 0.13), 0.009, 10), rodBetween(v3(0.105, 0.082, 0.13), v3(a.x - 0.03, a.y + 0.045, 0.13), 0.007, 10)]);
  return { body: merge(parts), bracket };
}
export const beltGeometry = (): THREE.BufferGeometry =>
  beltRound(
    [
      { x: 0, y: 0, r: PULLEY.r },
      { x: WATER_PUMP.x, y: WATER_PUMP.y, r: WATER_PUMP.pulleyR },
      { x: ALTERNATOR.x, y: ALTERNATOR.y, r: ALTERNATOR.pulleyR },
    ],
    PULLEY.z,
    PULLEY.w - 0.006,
  );

// ───────────────────────────── starter ─────────────────────────────

export const PINION_TEETH = 11;
const PINION_R = (FLYWHEEL.r / FLYWHEEL.teeth) * PINION_TEETH;
const PINION_DIR = 36 * DEG;
export const REAR_PLATE = { z0: -END - 0.0165, z1: -END - 0.0105, r: 0.184 };
export const STARTER = {
  x: (FLYWHEEL.r + PINION_R) * Math.cos(PINION_DIR),
  y: (FLYWHEEL.r + PINION_R) * Math.sin(PINION_DIR),
  dir: PINION_DIR,
  /** the pinion slides back into the flywheel's ring gear when the solenoid pulls */
  pinionRest: FLYWHEEL.z + 0.0165,
  pinionEngaged: FLYWHEEL.z + 0.003,
  motorR: 0.031,
  z0: REAR_PLATE.z1,
  z1: -0.045,
};
export function starterGeometry(): THREE.BufferGeometry {
  const s = STARTER;
  return merge([placed(cylinder(s.motorR, s.z1 - s.z0, 'z', 28), [s.x + 0.005, s.y + 0.003, (s.z0 + s.z1) / 2]), placed(cylinder(0.018, 0.07, 'z', 20), [s.x + 0.002, s.y + 0.049, s.z0 + 0.042]), placed(box(0.02, 0.03, 0.03), [s.x + 0.003, s.y + 0.032, s.z0 + 0.03]), rodBetween(v3(s.x, s.y, s.z0), v3(s.x, s.y, FLYWHEEL.z - 0.004), 0.0066, 12)]);
}
export const pinionGeometry = (): THREE.BufferGeometry => gear(PINION_TEETH, PINION_R, 0.009, 0.0068);

/** The plate behind the rear housing that carries the starter, in front of the flywheel. */
export function rearPlateGeometry(): THREE.BufferGeometry {
  const p = REAR_PLATE;
  const s = STARTER;
  const disc = placed(cylinder(p.r - 0.025, p.z1 - p.z0, 'z', 64), [0, 0, (p.z0 + p.z1) / 2]);
  const ear = placed(cylinder(0.046, p.z1 - p.z0, 'z', 32), [s.x, s.y, (p.z0 + p.z1) / 2]);
  const arm = placed(box(0.14, 0.085, p.z1 - p.z0), [0.115 * Math.cos(s.dir), 0.115 * Math.sin(s.dir), (p.z0 + p.z1) / 2], [0, 0, s.dir]);
  const spacers = [70, 160, 250, 340].map((a) => rodBetween(v3(0.1 * Math.sin(a * DEG), 0.1 * Math.cos(a * DEG), -END - 2 * CLEAR), v3(0.1 * Math.sin(a * DEG), 0.1 * Math.cos(a * DEG), p.z1 + 0.002), 0.008, 12));
  return subtract(union(disc, arm, ear, merge(spacers)), placed(cylinder(0.058, 0.04, 'z', 40), [0, 0, p.z0]), placed(cylinder(0.0165, 0.04, 'z', 24), [s.x, s.y, p.z0]));
}

// ───────────────────────────── ignition ─────────────────────────────

/** The coils stand on a rail under the plugs: one for each. */
export const COILS = { x: 0.178, y: -0.1, h: 0.05 };
const coilZ = (kind: PlugKind, rotor: number): number => ROTOR_Z[rotor] + (kind === 'leading' ? -0.022 : 0.022);
export function coilsGeometry(): { bodies: THREE.BufferGeometry; rail: THREE.BufferGeometry } {
  const c = COILS;
  const y = c.y + CLEAR;
  const bodies = ([0, 1] as const).flatMap((r) =>
    (['leading', 'trailing'] as const).flatMap((k) => [placed(box(0.036, c.h, 0.034), [c.x, y, coilZ(k, r)]), placed(cylinder(0.008, 0.018, 'y', 14), [c.x, y + c.h / 2 + 0.008, coilZ(k, r)])]),
  );
  const rail = merge([placed(box(0.05, 0.005, 0.22), [c.x, c.y - c.h / 2 - 0.0025, 0]), ...[-0.1, 0.1].map((z) => rodBetween(v3(0.1, -0.13, z), v3(c.x - 0.01, c.y - c.h / 2 - 0.004, z), 0.006, 8))]);
  return { bodies: merge(bodies), rail };
}
/** The lead from a coil to its plug. */
export function leadPath(kind: PlugKind, rotor: number): THREE.Vector3[] {
  const c = COILS;
  const z = coilZ(kind, rotor);
  const cap = plugCap(kind, rotor);
  const out = kind === 'leading' ? 0.03 : 0.036;
  return [v3(c.x, c.y + c.h / 2 + 0.014, z), v3(c.x + 0.004, c.y + c.h / 2 + 0.034, z * 0.8 + cap.z * 0.2), v3(cap.x + out, cap.y - (kind === 'leading' ? 0.012 : 0.02), z * 0.3 + cap.z * 0.7), cap];
}
export function leadsGeometry(): { leads: THREE.BufferGeometry; caps: THREE.BufferGeometry } {
  const all = ([0, 1] as const).flatMap((r) => (['leading', 'trailing'] as const).map((k) => leadPath(k, r)));
  return { leads: merge(all.map((p) => sweepRod(p, 0.0035, 28, 8))), caps: merge(all.map((p) => rodBetween(p[3].clone().lerp(p[2], -0.16), p[3].clone().lerp(p[2], 0.42), 0.0085, 14))) };
}
