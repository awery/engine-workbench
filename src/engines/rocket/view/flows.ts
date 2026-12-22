import * as THREE from 'three';
import type { FlowPath, FlowSystem } from '../../../core/FlowSystem';
import { v3 } from '../../../core/geom';
import { clamp01 } from '../../../core/mathx';
import { particleGasColor } from '../../shared/gasColor';
import { FLOW } from '../../shared/rigkit';
import { SIZING, flameTemp } from '../cycle';
import { INLET_RING, OUTLET_RING } from '../model/chamber';
import { FUEL_INLET_Y, GG, R_CHAMBER, SCALE, TP, WALL, Y, Y_EXIT, Y_EXT_EXIT, around, chamberContour, extensionContour, radiusAt } from '../model/layout';
import { CHILL_OUT, PATHS } from '../model/plumbing';
import type { RocketSim } from '../sim';

/** Colours of the flows that only the rocket has. */
export const OXYGEN_COLOR = 0x6cb6ff;
export const INERT_COLOR = 0xc8b8ff;
const GREEN = new THREE.Color(0x4dff7a);

const S = SCALE;
const tmp = new THREE.Color();

/** What the flows need to know about the current frame. */
export interface FlowFrame {
  /** 0..1: how much slower than life the particles should move (slow motion) */
  pace: number;
}

interface PathSpec {
  radius: number;
  count: number;
  size?: number;
  colors?: number[];
  fadeIn?: number;
  fadeOut?: number;
  straight?: boolean;
  taper?: [number, number];
}

/**
 * Particles for everything that flows in the rocket engine: liquid oxygen
 * from its tank through the pump into the dome, kerosene through the pump,
 * up the cooling channels and into the injector, the gas generator's dark gas
 * through the turbine and down the exhaust duct, the burning gas in the
 * chamber and the nozzle, and the helium and nitrogen of the stand.
 */
export class RocketFlows {
  private loxFeed: FlowPath;
  private loxMain: FlowPath;
  private dome: FlowPath[] = [];
  private ggLox: FlowPath;
  private chill: FlowPath[] = [];
  private fuelFeed: FlowPath;
  private fuelMain: FlowPath;
  private channels: FlowPath[] = [];
  private jacketOut: FlowPath[] = [];
  private ggFuel: FlowPath;
  private chamber: FlowPath[] = [];
  private extension: FlowPath[] = [];
  private ggGas: FlowPath[] = [];
  private duct: FlowPath;
  private spin: FlowPath;
  private purge: FlowPath;
  private press: FlowPath[] = [];

  constructor(
    flows: FlowSystem,
    private sim: RocketSim,
  ) {
    // every path is laid out in true metres and drawn at the model's scale
    const add = (group: string, points: THREE.Vector3[], o: PathSpec): FlowPath =>
      flows.addPath({
        group,
        points: points.map((p) => p.clone().multiplyScalar(S)),
        radius: o.radius * S,
        count: o.count,
        size: (o.size ?? 0.035) * S,
        colors: o.colors,
        fadeIn: o.fadeIn ?? 0.03,
        fadeOut: o.fadeOut ?? 0.03,
        straight: o.straight,
        taper: o.taper,
      });
    const O = [OXYGEN_COLOR];
    const F = [FLOW.fuel];
    const N2 = [INERT_COLOR];

    // ── liquid oxygen ──
    this.loxFeed = add('oxygen', PATHS.loxFeed, { radius: 0.045, count: 220, size: 0.04, colors: O, fadeIn: 0.01 });
    this.loxMain = add('oxygen', PATHS.loxMain, { radius: 0.03, count: 70, colors: O });
    // in the dome the oxygen spreads out over the injector and goes down through its holes
    const domeIn = PATHS.loxMain[PATHS.loxMain.length - 1];
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + 0.3;
      const r = 0.06 + 0.15 * ((k * 0.37) % 1);
      this.dome.push(add('oxygen', [domeIn, v3(0.13 * Math.cos(a), -0.06, -0.13 * Math.sin(a)), around(r, a, Y.domeBase - 0.005), around(r, a, Y.injector - 0.004)], { radius: 0.012, count: 18, size: 0.026, colors: O, fadeOut: 0.12 }));
    }
    this.ggLox = add('oxygen', PATHS.ggLox, { radius: 0.008, count: 60, size: 0.022, colors: O });
    // the chill-down bleed, and the cloud of boiling oxygen it throws overboard
    this.chill.push(add('oxygen', PATHS.chill, { radius: 0.012, count: 40, size: 0.026, colors: O }));
    this.chill.push(add('oxygen', [CHILL_OUT, CHILL_OUT.clone().add(v3(0.02, -0.25, 0.08)), CHILL_OUT.clone().add(v3(0.05, -0.7, 0.2))], { radius: 0.03, count: 30, size: 0.04, colors: [OXYGEN_COLOR, 0xdbe9f7], taper: [0.5, 3], fadeOut: 0.4 }));

