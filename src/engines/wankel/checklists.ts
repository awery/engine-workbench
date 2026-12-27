import { checkMemory } from '../../core/memory';
import type { Checklist, EngineSim, ScriptApi } from '../../core/types';
import { BUZZER_RPM, IDLE_RPM, LIMIT_RPM } from './params';

/**
 * Operating procedures and experiments for the two-rotor engine on its
 * dynamometer. Each step knows how to tell that it has been done and, for an
 * automatic run, how to do itself.
 */

const o = (sim: EngineSim) => sim.outputs;
const i = (sim: EngineSim) => sim.inputs;

// things a check has to remember having seen; cleared when a run starts and when the bench is reset
const memory = checkMemory(() => ({
  peak: false,
  top: false,
  cut: false,
  buzzed: false,
  limited: false,
  cranked: false,
  tested: false,
  dryBest: 0,
  oiled: false,
  turned: false,
  again: false,
  flooded: false,
  triedFrom: -1,
  tried: false,
  swept: false,
  both: 0,
  leading: false,
  trailing: false,
  plain: 0,
  knocked: false,
}));

/** Bring the coolant up to working temperature with the thermal speed turned up. */
async function warm(api: ScriptApi, target = 82): Promise<void> {
  if (o(api.sim).coolant >= target) return;
  const before = i(api.sim).warmup;
  await api.set('warmup', 30);
  await api.until(() => o(api.sim).coolant >= target || o(api.sim).running < 0.5, 600);
  await api.set('warmup', before);
}

/** Crank with the pedal on the floor until the housings are dry. The key stays at START. */
async function sweepOut(api: ScriptApi): Promise<void> {
  await api.set('throttle', 1, 0.2);
  if (i(api.sim).ignition !== 2) await api.set('ignition', 2);
  await api.until(() => o(api.sim).wet < 0.12, 20);
}

const catches = (s: EngineSim): boolean => o(s).rpm > 500 && o(s).fireRate > 0.3;

/** Key to START until it fires, then back to ON. */
async function crank(api: ScriptApi): Promise<void> {
  if (i(api.sim).ignition !== 2) await api.set('ignition', 2);
  await api.until(() => catches(api.sim), 15);
  await api.set('ignition', 1);
  await api.wait(1.5);
}

/** From whatever it is doing to an engine at idle, warm or cold. */
async function unload(api: ScriptApi): Promise<void> {
  await api.set('throttle', 0, 0.3);
  await api.set('crankTest', 0);
  await api.set('plugs', 0);
  await api.set('dynoMode', 0);
  if (o(api.sim).running < 0.5) {
    if (o(api.sim).flooded > 0.5) {
      await sweepOut(api);
      await api.set('throttle', 0, 0.2);
    }
    await crank(api);
  }
}

/** The same, and warm. */
async function idle(api: ScriptApi): Promise<void> {
  await unload(api);
  await warm(api);
}

async function stop(api: ScriptApi): Promise<void> {
  await api.set('throttle', 0, 0.2);
  await api.set('dynoMode', 0);
  await api.set('ignition', 0);
  await api.until(() => o(api.sim).rpm < 5, 15);
}

