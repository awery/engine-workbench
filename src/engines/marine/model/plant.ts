import * as THREE from 'three';
import { box, cylinder, extrude, hollow, merge, rodBetween, subtract, sweepPipe, sweepRod, v3 } from '../../../core/geom';
import * as locoEngine from '../../locomotive/model/engine';
import * as locoLayout from '../../locomotive/model/layout';
import * as locoMoving from '../../locomotive/model/moving';
import { CYL_Z } from '../params';
import { latheY, latheZ, polygon } from './engine';
import * as L from './layout';

/**
 * What stands round the engine: the two receivers, the turbocharger with its
 * air cooler and the auxiliary blowers, the pumps, coolers and air bottles on
 * the tank top, and the piece of ship it all stands on. True metres.
 */

const Y = L.Y;
const Z = L.Z;

// ───────────────────────────── scavenge air and exhaust ─────────────────────────────

/** The scavenge air receiver, and the six short ducts from it into the cylinder frame. */
export function scavengeReceiverGeometry(): { drum: THREE.BufferGeometry; ducts: THREE.BufferGeometry } {
  const S = L.SCAV;
  const D = L.BLOCK.door;
  const pipe = sweepPipe([v3(S.x, S.y, S.z0), v3(S.x, S.y, S.z1)], S.r, S.r - S.wall, 1, 48);
  const openings = CYL_Z.map((z) => box(0.36, D.y1 - D.y0, 2 * D.half).translate(S.x + S.r - 0.06, (D.y0 + D.y1) / 2, z));
  const cap = cylinder(S.r - 0.0005, S.wall, 'z', 48).translate(S.x, S.y, S.z1 - S.wall / 2);
  // a duct: a rectangular tube lying across the engine
  const t = 0.02;
  const shape = polygon([
    [-D.half - t, D.y0 - t],
    [D.half + t, D.y0 - t],
    [D.half + t, D.y1 + t],
    [-D.half - t, D.y1 + t],
  ]);
  const hole = new THREE.Path();
  hole.moveTo(-D.half, D.y0);
  hole.lineTo(-D.half, D.y1);
  hole.lineTo(D.half, D.y1);
  hole.lineTo(D.half, D.y0);
  hole.closePath();
  shape.holes.push(hole);
  const x0 = S.x + S.r - 0.1;
  const duct = extrude(shape, -L.BLOCK.half - 0.0003 - x0, 0, 4)
    .rotateY(Math.PI / 2)
    .translate(x0, 0, 0);
  return { drum: merge([subtract(pipe, merge(openings)), cap]), ducts: merge(CYL_Z.map((z) => duct.clone().translate(0, 0, z))) };
}

/** Radius of the turbine's gas inlet. */
const TURBINE_INLET = (locoLayout.EXH_MANIFOLD.r - 0.012) * L.TURBO.k;

/** The exhaust receiver: wide enough to smooth six blows a turn into a steady stream for the turbine. */
export function exhaustReceiverGeometry(): { drum: THREE.BufferGeometry; posts: THREE.BufferGeometry } {
  const E = L.EXH;
  const pipe = sweepPipe([v3(E.x, E.y, E.z0), v3(E.x, E.y, E.z1)], E.r, E.r - E.wall, 1, 48);
  const openings = CYL_Z.map((z) => cylinder(L.HOUSING.portR + 0.0205, 0.4, 'x', 24).translate(E.x + E.r - 0.1, E.y - 0.01, z));
  const cap = cylinder(E.r - 0.0005, E.wall, 'z', 48).translate(E.x, E.y, E.z1 - E.wall / 2);
  const zi = L.TURBO.inlet + 0.0003;
  const cone = latheZ([
    [E.z0 - 0.0003, E.r - E.wall],
    [E.z0 - 0.0003, E.r],
    [zi, TURBINE_INLET + 0.024],
    [zi, TURBINE_INLET],
  ]).translate(E.x, E.y, 0);
  const S = L.SCAV;
  const y0 = S.y + S.r + 0.0003;
  const y1 = E.y - E.r - 0.0003;
  const posts = [-1.76, 0, 1.76].map((z) => box(0.14, y1 - y0, 0.14).translate(E.x, (y0 + y1) / 2, z));
  return { drum: merge([subtract(pipe, merge(openings)), cap, cone]), posts: merge(posts) };
}

