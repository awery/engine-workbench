import type { EngineCategory, EngineFuel } from '../core/types';

/** Symbols for the engine list, drawn like the ones in `ICONS` (see dom.ts): one path on a 24 × 24 grid. */

/** Six swept blades between the hub and the casing. */
const FAN_BLADES = [0, 60, 120, 180, 240, 300]
  .map((deg) => {
    const at = (r: number, off: number) => {
      const a = ((deg + off) * Math.PI) / 180;
      return `${(12 + r * Math.sin(a)).toFixed(2)} ${(12 - r * Math.cos(a)).toFixed(2)}`;
    };
    return `M${at(2.5, 0)}Q${at(6, 2)} ${at(9, 32)}`;
  })
  .join('');

export const CATEGORY_ICONS: Record<EngineCategory, string> = {
  // a light aircraft from above, its propeller across the nose
  'aircraft-piston': 'M9 3h6M12 3c-1 0-1.5 1-1.5 2.5V9L3 11v2.5l7.5-.5.5 5-2.5 1.5V21h7v-1.5L13 18l.5-5 7.5.5V11l-7.5-2V5.5C13.5 4 13 3 12 3z',
  automotive: 'M5 16.5H3V13l2.5-1.5L8 7h7.5l3 4.5L21 13v3.5h-2M9 16.5h6M5.5 11.5h13M7 18.5a2 2 0 100-4 2 2 0 000 4zM17 18.5a2 2 0 100-4 2 2 0 000 4z',
  // the front of a train, and the track under it
  rail: 'M7.5 3h9A2.5 2.5 0 0119 5.5V15a2 2 0 01-2 2H7a2 2 0 01-2-2V5.5A2.5 2.5 0 017.5 3zM5 10.5h14M8.5 13.8h.01M15.5 13.8h.01M8 17l-3 4M16 17l3 4M7 19h10',
  // a fan in its casing, from the front
  'gas-turbine': `M12 3a9 9 0 100 18 9 9 0 000-18zM12 9.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5z${FAN_BLADES}`,
  marine: 'M2.5 13.5h19L19 19.5H5.5zM6 13.5V9.5h9v4M9 9.5V4.5h3.5v5M18 13.5V8',
  rocket: 'M12 2c3 2.5 4 5.5 4 9v5.5H8V11c0-3.5 1-6.5 4-9zM8 11.5l-3 4V19l3-2.5M16 11.5l3 4V19l-3-2.5M12 9h.01M10 19.5l2 2.5 2-2.5',
};

const PUMP = 'M4.5 20V6a2 2 0 012-2h5a2 2 0 012 2v14M3 20h12M7.5 8.5h3M13.5 12H15a1.5 1.5 0 011.5 1.5V16a1.75 1.75 0 003.5 0V9l-3-3';

export const FUEL_ICONS: Record<EngineFuel, { path: string; color: string }> = {
  petrol: { path: PUMP, color: '#ff8a5c' },
  // dyed blue, so that nobody takes it for another grade
  avgas: { path: PUMP, color: '#5cacff' },
  diesel: { path: 'M12 3c3.5 4 6 7.3 6 11a6 6 0 01-12 0c0-3.7 2.5-7 6-11zM9 14.5a3 3 0 002.5 2.7', color: '#e8b04a' },
  'fuel-oil': { path: 'M7.5 3.5h9c2.7 5 2.7 12 0 17h-9c-2.7-5-2.7-12 0-17zM5.7 9h12.6M5.7 15h12.6', color: '#c89a76' },
  kerosene: { path: 'M12.5 3c.5 4 5 5.5 5 11a5.5 5.5 0 01-11 0c0-2 .8-3.6 2-4.8.3 1.6.9 2.4 1.8 2.8-.3-3.5.2-6.5 2.2-9z', color: '#ffa53d' },
  // two liquids, from two tanks
  'kerosene-oxygen': { path: 'M8.5 8c2.5 3 4.5 5.3 4.5 8a4.5 4.5 0 01-9 0c0-2.7 2-5 4.5-8zM17.5 3c1.7 2 3 3.6 3 5.4a3 3 0 01-6 0c0-1.8 1.3-3.4 3-5.4z', color: '#8ed0f0' },
  coal: { path: 'M3 19.5l1-5 4-2 3.5 2.5.5 4.5zM12 19.5l-.5-4.5 5-3 4 3 .5 4.5zM8 12.5l1-5 4-2 3 2.5.5 4', color: '#aeb4bd' },
  electricity: { path: 'M13.5 3L5 13.5h6L10 21l9-11h-6.5z', color: '#ffd84d' },
};

/** The pictures of the engines, by id (`npm run pictures` takes them). Each is fetched when it comes into sight. */
export const ENGINE_PICTURES: Record<string, string> = Object.fromEntries(
  Object.entries(import.meta.glob<string>('./pictures/*.webp', { eager: true, query: '?url', import: 'default' })).map(([path, url]) => [path.replace(/^.*\/|\.webp$/g, ''), url]),
);