const start: Checklist = {
  id: 'start',
  title: 'Start',
  description: 'From a cold, dead engine to a steady idle, without flooding it.',
  steps: [
    {
      text: 'Dynamometer FREE, pedal released, compression test OFF',
      detail: 'Nothing loads the engine while it starts. Keep your foot off the pedal: the control unit measures the air and the petrol by itself.',
      controls: ['dynoMode', 'throttle', 'crankTest'],
      done: (s) => i(s).dynoMode === 0 && i(s).throttle < 0.02 && i(s).crankTest === 0,
      auto: async (api) => {
        await api.set('throttle', 0, 0.3);
        await api.set('crankTest', 0);
        await api.set('dynoMode', 0);
      },
    },
    {
      text: 'Key ON; wait for the fuel pressure',
      detail: 'The control unit wakes up and runs the pump in the tank for two seconds: 3 bar at the injectors.',
      controls: ['ignition'],
      done: (s) => i(s).ignition >= 1 && (o(s).fuelPressure > 2.3e5 || o(s).running > 0.5),
      auto: async (api) => {
        if (i(api.sim).ignition < 1) await api.set('ignition', 1);
        await api.until(() => o(api.sim).fuelPressure > 2.3e5, 6);
      },
    },
    {
      text: 'If FLOODED is lit: pedal on the floor and crank until it goes out',
      detail: 'An engine that was started cold and stopped straight away has raw petrol lying in its housings, and will not fire. With the pedal on the floor the control unit injects nothing while cranking, and the rotors sweep the petrol out. Otherwise this step is already done.',
      controls: ['throttle', 'ignition'],
      done: (s) => o(s).running > 0.5 || (o(s).flooded < 0.5 && i(s).throttle < 0.02),
      auto: async (api) => {
        await sweepOut(api);
        await api.set('throttle', 0, 0.2);
      },
    },
    {
      text: 'Key to START; release when it fires',
      detail: 'Cold, a third of the petrol lands on the metal and never burns, so more of it is sprayed in. Let the engine run once it has started: this is the petrol that floods it if it is switched off again now.',
      controls: ['ignition'],
      done: (s) => o(s).running > 0.5 && i(s).ignition === 1,
      auto: crank,
    },
    {
      text: 'Oil pressure up, idle settling',
      detail: 'The oil does more here than in a piston engine: besides the bearings it cools the rotors from inside, and a little of it is burned to keep the apex seals sliding.',
      done: (s) => o(s).running > 0.5 && o(s).oilPressure > 1.5e5 && o(s).rpm < o(s).idleTarget + 250,
      auto: async (api) => {
        await api.until(() => o(api.sim).oilPressure > 1.5e5 && o(api.sim).rpm < o(api.sim).idleTarget + 250, 20);
      },
    },
  ],
};

const warmup: Checklist = {
  id: 'warmup',
  title: 'Warm-up',
  description: 'What changes between a cold engine and a warm one.',
  steps: [
    {
      text: 'Engine idling, dynamometer FREE, pedal released',
      controls: ['ignition', 'dynoMode', 'throttle'],
      done: (s) => o(s).running > 0.5 && i(s).dynoMode === 0 && i(s).throttle < 0.02,
      auto: unload,
    },
    {
      text: 'Warm the coolant to 82 °C',
      detail: 'Use "Thermal speed" under Conditions to shorten the wait. Watch the two sides of the rotor housing: the plug side always has the fire passing over it, the intake side only ever sees fresh air. No piston engine is heated so unevenly.',
      controls: ['warmup'],
      done: (s) => o(s).running > 0.5 && o(s).coolant >= 82,
      auto: (api) => warm(api),
    },
    {
      text: `CLOSED LOOP on, idle near ${IDLE_RPM} rpm`,
      detail: 'Listen to the idle: uneven, though nothing is wrong. The exhaust port is still open when the intake port opens, and a quarter of what is in the chamber is old gas. No two power strokes are alike.',
      done: (s) => o(s).closedLoop > 0.5 && Math.abs(o(s).rpm - IDLE_RPM) < 90,
      auto: async (api) => {
        await api.until(() => o(api.sim).closedLoop > 0.5 && o(api.sim).rpm < IDLE_RPM + 90, 40);
      },
    },
  ],
};