/** A part of the locomotive's turbocharger, made half as big again and turned to face aft on this engine's exhaust side. */
function borrowed(g: THREE.BufferGeometry, onAxis = false): THREE.BufferGeometry {
  const T = L.TURBO;
  return g
    .clone()
    .translate(0, onAxis ? 0 : -locoLayout.TURBO.y, -T.from)
    .scale(T.k, T.k, T.k)
    .rotateY(Math.PI)
    .translate(onAxis ? 0 : T.x, onAxis ? 0 : T.y, T.inlet);
}

export function turboCasingGeometry(): { turbine: THREE.BufferGeometry; nozzles: THREE.BufferGeometry; bearing: THREE.BufferGeometry; compressor: THREE.BufferGeometry; filter: THREE.BufferGeometry; filterEnd: THREE.BufferGeometry; foot: THREE.BufferGeometry } {
  const c = locoEngine.turboCasingGeometry();
  const b = locoLayout.TURBO.bearing;
  const z = (L.turboZ(b[0]) + L.turboZ(b[1])) / 2;
  const y0 = L.COOLER.y1 + 0.0003;
  const y1 = L.TURBO.y - 0.2 * L.TURBO.k + 0.03;
  const foot = box(0.5, y1 - y0, 0.2).translate(L.TURBO.x, (y0 + y1) / 2, z);
  return { turbine: borrowed(c.turbine), nozzles: borrowed(c.nozzles), bearing: borrowed(c.bearing), compressor: borrowed(c.compressor), filter: borrowed(c.filter), filterEnd: borrowed(c.filterEnd), foot };
}

/** The turbocharger's rotor, about its own axis. */
export function turboRotorGeometry(): { shaft: THREE.BufferGeometry; turbine: THREE.BufferGeometry; impeller: THREE.BufferGeometry } {
  const r = locoMoving.turboRotorGeometry();
  return { shaft: borrowed(r.shaft, true), turbine: borrowed(r.turbine, true), impeller: borrowed(r.impeller, true) };
}

/** The uptake from the turbine to the funnel. */
export function uptakeGeometry(): { pipe: THREE.BufferGeometry; silencer: THREE.BufferGeometry } {
  const s = locoEngine.stackGeometry();
  return { pipe: borrowed(s.pipe), silencer: borrowed(s.silencer) };
}

/** Where along the engine the compressor delivers, straight down into the cooler. */
export const COMPRESSOR_Z = L.turboZ((locoLayout.TURBO.volute[0] + locoLayout.TURBO.volute[1]) / 2);
export const UPTAKE_Z = L.turboZ(locoLayout.TURBO.stackZ);
export const UPTAKE_TOP = L.TURBO.y + (locoLayout.STACK.top - locoLayout.TURBO.y) * L.TURBO.k;
export const FILTER_Z = L.turboZ(locoLayout.TURBO.filter[1]);

/**
 * The air cooler: the compressor's hot air goes down through a block of finned
 * tubes with sea water in them, and collects underneath, where the auxiliary
 * blowers and the scavenge air receiver draw from.
 */
