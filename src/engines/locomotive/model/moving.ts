import * as THREE from 'three';
import { box, circleHole, coilSpring, cylinder, extrude, gear, merge, v3 } from '../../../core/geom';
import { DEG } from '../../../core/mathx';
import { BANK, COMPRESSION_HEIGHT, CRANK_R, CYL_Z, EXHAUST, INTAKE, N_CYL, PIN_PHASE, PIN_Z, ROD, type ValveSpec, valveLift } from '../params';
import { latheX, latheZ } from './engine';
import * as L from './layout';

/** The parts that move: crankshaft, rods, pistons, valve gear, gears and rotors. True metres. */

// ───────────────────────────── crankshaft ─────────────────────────────

export const WEB = { thick: 0.062, counterR: 0.275 };

/** One crank web with its counterweight, the pin toward +X. */
function webShape(): THREE.Shape {
  const s = new THREE.Shape();
  const half = 62 * DEG;
  s.absarc(CRANK_R, 0, 0.11, -Math.PI / 2, Math.PI / 2, false);
  s.lineTo(WEB.counterR * Math.cos(Math.PI - half), WEB.counterR * Math.sin(Math.PI - half));
  s.absarc(0, 0, WEB.counterR, Math.PI - half, Math.PI + half, false);
  s.closePath();
  return s;
}

/** The crankshaft: seven main journals and six pins, each pin shared by the two cylinders that face each other. */
export function crankshaftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const z of L.MAIN_Z) parts.push(cylinder(L.MAIN.r, L.MAIN.length, 'z', 40).translate(0, 0, z));
  const web = extrude(webShape(), WEB.thick, 0.004, 28).translate(0, 0, -WEB.thick / 2);
  for (let j = 0; j < PIN_Z.length; j++) {
    const a = PIN_PHASE[j];
    const zc = PIN_Z[j];
    parts.push(cylinder(L.PIN.r, L.PIN.length, 'z', 36).translate(CRANK_R * Math.cos(a), CRANK_R * Math.sin(a), zc));
    for (const s of [-1, 1]) parts.push(web.clone().rotateZ(a).translate(0, 0, zc + s * (L.PIN.length / 2 + WEB.thick / 2 - 0.0005)));
  }
  // the nose that carries the damper, and the flange the flywheel is bolted to
  const front = L.MAIN_Z[0] + L.MAIN.length / 2;
  parts.push(cylinder(0.08, 1.52 - front, 'z', 28).translate(0, 0, (1.52 + front) / 2));
  const back = L.MAIN_Z[L.MAIN_Z.length - 1] - L.MAIN.length / 2;
  parts.push(cylinder(0.1, back - (L.FLYWHEEL.z + 0.03), 'z', 28).translate(0, 0, (back + L.FLYWHEEL.z + 0.03) / 2));
  return merge(parts);
}

export function damperGeometry(): THREE.BufferGeometry {
  return latheZ([
    [1.44, 0.0805],
    [1.44, 0.17],
    [1.5, 0.17],
    [1.5, 0.11],
    [1.52, 0.11],
    [1.52, 0.0805],
  ]);
}

export function flywheelGeometry(): { disc: THREE.BufferGeometry; ring: THREE.BufferGeometry } {
  const F = L.FLYWHEEL;
  const disc = latheZ([
    [F.z - 0.03, 0],
    [F.z - 0.03, F.r],
    [F.z + 0.03, F.r],
    [F.z + 0.03, 0.2],
    [F.z + 0.015, 0.16],
    [F.z + 0.015, 0],
  ]);
  const ring = gear(F.teeth, F.ringR, F.width, F.r + 0.0003).translate(0, 0, F.z);
  return { disc, ring };
}

// ───────────────────────────── rods and pistons ─────────────────────────────

