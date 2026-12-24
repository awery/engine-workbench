import * as THREE from 'three';
import * as l from '../model/layout';

/**
 * The orange, grey and white of the first years, painted from the side: the
 * right side in the upper part of the picture, the left side below it, and at
 * the bottom a strip of plain grey for the inside of the shell. Each corner of
 * the hull looks up its colour by its place along the train and its height.
 */

const LONG = l.BACK - l.FRONT + 0.05;
const LOW = 0.42;
const HIGH = 3.65;
const W = 4096;
const SIDE = 620;
const LINING = 24;
const H = 2 * SIDE + LINING;
const KX = W / LONG;
const KY = SIDE / (HIGH - LOW);

const ORANGE = '#e4531c';
const GREY = '#a9adaf';
const BAND = '#63696d';
const DARK = '#2b2f33';
const WHITE = '#f1efe9';
const LINE = 'rgba(40,18,8,0.55)';

function paint(g: CanvasRenderingContext2D, top: number, side: 1 | -1): void {
  const F = l.FRONT;
  // on the right the nose is at the right-hand edge, as someone standing there would see it
  const X = (z: number) => (side < 0 ? z - F : l.BACK + 0.05 - z) * KX;
  const Y = (y: number) => top + (HIGH - y) * KY;
  const area = (color: string, pts: [number, number][]) => {
    g.fillStyle = color;
    g.beginPath();
    pts.forEach(([z, y], i) => (i ? g.lineTo(X(z), Y(y)) : g.moveTo(X(z), Y(y))));
    g.closePath();
    g.fill();
  };
  const stripe = (color: string, z0: number, z1: number, y0: number, y1: number) => area(color, [[z0, y0], [z1, y0], [z1, y1], [z0, y1]]);
  const stroke = (pts: [number, number][], w = 2.2, color = LINE) => {
    g.strokeStyle = color;
    g.lineWidth = w;
    g.lineJoin = 'round';
    g.beginPath();
    pts.forEach(([z, y], i) => (i ? g.lineTo(X(z), Y(y)) : g.moveTo(X(z), Y(y))));
    g.stroke();
  };
  const end = l.BACK + 0.05;

  g.save();
  g.beginPath();
  g.rect(0, top, W, SIDE);
  g.clip();
  g.fillStyle = ORANGE;
  g.fillRect(0, top, W, SIDE);
  // roof
  area(GREY, [[F, 3.335], [end, 3.335], [end, HIGH], [F, HIGH]]);
  // round the windows of the cab
  area(GREY, [[F, 2.42], [F + 4.08, 2.42], [F + 3.98, 3.12], [F, 3.12]]);
  // the band of windows of the coaches, carried on over the power car
  area(WHITE, [[F + 4.98, 1.9], [end, 1.9], [end, 2.955], [F + 5.04, 2.955]]);
  area(BAND, [[F + 5.04, 1.98], [end, 1.98], [end, 2.9], [F + 5.09, 2.9]]);
  // white below it, coming down with the nose as far as the lid over the coupler
  area(WHITE, [[F + 0.24, 0.96], [F + 0.9, 1.1], [F + 1.7, 1.33], [F + 2.6, 1.54], [F + 3.5, 1.66], [F + 4.4, 1.7], [end, 1.7], [end, 1.98], [F + 4.7, 1.98], [F + 3.6, 1.9], [F + 2.6, 1.74], [F + 1.7, 1.52], [F + 0.9, 1.29], [F + 0.24, 1.17]]);
  // the long grille through which the apparatus breathes
  stripe('#17191b', F + 5.75, F + 14.3, 2.1, 2.78);
  g.fillStyle = '#3a3f43';
  for (let y = 2.13; y < 2.77; y += 0.052) g.fillRect(Math.min(X(F + 5.78), X(F + 14.27)), Y(y + 0.018), 8.49 * KX, 0.02 * KY);
  for (let z = F + 5.75; z < F + 14.4; z += 1.425) stripe(BAND, z - 0.03, z + 0.03, 2.1, 2.78);
  stroke([[F + 5.75, 2.1], [F + 14.3, 2.1], [F + 14.3, 2.78], [F + 5.75, 2.78], [F + 5.75, 2.1]], 3, '#8b9195');
  // the underside, and the seam between the body and its skirts
  stripe(DARK, F, end, LOW, 0.53);
  stroke([[F + 1.2, 0.86], [end, 0.86]], 1.8);
  // door of the driver, hatches, the edge of the body panels
  const frame = (z0: number, z1: number, y0: number, y1: number, w = 2.4) => stroke([[z0, y0], [z1, y0], [z1, y1], [z0, y1], [z0, y0]], w);
  frame(F + 4.2, F + 4.8, 1.2, 3.12, 3);
  stripe('#d8d5cd', F + 4.7, F + 4.74, 1.5, 2.3);
  frame(F + 2.9, F + 3.5, 1.05, 1.5);
  for (const z of [F + 5.6, F + 8.8, F + 10.6, F + 12.4]) frame(z, z + 1.5, 0.92, 1.24, 1.6);
  for (const z of [F + 14.75, F + 18.4]) stroke([[z, 0.86], [z, 3.33]], 1.6);
  for (const z of [F + 15.2, F + 18.9]) frame(z, z + 1.0, 2.1, 2.78, 2);

  // lettering
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.fillStyle = WHITE;
  g.font = `italic 700 ${0.62 * KY}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
  g.save();
  g.translate(X(F + 17.35), Y(2.22));
  g.scale(1.18, 1);
  g.fillText('TGV', 0, 0);
  g.restore();
  g.font = `600 ${0.2 * KY}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
  g.fillStyle = WHITE;
  g.fillText('16', X(F + 1.95), Y(1.74));
  g.font = `600 ${0.085 * KY}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
  g.fillStyle = '#33140a';
  g.fillText('TGV 23031', X(F + 3.2), Y(1.24));
  g.restore();
}

export function liveryTexture(): THREE.Texture {
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;
  paint(g, 0, 1);
  paint(g, SIDE, -1);
  g.fillStyle = '#8f9488';
  g.fillRect(0, 2 * SIDE, W, LINING);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Give every corner of the hull its place in the picture. */
export function liveryUv(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i += 3) {
    // three corners at a time: the side of the train is that of the whole triangle
    const x = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
    const y = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const z = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    const out = nor.getX(i) * x + nor.getY(i) * (y - 1.9) + nor.getZ(i) * (z < l.FRONT + 3 ? -1 : 0) > 0;
    for (let k = i; k < i + 3; k++) {
      if (!out) {
        uv[2 * k] = 0.5;
        uv[2 * k + 1] = LINING / 2 / H;
        continue;
      }
      const along = pos.getZ(k) - l.FRONT;
      const u = x < 0 ? along * KX : W - along * KX;
      const h = Math.min(HIGH - 0.02, Math.max(LOW + 0.02, pos.getY(k)));
      const v = (x < 0 ? SIDE : 0) + (HIGH - h) * KY;
      uv[2 * k] = u / W;
      uv[2 * k + 1] = 1 - v / H;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}
