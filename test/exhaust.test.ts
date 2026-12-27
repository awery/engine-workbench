import type * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import * as inlineFour from '../src/engines/inline-four/model/turbo';
import { exhaustGeometry, tailPipePath } from '../src/engines/shared/testCell';
import * as wankel from '../src/engines/wankel/model/ancillaries';

/** How many separate bodies a mesh is made of. */
function bodies(g: THREE.BufferGeometry): number {
  const p = g.attributes.position;
  const places = new Map<string, number>();
  const root: number[] = [];
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i])));
  const at = (i: number): number => {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map((v) => Math.round(v * 1e6)).join();
    let k = places.get(key);
    if (k === undefined) {
      places.set(key, (k = root.length));
      root.push(k);
    }
    return k;
  };
  const n = g.index ? g.index.count : p.count;
  const v = (i: number): number => at(g.index ? g.index.getX(i) : i);
  for (let i = 0; i < n; i += 3) {
    const a = find(v(i));
    root[find(v(i + 1))] = a;
    root[find(v(i + 2))] = a;
  }
  return new Set(root.map((_, i) => find(i))).size;
}

/** The exhaust behind the converter, which the two turbocharged cars share. */
describe.each([
  ['the Wankel', wankel.EXHAUST],
  ['the inline four', { ...wankel.EXHAUST, down: inlineFour.downPipePath(), cat: inlineFour.CAT, silencer: inlineFour.SILENCER }],
])('the exhaust of %s', (_, system) => {
  const { cat, silencer } = system;
  const way = tailPipePath(system);

  it('begins in the neck of the converter and leaves it straight', () => {
    expect([way[0].x, way[0].y]).toEqual([cat.x, cat.y]);
    expect(way[0].z).toBeGreaterThan(cat.z1 - 0.004);
    expect([way[1].x, way[1].y]).toEqual([cat.x, cat.y]);
  });

  it('ends inside the silencer', () => {
    const last = way[way.length - 1];
    expect(Math.hypot(last.x - silencer.x, last.y - silencer.y)).toBeLessThan(silencer.r - 0.026);
    expect(last.z).toBeLessThan(silencer.z0);
  });

  it('is one pipe on the way, and one behind the silencer', () => {
    expect(bodies(exhaustGeometry(system).pipe)).toBe(2);
  });
});
