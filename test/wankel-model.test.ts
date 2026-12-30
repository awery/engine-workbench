import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { openEdges, signedVolume } from '../src/core/geom';
import { DEG } from '../src/core/mathx';
import * as cell from '../src/engines/shared/testCell';
import * as tm from '../src/engines/shared/turboModel';
import * as anc from '../src/engines/wankel/model/ancillaries';
import * as hsg from '../src/engines/wankel/model/housings';
import * as mov from '../src/engines/wankel/model/moving';
import * as std from '../src/engines/wankel/model/stand';
import { CLEARANCE, CYCLE, ECC, EXHAUST, FIRE_ANGLE, FLANKS, INTAKE, N_CH, RECESS, R_GEN, SIDE_PORT, TIP, V_CLEAR, V_DISP, WIDTH, bore, chamberVolume, drawnArea, insideBore, outsideRotor, rotorCentre } from '../src/engines/wankel/params';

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
  const open = openEdges(g);
  if (verbose) {
    const tris = (g.index ? g.index.count : pos.count) / 3;
    const f = (n: number) => n.toFixed(3).padStart(7);
    console.log(`${name.padEnd(18)} ${String(tris).padStart(6)} tris ${ms.toFixed(0).padStart(5)} ms ${(vol * 1e6).toFixed(1).padStart(9)} cm3  open ${open}  x[${f(b.min.x)},${f(b.max.x)}] y[${f(b.min.y)},${f(b.max.y)}] z[${f(b.min.z)},${f(b.max.z)}]`);
  }
  expect(vol, `${name} must be a closed solid facing outward`).toBeGreaterThan(0);
  if (watertight) expect(open, `${name} must be watertight`).toBe(0);
  return g;
}

/** Area of the faces of `a` (m²) that lie on faces of `b` turned the other way, to within 10 µm. Taken triangle by triangle, by their middles. */
function facesTouching(a: THREE.BufferGeometry, b: THREE.BufferGeometry): number {
  const triangles = (g: THREE.BufferGeometry) => {
    const p = (g.index ? g.toNonIndexed() : g).getAttribute('position');
    return Array.from({ length: p.count / 3 }, (_, i) => {
      const t = new THREE.Triangle(...([0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(p, 3 * i + k)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3]));
      return { t, n: t.getNormal(new THREE.Vector3()), middle: t.getMidpoint(new THREE.Vector3()), area: t.getArea() };
    }).filter((x) => x.area > 1e-10);
  };
  const others = triangles(b);
  let area = 0;
  for (const x of triangles(a)) {
    if (others.some((y) => x.n.dot(y.n) < -0.9999 && Math.abs(y.n.dot(x.middle) - y.n.dot(y.t.a)) < 1e-5 && y.t.containsPoint(x.middle))) area += x.area;
  }
  return area;
}

