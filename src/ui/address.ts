import type { Look } from '../core/Workbench';

/**
 * The address of the page names the engine on the bench and how it is looked at,
 * so that a copied link shows someone else the same thing:
 *
 * - `engine`: its id
 * - `cut`: the cutaway, or `none`; left out for the one the engine comes with
 * - `at`: how far the cut has been moved, in millimetres
 * - `view`: where the camera stands and what it looks at, in metres; left out
 *   until someone has turned it
 */
export interface Address {
  engine?: string;
  look: Look;
}

const OURS = ['engine', 'cut', 'at', 'view'];
/** the camera is never put further off than this, whatever a link says, m */
const FAR = 100;

export function readAddress(search: string): Address {
  const q = new URLSearchParams(search);
  const look: Look = {};
  const cut = q.get('cut');
  if (cut) look.cut = cut === 'none' ? null : cut;
  const at = Number(q.get('at'));
  if (at && Number.isFinite(at)) look.moved = at / 1000;
  const v = (q.get('view') ?? '').split('_').map(Number);
  // a camera standing in the point it looks at would see nothing
  if (v.length === 6 && v.every((x) => Math.abs(x) < FAR) && Math.hypot(v[0] - v[3], v[1] - v[4], v[2] - v[5]) > 0.01) {
    look.camera = { position: [v[0], v[1], v[2]], target: [v[3], v[4], v[5]] };
  }
  return { engine: q.get('engine') ?? undefined, look };
}

/** The query of the address, `?` included, for an engine looked at in this way. Whatever else `search` holds stays in it. */
export function writeAddress(search: string, engine: string, look: Look): string {
  const q = new URLSearchParams(search);
  for (const k of OURS) q.delete(k);
  q.set('engine', engine);
  if (look.cut !== undefined) q.set('cut', look.cut ?? 'none');
  if (look.moved) q.set('at', String(Math.round(look.moved * 1000)));
  if (look.camera) {
    const { position: p, target: t } = look.camera;
    // to the millimetre close by, to the centimetre further off
    const digits = Math.hypot(p[0] - t[0], p[1] - t[1], p[2] - t[2]) < 2 ? 3 : 2;
    q.set('view', [...p, ...t].map((x) => String(+x.toFixed(digits) || 0)).join('_'));
  }
  return `?${q}`;
}
