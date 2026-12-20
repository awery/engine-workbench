import type { Checklist, EngineSim } from '../../core/types';
import { EGT_LIMIT, EGT_START_LIMIT, N_IDLE } from './spec';

/**
 * Operating procedures for the turbojet. Each step knows how to tell that it
 * has been done and, for an automatic run, how to do itself.
 */

const o = (sim: EngineSim) => sim.outputs;
const i = (sim: EngineSim) => sim.inputs;

const atIdle = (sim: EngineSim) => o(sim).running > 0.5 && Math.abs(o(sim).n - N_IDLE) < 0.025;

// things a step has to remember having seen; cleared when the bench is reset
const seen = { time: 0, idleSince: -1, fullSince: -1, motorSince: -1, surges: -1, surged: false };
function memory(sim: EngineSim): typeof seen {
  if (sim.time < seen.time) {
    seen.idleSince = seen.fullSince = seen.motorSince = seen.surges = -1;
    seen.surged = false;
  }
  seen.time = sim.time;
  return seen;
}

/** True once `test` has held without a break for `seconds` of simulated time. */
function held(sim: EngineSim, key: 'idleSince' | 'fullSince' | 'motorSince', test: boolean, seconds: number): boolean {
  const m = memory(sim);
  if (!test) {
    m[key] = -1;
    return false;
  }
  if (m[key] < 0) m[key] = sim.time;
  return sim.time - m[key] >= seconds;
}

const start: Checklist = {
  id: 'start',
  title: 'Start',
  description: 'From a cold, still engine to a steady idle at 40 %.',
  steps: [
    {
      text: 'Master switch ON',
      detail: 'The battery turns the starter motor and feeds the igniters and the tank pump.',
      controls: ['master'],
      done: (s) => i(s).master > 0.5,
      auto: (api) => api.set('master', 1),
    },
    {
      text: 'Tank pump ON, check its pressure',
      detail: 'The engine-driven pump needs fuel delivered to it under pressure.',
      controls: ['lpPump'],
      done: (s) => i(s).lpPump > 0.5 && (o(s).fuelPressure > 1e5 || o(s).running > 0.5),
      auto: async (api) => {
        await api.set('lpPump', 1);
        await api.until(() => o(api.sim).fuelPressure > 1e5, 6);
      },
    },
    {
      text: 'Thrust lever at IDLE, fuel control GOVERNED, HP cock SHUT',
      detail: 'No fuel must reach the burners before air is moving through the engine.',
      controls: ['throttle', 'fuelControl', 'hpCock'],
      done: (s) => (i(s).throttle < 0.03 && i(s).fuelControl < 0.5 && i(s).hpCock < 0.5) || o(s).starter > 0.5 || o(s).lit > 0.5,
      auto: async (api) => {
        await api.set('hpCock', 0);
        await api.set('fuelControl', 0);
        await api.set('throttle', 0, 0.4);
      },
    },
    {
      text: 'Starter to START',
      detail: 'The starter motor spins the whole rotor and the igniters begin to spark. A turbine engine cannot draw its own air in: until the compressor is turning there is nothing to burn fuel in.',
      controls: ['starter'],
      done: (s) => o(s).starter > 0.5 || o(s).lit > 0.5,
      auto: (api) => api.set('starter', 2),
    },
    {
      text: 'At 10 % speed, HP cock OPEN',
      detail: 'Now there is enough air to carry the heat away. Fuel sprays from the burners into the sparks.',
      controls: ['hpCock'],
      done: (s) => i(s).hpCock > 0.5 && (o(s).n > 0.09 || o(s).lit > 0.5),
      auto: async (api) => {
        await api.until(() => o(api.sim).n >= 0.1, 20);
        await api.set('hpCock', 1);
      },
    },
    {
      text: 'Light-up: the jet pipe temperature rises within a few seconds',
      detail: 'If it does not, shut the HP cock: fuel is collecting in the engine and must be blown out before another attempt.',
      done: (s) => o(s).lit > 0.5,
      auto: async (api) => {
        if (!(await api.until(() => o(api.sim).lit > 0.5, 10))) {
          // no flame: do not go on pouring fuel in
          await api.set('hpCock', 0);
          await api.set('starter', 0);
        }
      },
    },
    {
      text: `Watch the temperature stay below ${EGT_START_LIMIT} °C while the engine accelerates`,
      detail: 'The turbine now helps the starter. The hottest moment of an engine’s day is here, with plenty of fuel and little air; the starter drops out by itself at 38 %.',
      done: (s) => o(s).running > 0.5 && o(s).starter < 0.5,
      auto: async (api) => {
        const ok = await api.until(() => o(api.sim).running > 0.5 || o(api.sim).lit < 0.5 || (o(api.sim).starter < 0.5 && o(api.sim).n < 0.3), 45);
        if (!ok || o(api.sim).running < 0.5) {
          // a start that hangs is abandoned
          await api.set('hpCock', 0);
          await api.set('starter', 0);
        }
      },
    },
    {
      text: 'Idle at 40 %: check oil pressure and temperature',
      detail: 'About 380 °C in the jet pipe. At idle the engine burns a fifth of a tonne of fuel an hour and gives a twentieth of its thrust.',
      done: (s) => atIdle(s) && o(s).oilPressure > 2e5 && o(s).egt < 500,
      auto: async (api) => {
        await api.until(() => atIdle(api.sim) && o(api.sim).egt < 500, 20);
      },
    },
    {
      text: 'Generator ON',
      detail: 'The starter motor, now driven by the engine, recharges the battery.',
      controls: ['generator'],
      done: (s) => i(s).generator > 0.5,
      auto: (api) => api.set('generator', 1),
    },
  ],
};

