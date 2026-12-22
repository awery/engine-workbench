import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { openEdges, signedVolume } from '../src/core/geom';
import { DESIGN } from '../src/engines/turboprop/cycle';
import * as core from '../src/engines/turboprop/model/core';
import * as front from '../src/engines/turboprop/model/front';
import * as lay from '../src/engines/turboprop/model/layout';
import * as rear from '../src/engines/turboprop/model/rear';
import { PART_TEXT } from '../src/engines/turboprop/partsInfo';
import { PITCH } from '../src/engines/turboprop/spec';
import rigSource from '../src/engines/turboprop/view/rig.ts?raw';

const verbose = !!(globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.MODEL_VERBOSE;

function check(name: string, g: THREE.BufferGeometry, watertight = false): void {
  g.computeBoundingBox();
  const b = g.boundingBox!;
  const pos = g.attributes.position;
  expect(pos.count, name).toBeGreaterThan(3);
  for (const v of [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z]) expect(Number.isFinite(v), `${name} bounds`).toBe(true);
  const vol = signedVolume(g);
  expect(vol, `${name} must be a closed solid facing outward`).toBeGreaterThan(0);
  if (watertight) expect(openEdges(g), `${name} must be watertight`).toBe(0);
  if (verbose) {
    const tris = (g.index ? g.index.count : pos.count) / 3;
    const f = (n: number) => n.toFixed(3).padStart(7);
    console.log(`${name.padEnd(24)} ${String(tris).padStart(6)} tris  ${(vol * 1e6).toFixed(1).padStart(9)} cm3  x[${f(b.min.x)},${f(b.max.x)}] y[${f(b.min.y)},${f(b.max.y)}] z[${f(b.min.z)},${f(b.max.z)}]`);
  }
}

function checkAll(prefix: string, o: Record<string, THREE.BufferGeometry>): void {
  for (const [k, g] of Object.entries(o)) check(`${prefix}.${k}`, g);
}

describe('turboprop model geometry', () => {
  it('builds the intake and the compressor', () => {
    check('inlet case', core.inletCaseGeometry());
    checkAll('screen', core.screenGeometry());
    for (let k = 0; k < lay.AX.stages; k++) {
      check(`axial rotor ${k + 1}`, core.bladeRow(core.axRotorRow(k)));
      check(`axial stator ${k + 1}`, core.bladeRow(core.axStatorRow(k)));
    }
    check('axial drum', core.axialDrumGeometry());
    check('impeller disc', core.impellerDiscGeometry());
    check('impeller vanes', core.impellerVanesGeometry());
    check('diffuser vanes', core.diffuserVanesGeometry());
    check('compressor case', core.compressorCaseGeometry());
    check('diffuser cover', core.diffuserCoverGeometry());
  });

  it('builds the hot section', () => {
    check('gas generator case', core.ggCaseGeometry());
    check('flame tube', core.flameTubeGeometry()); // cut with CSG, which leaves T-junctions
    checkAll('fuel nozzles', core.fuelNozzlesGeometry());
    checkAll('igniters', core.igniterGeometry());
    for (const [k, spec] of Object.entries({ ctNgv: core.CT_NGV, ctBlades: core.CT_BLADES, ptNgv: core.PT_NGV, ptBlades: core.PT_BLADES, struts: core.EXHAUST_STRUTS })) check(k, core.bladeRow(spec));
    check('turbine shroud', core.turbineShroudGeometry());
    check('ct disc', core.ctDiscGeometry());
    check('pt disc', core.ptDiscGeometry());
    checkAll('itt probes', core.ittProbesGeometry());
    check('exhaust duct', core.exhaustDuctGeometry());
    check('stack left', core.stackGeometry(1));
    check('stack right', core.stackGeometry(-1));
  }, 60000);

  it('builds the shafts and bearings', () => {
    check('gas generator shaft', core.ggShaftGeometry());
    check('power turbine shaft', core.ptShaftGeometry());
    for (const [k, spec] of Object.entries(core.BEARING_SPECS)) checkAll(`bearing ${k}`, core.bearingGeometry(spec));
    check('bearing housings', core.bearingHousingsGeometry());
  });

  it('builds the gearbox and the propeller', () => {
    check('rgb adapter', core.rgbAdapterGeometry());
    check('rgb case', front.rgbCaseGeometry());
    checkAll('gear train', front.gearTrainGeometry());
    checkAll('torque meter', front.torqueMeterGeometry());
    check('chip detector', front.chipDetectorGeometry());
    checkAll('governor', front.governorGeometry());
    check('overspeed governor', front.overspeedGovernorGeometry());
    check('beta linkage', front.betaLinkageGeometry());
    check('blade', front.bladeGeometry(0.1, 0.93));
    check('blade tip', front.bladeGeometry(0.93, 1, 6));
    check('hub', front.hubGeometry());
    checkAll('servo', front.servoGeometry());
    check('spinner', front.spinnerGeometry());
    check('beta ring', front.betaRingGeometry());
    check('flange bolts', front.flangeBoltsGeometry());
  }, 60000);

  it('builds the accessories, the lines and the stand', () => {
    check('accessory gearbox', rear.agbGeometry());
    checkAll('starter', rear.starterGeometry());
    check('fuel pump', rear.fuelPumpGeometry());
    check('fcu', rear.fcuGeometry());
    check('fcu lever', rear.leverGeometry(rear.FCU_ARM.length));
    check('cut-off lever', rear.leverGeometry(rear.CUTOFF_ARM.length));
    check('tacho', rear.tachoGeometry());
    checkAll('oil filler', rear.oilFillerGeometry());
    check('oil filter', rear.oilFilterGeometry());
    checkAll('bleed valve', rear.bleedValveGeometry());
    check('exciter', rear.exciterGeometry());
    checkAll('oil cooler', rear.oilCoolerGeometry());
    for (const [k, p] of Object.entries(rear.fuelPaths())) check(`fuel line ${k}`, rear.pipe(p, 0.0035));
    for (const [k, p] of Object.entries(rear.oilPaths())) check(`oil line ${k}`, rear.pipe(p, 0.0045));
    rear.igniterLeadPaths().forEach((p, k) => check(`igniter lead ${k}`, rear.pipe(p, 0.0045)));
    check('starter cable', rear.pipe(rear.starterCablePath(), 0.008));
    checkAll('mount', rear.mountGeometry());
    check('stand', rear.standGeometry());
    checkAll('tank', rear.tankGeometry());
    check('tank fuel', rear.tankFuelGeometry());
    checkAll('battery', rear.batteryGeometry());
  });
});

describe('turboprop kinematics and clearances', () => {
  it('has a gearbox whose teeth add up and whose ratio is the engine’s', () => {
    for (const g of [lay.GEARS.stage1, lay.GEARS.stage2]) {
      // the planets fill the space between sun and ring, and can be spaced evenly
      expect(g.sun + 2 * g.planet).toBe(g.ring);
      expect((g.sun + g.ring) % g.planets).toBe(0);
    }
    const ratio = (g: { sun: number; ring: number }) => 1 + g.ring / g.sun;
    expect(ratio(lay.GEARS.stage1) * ratio(lay.GEARS.stage2)).toBeCloseTo(DESIGN.gear, 6);
    // both stages fit inside the gearbox case
    expect(front.STAGE.s2.ringR + 0.012).toBeLessThan(lay.RGB.z1 - lay.RGB.z0);
  });

  it('keeps every rotor clear of what stands still', () => {
    for (let k = 0; k < lay.AX.stages; k++) {
      const r = core.axRotorRow(k);
      expect(lay.axTip(r.z) - r.rOuter, `axial rotor ${k + 1} tip`).toBeGreaterThan(0.0005);
      expect(r.rInner, `axial rotor ${k + 1} root`).toBeLessThanOrEqual(lay.axHub(r.z) + 0.001);
      const s = core.axStatorRow(k);
      expect(s.rInner - lay.axHub(s.z), `axial stator ${k + 1} hub`).toBeGreaterThan(0.0005);
      expect(r.z - s.z).toBeLessThan(0);
    }
    // the compressor turbine and power turbine blades turn inside the shroud
    expect(lay.CT.rTip - core.CT_BLADES.rOuter).toBeGreaterThan(0.0005);
    expect(lay.ptTip(core.PT_BLADES.z) - core.PT_BLADES.rOuter).toBeGreaterThan(0.0005);
    // the two turbine discs do not touch
    expect(lay.PT.discZ0 - lay.CT.discZ1).toBeGreaterThan(0.01);
    // the flame tube sits inside the case and clear of the turbines
    expect(lay.CASE.r - lay.LINER.rOut).toBeGreaterThan(0.02);
    expect(lay.LINER.rIn - lay.CT.rTip).toBeGreaterThan(0.02);
  });

  it('keeps the propeller servo inside the spinner at every blade angle', () => {
    const g = front.spinnerGeometry();
    g.computeBoundingBox();
    for (const pitch of [PITCH.reverse, PITCH.groundFine, PITCH.flightIdle, 40, PITCH.feather]) {
      const f = front.servoFraction(pitch);
      expect(f).toBeGreaterThanOrEqual(-1e-9);
      expect(f).toBeLessThanOrEqual(1 + 1e-9);
      const piston = front.SERVO_REST + f * front.SERVO_TRAVEL;
      expect(piston, `servo at ${pitch}°`).toBeLessThan(g.boundingBox!.max.z - 0.01);
    }
    expect(front.SERVO.r).toBeLessThan(lay.PROP.spinnerR);
  });
});

describe('turboprop gas regions', () => {
  const map = new lay.RegionMap();
  const id = (z: number, r: number) => map.at(z, r)?.id ?? lay.REGION.none;

  it('finds the gas where it should be', () => {
    const R = lay.REGION;
    expect(id(-0.6, 0.15)).toBe(R.inlet);
    expect(id((lay.axRotorZ(1) + lay.axStatorZ(1)) / 2, (lay.axTip(-0.45) + lay.axHub(-0.45)) / 2)).toBe(R.axial);
    expect(id((lay.DIFF.zRear + lay.DIFF.zFront) / 2, (lay.DIFF.r0 + lay.DIFF.r1) / 2)).toBe(R.diffuser);
    expect(id(-0.05, (lay.LINER.rOut + lay.CASE.r) / 2)).toBe(R.plenum);
    expect(id(-0.05, lay.LINER.rMid)).toBe(R.liner);
    expect(id((lay.CT.zIn + lay.CT.zOut) / 2, (lay.CT.rHub + lay.CT.rTip) / 2)).toBe(R.ct);
    expect(id((lay.ITD.z0 + lay.ITD.z1) / 2, 0.12)).toBe(R.itd);
    expect(id((lay.PT.zIn + lay.PT.zOut) / 2, 0.122)).toBe(R.pt);
    // solid metal and the outside world hold no gas
    expect(id(-0.05, lay.CASE.r + 0.01)).toBe(R.none);
    expect(id(-0.2, 0.01)).toBe(R.none);
    expect(id(-0.05, lay.LINER.rOut - lay.LINER.wall / 2)).toBe(R.none);
  });

  it('measures progress along each region from 0 to 1', () => {
    let seen = 0;
    for (let z = lay.GAS_BOX.z0; z <= lay.GAS_BOX.z1; z += 0.004) {
      for (let r = 0; r <= lay.GAS_BOX.r1; r += 0.003) {
        const g = map.at(z, r);
        if (!g) continue;
        const s = g.stream(z, r);
        expect(Number.isFinite(s)).toBe(true);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(1);
        seen++;
      }
    }
    expect(seen).toBeGreaterThan(1000);
    // the gas runs forward through the flame tube and backward through the compressor
    const liner = map.regions.find((g) => g.id === lay.REGION.liner)!;
    expect(liner.stream(0, lay.LINER.rMid)).toBeLessThan(liner.stream(-0.15, lay.LINER.rMid));
  });

  it('has a stack whose centre line runs from the exhaust duct outward', () => {
    for (const side of [1, -1] as const) {
      const path = lay.stackPath(side);
      const a = lay.stackDistance(path[0], side);
      const b = lay.stackDistance(path[path.length - 1], side);
      expect(a.d).toBeLessThan(1e-6);
      expect(a.t).toBeCloseTo(0, 6);
      expect(b.t).toBeCloseTo(1, 6);
      expect(Math.abs(path[path.length - 1].x)).toBeGreaterThan(Math.abs(path[0].x));
    }
  });
});

describe('turboprop parts', () => {
  it('describes every part the rig can pick', () => {
    // the keys the rig passes to part(): read from the source, so a new part without a description fails here
    const src = rigSource;
    const keys = new Set<string>();
    for (let at = src.indexOf('part('); at >= 0; at = src.indexOf('part(', at + 5)) {
      if (/[A-Za-z0-9_.]/.test(src[at - 1])) continue;
      // skip the first argument, brackets and all, then read the key that follows it
      let depth = 0;
      let k = at + 4;
      for (; k < src.length; k++) {
        const c = src[k];
        if (c === '(' || c === '[' || c === '{') depth++;
        else if (c === ')' || c === ']' || c === '}') depth--;
        else if (c === ',' && depth === 1) break;
      }
      const m = /^,\s*'([A-Za-z0-9]+)'/.exec(src.slice(k));
      if (m) keys.add(m[1]);
    }
    expect(keys.size).toBeGreaterThan(40);
    for (const k of keys) {
      expect(PART_TEXT[k], `part ${k}`).toBeDefined();
      expect(PART_TEXT[k].name.length, `part ${k}`).toBeGreaterThan(2);
      expect(PART_TEXT[k].description.length, `part ${k}`).toBeGreaterThan(30);
    }
  });
});