export function airCoolerGeometry(): { casing: THREE.BufferGeometry; core: THREE.BufferGeometry; neck: THREE.BufferGeometry } {
  const C = L.COOLER;
  const S = L.SCAV;
  const w = C.x1 - C.x0;
  const h = C.y1 - C.y0;
  const d = C.z1 - C.z0;
  const at: [number, number, number] = [(C.x0 + C.x1) / 2, (C.y0 + C.y1) / 2, (C.z0 + C.z1) / 2];
  const shell = hollow(box(w, h, d).translate(...at), box(w - 2 * C.wall, h - 2 * C.wall, d - 2 * C.wall).translate(...at));
  const top = cylinder(C.neckR - 0.02, 0.2, 'y', 24).translate(L.TURBO.x, C.y1, COMPRESSOR_Z);
  const out = cylinder(S.r - S.wall, 0.2, 'z', 40).translate(S.x, S.y, C.z1);
  const casing = subtract(shell, merge([top, out]));
  const plates: THREE.BufferGeometry[] = [];
  const n = 22;
  const cw = w - 2 * C.wall - 0.04;
  for (let k = 0; k < n; k++) plates.push(box(0.012, C.core[1] - C.core[0], d - 2 * C.wall - 0.04).translate(C.x0 + C.wall + 0.02 + 0.006 + (k * (cw - 0.012)) / (n - 1), (C.core[0] + C.core[1]) / 2, at[2]));
  const neck = sweepPipe([v3(L.TURBO.x, L.TURBO.y - locoLayout.TURBO.voluteR * L.TURBO.k + 0.04, COMPRESSOR_Z), v3(L.TURBO.x, C.y1 + 0.0003, COMPRESSOR_Z)], C.neckR, C.neckR - 0.02, 1, 24);
  return { casing, core: merge(plates), neck };
}

/** The electric motors of the two auxiliary blowers, on the back of the cooler. */
export function blowerMotorGeometry(): THREE.BufferGeometry {
  const B = L.BLOWER;
  const [z0, z1] = B.motor;
  const parts: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    parts.push(cylinder(B.motorR, z1 - z0, 'z', 24).translate(L.SCAV.x + s * B.dx, L.SCAV.y, (z0 + z1) / 2));
    parts.push(box(0.12, 0.1, 0.16).translate(L.SCAV.x + s * B.dx, L.SCAV.y + B.motorR + 0.04, (z0 + z1) / 2));
  }
  return merge(parts);
}

// ───────────────────────────── the ship round the engine ─────────────────────────────

/** How far above the bench's floor whatever stands on it begins, m. */
const FLOOR_GAP = 0.004;

export function tankTopGeometry(): THREE.BufferGeometry {
  const T = L.TANK_TOP;
  // a hair above the bench's floor: seen from inside through a cut, an underside level with the floor flickers
  const y0 = Y.floor + FLOOR_GAP;
  const h = Y.tankTop - y0;
  return box(T.x1 - T.x0, h, T.z1 - T.z0).translate((T.x0 + T.x1) / 2, y0 + h / 2, (T.z0 + T.z1) / 2);
}

/** The bearing that carries the shaft where it leaves the hull. */
export function sternBearingGeometry(): THREE.BufferGeometry {
  const r = L.SHAFT.r + 0.0006;
  const ring = latheZ([
    [Z.stern - 0.35, r],
    [Z.stern - 0.35, 0.42],
    [Z.stern + 0.35, 0.42],
    [Z.stern + 0.35, r],
  ]);
  const y0 = Y.floor + FLOOR_GAP;
  const h = -0.38 - y0;
  return merge([ring, box(1.0, h, 0.5).translate(0, y0 + h / 2, Z.stern), box(1.6, 0.12, 0.5003).translate(0, y0 + 0.06, Z.stern)]);
}

