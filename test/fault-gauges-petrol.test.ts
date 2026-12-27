import { expect, test } from 'vitest';
import { AVAILABLE, unnoticed } from './faultGauges';

/**
 * The faults the bench may hide show on the gauges of the petrol engines.
 * (In three files, so that they can be measured side by side.)
 */
for (const def of AVAILABLE.filter((d) => ['aircraft-piston', 'automotive'].includes(d.category))) {
  test(`every fault that may be hidden shows: ${def.name}`, async () => {
    expect(await unnoticed(def)).toEqual([]);
  }, 240_000);
}