const pull: Checklist = {
  id: 'pull',
  title: 'Power run',
  description: 'Trace the torque curve: the dynamometer holds each speed while the engine gives all it has.',
  steps: [
    {
      text: 'Engine warm: coolant above 80 °C',
      detail: 'The control unit holds back the boost until the engine is warm.',
      controls: ['warmup'],
      done: (s) => o(s).running > 0.5 && o(s).coolant > 80,
      auto: idle,
    },
    {
      text: 'Dynamometer to HOLD at 1500 rpm',
      controls: ['dynoMode', 'holdRpm'],
      done: (s) => i(s).dynoMode === 2 && (memory(s).top || Math.abs(i(s).holdRpm - 1500) <= 150),
      auto: async (api) => {
        await api.set('holdRpm', 1500);
        await api.set('dynoMode', 2);
        await api.wait(2);
      },
    },
    {
      text: 'Pedal to the floor',
      detail: 'Little happens. At low speed the gas has time to leak past the seals and the turbocharger gets hardly any exhaust: a rotary is weak down here.',
      controls: ['throttle'],
      done: (s) => i(s).throttle > 0.95 || memory(s).top,
      auto: async (api) => {
        await api.set('throttle', 1, 0.8);
        await api.wait(3);
      },
    },
    {
      text: 'Raise the held speed step by step to 6500 rpm',
      detail: 'The torque is at its best around 4000 rpm, at about 277 N·m, and then falls only slowly, so that the power keeps climbing to about 150 kW. The mixture is rich on purpose, λ a little over 0.8: the extra petrol cools the seals and the turbine. It is one reason for the thirst.',
      controls: ['holdRpm'],
      done: (s) => {
        const m = memory(s);
        if (i(s).dynoMode === 2 && i(s).throttle > 0.95) {
          if (o(s).rpm > 2800 && o(s).rpm < 4600 && o(s).torque > 250) m.peak = true;
          if (o(s).rpm > 6200 && o(s).power > 135e3) m.top = true;
        }
        return m.top && m.peak;
      },
      auto: async (api) => {
        for (let rpm = 2000; rpm <= 6500; rpm += 500) {
          await api.set('holdRpm', rpm, 0.8);
          await api.wait(1.8);
        }
        await api.wait(1.5);
      },
    },
    {
      text: 'Release the pedal: over-run',
      detail: 'The dynamometer still holds the speed, so it now drives the engine. FUEL CUT lights: the injectors are off, as when a car slows down in gear.',
      controls: ['throttle'],
      done: (s) => {
        const m = memory(s);
        if (i(s).throttle < 0.02 && o(s).dfco > 0.5) m.cut = true;
        return m.cut;
      },
      auto: async (api) => {
        await api.set('throttle', 0, 0.4);
        await api.until(() => o(api.sim).dfco > 0.5, 5);
        await api.wait(1.5);
      },
    },
    {
      text: 'Held speed down to 2000 rpm, then dynamometer FREE',
      controls: ['holdRpm', 'dynoMode'],
      done: (s) => i(s).dynoMode === 0 && o(s).rpm < 1300 && i(s).throttle < 0.02,
      auto: async (api) => {
        await api.set('holdRpm', 2000, 2.5);
        await api.wait(1);
        await api.set('dynoMode', 0);
        await api.until(() => o(api.sim).rpm < 1000, 12);
        await api.wait(1.5);
      },
    },
  ],
};

const revs: Checklist = {
  id: 'revs',
  title: 'The buzzer',
  description: 'Nothing in this engine goes up and down, so nothing shakes. That is why the car it came from has a buzzer.',
  steps: [
    {
      text: 'Engine warm, dynamometer FREE, idling',
      controls: ['dynoMode', 'warmup', 'throttle'],
      done: (s) => (o(s).running > 0.5 && o(s).coolant > 80 && i(s).dynoMode === 0 && i(s).throttle < 0.02) || memory(s).buzzed,
      auto: idle,
    },
    {
      text: `A quarter pedal: let it rev past ${BUZZER_RPM} rpm`,
      detail: 'With no load the speed runs away quickly. Each rotor weighs under 6 kg and only rolls round; counterweights at the ends of the shaft balance it completely. The buzzer goes off shortly before the red line, because a driver would not feel that it is near.',
      controls: ['throttle'],
      done: (s) => {
        const m = memory(s);
        if (o(s).buzzer > 0.5) m.buzzed = true;
        return m.buzzed;
      },
      auto: async (api) => {
        await api.set('throttle', 0.25, 0.6);
        await api.until(() => o(api.sim).buzzer > 0.5, 12);
        await api.wait(0.3);
      },
    },
    {
      text: `Hold it there: the limiter cuts in at ${LIMIT_RPM} rpm`,
      detail: 'The control unit cuts the fuel, lets it back in a little lower, and cuts it again. The rotors turn at only a third of the speed on the dial.',
      controls: ['throttle'],
      done: (s) => {
        const m = memory(s);
        if (o(s).revLimit > 0.5) m.limited = true;
        return m.limited;
      },
      auto: async (api) => {
        await api.until(() => o(api.sim).revLimit > 0.5, 10);
        await api.wait(1.2);
      },
    },
    {
      text: 'Release the pedal and let it fall back to idle',
      controls: ['throttle'],
      done: (s) => i(s).throttle < 0.02 && o(s).rpm < 1100 && o(s).running > 0.5,
      auto: async (api) => {
        await api.set('throttle', 0, 0.2);
        await api.until(() => o(api.sim).rpm < 1000, 20);
      },
    },
  ],
};

