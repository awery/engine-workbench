import { describe, it } from 'vitest';
import { WankelSim } from '../src/engines/wankel/sim';
import { N_CH } from '../src/engines/wankel/params';

/**
 * Prints what the rotary engine does at a series of operating points, to calibrate it against published figures.
 * `npm run sim:report -- -t rotary`
 */

function run(s: WankelSim, t: number, dt = 1 / 60): void {
  for (let i = 0; i < Math.round(t / dt); i++) s.step(dt);
}

function hot(s: WankelSim): void {
  s.Tcool = 361;
  s.Toil = 363;
  for (const r of s.rot) {
    r.Trot = 420;
    r.Thot = 400;
    r.Tcold = 365;
  }
}

function started(warm = true): WankelSim {
  const s = new WankelSim();
  if (warm) hot(s);
  s.setInput('ignition', 2);
  for (let i = 0; i < 60 * 25 && !s.outputs.running; i++) {
    s.step(1 / 60);
    if (s.rpm > 500) s.setInput('ignition', 1);
  }
  s.setInput('ignition', 1);
  run(s, 4);
  return s;
}

const said = (s: WankelSim): string =>
  s
    .drainEvents()
    .filter((e) => e.kind === 'message')
    .map((e) => `[${(e as { level?: string }).level}] ${(e as { text?: string }).text}`)
    .join('\n      ');

const line = (s: WankelSim): string => {
  const o = s.outputs;
  return [
    `rpm ${o.rpm.toFixed(0)}`,
    `map ${(o.map / 1e5).toFixed(2)}`,
    `boost ${(o.boostGauge / 1e5).toFixed(2)}/${((o.boostTarget - o.ambient) / 1e5).toFixed(2)}`,
    `T ${o.torque.toFixed(0)}`,
    `P ${(o.power / 1000).toFixed(1)}`,
    `imep ${(o.imep / 1e5).toFixed(1)}`,
    `air ${(o.airFlow * 1000).toFixed(1)}`,
    `fuel ${(o.fuelFlow * 1000).toFixed(2)}`,
    `bsfc ${o.power > 1000 ? ((o.fuelFlow * 3.6e9) / o.power).toFixed(0) : '-'}`,
    `phi ${o.phi.toFixed(2)}/${(o.lambda ? 1 / o.lambda : 0).toFixed(2)}`,
    `trim ${o.trim.toFixed(2)}`,
    `sp ${o.spark.toFixed(0)}/${o.knockRetard.toFixed(1)}`,
    `xr ${(s.ch[0].residual * 100).toFixed(0)}%`,
    `pk ${(s.ch[0].peakPLast / 1e5).toFixed(0)}`,
    `wg ${o.wastegate.toFixed(2)}`,
    `nT ${(o.turboRpm / 1000).toFixed(0)}k`,
    `egt ${o.egt.toFixed(0)}`,
    `tex ${o.turbineOut.toFixed(0)}`,
    `fire ${o.fireRate.toFixed(2)}`,
    `W ${o.coolant.toFixed(0)} O ${o.oilTemp.toFixed(0)}@${(o.oilPressure / 1e5).toFixed(1)}`,
    `rot ${o.rotorTemp.toFixed(0)} h ${o.housingHot.toFixed(0)}/${o.housingCold.toFixed(0)}`,
  ].join('  ');
};