/** A connecting rod: big end at the origin, small end at x = ROD. Two of them sit side by side on each pin. */
export function rodGeometry(): THREE.BufferGeometry {
  const R1 = 0.118;
  const R2 = 0.068;
  const a = 0.45;
  const b = 0.6;
  const s = new THREE.Shape();
  s.absarc(0, 0, R1, a, 2 * Math.PI - a, false);
  s.absarc(ROD, 0, R2, -(Math.PI - b), Math.PI - b, false);
  s.closePath();
  s.holes.push(circleHole(0, 0, L.PIN.r + 0.0005));
  s.holes.push(circleHole(ROD, 0, 0.0455));
  const t = 0.07;
  return extrude(s, t, 0.004, 32).translate(0, 0, -t / 2);
}

export const PISTON = {
  height: 0.28,
  r: L.RB - 0.0008,
  /** the crown from the middle outward, as [x, radius]: a cone, a deep trough round it, and shallow reliefs for the valves */
  bowl: [
    [-0.014, 0],
    [-0.046, 0.048],
    [-0.046, 0.066],
    [-0.02, 0.08],
    [-0.005, 0.086],
    [-0.005, 0.104],
    [0, 0.106],
  ] as [number, number][],
};

/** The piston, crown at x = 0: a deep bowl for the fuel to burn in, and a long skirt. */
export function pistonGeometry(): THREE.BufferGeometry {
  const P = PISTON;
  return latheX(
    [
      ...P.bowl,
      [0, P.r],
      [-P.height, P.r],
      [-P.height, 0.098],
      [-0.1, 0.098],
      [-0.075, 0.07],
      [-0.068, 0],
    ],
    56,
  );
}

export function ringsGeometry(): THREE.BufferGeometry {
  const ring = (x: number, h: number) =>
    latheX(
      [
        [x, PISTON.r - 0.004],
        [x, L.RB - 0.0002],
        [x + h, L.RB - 0.0002],
        [x + h, PISTON.r - 0.004],
      ],
      56,
    );
  return merge([ring(-0.034, 0.006), ring(-0.052, 0.006), ring(-0.07, 0.006), ring(-0.25, 0.009)]);
}

export function pistonPinGeometry(): THREE.BufferGeometry {
  return cylinder(0.045, 0.198, 'z', 24).translate(-COMPRESSION_HEIGHT, 0, 0);
}

/** The gas the piston sweeps: a tube one metre long from x = 0, to be stretched; open below, where the bowl's gas joins it. */
export function sweptGasGeometry(): THREE.BufferGeometry {
  const r = L.RB - 0.0006;
  const rim = PISTON.bowl[PISTON.bowl.length - 1][1];
  const tube = new THREE.CylinderGeometry(r, r, 1, 44, 1, true).rotateZ(-Math.PI / 2).translate(0.5, 0, 0);
  const top = new THREE.CircleGeometry(r, 44).rotateY(Math.PI / 2).translate(1, 0, 0);
  const shelf = new THREE.RingGeometry(rim, r, 44).rotateY(Math.PI / 2);
  return merge([tube, top, shelf]);
}

/** The gas in the piston's bowl, which travels with the piston. */
export function bowlGasGeometry(): THREE.BufferGeometry {
  const lift = 0.0006;
  const pts = PISTON.bowl.map(([x, r]) => new THREE.Vector2(r, x + lift));
  return new THREE.LatheGeometry(pts, 44).rotateZ(-Math.PI / 2);
}

// ───────────────────────────── valves and their gear ─────────────────────────────

/** A valve, face at x = 0 and stem toward +X. */
export function valveGeometry(spec: ValveSpec): THREE.BufferGeometry {
  const r = spec.dia / 2;
  const V = L.VALVE;
  // the back of the head has to pass into the throat of its port
  const throat = (spec === INTAKE ? L.PORT.rIntake : L.PORT.rExhaust) - 0.002;
  return latheX(
    [
      [0, 0],
      [0, r],
      [0.004, r],
      [0.0076, throat],
      [0.022, 0.014],
      [0.04, V.stem],
      [V.length, V.stem],
      [V.length, 0],
    ],
    28,
  );
}