/** The torque with both plugs at work, 4000 rpm and the pedal down: the most seen so far, for it goes on rising with the boost. */
function withBoth(s: EngineSim): number {
  const m = memory(s);
  if (i(s).plugs === 0 && i(s).dynoMode === 2 && i(s).throttle > 0.95 && Math.abs(o(s).rpm - 4000) < 200 && o(s).map > 150e3) m.both = Math.max(m.both, o(s).torque);
  return m.both;
}

const plugs: Checklist = {
  id: 'plugs',
  title: 'Two plugs to a rotor',
  description: 'The chamber is long and thin, and it is moving. See what each of the two spark plugs does.',
  steps: [
    {
      text: 'Engine warm; HOLD at 4000 rpm, pedal to the floor',
      detail: 'Both plugs at work. Note the torque and the exhaust temperature. The leading plug fires first, into the part of the chamber that moves ahead; the trailing plug follows a little later and lights what lags behind.',
      controls: ['dynoMode', 'holdRpm', 'throttle', 'plugs', 'warmup'],
      done: (s) => withBoth(s) > 230,
      auto: async (api) => {
        await idle(api);
        await api.set('holdRpm', 4000);
        await api.set('dynoMode', 2);
        await api.set('throttle', 1, 0.5);
        await api.until(() => o(api.sim).map > 157e3, 10);
        await api.wait(4);
      },
    },
    {
      text: 'Spark plugs to LEADING: the trailing ones are off',
      detail: 'A few percent less torque. The flame has to run backwards, against the way the chamber moves, and the last of the charge is still unburned when the port opens.',
      controls: ['plugs'],
      done: (s) => {
        const m = memory(s);
        const both = withBoth(s);
        if (i(s).plugs === 1 && o(s).torque < both - 6) m.leading = true;
        return m.leading;
      },
      auto: async (api) => {
        await api.set('plugs', 1);
        await api.wait(4);
      },
    },
    {
      text: 'Now to TRAILING: the leading ones are off',
      detail: 'Much worse: a quarter of the torque is gone and the exhaust is hotter. The trailing plug alone fires late and sees only the lagging end of the chamber. This is what a dead leading plug feels like.',
      controls: ['plugs'],
      done: (s) => {
        const m = memory(s);
        const both = withBoth(s);
        if (i(s).plugs === 2 && o(s).torque < 0.87 * both) m.trailing = true;
        return m.trailing;
      },
      auto: async (api) => {
        await api.set('plugs', 2);
        await api.wait(5);
      },
    },
    {
      text: 'Back to BOTH; pedal released, dynamometer FREE',
      controls: ['plugs', 'throttle', 'dynoMode'],
      done: (s) => i(s).plugs === 0 && i(s).throttle < 0.02 && i(s).dynoMode === 0,
      auto: async (api) => {
        await api.set('plugs', 0);
        await api.set('throttle', 0, 0.4);
        await api.set('dynoMode', 0);
        await api.wait(2);
      },
    },
  ],
};

