import { describe, expect, test } from 'vitest';
import * as THREE from 'three';
import { box, coilSpring, cylinder, extrude, gear, latheX, merge, openEdges, roundedRect, signedVolume, subtract, sweepPipe, sweepRod, union, v3 } from '../src/core/geom';

describe('procedural solids are closed and face outward', () => {
  test('lathe: solid body touching the axis', () => {
    const g = latheX([[0, 0], [0, 0.05], [0.1, 0.05], [0.1, 0]], 32);
    expect(openEdges(g)).toBe(0);
    expect(signedVolume(g)).toBeCloseTo(Math.PI * 0.05 * 0.05 * 0.1, 4);
  });

  test('lathe: sleeve, either winding of the profile', () => {
    const profile: [number, number][] = [[0, 0.04], [0.1, 0.04], [0.1, 0.05], [0, 0.05]];
    const expected = Math.PI * (0.05 ** 2 - 0.04 ** 2) * 0.1;
    for (const p of [profile, profile.slice().reverse()]) {
      const g = latheX(p, 48);
      expect(openEdges(g)).toBe(0);
      expect(signedVolume(g)).toBeGreaterThan(0);
      expect(signedVolume(g)).toBeCloseTo(expected, 4);
    }
  });

  test('swept rod and pipe', () => {
    const pts = [v3(0, 0, 0), v3(0.1, 0, 0), v3(0.15, 0.08, 0), v3(0.15, 0.2, 0.05)];
    const rod = sweepRod(pts, 0.01, 24, 12);
    expect(openEdges(rod)).toBe(0);
    expect(signedVolume(rod)).toBeGreaterThan(0);
    const pipe = sweepPipe(pts, 0.012, 0.01, 24, 12);
    expect(openEdges(pipe)).toBe(0);
    expect(signedVolume(pipe)).toBeGreaterThan(0);
    expect(signedVolume(pipe)).toBeLessThan(signedVolume(rod));
  });

  test('gear, spring, extrusion', () => {
    for (const g of [gear(20, 0.03, 0.012, 0.008), coilSpring(0.012, 0.0015, 5, 0.04), extrude(roundedRect(0.1, 0.06, 0.01), 0.02)]) {
      expect(signedVolume(g)).toBeGreaterThan(0);
    }
  });

  test('boolean subtract and union', () => {
    const t0 = performance.now();
    const block = box(0.2, 0.2, 0.2);
    const drilled = subtract(block, cylinder(0.03, 0.4, 'x'), cylinder(0.02, 0.4, 'z'));
    // boolean results contain T-junctions, so compare volumes instead of matching edges
    const vBlock = 0.008;
    const vHoles = Math.PI * 0.03 ** 2 * 0.2 + Math.PI * 0.02 ** 2 * 0.2;
    expect(signedVolume(drilled)).toBeLessThan(vBlock - vHoles * 0.85);
    expect(signedVolume(drilled)).toBeGreaterThan(vBlock - vHoles * 1.05);
    const both = union(box(0.1, 0.1, 0.1), new THREE.SphereGeometry(0.07, 24, 16));
    expect(signedVolume(both)).toBeGreaterThan(0.001);
    expect(merge([block, cylinder(0.01, 0.1)]).attributes.position.count).toBeGreaterThan(0);
    console.log(`   booleans took ${(performance.now() - t0).toFixed(0)} ms`);
  });
});