describe('rotary engine report', () => {
  it('cold start and idle', () => {
    const s = new WankelSim();
    s.setInput('ignition', 2);
    let t = 0;
    while (t < 20 && !s.outputs.running) {
      s.step(1 / 60);
      t += 1 / 60;
      if (Math.abs((t * 4) % 1) < 1 / 15 && t < 3) console.log(`   ${t.toFixed(2)} s ${s.rpm.toFixed(0)} rpm phi ${s.phi.toFixed(2)} wet ${(s.rot[0].wet * 1e3).toFixed(2)} g fire ${s.outputs.fireRate.toFixed(2)} psp ${(s.ch[0].peakPLast / 1e5).toFixed(1)}`);
      if (s.rpm > 500) s.setInput('ignition', 1);
    }
    s.setInput('ignition', 1);
    console.log(`cold start: ${t.toFixed(2)} s, ${said(s)}`);
    for (let k = 0; k < 6; k++) {
      run(s, k < 2 ? 5 : 40);
      let lo = 1e9;
      let hi = 0;
      for (let i = 0; i < 180; i++) {
        s.step(1 / 60);
        lo = Math.min(lo, s.rpm);
        hi = Math.max(hi, s.rpm);
      }
      console.log(`${s.time.toFixed(0)} s  ${lo.toFixed(0)}..${hi.toFixed(0)} target ${s.idleTarget.toFixed(0)} area ${(s.aInd * 1e6).toFixed(0)} mm2 I ${((s as unknown as { idleI: number }).idleI * 1e6).toFixed(0)}  ${line(s)}\n      ${said(s)}`);
    }
  });

  it('full load', () => {
    for (const rpm of [1500, 2000, 2500, 3000, 3500, 4000, 5000, 6000, 6500, 7000]) {
      const s = started();
      s.setInput('dynoMode', 2);
      s.setInput('holdRpm', rpm);
      s.setInput('throttle', 1);
      run(s, 9);
      console.log(`${line(s)}  ${said(s)}`);
    }
  });

  it('part load', () => {
    for (const [rpm, pedal] of [
      [2000, 0.1],
      [2000, 0.2],
      [3000, 0.15],
      [3000, 0.25],
      [4000, 0.35],
      [4000, 0.55],
      [6000, 0.3],
    ]) {
      const s = started();
      s.setInput('dynoMode', 2);
      s.setInput('holdRpm', rpm);
      s.setInput('throttle', pedal);
      run(s, 9);
      console.log(`pedal ${pedal}  ${line(s)}  ${said(s)}`);
    }
  });

  it('compression test', () => {
    for (const f of ['', 'apexSeal', 'flooded', 'broken', 'oil']) {
      const s = new WankelSim();
      hot(s);
      if (f === 'broken') s.rot[0].broken[1] = true;
      else if (f === 'oil') {
        s.setFault('apexSeal', true);
        s.trigger('oilShot');
      } else if (f) s.setFault(f, true);
      s.setInput('crankTest', 1);
      s.setInput('throttle', 1);
      s.setInput('ignition', 2);
      run(s, 5);
      console.log(`${f || 'sound'}: ${s.rpm.toFixed(0)} rpm ${Array.from({ length: N_CH }, (_, i) => (s.ch[i].compression / 1e5).toFixed(1)).join(' ')} bar, volts ${s.outputs.volts.toFixed(1)}, battery ${s.soc.toFixed(2)}`);
    }
  });

  it('faults at 4000 rpm, full pedal', () => {
    for (const f of ['', 'apexSeal', 'leadingPlug', 'wastegate', 'boostLeak', 'lowOctane', 'coolantSeal', 'trailingOnly', 'leadingOnly', 'advance']) {
      const s = started();
      s.setInput('dynoMode', 2);
      s.setInput('holdRpm', 4000);
      s.setInput('throttle', 1);
      run(s, 3);
      if (f === 'trailingOnly') s.setInput('plugs', 2);
      else if (f === 'leadingOnly') s.setInput('plugs', 1);
      else if (f === 'advance') s.setInput('sparkTrim', 14);
      else if (f) s.setFault(f, true);
      run(s, 8);
      console.log(`${(f || 'sound').padEnd(12)} ${line(s)} damage ${s.rot.map((r) => r.damage.toFixed(2)).join('/')} broken ${s.rot.map((r) => r.broken.filter(Boolean).length).join('/')} fires ${s.ch.map((c) => c.fireRate.toFixed(2)).join(' ')}\n      ${said(s)}`);
    }
  });

  it('faults at idle', () => {
    for (const f of ['', 'apexSeal', 'leadingPlug', 'coolantSeal', 'trailingOnly', 'leadingOnly', 'broken']) {
      const s = started();
      if (f === 'trailingOnly') s.setInput('plugs', 2);
      else if (f === 'leadingOnly') s.setInput('plugs', 1);
      else if (f === 'broken') s.rot[0].broken[1] = true;
      else if (f) s.setFault(f, true);
      run(s, 12);
      let lo = 1e9;
      let hi = 0;
      for (let i = 0; i < 180; i++) {
        s.step(1 / 60);
        lo = Math.min(lo, s.rpm);
        hi = Math.max(hi, s.rpm);
      }
      console.log(`${(f || 'sound').padEnd(12)} ${lo.toFixed(0)}..${hi.toFixed(0)} ${line(s)} fires ${s.ch.map((c) => c.fireRate.toFixed(2)).join(' ')}  imep ${s.ch.map((c) => (c.imep / 1e5).toFixed(1)).join(' ')} smoke ${s.smokeOil.toFixed(2)}/${s.smokeWater.toFixed(2)}\n      ${said(s)}`);
    }
  });

  it('a flooded engine', () => {
    for (const oat of [15, -10]) {
      const s = new WankelSim();
      s.setInput('oat', oat);
      s.reset();
      s.setFault('flooded', true);
      s.setInput('ignition', 2);
      run(s, 5);
      console.log(`${oat}: pedal up, after 5 s: ${s.rpm.toFixed(0)} rpm, running ${s.running}, wet ${s.outputs.wet.toFixed(2)}, film ${s.outputs.film.toFixed(2)}\n      ${said(s)}`);
      s.setInput('throttle', 1);
      for (let k = 0; k < 8 && s.outputs.wet > 0.25; k++) {
        run(s, 2);
        console.log(`   floor ${(2 * k + 2).toFixed(0)} s: ${s.rpm.toFixed(0)} rpm phi ${s.phi.toFixed(2)} wet ${s.outputs.wet.toFixed(2)} film ${s.outputs.film.toFixed(2)} comp ${(s.outputs.compBest / 1e5).toFixed(1)}`);
      }
      s.setInput('throttle', 0);
      let t = 0;
      while (t < 12 && !s.outputs.running) {
        run(s, 0.1);
        t += 0.1;
        if (Math.abs(t % 1) < 0.05) console.log(`     ${t.toFixed(0)} s ${s.rpm.toFixed(0)} rpm phi ${s.phi.toFixed(2)} wet ${s.outputs.wet.toFixed(2)} film ${s.outputs.film.toFixed(2)} peak ${(s.ch[0].peakPLast / 1e5).toFixed(1)} est ${(s.chargeEst * 1e6).toFixed(0)} held ${(s.ch[0].trapped * 1e6).toFixed(0)} mg`);
        if (s.rpm > 500) s.setInput('ignition', 1);
      }
      s.setInput('ignition', 1);
      console.log(`   then started after ${t.toFixed(1)} s: ${s.outputs.running}\n      ${said(s)}`);
      // and stopped again cold
      run(s, 4);
      s.setInput('ignition', 0);
      run(s, 5);
      console.log(`   stopped cold: wet ${s.outputs.wet.toFixed(2)}, coolant ${s.outputs.coolant.toFixed(0)}\n      ${said(s)}`);
    }
  });

  it('free revving, over-run and the limiter', () => {
    const s = started();
    for (const [pedal, t] of [
      [0.12, 3],
      [0.3, 1.2],
      [0, 6],
      [1, 2.5],
      [0, 8],
    ]) {
      s.setInput('throttle', pedal);
      let hi = 0;
      let lo = 1e9;
      for (let i = 0; i < t * 60; i++) {
        s.step(1 / 60);
        hi = Math.max(hi, s.rpm);
        lo = Math.min(lo, s.rpm);
      }
      console.log(`pedal ${pedal} for ${t} s: ${lo.toFixed(0)}..${hi.toFixed(0)}, now ${s.rpm.toFixed(0)}, running ${s.running}  ${said(s)}`);
    }
    // the load comes on at once
    s.setInput('dynoMode', 1);
    s.setInput('brake', 0.6);
    s.setInput('throttle', 0.6);
    run(s, 6);
    console.log(`brake 60 %, pedal 60 %: ${line(s)}  ${said(s)}`);
    s.setInput('throttle', 0);
    s.setInput('brake', 0);
    run(s, 6);
    console.log(`let go: ${line(s)}  ${said(s)}`);
  });

  it('how long the seals stand detonation', () => {
    for (const [oct, adv, boost] of [
      [1, 0, 0],
      [0, 20, 0.3],
      [1, 15, 0.3],
    ]) {
      const s = started();
      s.setInput('dynoMode', 2);
      s.setInput('holdRpm', 4000);
      s.setInput('throttle', 1);
      s.setInput('sparkTrim', adv);
      s.setInput('boostTrim', boost);
      if (oct) s.setFault('lowOctane', true);
      let t = 0;
      while (t < 40 && !s.rot.some((r) => r.broken.includes(true))) {
        run(s, 1);
        t++;
      }
      console.log(`low octane ${oct} advance +${adv} boost +${boost}: ${t} s, damage ${s.rot.map((r) => r.damage.toFixed(2)).join('/')} ${line(s)}\n      ${said(s)}`);
    }
  });

  it('what goes slowly: heat, oil and wear', () => {
    for (const f of ['', 'oilMetering', 'oilCooler', 'coolantSeal']) {
      const s = started();
      s.setInput('warmup', 20);
      s.setInput('dynoMode', 2);
      s.setInput('holdRpm', 5500);
      s.setInput('throttle', 1);
      if (f) s.setFault(f, true);
      for (let k = 0; k < 4; k++) {
        run(s, 10);
        const o = s.outputs;
        console.log(`${(f || 'sound').padEnd(12)} ${line(s)} oil ${o.oilQty.toFixed(2)} l film ${o.film.toFixed(2)} wear ${o.wear.toFixed(2)} level ${o.coolantLevel.toFixed(2)} bearing ${s.bearingDamage.toFixed(2)}\n      ${said(s)}`);
      }
    }
  });
});