const knock: Checklist = {
  id: 'knock',
  title: 'Boost, spark and knock',
  description: 'How close a turbocharged rotary runs to the edge, and what stands guard. Do not leave it knocking: detonation breaks apex seals.',
  steps: [
    {
      text: 'Engine warm; HOLD at 4000 rpm, pedal to the floor',
      detail: 'About 0.6 bar of boost, the spark some 12° before top dead centre, no knock.',
      controls: ['dynoMode', 'holdRpm', 'throttle', 'warmup'],
      done: (s) => {
        const m = memory(s);
        if (i(s).sparkTrim === 0 && i(s).dynoMode === 2 && i(s).throttle > 0.95 && o(s).map > 150e3) m.plain = Math.max(m.plain, o(s).torque);
        return m.plain > 230;
      },
      auto: async (api) => {
        await idle(api);
        await api.set('sparkTrim', 0);
        await api.set('boostTrim', 0);
        await api.set('holdRpm', 4000);
        await api.set('dynoMode', 2);
        await api.set('throttle', 1, 0.5);
        await api.until(() => o(api.sim).map > 157e3, 10);
        await api.wait(4);
      },
    },
    {
      text: 'Spark trim to +12°',
      detail: 'Fired earlier, the charge burns while the chamber is still shrinking. Its last part is squeezed so hard that it explodes by itself. The knock sensor hears it: KNOCK lights, and the control unit takes away the advance it was given and lowers the boost. The torque falls instead of rising.',
      controls: ['sparkTrim'],
      done: (s) => {
        const m = memory(s);
        if (o(s).knockRetard > 4 && i(s).sparkTrim > 8) m.knocked = true;
        return m.knocked;
      },
      auto: async (api) => {
        await api.set('sparkTrim', 12, 2);
        await api.until(() => o(api.sim).knockRetard > 4, 8);
        await api.wait(2);
      },
    },
    {
      text: 'Spark trim back to zero; wait for the knock to go',
      detail: 'The control unit gives the advance back slowly. More boost on top of the advance, or low-octane fuel, and the sensor can no longer keep up: within seconds a seal breaks, and two of the three chambers of that rotor are lost.',
      controls: ['sparkTrim', 'boostTrim'],
      done: (s) => i(s).sparkTrim === 0 && o(s).knockRetard < 1,
      auto: async (api) => {
        await api.set('sparkTrim', 0, 0.5);
        await api.until(() => o(api.sim).knockRetard < 1, 22);
      },
    },
    {
      text: 'Pedal released, dynamometer FREE',
      controls: ['throttle', 'dynoMode'],
      done: (s) => i(s).throttle < 0.02 && i(s).dynoMode === 0,
      auto: async (api) => {
        await api.set('throttle', 0, 0.4);
        await api.set('dynoMode', 0);
        await api.wait(2);
      },
    },
  ],
};

const measured = (s: EngineSim): boolean => [1, 2, 3, 4, 5, 6].every((k) => o(s)[`comp${k}`] > 0);