/** The gallery along the camshaft side, from which the fuel pumps are reached. */
export function galleryGeometry(): { deck: THREE.BufferGeometry; rails: THREE.BufferGeometry } {
  const G = L.GALLERY;
  const deck = [box(G.x1 - G.x0, 0.04, G.z1 - G.z0).translate((G.x0 + G.x1) / 2, G.y + 0.02, (G.z0 + G.z1) / 2)];
  // brackets from the frame box
  for (const z of [-2.2, -0.88, 0.88, 2.2]) {
    const s = polygon([
      [G.x0, G.y - 0.0003],
      [G.x1 - 0.1, G.y - 0.0003],
      [G.x0, G.y - 0.75],
    ]);
    deck.push(extrude(s, 0.03, 0, 4).translate(0, 0, z - 0.015));
  }
  const rails: THREE.BufferGeometry[] = [];
  const x = G.x1 - 0.03;
  const y0 = G.y + 0.04;
  for (let z = G.z0 + 0.02; z <= G.z1 - 0.01; z += (G.z1 - G.z0 - 0.04) / 4) rails.push(cylinder(0.022, G.rail, 'y', 8).translate(x, y0 + G.rail / 2, z));
  for (const h of [0.55, G.rail]) rails.push(rodBetween(v3(x, y0 + h, G.z0), v3(x, y0 + h, G.z1), 0.02, 8));
  return { deck: merge(deck), rails: merge(rails) };
}

// ───────────────────────────── starting air ─────────────────────────────

/** A starting air bottle: thirty bar in three cubic metres of steel. */
export function airBottleGeometry(): THREE.BufferGeometry {
  const B = L.BOTTLE;
  const h = B.height;
  // a pressure vessel: a shell some 35 mm thick with dished ends
  const w = 0.035;
  const bottle = hollow(
    latheY(
      [
        [0.1, 0],
        [0.14, 0.3],
        [0.26, 0.45],
        [0.42, B.r],
        [h - 0.32, B.r],
        [h - 0.16, 0.45],
        [h - 0.04, 0.3],
        [h, 0.12],
        [h + 0.12, 0.12],
        [h + 0.12, 0],
      ],
      36,
    ),
    latheY(
      [
        [0.1 + w, 0],
        [0.14 + w, 0.3 - w * 0.4],
        [0.26 + w * 0.8, 0.45 - w * 0.8],
        [0.42 + w * 0.4, B.r - w],
        [h - 0.32 - w * 0.4, B.r - w],
        [h - 0.16 - w * 0.8, 0.45 - w * 0.8],
        [h - 0.04 - w, 0.3 - w * 0.4],
        [h - 0.04, 0],
      ],
      36,
    ),
  );
  const skirt = latheY(
    [
      [0, 0.36],
      [0, 0.4],
      [0.3, 0.4],
      [0.3, 0.36],
    ],
    28,
  );
  const one = merge([bottle, skirt]);
  return merge(B.z.map((z) => one.clone().translate(B.x, Y.tankTop + 0.0003, z)));
}
export const BOTTLE_TOP = Y.tankTop + L.BOTTLE.height + 0.1;

export function compressorGeometry(): THREE.BufferGeometry {
  const C = L.COMPRESSOR;
  const y = Y.tankTop + 0.0003;
  return merge([
    box(0.9, 0.12, 1.3).translate(C.x, y + 0.06, C.z),
    box(0.5, 0.6, 0.45).translate(C.x, y + 0.42, C.z + 0.3),
    cylinder(0.14, 0.5, 'y', 18).translate(C.x - 0.1, y + 0.95, C.z + 0.3),
    cylinder(0.14, 0.5, 'y', 18).translate(C.x + 0.12, y + 0.95, C.z + 0.3),
    cylinder(0.22, 0.55, 'z', 22).translate(C.x, y + 0.36, C.z - 0.3),
    cylinder(0.3, 0.06, 'z', 24).translate(C.x, y + 0.42, C.z + 0.02),
  ]);
}

