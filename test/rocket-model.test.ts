import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { openEdges, signedVolume } from '../src/core/geom';
import { DESIGN, THROAT_AREA } from '../src/engines/rocket/cycle';
import * as ch from '../src/engines/rocket/model/chamber';
import * as L from '../src/engines/rocket/model/layout';
import { CHILL_OUT, PATHS, PIPE_R } from '../src/engines/rocket/model/plumbing';
import * as st from '../src/engines/rocket/model/stand';
import * as tp from '../src/engines/rocket/model/turbopump';

vi.setConfig({ testTimeout: 120_000 });
const verbose = !!(globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.MODEL_VERBOSE;

function check(name: string, make: () => THREE.BufferGeometry, watertight = false): THREE.BufferGeometry {
  const t0 = performance.now();
  const g = make();
  const ms = performance.now() - t0;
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
    const f = (n: number) => n.toFixed(2).padStart(6);
    console.log(`${name.padEnd(20)} ${String(tris).padStart(6)} tris ${ms.toFixed(0).padStart(5)} ms ${vol.toFixed(4).padStart(9)} m3  x[${f(b.min.x)},${f(b.max.x)}] y[${f(b.min.y)},${f(b.max.y)}] z[${f(b.min.z)},${f(b.max.z)}]`);
  }
  return g;
}

describe('rocket model geometry', () => {
  it('builds the thrust chamber', () => {
    const stations = ch.linerStations();
    check('liner', () => ch.linerGeometry(stations));
    check('coolant', () => ch.coolantGeometry(stations));
    check('closeout', () => ch.closeoutGeometry(stations));
    check('chamber gas', () => ch.gasGeometry(), true);
    check('hatbands', () => ch.hatbandGeometry());
    const m = ch.manifoldGeometry();
    check('inlet manifold', () => m.inlet);
    check('outlet manifold', () => m.outlet);
    const inj = ch.injectorGeometry();
    check('injector', () => inj.plate);
    check('baffles', () => inj.baffles);
    const dome = ch.domeGeometry();
    check('dome', () => dome.dome);
    check('oxygen in dome', () => dome.lox);
    const gim = ch.gimbalGeometry();
    check('gimbal lower', () => gim.lower);
    check('gimbal pin', () => gim.pin);
    check('gimbal upper', () => gim.upper);
    const ext = ch.extensionGeometry();
    check('extension', () => ext.skirt);
    check('extension rings', () => ext.rings);
  });

  it('builds the turbopump and the gas generator', () => {
    const c = tp.casingGeometry();
    check('oxygen pump', () => c.loxPump);
    check('fuel pump', () => c.fuelPump);
    check('housings', () => c.housings);
    check('turbine housing', () => c.turbine);
    check('turbine manifold', () => c.manifold);
    check('exhaust duct', () => c.exhaust);
    check('turbine nozzles', () => c.nozzles);
    const r = tp.rotorGeometry();
    check('shaft', () => r.shaft, true);
    check('oxygen impeller', () => r.loxImpeller);
    check('fuel impeller', () => r.fuelImpeller);
    check('turbine disc', () => r.disc, true);
    check('turbine blades', () => r.blades);
    check('bearings', () => r.bearings);
    const g = tp.gasGeneratorGeometry();
    check('gas generator', () => g.body, true);
    check('gg head', () => g.head, true);
    check('gg gas', () => g.gas, true);
    const v = tp.valveGeometry(L.MOV, new THREE.Vector3(1, -0.2, 0), new THREE.Vector3(0, 1, 0), 0.07);
    check('valve body', () => v.body);
    check('valve actuator', () => v.actuator);
    const k = tp.cartridgeGeometry(new THREE.Vector3(0.5, 0, 0), 0.03, 0.12);
    check('cartridge', () => k.can, true);
    check('cartridge cap', () => k.cap);
  });

  it('builds the stand', () => {
    const f = st.frameGeometry();
    check('frame', () => f.steel);
    check('deck', () => f.deck, true);
    check('rails', () => f.rails);
    const b = st.thrustBeamGeometry();
    check('thrust beam', () => b.beam);
    check('load cells', () => b.cells);
    const t = st.tanksGeometry();
    for (const [name, k] of [['oxygen tank', t.lox], ['fuel tank', t.fuel]] as const) {
      check(name, () => k.shell);
      check(`${name} legs`, () => k.legs);
      check(`${name} bands`, () => k.bands);
    }
    const h = st.heliumGeometry();
    check('helium bottles', () => h.bottles);
    check('helium rack', () => h.rack);
    const d = st.deflectorGeometry();
    check('deflector', () => d.ramp);
    check('walls', () => d.walls);
  });
});

describe('rocket model layout', () => {
  it('the nozzle is the one the simulation uses', () => {
    const c = L.chamberContour();
    // the narrowest point is the throat, of the throat area the cycle is sized for
    const rMin = Math.min(...c.map(([, r]) => r));
    expect(Math.PI * rMin * rMin).toBeCloseTo(THROAT_AREA, 3);
    expect(L.radiusAt(c, L.Y.throat)).toBeCloseTo(L.R_THROAT, 4);
    // the bell ends at its area ratio, the extension at its own
    expect((L.radiusAt(c, L.Y_EXIT) / L.R_THROAT) ** 2).toBeCloseTo(DESIGN.eps, 2);
    const e = L.extensionContour();
    expect((L.radiusAt(e, L.Y_EXT_EXIT) / L.R_THROAT) ** 2).toBeCloseTo(DESIGN.epsExtension, 2);
    // the contour runs down the axis, and only narrows above the throat and only widens below it
    for (let i = 1; i < c.length; i++) {
      expect(c[i][0]).toBeLessThanOrEqual(c[i - 1][0]);
      if (c[i][0] < L.Y.throat - 1e-6) expect(c[i][1]).toBeGreaterThanOrEqual(c[i - 1][1] - 1e-9);
      if (c[i - 1][0] > L.Y.throat + 1e-6 && c[i - 1][0] < L.Y.cylinderEnd) expect(c[i][1]).toBeLessThanOrEqual(c[i - 1][1] + 1e-9);
    }
    for (let i = 1; i < e.length; i++) expect(e[i][1]).toBeGreaterThanOrEqual(e[i - 1][1] - 1e-9);
  });

  it('the plume reaches the flame deflector, and the stand clears the engine', () => {
    expect(L.DEFLECTOR_Y).toBeLessThan(L.Y_EXT_EXIT - 1);
    expect(L.DEFLECTOR_Y).toBeGreaterThan(L.Y.floor);
    // the deck's opening lets the engine hang through it
    expect(L.STAND.top).toBeGreaterThan(L.Y.adapter);
  });

  it('every line is a usable path', () => {
    for (const [name, path] of Object.entries(PATHS)) {
      if (!Array.isArray(path)) continue;
      expect(path.length, name).toBeGreaterThan(1);
      for (let i = 1; i < path.length; i++) expect(path[i].distanceTo(path[i - 1]), `${name} ${i}`).toBeGreaterThan(1e-3);
    }
    for (const r of Object.values(PIPE_R)) expect(r).toBeGreaterThan(0);
    expect(CHILL_OUT.y).toBeLessThan(L.CHILL.y);
  });
});