const power: Checklist = {
  id: 'power',
  title: 'Full power run',
  description: 'Idle to full speed and back, watching what the engine does on the way.',
  steps: [
    {
      text: 'Engine idling, fuel control GOVERNED',
      controls: ['fuelControl'],
      done: (s) => o(s).running > 0.5 && i(s).fuelControl < 0.5,
      auto: (api) => api.set('fuelControl', 0),
    },
    {
      text: 'Thrust lever smoothly to FULL',
      detail: 'The fuel control unit adds fuel only as fast as the compressor can take it: watch ACCEL LIMIT and the surge margin. The bleed valve shuts at 80 %.',
      controls: ['throttle'],
      done: (s) => i(s).throttle > 0.97 && o(s).n > 0.985,
      auto: async (api) => {
        await api.set('throttle', 1, 2);
        await api.until(() => o(api.sim).n > 0.985, 25);
      },
    },
    {
      text: `Full speed: jet pipe temperature below ${EGT_LIMIT} °C, about 15 kN of thrust`,
      detail: 'Twenty-four kilograms of air a second, squeezed to five and a half atmospheres, heated to 870 °C and let go at 600 m/s. Two thirds of the turbine’s power goes straight back into the compressor.',
      done: (s) => held(s, 'fullSince', o(s).n > 0.985 && o(s).egt < EGT_LIMIT + 5 && o(s).thrust > 0.6 * o(s).ratedThrust * (o(s).p3 > 3e5 ? 1 : 0), 6),
      auto: (api) => api.wait(7),
    },
    {
      text: 'Thrust lever back to IDLE',
      detail: 'The control takes the fuel off no faster than the flame can stand. The bleed valve opens again on the way down.',
      controls: ['throttle'],
      done: (s) => i(s).throttle < 0.03 && atIdle(s),
      auto: async (api) => {
        await api.set('throttle', 0, 1.5);
        await api.until(() => atIdle(api.sim), 30);
      },
    },
  ],
};

const shutdown: Checklist = {
  id: 'shutdown',
  title: 'Shutdown',
  description: 'Cool the engine at idle, then cut the fuel and watch it run down.',
  steps: [
    {
      text: 'Thrust lever to IDLE',
      controls: ['throttle'],
      done: (s) => i(s).throttle < 0.03 || o(s).lit < 0.5,
      auto: (api) => api.set('throttle', 0, 1),
    },
    {
      text: 'Run at idle for 15 seconds',
      detail: 'The turbine disc and the casing round it cool and shrink at different rates. Letting the temperatures even out first keeps the blade tips from rubbing.',
      done: (s) => o(s).lit < 0.5 || held(s, 'idleSince', atIdle(s), 15),
      auto: async (api) => {
        await api.until(() => o(api.sim).lit < 0.5 || held(api.sim, 'idleSince', atIdle(api.sim), 15), 60);
      },
    },
    {
      text: 'HP cock SHUT',
      detail: 'The flame goes out at once. Nothing else stops a turbine engine: there is no ignition to switch off.',
      controls: ['hpCock'],
      done: (s) => i(s).hpCock < 0.5 && o(s).lit < 0.5,
      auto: (api) => api.set('hpCock', 0),
    },
    {
      text: 'Watch the run-down',
      detail: 'The rotor should coast for most of a minute. A short run-down means something is rubbing.',
      done: (s) => o(s).n < 0.05,
      auto: async (api) => {
        await api.until(() => o(api.sim).n < 0.05, 120);
      },
    },
    {
      text: 'Tank pump, generator and master OFF',
      controls: ['lpPump', 'generator', 'master', 'igniters'],
      done: (s) => i(s).lpPump < 0.5 && i(s).generator < 0.5 && i(s).master < 0.5,
      auto: async (api) => {
        await api.set('igniters', 0);
        await api.set('lpPump', 0);
        await api.set('generator', 0);
        await api.set('master', 0);
      },
    },
  ],
};