describe('rotary engine model geometry', () => {
  it('leaves a chamber the volume the simulation computes, at every angle', () => {
    expect((V_CLEAR + V_DISP) / V_CLEAR).toBeCloseTo(9, 6);
    // between flank and housing, plus the tub in the flank
    const tub = V_CLEAR - drawnArea(0) * WIDTH;
    for (let ca = 0; ca < CYCLE; ca += 30) {
      const drawn = drawnArea(ca) * WIDTH + tub;
      expect(Math.abs(drawn - chamberVolume(ca * DEG)), `at ${ca} degrees`).toBeLessThan(1.2e-6);
    }
  });

  it('keeps the rotor clear of the housing, and its corners on it, all the way round', () => {
    let least = Infinity;
    for (let j = 0; j < 1080; j += 15) {
      const c = rotorCentre(j * DEG);
      for (let k = 0; k < 360; k++) {
        const p = bore(k * DEG);
        const d = outsideRotor(p, j * DEG);
        least = Math.min(least, d);
      }
      for (let k = 0; k < FLANKS; k++) {
        // the tip of each seal, pushed out by its own roundness, touches the running surface
        const a = (j / 3 + 120 * k) * DEG;
        const tip = [c[0] + R_GEN * Math.sin(a), c[1] + R_GEN * Math.cos(a)];
        const q = bore(a);
        expect(Math.hypot(q[0] - tip[0], q[1] - tip[1])).toBeCloseTo(TIP, 6);
      }
    }
    expect(least).toBeGreaterThan(0.8 * CLEARANCE);
  });

  it('opens the drawn ports when the simulation does', () => {
    // the side port: covered by the rotor at the moment it opens and after it has shut, clear of it in between
    const flank0 = (ca: number) => (ca + FIRE_ANGLE[0]) * DEG;
    const seen = (ca: number) => SIDE_PORT.outline.filter((p) => outsideRotor(p, flank0(ca)) > 1e-4).length;
    expect(seen(INTAKE.open)).toBe(0);
    expect(seen(INTAKE.close)).toBe(0);
    expect(seen(INTAKE.open + 12)).toBeGreaterThan(0);
    expect(seen(INTAKE.close - 12)).toBeGreaterThan(0);
    // wide open but for a sliver at its edge
    expect(Math.max(...[690, 705, 720, 735, 750].map(seen))).toBeGreaterThan(0.95 * SIDE_PORT.outline.length);
    for (const p of SIDE_PORT.outline) expect(insideBore(p, 0.005)).toBe(true);
    expect(EXHAUST.close).toBeGreaterThan(INTAKE.open);
    expect(new Set(FIRE_ANGLE.map((a) => a % 1080)).size).toBe(N_CH);
  });

  it('casts the housings', () => {
    for (const r of [0, 1]) {
      const h = hsg.rotorHousingGeometry(r);
      check(`rotor housing ${r}, hot`, () => h.hot);
      check(`rotor housing ${r}, cool`, () => h.cool);
    }
    const liner = hsg.linerGeometry(0);
    check('liner, hot', () => liner.hot);
    check('liner, cool', () => liner.cool);
    for (const w of ['front', 'mid', 'rear'] as const) check(`side housing ${w}`, () => hsg.sideHousingGeometry(w));
    check('tension bolts', hsg.tensionBoltsGeometry, true);
    check('coolant', hsg.coolantGeometry, true);
    for (const k of ['leading', 'trailing'] as const) {
      const p = hsg.plugGeometry(k, 0);
      check(`${k} plug`, () => p.shell, true);
      check(`${k} insulator`, () => p.insulator, true);
    }
    check('pan', hsg.panGeometry);
    check('front cover', hsg.frontCoverGeometry);
    check('gas', () => hsg.gasGeometry(0), true);
    check('strainer', () => hsg.strainerGeometry(new THREE.Vector3(-0.04, -0.09, 0.16)));
  });

  it('forges what turns', () => {
    check('shaft', mov.shaftGeometry);
    check('front weight', mov.frontWeightGeometry, true);
    check('flywheel', mov.flywheelGeometry);
    check('pulley', mov.pulleyGeometry);
    for (const r of [0, 1]) {
      const g = mov.fixedGearGeometry(r);
      check(`fixed gear ${r}`, () => g.gear);
      check(`main bearing ${r}`, () => g.bearing);
    }
    for (const s of [1, -1]) {
      const g = check(`rotor ${s}`, () => mov.rotorGeometry(s));
      // the real cast-iron rotor weighs about four and a half kilograms
      expect(signedVolume(g) * 7200).toBeGreaterThan(3.2);
      expect(signedVolume(g) * 7200).toBeLessThan(6);
      check(`ring gear ${s}`, () => mov.ringGearGeometry(s), true);
      check(`rotor bearing ${s}`, () => mov.rotorBearingGeometry(s));
    }
    for (let k = 0; k < FLANKS; k++) check(`apex seal ${k}`, () => mov.apexSealGeometry(k), true);
    check('side seals', mov.sideSealsGeometry, true);
    check('pump chain link', mov.pumpLinkGeometry, true);
    check('sprocket', mov.shaftSprocketGeometry, true);
    const p = mov.oilPumpGeometry();
    check('oil pump', () => p.body);
    check('oil pump wheel', () => p.wheel);
    expect(mov.COVER_ROOM).toBeGreaterThan(0.001);
  });

  it('leaves no two faces lying on one another, which would flicker in a section', () => {
    const h = hsg.rotorHousingGeometry(0);
    const l = hsg.linerGeometry(0);
    const front = hsg.sideHousingGeometry('front');
    const mid = hsg.sideHousingGeometry('mid');
    const rear = hsg.sideHousingGeometry('rear');
    const rotor = mov.rotorGeometry(1);
    const coils = anc.coilsGeometry();
    const parts = { hot: h.hot, cool: h.cool, linerHot: l.hot, linerCool: l.cool, front, mid, rear, rotor, seals: mov.sideSealsGeometry(), coils: coils.bodies, rail: coils.rail };
    const pairs: [keyof typeof parts, keyof typeof parts][] = [
      ...(['hot', 'cool', 'linerHot', 'linerCool'] as const).flatMap((a) => [[a, 'front'], [a, 'mid']] as [typeof a, 'front' | 'mid'][]),
      ['hot', 'cool'],
      ['linerHot', 'linerCool'],
      ['hot', 'linerHot'],
      ['cool', 'linerCool'],
      ['front', 'front'],
      ['rear', 'rear'],
      ['rotor', 'rotor'],
      ['rotor', 'seals'],
      ['coils', 'rail'],
    ];
    for (const [a, b] of pairs) expect(facesTouching(parts[a], parts[b]), `${a} on ${b}`).toBeLessThan(1e-7);
    // the measure itself: two blocks side by side share a face
    const block = new THREE.BoxGeometry(1, 1, 1);
    expect(facesTouching(block, block.clone().translate(1, 0, 0))).toBeCloseTo(1, 6);
  });

  it('lets the gears mesh as they roll round each other', () => {
    // two thirds as many teeth, and centres as far apart as the lobe is off the shaft's axis
    expect(mov.GEAR.ring / mov.GEAR.teeth).toBeCloseTo(1.5, 9);
    expect(mov.GEAR.ringR - mov.GEAR.r).toBeCloseTo(ECC, 9);
    // the area shared by the two toothed profiles stays small through a whole tooth of travel
    const fixed = mov.fixedGearGeometry(0).gear;
    const ring = mov.ringGearGeometry(1);
    const radius = (g: THREE.BufferGeometry, inner: boolean, z0: number, z1: number) => {
      // outline as radius against angle, from the vertices on the toothed side
      const pts: [number, number][] = [];
      const p = g.toNonIndexed().getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        const z = p.getZ(i);
        const r = Math.hypot(p.getX(i), p.getY(i));
        if (z < z0 || z > z1 || (inner ? r > 0.0485 : r < 0.0265 || r > 0.034)) continue;
        pts.push([Math.atan2(p.getY(i), p.getX(i)), r]);
      }
      pts.sort((a, b) => a[0] - b[0]);
      return (a: number): number => {
        const w = Math.atan2(Math.sin(a), Math.cos(a));
        let lo = pts.length - 1;
        for (let i = 0; i < pts.length; i++) if (pts[i][0] > w) { lo = i - 1; break; }
        const A = pts[(lo + pts.length) % pts.length];
        const B = pts[(lo + 1) % pts.length];
        const da = ((B[0] - A[0] + 4 * Math.PI) % (2 * Math.PI)) || 1e-9;
        const t = ((w - A[0] + 4 * Math.PI) % (2 * Math.PI)) / da;
        return A[1] + (B[1] - A[1]) * Math.min(1, t);
      };
    };
    const outer = radius(fixed, false, 0.0855, 0.1036);
    const inner = radius(ring, true, 0.02, 0.04);
    let worst = -Infinity;
    for (let j = 0; j < 60; j += 3) {
      const c = rotorCentre(j * DEG);
      const turn = (-j / 3) * DEG;
      for (let k = 0; k < 1440; k++) {
        const a = (k / 1440) * 2 * Math.PI;
        const r = outer(a);
        const x = r * Math.cos(a) - c[0];
        const y = r * Math.sin(a) - c[1];
        const over = Math.hypot(x, y) - inner(Math.atan2(y, x) - turn);
        worst = Math.max(worst, over);
      }
    }
    if (verbose) console.log('deepest overlap of the gears', (worst * 1e3).toFixed(3), 'mm');
    expect(worst).toBeLessThan(0.0004);
    // and they do touch: the play between them is less than half a millimetre
    expect(worst).toBeGreaterThan(-0.0005);
  });

  it('cuts the tub in the flanks to the depth the compression ratio asks for', () => {
    expect(RECESS.floor).toBeGreaterThan(0.06);
    expect(RECESS.floor).toBeLessThan(0.074);
  });

  it('builds what is bolted on', () => {
    check('intake manifold', anc.intakeManifoldGeometry);
    check('throttle body', anc.throttleBodyGeometry);
    check('throttle plate', anc.throttlePlateGeometry, true);
    const rail = anc.railGeometry();
    check('rail', () => rail.rail, true);
    check('injectors', () => rail.injectors, true);
    check('exhaust manifold', anc.exhaustManifoldGeometry);
    check('lambda sensor', anc.lambdaSensorGeometry, true);
    const t = anc.TURBO;
    check('turbine housing', () => tm.turbineHousingGeometry(t));
    check('compressor housing', () => tm.compressorHousingGeometry(t));
    check('turbo rotor', () => tm.rotorGeometry(t));
    for (const [k, g] of Object.entries(cell.exhaustGeometry(anc.EXHAUST))) check(`exhaust ${k}`, () => g);
    const hose = anc.inletHoseGeometry();
    check('inlet hose', () => hose.hose, true);
    check('air meter', () => hose.meter, true);
    check('hot pipe', () => anc.chargePipeGeometry(anc.hotPipePath()), true);
    check('cold pipe', () => anc.chargePipeGeometry(anc.coldPipePath()), true);
    const wp = anc.waterPumpGeometry();
    check('water pump', () => wp.body);
    check('thermostat', () => wp.housing);
    check('upper hose', () => cell.hoseGeometry(anc.upperHosePath()), true);
    check('lower hose', () => cell.hoseGeometry(anc.lowerHosePath()), true);
    const f = anc.oilFilterGeometry();
    check('oil filter', () => f.can, true);
    check('filter base', () => f.base);
    check('metering pump', anc.meteringPumpGeometry);
    for (const r of [0, 1]) check(`metering nozzle ${r}`, () => anc.meteringNozzleGeometry(r), true);
    const alt = anc.alternatorGeometry();
    check('alternator', () => alt.body);
    check('belt', anc.beltGeometry, true);
    check('starter', anc.starterGeometry);
    check('pinion', anc.pinionGeometry, true);
    check('rear plate', anc.rearPlateGeometry);
    const coils = anc.coilsGeometry();
    check('coils', () => coils.bodies);
    const leads = anc.leadsGeometry();
    check('leads', () => leads.leads, true);
    check('caps', () => leads.caps, true);
  });

  it('builds the test bed', () => {
    check('bed', std.bedGeometry);
    const m = std.mountGeometry();
    check('struts', () => m.struts);
    const d = std.driveShaftGeometry();
    for (const [k, g] of Object.entries(d)) check(`drive ${k}`, () => g);
    check('guard', std.shaftGuardGeometry);
    check('fuel line', std.fuelLineGeometry, true);
    check('loom', std.loomGeometry, true);
  });
});