const compression: Checklist = {
  id: 'compression',
  title: 'Compression test',
  description: 'The first thing to ask of a used rotary. Six chambers, six pressures; the pattern tells which seal is worn.',
  steps: [
    {
      text: 'Engine stopped, dynamometer FREE',
      detail: 'Best done warm, when everything has its running clearances.',
      controls: ['ignition', 'dynoMode'],
      done: (s) => (o(s).running < 0.5 && o(s).rpm < 30 && i(s).dynoMode === 0) || memory(s).tested,
      auto: stop,
    },
    {
      text: 'Compression test to TEST, pedal to the floor',
      detail: 'The coils and the injectors are unplugged, so nothing can fire. The pedal opens the throttle, so that the chambers can fill.',
      controls: ['crankTest', 'throttle'],
      done: (s) => (i(s).crankTest === 1 && i(s).throttle > 0.95) || memory(s).tested,
      auto: async (api) => {
        await api.set('crankTest', 1);
        await api.set('throttle', 1, 0.4);
      },
    },
    {
      text: 'Crank for four seconds, then key back to ON',
      detail: 'Open "Compression and seals" in the overlay to see all six. A sound engine shows about 8 bar in every chamber. One worn seal lowers the two chambers it stands between; six low readings mean seals without oil, or a tired engine.',
      controls: ['ignition'],
      done: (s) => {
        const m = memory(s);
        if (i(s).crankTest === 1 && i(s).ignition === 2 && o(s).rpm > 180) m.cranked = true;
        if (m.cranked && i(s).crankTest === 1 && i(s).ignition < 2 && o(s).rpm < 100 && measured(s)) {
          if (!m.tested) m.dryBest = o(s).compWeakest;
          m.tested = true;
        }
        return m.tested;
      },
      auto: async (api) => {
        await api.set('ignition', 2);
        await api.wait(4);
        await api.set('ignition', 1);
        await api.until(() => o(api.sim).rpm < 30, 8);
      },
    },
    {
      text: 'A spoonful of oil into each plug hole',
      detail: 'Press "Oil in the plug holes" while the engine stands still. Oil fills the gaps at the seals for a while.',
      controls: ['oilShot'],
      done: (s) => {
        const m = memory(s);
        if (o(s).film > 1.3) m.oiled = true;
        return m.oiled;
      },
      auto: async (api) => {
        await api.until(() => o(api.sim).rpm < 5, 8);
        api.trigger('oilShot');
        await api.wait(1);
      },
    },
    {
      text: 'Crank again and compare',
      detail: 'Every reading comes up, a worn chamber the most. If oil brings the pressure back, the seals are to blame. (If it did not, the gas would be getting out past the sides of the rotor.)',
      controls: ['ignition'],
      done: (s) => {
        const m = memory(s);
        if (m.oiled && i(s).crankTest === 1 && o(s).rpm > 180) m.turned = true;
        // (all the way up already, if oil was put in not long ago)
        if (m.turned && i(s).ignition < 2 && o(s).rpm < 100 && o(s).compWeakest > Math.min(8.4e5, m.dryBest + 0.4e5)) m.again = true;
        return m.again;
      },
      auto: async (api) => {
        await api.set('ignition', 2);
        await api.wait(4);
        await api.set('ignition', 1);
        await api.until(() => o(api.sim).rpm < 30, 8);
      },
    },
    {
      text: 'Pedal released, compression test OFF',
      detail: 'The next start will be a smoky one: the oil has to burn off.',
      controls: ['throttle', 'crankTest'],
      done: (s) => i(s).crankTest === 0 && i(s).throttle < 0.02,
      auto: async (api) => {
        await api.set('throttle', 0, 0.3);
        await api.set('crankTest', 0);
      },
    },
  ],
};