/** Starting air on its way: from each bottle to the main starting valve, from there up to the engine, and from the compressors back to the bottles. */
export function airPipePaths(): { supply: THREE.Vector3[][]; riser: THREE.Vector3[]; charge: THREE.Vector3[] } {
  const B = L.BOTTLE;
  const V = L.AIR_VALVE;
  const A = L.AIR_MAIN;
  const supply = B.z.map((z) => [v3(B.x, BOTTLE_TOP, z), v3(B.x - 0.25, BOTTLE_TOP + 0.45, z + 0.1), v3(2.5, V.y + 0.1, 2.75), V.clone()]);
  const riser = [V.clone(), v3(1.35, 3.7, 3.12), v3(1.05, 5.5, 3.12), v3(A.x, A.y - 0.1, 3.08), v3(A.x, A.y, Z.fore + 0.3)];
  const charge = [v3(L.COMPRESSOR.x + 0.12, Y.tankTop + 1.2, L.COMPRESSOR.z + 0.3), v3(3.6, Y.tankTop + 2.4, 0.75), v3(B.x + 0.3, BOTTLE_TOP + 0.3, B.z[1] - 0.05), v3(B.x, BOTTLE_TOP, B.z[1])];
  return { supply, riser, charge };
}
export function airPipeGeometry(): THREE.BufferGeometry {
  const p = airPipePaths();
  return merge([...p.supply.map((s) => sweepRod(s, 0.045, 30, 10)), sweepRod(p.riser, 0.045, 36, 10), sweepRod(p.charge, 0.025, 24, 8)]);
}

/** The main starting valve: nothing reaches the engine until it is opened. */
export function airValveGeometry(): { body: THREE.BufferGeometry; wheel: THREE.BufferGeometry } {
  const V = L.AIR_VALVE;
  const body = merge([new THREE.SphereGeometry(0.13, 20, 14), cylinder(0.05, 0.3, 'y', 12).translate(0, 0.2, 0)]).translate(V.x, V.y, V.z);
  const wheel = merge([new THREE.TorusGeometry(0.15, 0.018, 8, 28).rotateX(Math.PI / 2), box(0.3, 0.02, 0.03), box(0.03, 0.02, 0.3)]).translate(V.x, V.y + 0.36, V.z);
  return { body, wheel };
}

// ───────────────────────────── oil, fuel and water ─────────────────────────────

/** A pump with its electric motor standing on it. */
function verticalPump(x: number, z: number): { pump: THREE.BufferGeometry; motor: THREE.BufferGeometry } {
  const y = Y.tankTop + 0.0003;
  const pump = latheY(
    [
      [0, 0],
      [0, 0.34],
      [0.08, 0.34],
      [0.08, 0.28],
      [0.5, 0.28],
      [0.56, 0.14],
      [0.72, 0.14],
      [0.72, 0],
    ],
    28,
  ).translate(x, y, z);
  const motor = latheY(
    [
      [0.7203, 0],
      [0.7203, 0.24],
      [1.5, 0.24],
      [1.56, 0.18],
      [1.56, 0],
    ],
    28,
  ).translate(x, y, z);
  return { pump, motor };
}
export const oilPumpGeometry = () => verticalPump(L.OIL_PUMP.x, L.OIL_PUMP.z);
export const waterPumpGeometry = () => verticalPump(L.WATER_PUMP.x, L.WATER_PUMP.z);

export function oilFilterGeometry(): THREE.BufferGeometry {
  const F = L.OIL_FILTER;
  return latheY(
    [
      [0, 0],
      [0, 0.16],
      [0.12, 0.22],
      [1.0, 0.22],
      [1.0, 0.26],
      [1.06, 0.26],
      [1.1, 0.1],
      [1.1, 0],
    ],
    28,
  ).translate(F.x, Y.tankTop + 0.0003, F.z);
}