export function valveSpringGeometry(): THREE.BufferGeometry {
  return coilSpring(0.02, 0.0036, 6, L.VALVE.springLength);
}

export function retainerGeometry(): THREE.BufferGeometry {
  return latheX(
    [
      [0, L.VALVE.stem + 0.0004],
      [0, 0.025],
      [0.008, 0.025],
      [0.008, L.VALVE.stem + 0.0004],
    ],
    18,
  );
}

/** The bridge that lets one rocker open two valves, its underside at x = 0. */
export function bridgeGeometry(): THREE.BufferGeometry {
  return merge([box(L.BRIDGE.thick, 2 * L.VALVE.dy + 0.03, 0.026).translate(L.BRIDGE.thick / 2, 0, 0)]);
}

/** A rocker, pivot at the origin: +Y to the valves, -Y to the push rod. */
export function rockerGeometry(): THREE.BufferGeometry {
  const R = L.ROCKER;
  const s = new THREE.Shape();
  const pts: [number, number][] = [
    [-R.cup, -R.armRod - 0.014],
    [0.012, -R.armRod - 0.014],
    [0.03, -0.035],
    [0.036, 0],
    [0.03, 0.035],
    [0.012, R.armValve + 0.012],
    [-R.pad, R.armValve + 0.012],
    [-R.pad, R.armValve - 0.014],
    [-0.026, 0.03],
    [-0.026, -0.03],
    [-R.cup, -R.armRod + 0.014],
  ];
  pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  s.holes.push(circleHole(0, 0, 0.016));
  return extrude(s, 0.028, 0.002, 16).translate(0, 0, -0.014);
}

/** Length of a push rod, from its seat in the lifter to the cup of the rocker. */
export const PUSHROD_LENGTH = L.ROCKER.pivotX - L.ROCKER.cup - (L.CAM.x + L.CAM.baseR + L.CAM.rollerR + L.LIFTER.seat);

/** A push rod from the origin along +X. */
export function pushRodGeometry(): THREE.BufferGeometry {
  const len = PUSHROD_LENGTH;
  return latheX(
    [
      [0, 0],
      [0.004, 0.007],
      [0.02, 0.011],
      [len - 0.02, 0.011],
      [len - 0.004, 0.007],
      [len, 0],
    ],
    12,
  );
}

/** A cam follower: a roller in a fork, the roller's centre at the origin and the push rod's seat toward +X. */
export function lifterGeometry(): THREE.BufferGeometry {
  return merge([cylinder(L.CAM.rollerR, 0.022, 'z', 20), cylinder(0.019, L.LIFTER.height, 'x', 16).translate(L.LIFTER.seat - L.LIFTER.height / 2 + 0.008, 0, 0)]);
}

/** The follower of an injection pump, with the rod that carries the cam's lift up to the plunger. */
export function pumpTappetGeometry(): THREE.BufferGeometry {
  const top = L.FRAME.deck1 - 0.006 - L.PUMP_CAM.lift - (L.CAM.x + L.CAM.baseR + L.CAM.rollerR);
  return merge([lifterGeometry(), cylinder(0.012, top - 0.05, 'x', 12).translate((top + 0.05) / 2, 0, 0)]);
}

/** How far a follower stands off its cam's base circle at a cycle angle, m. */
export function tappetLift(spec: ValveSpec, cycleDeg: number): number {
  const a = ((cycleDeg % 720) + 720) % 720;
  return valveLift(spec, a) * (spec === L.PUMP_CAM ? 1 : L.ROCKER_RATIO);
}