const flood: Checklist = {
  id: 'flood',
  title: 'Flooded engine',
  setsFault: true,
  description: 'The classic trouble: moved a few metres on a cold morning, switched off, and it will not start again.',
  steps: [
    {
      text: 'Flood it: start it cold and switch it off at once',
      detail: 'With the coolant below about 30 °C, much of the petrol sprayed in for the cold start lies unburned on the metal. Once the engine stands still it runs down and collects. (A warm engine does not do this; there, switch on "Flooded engine" under Faults instead.)',
      controls: ['ignition'],
      done: (s) => {
        const m = memory(s);
        if (o(s).flooded > 0.5 && o(s).running < 0.5) m.flooded = true;
        return m.flooded;
      },
      auto: async (api) => {
        await api.set('throttle', 0, 0.2);
        await api.set('crankTest', 0);
        await api.set('dynoMode', 0);
        if (o(api.sim).coolant < 26 && o(api.sim).running < 0.5) await crank(api);
        await stop(api);
        await api.wait(0.5);
        if (o(api.sim).wet < 0.9) {
          // too warm for it (off and on again, should it have been cleared once already)
          api.sim.setFault('flooded', false);
          api.sim.setFault('flooded', true);
        }
        await api.wait(0.5);
      },
    },
    {
      text: 'Try to start it, pedal released',
      detail: 'It spins with a smooth whirr instead of the usual beat: the petrol has washed the oil off the apex seals, and there is little compression to turn against. The plugs are wet. Every further try sprays in more petrol.',
      controls: ['ignition', 'throttle'],
      done: (s) => {
        const m = memory(s);
        const trying = i(s).ignition === 2 && o(s).starter > 0.5 && i(s).throttle < 0.5 && o(s).running < 0.5;
        if (!trying) m.triedFrom = -1;
        else if (m.triedFrom < 0) m.triedFrom = s.time;
        else if (s.time - m.triedFrom > 2.5) m.tried = true;
        return m.tried;
      },
      auto: async (api) => {
        await api.set('ignition', 2);
        await api.wait(3);
      },
    },
    {
      text: 'Pedal to the floor, and keep cranking until FLOODED goes out',
      detail: 'FUEL CUT, PEDAL lights: the control unit injects nothing while the pedal is down. The rotors sweep the petrol out of the exhaust ports, and the metering pump begins to put oil back on the seals. Watch "Raw petrol in the housings" fall. The starter stands forty seconds of it.',
      controls: ['throttle', 'ignition'],
      done: (s) => {
        const m = memory(s);
        if (o(s).flooded < 0.5 && (o(s).clearFlood > 0.5 || o(s).running > 0.5)) m.swept = true;
        return m.swept;
      },
      auto: sweepOut,
    },
    {
      text: 'Release the pedal: it catches',
      detail: 'Reluctantly at first, while the oil film builds up again and the compression returns. Now let it warm up properly before switching it off.',
      controls: ['throttle', 'ignition'],
      done: (s) => o(s).running > 0.5 && i(s).ignition === 1 && i(s).throttle < 0.1,
      auto: async (api) => {
        await api.set('throttle', 0, 0.2);
        await crank(api);
      },
    },
  ],
};

const shutdown: Checklist = {
  id: 'shutdown',
  title: 'Shutdown',
  description: 'Stop the engine: never cold, and never straight after hard running.',
  steps: [
    {
      text: 'Pedal released, dynamometer FREE',
      controls: ['throttle', 'dynoMode'],
      done: (s) => i(s).throttle < 0.02 && i(s).dynoMode === 0,
      auto: async (api) => {
        await api.set('throttle', 0, 0.4);
        await api.set('dynoMode', 0);
        await api.wait(1);
      },
    },
    {
      text: 'Coolant above 50 °C',
      detail: 'Stopped cold, the petrol for the cold start collects in the housings and floods the engine. If you have started it, let it warm up, even if you only wanted to move it.',
      controls: ['warmup'],
      done: (s) => o(s).coolant > 50 || o(s).running < 0.5,
      auto: (api) => warm(api, 55),
    },
    {
      text: 'Let it idle until the turbocharger has cooled',
      detail: 'The exhaust of a rotary is hotter than that of a piston engine, and after hard running the turbine glows. Its bearing is cooled by the oil, which stops with the engine: let it idle until the turbine is well below its red heat.',
      done: (s) => o(s).turbineTemp < 520 || o(s).running < 0.5,
      auto: async (api) => {
        const before = i(api.sim).warmup;
        await api.set('warmup', 30);
        await api.until(() => o(api.sim).turbineTemp < 510, 120);
        await api.set('warmup', before);
      },
    },
    {
      text: 'Key OFF',
      detail: 'The control unit stops the injectors and the coils at once.',
      controls: ['ignition'],
      done: (s) => i(s).ignition === 0 && o(s).rpm < 30,
      auto: async (api) => {
        await api.set('ignition', 0);
        await api.until(() => o(api.sim).rpm < 30, 12);
      },
    },
  ],
};

export const checklists: Checklist[] = [start, warmup, pull, revs, plugs, knock, compression, flood, shutdown];