/** A cooler: a shell full of tubes with sea water in them, lying along the engine. */
function shellCooler(x: number, y: number, r: number, z0: number, z1: number): THREE.BufferGeometry {
  const shell = latheZ(
    [
      [z0, 0],
      [z0 + 0.06, r * 0.8],
      [z0 + 0.16, r],
      [z0 + 0.2, r],
      [z0 + 0.2, r + 0.035],
      [z0 + 0.24, r + 0.035],
      [z0 + 0.24, r],
      [z1 - 0.24, r],
      [z1 - 0.24, r + 0.035],
      [z1 - 0.2, r + 0.035],
      [z1 - 0.2, r],
      [z1 - 0.16, r],
      [z1 - 0.06, r * 0.8],
      [z1, 0],
    ],
    32,
  ).translate(x, y, 0);
  const h = y - r + 0.04 - Y.tankTop;
  const saddles = [z0 + 0.45, z1 - 0.45].map((z) => box(r * 1.5, h, 0.1).translate(x, Y.tankTop + 0.0003 + h / 2, z));
  return merge([shell, ...saddles]);
}
export const oilCoolerGeometry = (): THREE.BufferGeometry => shellCooler(L.OIL_COOLER.x, L.OIL_COOLER.y, L.OIL_COOLER.r, L.OIL_COOLER.z0, L.OIL_COOLER.z1);

/** Oil on its way: out of the bedplate to the pump, through cooler and filter, and into the main pipe along the engine. */
export function oilPipePaths(): THREE.Vector3[][] {
  const P = L.OIL_PUMP;
  const C = L.OIL_COOLER;
  const F = L.OIL_FILTER;
  const M = L.OIL_MAIN;
  const y = Y.tankTop;
  return [
    [v3(L.BED.half - 0.02, y + 0.32, P.z), v3(2.05, y + 0.3, P.z), v3(P.x - 0.27, y + 0.3, P.z)],
    [v3(P.x + 0.27, y + 0.3, P.z), v3(3.0, y + 0.4, P.z + 0.25), v3(C.x, C.y, C.z1 + 0.2), v3(C.x, C.y, C.z1 - 0.02)],
    [v3(C.x, C.y, C.z0 + 0.02), v3(C.x - 0.05, C.y, C.z0 - 0.22), v3(2.85, y + 0.6, C.z0 + 0.1), v3(F.x, y + 0.6, F.z - 0.21)],
    [v3(F.x - 0.21, y + 0.75, F.z), v3(2.15, -0.4, F.z), v3(M.x, M.y, F.z)],
  ];
}
export function oilPipeGeometry(): THREE.BufferGeometry {
  const M = L.OIL_MAIN;
  const parts = oilPipePaths().map((p) => sweepRod(p, 0.07, 24, 12));
  parts.push(rodBetween(v3(M.x, M.y, Z.aft + 0.1), v3(M.x, M.y, Z.fore + 0.05), M.r, 14));
  for (const z of L.MAIN_Z) parts.push(rodBetween(v3(M.x, M.y, z), v3(L.BED.half - 0.02, M.y + 0.08, z), 0.035, 10));
  return merge(parts);
}

/** The fuel supply unit: pumps, a heater and filters that keep fuel going round past the injection pumps. */
export function fuelUnitGeometry(): THREE.BufferGeometry {
  const F = L.FUEL_UNIT;
  const y = Y.tankTop + 0.0003;
  return merge([
    box(1.0, 0.1, 1.3).translate(F.x, y + 0.05, F.z),
    box(0.55, 0.85, 0.5).translate(F.x + 0.1, y + 0.525, F.z - 0.3),
    cylinder(0.17, 0.9, 'y', 20).translate(F.x - 0.2, y + 0.55, F.z + 0.3),
    cylinder(0.17, 0.9, 'y', 20).translate(F.x + 0.22, y + 0.55, F.z + 0.3),
    cylinder(0.13, 0.5, 'z', 18).translate(F.x - 0.3, y + 0.3, F.z - 0.3),
  ]);
}
export function fuelSupplyPath(): THREE.Vector3[] {
  const F = L.FUEL_UNIT;
  const M = L.FUEL_MAIN;
  return [v3(F.x - 0.2, Y.tankTop + 1.0, F.z + 0.3), v3(2.5, 1.5, -3.45), v3(2.1, 4.2, -3.4), v3(2.02, 5.05, -3.0), v3(1.8, 5.2, -2.6), v3(M.x + 0.02, M.y, Z.aft + 0.2)];
}
export const fuelSupplyGeometry = (): THREE.BufferGeometry => sweepRod(fuelSupplyPath(), 0.035, 40, 10);