function lobeGeometry(spec: ValveSpec, angle: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const n = 90;
  const peak = L.lobePeak(spec);
  for (let k = 0; k < n; k++) {
    const d = (k / n) * 2 * Math.PI - Math.PI;
    const r = L.CAM.baseR + tappetLift(spec, peak + (2 * d) / DEG);
    const x = r * Math.cos(angle + d);
    const y = r * Math.sin(angle + d);
    if (k) s.lineTo(x, y);
    else s.moveTo(x, y);
  }
  s.closePath();
  return extrude(s, L.CAM.lobeW, 0, 4).translate(0, 0, -L.CAM.lobeW / 2);
}

/** One bank's camshaft, about its own axis: three lobes for each cylinder, two for the valves and one for the fuel pump. */
export function camshaftGeometry(bank: number): THREE.BufferGeometry {
  const C = L.CAM;
  const z0 = L.GEARS.z - 0.04;
  const z1 = L.FRAME.half - 0.02;
  const parts: THREE.BufferGeometry[] = [cylinder(C.shaftR, z1 - z0, 'z', 20).translate(0, 0, (z0 + z1) / 2)];
  for (const z of L.MAIN_Z) parts.push(cylinder(C.journalR, 0.05, 'z', 24).translate(0, 0, z));
  for (let i = 0; i < N_CYL; i++) {
    if (BANK[i] !== bank) continue;
    const zs = L.ZSIGN[bank];
    parts.push(lobeGeometry(INTAKE, L.lobeAngle(i, INTAKE)).translate(0, 0, CYL_Z[i] + zs * L.VALVE.dz));
    parts.push(lobeGeometry(EXHAUST, L.lobeAngle(i, EXHAUST)).translate(0, 0, CYL_Z[i] - zs * L.VALVE.dz));
    parts.push(lobeGeometry(L.PUMP_CAM, L.lobeAngle(i, L.PUMP_CAM)).translate(0, 0, CYL_Z[i]));
  }
  return merge(parts);
}

export function timingGearGeometry(which: 'crank' | 'idler' | 'cam'): THREE.BufferGeometry {
  const g = L.GEARS[which];
  const bore = which === 'crank' ? 0.1005 : which === 'cam' ? L.CAM.shaftR + 0.0005 : 0.03;
  const wheel = gear(g.teeth, g.r, L.GEARS.width, bore);
  return which === 'idler' ? merge([wheel, cylinder(0.0295, L.GEARS.width + 0.02, 'z', 16)]) : wheel;
}

/** The control shaft of one bank with its six levers, about its own axis; the levers point at the pumps. */
export function rackShaftGeometry(bank: number): THREE.BufferGeometry {
  const R = L.RACK;
  const parts: THREE.BufferGeometry[] = [cylinder(R.r, 2.6, 'z', 12).translate(0, 0, 0.05)];
  const dir = L.INBOARD[bank];
  const a = Math.atan2(dir.y, dir.x);
  for (let i = 0; i < N_CYL; i++) {
    if (BANK[i] !== bank) continue;
    parts.push(
      box(R.lever, 0.016, 0.012)
        .translate(R.lever / 2, 0, 0)
        .rotateZ(a)
        .translate(0, 0, CYL_Z[i]),
    );
  }
  return merge(parts);
}

// ───────────────────────────── rotors ─────────────────────────────