const blowout: Checklist = {
  id: 'blowout',
  title: 'Failed start: blow-out',
  description: 'A start that did not light has left fuel lying in the engine. Blow it out with air before trying again, or the next start burns it all at once.',
  steps: [
    {
      text: 'HP cock SHUT, starter OFF',
      controls: ['hpCock', 'starter'],
      done: (s) => i(s).hpCock < 0.5 && (o(s).starter < 0.5 || i(s).starter === 1),
      auto: async (api) => {
        await api.set('hpCock', 0);
        if (i(api.sim).starter !== 1) await api.set('starter', 0);
      },
    },
    {
      text: 'Let the rotor slow below 30 %, master ON',
      detail: 'The starter will not engage on a rotor that is still spinning fast.',
      controls: ['master'],
      done: (s) => (o(s).n < 0.3 && i(s).master > 0.5) || o(s).starter > 0.5,
      auto: async (api) => {
        await api.set('master', 1);
        await api.until(() => o(api.sim).n < 0.29, 60);
      },
    },
    {
      text: 'Starter to MOTOR for 15 seconds',
      detail: 'The engine is turned without fuel or sparks. The air passing through carries the fuel out of the jet pipe as mist.',
      controls: ['starter'],
      done: (s) => held(s, 'motorSince', o(s).starter > 0.5 && i(s).starter === 1 && o(s).n > 0.1, 15) || (o(s).pooled < 0.02 && o(s).starter > 0.5 && i(s).starter === 1),
      auto: async (api) => {
        await api.set('starter', 1);
        await api.until(() => held(api.sim, 'motorSince', o(api.sim).starter > 0.5 && o(api.sim).n > 0.1, 15), 40);
      },
    },
    {
      text: 'Starter OFF',
      detail: 'Let the starter motor cool before the next attempt.',
      controls: ['starter'],
      done: (s) => o(s).starter < 0.5 && i(s).starter === 0,
      auto: (api) => api.set('starter', 0),
    },
  ],
};

const relight: Checklist = {
  id: 'relight',
  title: 'Relight in flight',
  description: 'The flame has gone out in the air. The airstream keeps the engine turning, so no starter is needed: only fuel and a spark, inside the speeds and heights at which a flame can catch.',
  steps: [
    {
      text: 'In flight: 540 km/h (290 kt) at 3000 m (10,000 ft), HP cock SHUT',
      detail: 'Set under Conditions. The flamed-out engine windmills at about a quarter of full speed. Higher and faster than this the draught through the chamber is too strong, and the air too thin, for a flame to catch.',
      controls: ['airspeed', 'altitude', 'hpCock'],
      done: (s) => o(s).lit > 0.5 || (i(s).airspeed >= 120 && i(s).airspeed <= 175 && i(s).altitude <= 4500 && i(s).hpCock < 0.5 && o(s).n < 0.36),
      auto: async (api) => {
        await api.set('hpCock', 0);
        await api.set('starter', 0);
        await api.set('altitude', 3000, 1.5);
        await api.set('airspeed', 150, 1.5);
        await api.until(() => o(api.sim).n < 0.36 && o(api.sim).n > 0.15, 90);
      },
    },
    {
      text: 'Master and tank pump ON, thrust lever at IDLE',
      controls: ['master', 'lpPump', 'throttle', 'fuelControl'],
      done: (s) => o(s).lit > 0.5 || (i(s).master > 0.5 && i(s).lpPump > 0.5 && i(s).throttle < 0.03 && i(s).fuelControl < 0.5),
      auto: async (api) => {
        await api.set('master', 1);
        await api.set('lpPump', 1);
        await api.set('fuelControl', 0);
        await api.set('throttle', 0, 0.4);
      },
    },
    {
      text: 'Igniters ON',
      detail: 'Without the starter selected the igniters do not fire by themselves.',
      controls: ['igniters'],
      done: (s) => o(s).lit > 0.5 || i(s).igniters > 0.5,
      auto: (api) => api.set('igniters', 1),
    },
    {
      text: 'HP cock OPEN: light-up',
      controls: ['hpCock'],
      done: (s) => o(s).lit > 0.5,
      auto: async (api) => {
        await api.set('hpCock', 1);
        await api.until(() => o(api.sim).lit > 0.5, 15);
      },
    },
    {
      text: 'The engine accelerates to idle on its own',
      detail: 'The ram air does the starter’s job.',
      done: (s) => o(s).running > 0.5 && o(s).n > N_IDLE - 0.03,
      auto: async (api) => {
        await api.until(() => o(api.sim).running > 0.5 && o(api.sim).n > N_IDLE - 0.03, 40);
      },
    },
    {
      text: 'Igniters back to AUTO, generator ON',
      controls: ['igniters', 'generator'],
      done: (s) => i(s).igniters < 0.5 && i(s).generator > 0.5,
      auto: async (api) => {
        await api.set('igniters', 0);
        await api.set('generator', 1);
      },
    },
  ],
};