    // ── kerosene ──
    this.fuelFeed = add('fuel', PATHS.fuelFeed, { radius: 0.035, count: 200, size: 0.036, colors: F, fadeIn: 0.01 });
    this.fuelMain = add('fuel', PATHS.fuelMain, { radius: 0.025, count: 90, colors: F });
    // up the cooling channels from the manifold near the exit to the one at the top, in a handful of channels round the wall
    const contour = chamberContour();
    const rChannel = (y: number) => radiusAt(contour, y) + WALL.hot + WALL.channel / 2;
    const ys: number[] = [];
    for (let y = FUEL_INLET_Y; y < Y.injector - 0.03; y += 0.04) ys.push(y);
    ys.push(Y.injector - 0.03);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2 + 0.2;
      // in from the inlet manifold, up the channel, out into the outlet manifold
      const pts = [around(INLET_RING(), a, FUEL_INLET_Y), ...ys.map((y) => around(rChannel(y), a, y)), around(OUTLET_RING, a, Y.injector - 0.02)];
      this.channels.push(add('fuel', pts, { radius: 0.002, count: 45, size: 0.02, colors: F, fadeIn: 0.02, fadeOut: 0.02 }));
      // from the outlet manifold into the injector and down through its holes
      const r = 0.05 + 0.16 * ((k * 0.61) % 1);
      this.jacketOut.push(add('fuel', [around(OUTLET_RING, a, Y.injector - 0.02), around(R_CHAMBER + 0.01, a, Y.domeBase - 0.04), around(r, a + 0.15, Y.domeBase - 0.05), around(r, a + 0.15, Y.injector - 0.004)], { radius: 0.006, count: 14, size: 0.022, colors: F, fadeOut: 0.12 }));
    }
    this.ggFuel = add('fuel', PATHS.ggFuel, { radius: 0.008, count: 60, size: 0.022, colors: F });

    // ── burning gas: from the injector face, through the throat, out of the bell (and the extension) ──
    const ext = extensionContour();
    const gasPath = (frac: number, a: number, y0: number, y1: number, c: [number, number][], n: number) => {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= n; i++) {
        const y = y0 + ((y1 - y0) * i) / n;
        pts.push(around(frac * radiusAt(c, y) * 0.92, a, y));
      }
      return pts;
    };
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2;
      const frac = 0.25 + 0.7 * ((k * 0.43) % 1);
      this.chamber.push(add('gas', gasPath(frac, a, Y.injector - 0.01, Y_EXIT, contour, 40), { radius: 0.02, count: 45, size: 0.036, colors: [0xffffff, 0xffffff, 0xffffff], fadeIn: 0.02, fadeOut: 0.01, taper: [1, 4] }));
      this.extension.push(add('gas', gasPath(frac, a, Y_EXIT, Y_EXT_EXIT, ext, 20), { radius: 0.05, count: 25, size: 0.045, colors: [0xffffff, 0xffffff], fadeIn: 0.0, fadeOut: 0.05, taper: [1, 1.8] }));
    }

    // the gas generator: along its chamber into the turbine manifold, round it both ways, through the nozzles and the blades, into the collector
    const ggOut = v3(GG.x0 - 0.01, GG.y, 0);
    const ring = (a: number) => v3(TP.x + TP.turbineManifold.r * Math.cos(a), TP.nozzles, TP.z - TP.turbineManifold.r * Math.sin(a));
    for (const side of [1, -1]) {
      for (const end of [0.6, 1.4, 2.4]) {
        const pts = [v3(GG.x1 - 0.04, GG.y, 0), ggOut];
        for (let i = 1; i <= 8; i++) pts.push(ring(side * end * (i / 8) * (Math.PI / 2.6)));
        const last = side * end * (Math.PI / 2.6);
        const inward = (r: number, y: number) => v3(TP.x + r * Math.cos(last), y, TP.z - r * Math.sin(last));
        pts.push(inward(0.155, TP.nozzles - 0.01), inward(0.15, TP.turbine), inward(0.15, TP.turbine - 0.04), inward(0.12, -0.43), inward(0.06, -0.48));
        this.ggGas.push(add('gas', pts, { radius: 0.01, count: 40, size: 0.03, colors: [0xffffff, 0xffffff, 0xffffff], fadeOut: 0.05 }));
      }
    }
    const dx = GG.duct.x - TP.x;
    this.duct = add('gas', [v3(TP.x, -0.48, 0), v3(TP.x, -0.6, 0), v3(TP.x + dx * 0.6, -0.78, 0), v3(TP.x + dx, -0.98, 0), v3(GG.duct.x, GG.duct.bottom + 0.02, 0)], { radius: 0.05, count: 110, size: 0.04, colors: [0xffffff, 0xffffff] });

    // ── helium and nitrogen ──
    this.spin = add('inert', PATHS.spin, { radius: 0.006, count: 50, size: 0.022, colors: N2 });
    this.purge = add('inert', PATHS.purge, { radius: 0.004, count: 30, size: 0.02, colors: N2 });
    this.press.push(add('inert', PATHS.press, { radius: 0.008, count: 120, size: 0.028, colors: N2 }));
    this.press.push(add('inert', PATHS.pressFuel, { radius: 0.008, count: 80, size: 0.028, colors: N2 }));
  }

  update(f: FlowFrame): void {
    const s = this.sim;
    const pace = f.pace;
    const set = (paths: FlowPath[], density: number, speed: number, alpha = 1) => {
      for (const p of paths) {
        p.density = density;
        p.speed = speed;
        p.alpha = alpha;
      }
    };
    // a liquid line is drawn full once it is wet, moving as fast as its flow
    const line = (p: FlowPath, filled: number, flow: number, rated: number, top = 0.6) => {
      const q = clamp01(flow / rated);
      p.density = filled > 0.05 ? 0.9 : 0;
      p.speed = pace * (q > 0.002 ? 0.02 + top * q : 0);
    };
    const [mo, mf, mgo, mgf] = s.m;
    const ox = mo + mgo + s.wChill;
    const fu = mf + mgf;
    const loxIn = s.pTankO > 1.3e5 || ox > 0.5 ? 1 : 0;
    const fuelIn = s.pTankF > 1.3e5 || fu > 0.5 ? 1 : 0;
    line(this.loxFeed, loxIn, ox, SIZING.mo + SIZING.moGG, 0.7);
    line(this.loxMain, s.vMov > 0.02 || mo > 0.5 ? 1 : 0, mo, SIZING.mo, 0.5);
    for (const p of this.dome) line(p, s.fillO, mo, SIZING.mo, 0.25);
    line(this.ggLox, s.fillGGo, mgo, SIZING.moGG, 0.6);
    for (const p of this.chill) line(p, s.wChill > 0.1 ? 1 : 0, s.wChill, 10, 0.6);

    line(this.fuelFeed, fuelIn, fu, SIZING.mf + SIZING.mfGG, 0.6);
    line(this.fuelMain, s.vMfv > 0.02 || mf > 0.5 ? 1 : 0, mf, SIZING.mf, 0.6);
    for (const p of this.channels) line(p, s.fillF, mf, SIZING.mf, 0.9);
    for (const p of this.jacketOut) line(p, s.fillF >= 1 ? 1 : 0, mf, SIZING.mf, 0.3);
    line(this.ggFuel, s.fillGGf, mgf, SIZING.mfGG, 0.6);
    // the igniter fluid's slug, green, on its way to the chamber
    const green = clamp01(s.green * 2);
    for (const p of this.jacketOut) p.colors[0].set(FLOW.fuel).lerp(GREEN, green);

    // the burning gas: white-hot in the chamber, cooling through the nozzle as it speeds up
    const lit = s.lit;
    const w = mo + mf;
    const q = clamp01(w / (SIZING.mo + SIZING.mf));
    const Tc = lit ? flameTemp(s.mr) : 300;
    const chamberOn = lit || (s.fillO >= 1 && mo > 2) || green > 0.01;
    const exitT = lit ? Tc * 0.55 : 300;
    for (const p of this.chamber) {
      p.density = chamberOn ? (lit ? 0.85 : 0.4) : 0;
      p.speed = pace * (chamberOn ? (lit ? 0.6 + 1.6 * q : 0.1) : 0);
      if (lit) {
        particleGasColor(Tc, p.colors[0]);
        particleGasColor(Tc * 0.92, p.colors[1]);
        particleGasColor(exitT, p.colors[2]);
      } else {
        // oxygen pouring through unlit, or the green flash of the igniter
        p.colors[0].set(OXYGEN_COLOR).lerp(GREEN, green);
        p.colors[1].copy(p.colors[0]);
        p.colors[2].copy(p.colors[0]);
      }
    }
    const extOn = chamberOn && s.extension;
    for (const p of this.extension) {
      p.density = extOn ? (lit ? 0.6 : 0.3) : 0;
      p.speed = pace * (extOn ? (lit ? 0.9 + 1.8 * q : 0.1) : 0);
      if (lit) {
        particleGasColor(exitT, p.colors[0]);
        particleGasColor(exitT * 0.75, p.colors[1]);
      } else {
        p.colors[0].copy(this.chamber[0].colors[2]);
        p.colors[1].copy(p.colors[0]);
      }
    }

    // the gas generator's gas, and the helium that spins the turbine before it lights
    const wg = mgo + mgf;
    const qg = clamp01(wg / SIZING.wgg);
    const ggOn = s.ggLit || wg > 0.3 || s.wSpin > 0.02;
    const helium = !s.ggLit && s.wSpin > 0.02;
    const ggT = s.ggLit ? s.Tgg : 300;
    for (const p of this.ggGas) {
      p.density = ggOn ? 0.85 : 0;
      p.speed = pace * (ggOn ? 0.15 + 0.6 * Math.max(qg, helium ? clamp01(s.wSpin / 1.5) : 0) : 0);
      if (helium) for (const c of p.colors) c.set(INERT_COLOR);
      else {
        particleGasColor(ggT, p.colors[0]);
        particleGasColor(ggT, p.colors[1]);
        particleGasColor(s.Tte, p.colors[2]);
      }
      if (s.greenGG > 0.01) for (const c of p.colors) c.lerp(GREEN, clamp01(s.greenGG * 2));
    }
    this.duct.density = ggOn ? 0.8 : 0;
    this.duct.speed = pace * (ggOn ? 0.3 + 0.9 * Math.max(qg, helium ? 0.3 : 0) : 0);
    if (helium) for (const c of this.duct.colors) c.set(INERT_COLOR);
    else {
      particleGasColor(s.Tte, this.duct.colors[0]);
      particleGasColor(s.Tte * 0.9, this.duct.colors[1]);
      // the gas is fuel-rich and dark: darken it toward soot
      for (const c of this.duct.colors) c.lerp(tmp.set(0x2a2622), 0.35);
    }

    // helium for the spin start and the run tanks, nitrogen through the dome
    this.spin.density = s.wSpin > 0.02 ? 0.9 : 0;
    this.spin.speed = pace * (0.3 + 0.8 * clamp01(s.wSpin / 1.5));
    const purging = s.inputs.purge > 0.5;
    this.purge.density = purging ? 0.9 : 0;
    this.purge.speed = pace * 0.5;
    const pressing = s.inputs.press > 0.5 && s.pHe > 2e6;
    // the helium flows while the tanks are being brought up to pressure or the engine is drawing them down
    const drawing = clamp01((ox + fu) / (SIZING.mo + SIZING.mf));
    const filling = s.pTankO < 3.4e5 || s.pTankF < 2.9e5;
    set(this.press, pressing ? 0.85 : 0, pace * (pressing ? (filling ? 0.6 : 0.05 + 0.5 * drawing) : 0));
  }
}