/** The turbocharger's rotor about its own axis: turbine wheel, shaft and compressor impeller. */
export function turboRotorGeometry(): { shaft: THREE.BufferGeometry; turbine: THREE.BufferGeometry; impeller: THREE.BufferGeometry } {
  const T = L.TURBO;
  const [i0, i1] = T.impeller;
  const s0 = T.turbine + 0.045;
  const shaft = cylinder(0.03, i0 - s0, 'z', 16).translate(0, 0, (i0 + s0) / 2);
  const blades: THREE.BufferGeometry[] = [
    latheZ([
      [T.turbine - 0.023, 0],
      [T.turbine - 0.023, 0.125],
      [T.turbine + 0.025, 0.125],
      [T.turbine + 0.045, 0.05],
      [T.turbine + 0.045, 0],
    ]),
  ];
  const n = 30;
  for (let k = 0; k < n; k++) {
    blades.push(
      box(0.005, T.turbineR - 0.122, 0.04)
        .rotateY(-0.55)
        .translate(0, (T.turbineR + 0.12) / 2, T.turbine)
        .rotateZ((k / n) * Math.PI * 2),
    );
  }
  const hub = latheZ([
    [i0, 0],
    [i0, T.impellerR],
    [i0 + 0.012, T.impellerR],
    [i0 + 0.07, 0.085],
    [i1, 0.045],
    [i1, 0],
  ]);
  const vane = new THREE.Shape();
  // a vane seen from the side: [along the shaft, radius]
  const outline: [number, number][] = [
    [i0 + 0.01, T.impellerR],
    [i0 + 0.03, T.impellerR],
    [i0 + 0.09, 0.128],
    [i1, 0.128],
    [i1, 0.045],
    [i0 + 0.07, 0.085],
  ];
  outline.forEach(([z, r], k) => (k ? vane.lineTo(z, r) : vane.moveTo(z, r)));
  vane.closePath();
  // drawn in the plane of the page, then stood up so that "along the shaft" is the engine's Z
  const plate = extrude(vane, 0.005, 0, 4).translate(0, 0, -0.0025).rotateY(-Math.PI / 2);
  const vanes: THREE.BufferGeometry[] = [hub];
  const m = 14;
  for (let k = 0; k < m; k++) vanes.push(plate.clone().rotateZ((k / m) * Math.PI * 2));
  return { shaft, turbine: merge(blades), impeller: merge(vanes) };
}

/** The alternator's rotor: a ring of field poles on a spider. */
export function alternatorRotorGeometry(): { rotor: THREE.BufferGeometry; poles: THREE.BufferGeometry; shaft: THREE.BufferGeometry } {
  const A = L.ALTERNATOR;
  const z0 = A.z0 + 0.1;
  const z1 = A.z1 - 0.1;
  const rotor = latheZ([
    [z0 + 0.15, 0.0905],
    [z0 + 0.15, 0.3],
    [z0, 0.3],
    [z0, 0.36],
    [z1, 0.36],
    [z1, 0.3],
    [z1 - 0.15, 0.3],
    [z1 - 0.15, 0.0905],
  ]);
  const poles: THREE.BufferGeometry[] = [];
  const n = 10;
  for (let k = 0; k < n; k++) {
    poles.push(
      box(0.16, A.rotorR - 0.36, z1 - z0 - 0.04)
        .translate(0, (A.rotorR + 0.36) / 2 - 0.001, (z0 + z1) / 2)
        .rotateZ((k / n) * Math.PI * 2),
    );
  }
  const shaft = cylinder(0.09, L.FLYWHEEL.z - 0.03 - (A.exciter + 0.06), 'z', 20).translate(0, 0, (L.FLYWHEEL.z - 0.03 + A.exciter + 0.06) / 2);
  return { rotor, poles: merge(poles), shaft };
}

/** A fan rotor about a vertical axis, hub at the origin. */
export function fanGeometry(radius: number, blades = 8): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [cylinder(radius * 0.22, 0.09, 'y', 20)];
  for (let k = 0; k < blades; k++) {
    parts.push(
      box(radius * 0.8, 0.008, radius * 0.3)
        .rotateX(0.5)
        .translate(radius * 0.58, 0, 0)
        .rotateY((k / blades) * Math.PI * 2),
    );
  }
  return merge(parts);
}

export function starterPinionGeometry(): THREE.BufferGeometry {
  return gear(L.STARTER.teeth, L.STARTER.r, 0.05, 0.0205);
}

/** Where a push rod stands in the cylinder frame: its foot follows the cam. */
export const pushRodFoot = (lift: number): THREE.Vector3 => v3(L.CAM.x + L.CAM.baseR + L.CAM.rollerR + L.LIFTER.seat + lift, L.CAM.y, 0);