/** The jacket water cooler: a stack of plates with sea water on the other side of each. */
export function waterCoolerGeometry(): THREE.BufferGeometry {
  const W = L.WATER_COOLER;
  const y = Y.tankTop + 0.0003;
  const parts = [box(0.6, 0.1, 1.2).translate(W.x, y + 0.05, W.z), box(0.5, 1.25, 0.08).translate(W.x, y + 0.725, W.z - 0.45), box(0.5, 1.25, 0.08).translate(W.x, y + 0.725, W.z + 0.45)];
  for (let k = 0; k < 14; k++) parts.push(box(0.44, 1.1, 0.04).translate(W.x, y + 0.7, W.z - 0.38 + (k * 0.76) / 13));
  return merge(parts);
}

/** The preheater: it keeps the jackets warm in port, so the engine is never started cold. */
export function preheaterGeometry(): THREE.BufferGeometry {
  const P = L.PREHEATER;
  return shellCooler(P.x, P.y, P.r, P.z0, P.z1);
}

/** Jacket water on its way: hot from the engine down to the cooler, to the pump, through the preheater and back up. */
export function waterPipePaths(): { hot: THREE.Vector3[]; toPump: THREE.Vector3[]; toHeater: THREE.Vector3[]; cold: THREE.Vector3[] } {
  const O = L.WATER_OUT;
  const I = L.WATER_IN;
  const C = L.WATER_COOLER;
  const P = L.WATER_PUMP;
  const H = L.PREHEATER;
  const y = Y.tankTop;
  return {
    hot: [v3(O.x, O.y, Z.fore + 0.25), v3(-0.95, 6.5, 3.08), v3(-2.0, 3.0, 3.14), v3(-2.85, 0.2, 2.0), v3(-2.9, y + 1.1, 0.9), v3(C.x - 0.2, y + 1.0, C.z + 0.5)],
    toPump: [v3(C.x, y + 0.3, C.z + 0.5), v3(C.x, y + 0.25, P.z - 0.6), v3(P.x, y + 0.3, P.z - 0.27)],
    toHeater: [v3(P.x, y + 0.3, P.z + 0.27), v3(P.x, y + 0.5, H.z0 - 0.15), v3(H.x, H.y, H.z0 + 0.02)],
    cold: [v3(H.x, H.y, H.z1 - 0.02), v3(H.x + 0.1, H.y + 0.6, H.z1 + 0.28), v3(-1.6, 4.0, 3.24), v3(-1.1, 5.45, 3.05), v3(I.x, I.y, Z.fore + 0.25)],
  };
}
export function waterPipeGeometry(): { hot: THREE.BufferGeometry; cold: THREE.BufferGeometry } {
  const p = waterPipePaths();
  return { hot: sweepRod(p.hot, 0.06, 60, 12), cold: merge([sweepRod(p.toPump, 0.06, 20, 12), sweepRod(p.toHeater, 0.06, 16, 12), sweepRod(p.cold, 0.06, 50, 12)]) };
}

/** The turning gear: an electric motor that can turn the whole engine once in ten minutes, for work inside it. */
export function turningGearGeometry(): THREE.BufferGeometry {
  const T = L.TURNING_GEAR;
  const at = L.turningPinionAt();
  const z0 = T.rest - 0.12;
  const h = at.y - T.bodyR - Y.tankTop;
  return merge([
    cylinder(T.bodyR, 0.9, 'z', 24).translate(at.x, at.y, z0 - 0.45),
    cylinder(0.05, 0.3, 'z', 12).translate(at.x, at.y, z0 + 0.1),
    box(0.55, h, 0.7).translate(at.x, Y.tankTop + 0.0003 + h / 2, z0 - 0.45),
  ]);
}
