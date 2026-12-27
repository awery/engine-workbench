import { test } from 'vitest';
import { AVAILABLE, onDuty, read, shifts, standard, twin } from '../test/faultGauges';

/**
 * Prints what every fault does to the gauges of a running engine, for the
 * choice of the faults the bench may hide (`onGauges`).
 * `npm run sim:faults` for all the engines, `npm run sim:faults -- -t turbofan` for one.
 */
const SECONDS = 60;

for (const def of AVAILABLE) {
  test(`faults of ${def.id}`, async () => {
    const t0 = performance.now();
    // how far the gauges tell two faults apart, at the duty that does it best
    const apart = new Map<string, number>();
    const shows = new Map<string, number>();
    await onDuty(def, (duty, sim) => {
      const readings = new Map<string, ReturnType<typeof read>>();
      const healthy = standard(def, sim, SECONDS, duty.moves);
      for (const f of def.faults ?? []) {
        const ill = twin(sim);
        ill.setFault(f.id, true);
        const r = read(def, ill, SECONDS, duty.moves);
        const top = shifts(def, r, healthy).slice(0, 3);
        shows.set(f.id, Math.max(shows.get(f.id) ?? 0, top[0].by));
        for (const [id, other] of readings) apart.set(`${id} and ${f.id}`, Math.max(apart.get(`${id} and ${f.id}`) ?? 0, shifts(def, r, { ...other, own: healthy.own })[0].by));
        readings.set(f.id, r);
        const lamps = [...r.lamps].filter((l) => !healthy.lamps.has(l));
        const said = [...r.messages].filter((m) => !healthy.messages.has(m));
        console.log(
          `${def.id} | ${duty.name} | ${f.id} | ${top.filter((s) => s.by > 0.02).map((s) => `${s.label} ${(s.by * 100).toFixed(0)}%${s.after >= 0 ? ` @${s.after.toFixed(0)}s` : ''}`).join(', ')}${lamps.length ? ` | lamps ${lamps.join(', ')}` : ''}${def.quick!.running(ill) ? '' : ' | STOPPED'}${said.length ? ` | says: ${said.join(' // ')}` : ''}`,
        );
      }
    });
    const seen = (id: string) => shows.get(id)! > 0.1;
    for (const [pair, by] of apart) if (by < 0.1 && pair.split(' and ').every(seen)) console.log(`${def.id} | look alike | ${pair} (${(by * 100).toFixed(0)}%)`);
    console.log(`${def.id} took ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  }, 3_600_000);
}