const surge: Checklist = {
  id: 'surge',
  title: 'Experiment: provoke a surge',
  description: 'Take the fuel control unit out of the loop and do what it exists to prevent. Be quick with the recovery: a surging engine overheats its turbine within seconds.',
  steps: [
    {
      text: 'Engine running on the ground, set 60 % with the fuel control GOVERNED',
      controls: ['throttle', 'fuelControl'],
      done: (s) => memory(s).surged || (o(s).running > 0.5 && Math.abs(o(s).n - 0.6) < 0.03 && i(s).fuelControl < 0.5) || (i(s).fuelControl > 0.5 && o(s).running > 0.5),
      auto: async (api) => {
        memory(api.sim).surged = false;
        await api.set('fuelControl', 0);
        await api.set('throttle', 1 / 3, 1.5);
        await api.until(() => Math.abs(o(api.sim).n - 0.6) < 0.01, 20);
        await api.wait(2);
      },
    },
    {
      text: 'Fuel control to DIRECT',
      detail: 'The lever is now a fuel tap. The engine holds its speed because the tap happens to be set where the governor left it.',
      controls: ['fuelControl'],
      done: (s) => {
        const m = memory(s);
        if (i(s).fuelControl > 0.5 && m.surges < 0) m.surges = o(s).surges;
        if (i(s).fuelControl < 0.5 && !m.surged) m.surges = -1;
        return i(s).fuelControl > 0.5 || m.surged;
      },
      auto: async (api) => {
        await api.set('fuelControl', 1);
        await api.wait(2);
      },
    },
    {
      text: 'Slam the thrust lever to FULL',
      detail: 'Four times the fuel, at once. The pressure in the combustion chamber jumps, the compressor cannot push against it, and the flow through the engine breaks down with a bang, again and again.',
      controls: ['throttle'],
      done: (s) => {
        const m = memory(s);
        if (m.surges >= 0 && o(s).surges > m.surges) m.surged = true;
        return m.surged;
      },
      auto: async (api) => {
        await api.set('throttle', 1);
        await api.until(() => memory(api.sim).surged, 4);
        await api.wait(0.5);
      },
    },
    {
      text: 'Lever back at once, until the surging stops',
      detail: 'Only less fuel lets the compressor recover. Left alone, the surge burns the turbine or blows the flame out.',
      controls: ['throttle'],
      done: (s) => o(s).surging < 0.05 && i(s).throttle < 0.5,
      auto: async (api) => {
        await api.set('throttle', 0.25);
        await api.until(() => o(api.sim).surging < 0.05, 8);
      },
    },
    {
      text: 'Fuel control back to GOVERNED',
      controls: ['fuelControl'],
      done: (s) => i(s).fuelControl < 0.5,
      auto: (api) => api.set('fuelControl', 0),
    },
  ],
};

export const checklists: Checklist[] = [start, power, shutdown, blowout, relight, surge];
