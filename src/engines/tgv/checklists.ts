import { checkMemory } from '../../core/memory';
import type { Checklist, EngineSim, ScriptApi } from '../../core/types';

/**
 * Operating procedures for the TGV. Each step knows how to tell that it has
 * been done and, for an automatic run, how to do itself.
 */

const o = (sim: EngineSim) => sim.outputs;
const i = (sim: EngineSim) => sim.inputs;
const KMH = 1 / 3.6;
const away = (sim: EngineSim) => o(sim).speed > 4;

// things a step has to remember having seen; cleared when a run starts and when the bench is reset
const KEYS = ['cruiseSince', 'electricSeen', 'deadSeen', 'fullFieldSince', 'weakSince', 'climbSince', 'slipSeen', 'gripSince', 'chopperSince', 'throughSeen', 'announced', 'angleSeen', 'downSince', 'horned'] as const;
type Key = (typeof KEYS)[number];
const memory = checkMemory(() => Object.fromEntries(KEYS.map((k) => [k, -1])) as Record<Key, number>);
/** True once `test` has held without a break for `seconds` of simulated time. */
function held(sim: EngineSim, key: Key, test: boolean, seconds: number): boolean {
  const m = memory(sim);
  if (!test) {
    m[key] = -1;
    return false;
  }
  if (m[key] < 0) m[key] = sim.time;
  return sim.time - m[key] >= seconds;
}
/** True once `test` has been true at any moment since the bench was reset. */
function once(sim: EngineSim, key: Key, test: boolean): boolean {
  const m = memory(sim);
  if (test && m[key] < 0) m[key] = sim.time;
  return m[key] >= 0;
}

/** From whatever state it is in to a train under the wire, breaker closed, ready to pull. */
async function ready(api: ScriptApi): Promise<void> {
  const s = api.sim;
  await api.set('battery', 1);
  if (i(s).wire < 0.5) await api.set('wire', 1);
  const right = i(s).wire > 1.5 ? 2 : 1;
  if (i(s).breaker < 0.5) {
    await api.set('traction', 0);
    if (i(s).panto !== right) {
      await api.set('panto', 0);
      await api.until(() => o(s).panto < 0.05, 6);
      await api.set('panto', right);
    }
    await api.until(() => o(s).panto > 0.99 && o(s).contact > 0.5, 20);
    await api.wait(0.5);
    await api.set('breaker', 1);
  }
  // a handle that was open when the breaker closed pulls nothing until it has been back at zero
  if (o(s).motorI < 1) await api.set('traction', 0);
  await api.until(() => o(s).air > 6e5, 25);
  if (i(s).reverser < 0.5) {
    if (o(s).speed > 0.4) {
      await api.set('brake', 1, 1);
      await api.until(() => o(s).speed < 0.05, 60);
    }
    await api.set('reverser', 1);
  }
  await api.set('brake', 0, 0.5);
}

/** Bring the train to a speed, km/h. */
async function reach(api: ScriptApi, kmh: number, seconds = 200): Promise<void> {
  await ready(api);
  await api.set('cruise', 0);
  await api.set('grade', 0);
  await api.set('traction', 1, 2);
  await api.until(() => o(api.sim).speed > kmh * KMH, seconds);
}

const start: Checklist = {
  id: 'start',
  title: 'Wake it up and pull away',
  description: 'The train has stood overnight with everything off: pantographs down, a little air left in the tanks, brakes on.',
  steps: [
    {
      text: 'Battery ON',
      detail: 'Before the train can take anything from the wire, something has to work the valves and relays: 72 volts from a battery.',
      controls: ['battery'],
      done: (s) => o(s).battery > 58,
      auto: (api) => api.set('battery', 1),
    },
    {
      text: 'Raise the 25 kV pantograph',
      detail: 'Air lifts it. After a night there is too little, so a small compressor on the battery makes some first; then the pan rises to the wire and presses on it with some seventy newtons, no more than the weight of a full bucket.',
      controls: ['panto'],
      done: (s) => (o(s).panto > 0.99 && o(s).contact > 0.5) || away(s),
      auto: async (api) => {
        await api.set('panto', i(api.sim).wire > 1.5 ? 2 : 1);
        await api.until(() => o(api.sim).panto > 0.99, 20);
      },
    },
    {
      text: 'Main breaker CLOSED',
      detail: 'A bang on the roof: 25,000 volts are on the transformer, which begins to hum. Fans, compressor and battery charger start.',
      controls: ['breaker'],
      done: (s) => o(s).breaker > 0.5,
      auto: async (api) => {
        await api.wait(0.8);
        // the traction stays locked if its handle is not at zero when the breaker closes
        await api.set('traction', 0);
        await api.set('breaker', 1);
      },
    },
    {
      text: 'Wait for the air: 7 bar',
      detail: 'The brakes of the train are held off by air. If it runs out, they go on.',
      done: (s) => o(s).air > 6.9e5 || away(s),
      auto: async (api) => {
        await api.until(() => o(api.sim).air > 7e5, 40);
      },
    },
    {
      text: 'Reverser FORWARD, horn, brake OFF',
      controls: ['reverser', 'horn', 'brake'],
      done: (s) => i(s).reverser > 0.5 && i(s).brake < 0.05,
      auto: async (api) => {
        await api.set('reverser', 1);
        api.trigger('horn');
        await api.wait(1.2);
        await api.set('brake', 0, 1);
      },
    },
    {
      text: 'Traction up to a third: it moves',
      detail: 'The thyristors open very late in each half wave: the motors stand still, make no voltage of their own, and need only some thirty volts to fill with current. The current makes the pull; the voltage follows the speed.',
      controls: ['traction'],
      done: (s) => o(s).running > 0.5,
      auto: async (api) => {
        // from zero, in case the breaker was closed with the handle already moved
        await api.set('traction', 0);
        await api.set('traction', 0.35, 1.5);
        await api.until(() => o(api.sim).running > 0.5, 20);
      },
    },
    {
      text: 'Traction FULL, and reach 80 km/h',
      detail: '840 amperes in each of the twelve motors, 195 kN at the rails. Watch the firing angle: as the motors turn faster it moves forward, and the voltage grows with the speed.',
      controls: ['traction'],
      done: (s) => o(s).speed > 80 * KMH,
      auto: async (api) => {
        await api.set('traction', 1, 2);
        await api.until(() => o(api.sim).speed > 81 * KMH, 60);
      },
    },
  ],
};

const express: Checklist = {
  id: 'express',
  title: 'Up to 260 km/h',
  description: 'The speed of the first years between Paris and Lyon, and how little it takes to hold it.',
  steps: [
    {
      text: 'Under way with full traction',
      controls: ['traction', 'brake'],
      done: (s) => o(s).running > 0.5 && i(s).traction > 0.9 && i(s).brake < 0.05,
      auto: async (api) => {
        await ready(api);
        await api.set('grade', 0);
        await api.set('traction', 1, 2);
        await api.until(() => o(api.sim).running > 0.5, 20);
      },
    },
    {
      text: 'Hold set speed ON, set to 260 km/h',
      detail: 'The control will ease the current by itself as the speed is reached.',
      controls: ['cruise', 'setSpeed'],
      done: (s) => i(s).cruise > 0.5 && Math.abs(i(s).setSpeed - 260) < 6,
      auto: async (api) => {
        await api.set('setSpeed', 260, 0.5);
        await api.set('cruise', 1);
      },
    },
    {
      text: 'Pass 120 km/h: from pull to power',
      detail: 'So far the current was the limit and the pull stayed the same. Now it is the power, 535 kW in each motor: the faster the train, the smaller the pull.',
      done: (s) => o(s).speed > 120 * KMH,
      auto: async (api) => {
        await api.until(() => o(api.sim).speed > 121 * KMH, 60);
      },
    },
    {
      text: 'Pass 215 km/h: the field weakens',
      detail: 'The motors now make 1040 volts of their own against 1100 from the bridge, and nothing would be left to push the current through. So part of it is led past the field coils: a weaker field makes less voltage against the current.',
      done: (s) => o(s).speed > 215 * KMH && o(s).field < 0.97,
      auto: async (api) => {
        await api.until(() => o(api.sim).speed > 216 * KMH && o(api.sim).field < 0.95, 120);
      },
    },
    {
      text: 'Hold 260 km/h',
      detail: 'Air resistance alone now takes some 57 kN and 4100 kW, two thirds of what the motors can do. On the way to Lyon the rest is for the hills.',
      controls: ['cruise'],
      done: (s) => held(s, 'cruiseSince', o(s).speed > 250 * KMH && o(s).speed < 266 * KMH, 5),
      auto: async (api) => {
        await api.until(() => o(api.sim).speed > 252 * KMH, 200);
        await api.wait(6);
      },
    },
  ],
};

const brake: Checklist = {
  id: 'brake',
  title: 'Brake with the motors',
  description: 'Four hundred tonnes at 220 km/h hold 220 kilowatt-hours of energy. The motors take the first bite of it, and they need no wire to do it.',
  steps: [
    {
      text: 'Run at 220 km/h or more',
      controls: ['traction'],
      done: (s) => o(s).speed > 219 * KMH || once(s, 'electricSeen', o(s).modeBrake > 0.5 && o(s).electricBrake > 2e4),
      auto: (api) => reach(api, 221),
    },
    {
      text: 'Traction to zero, brake to about 30 %',
      detail: 'The motors are switched over in under a second. Their fields now hang on the battery, their armatures on resistors in the roof: the wheels drive the motors, and the current they make holds them back.',
      controls: ['traction', 'brake', 'ebrake'],
      done: (s) => once(s, 'electricSeen', o(s).modeBrake > 0.5 && o(s).electricBrake > 2e4),
      auto: async (api) => {
        await api.set('ebrake', 1);
        await api.set('traction', 0, 0.8);
        await api.set('brake', 0.3, 1);
        await api.until(() => o(api.sim).electricBrake > 4e4, 8);
      },
    },
    {
      text: 'Lower the pantograph while it brakes',
      detail: 'Breaker open, pantograph down, no voltage anywhere from outside: the brake holds on. That is why the fields are fed from the battery and not from the wire.',
      controls: ['breaker', 'panto'],
      done: (s) => once(s, 'deadSeen', o(s).lineV < 100 && o(s).modeBrake > 0.5 && o(s).electricBrake > 2e4),
      auto: async (api) => {
        await api.set('breaker', 0);
        await api.set('panto', 0);
        await api.until(() => o(api.sim).lineV < 100, 6);
        await api.wait(1.5);
      },
    },
    {
      text: 'Brake down to 30 km/h, and watch the electric brake fade',
      detail: 'Below about 160 km/h the field current reaches its limit, and the motors make less and less voltage. The discs of the coaches take over, by themselves.',
      controls: ['brake'],
      done: (s) => o(s).speed < 30 * KMH,
      auto: async (api) => {
        await api.set('brake', 0.45, 1);
        await api.until(() => o(api.sim).speed < 29 * KMH, 120);
      },
    },
    {
      text: 'Stop, then raise the pantograph and close the breaker',
      controls: ['brake', 'panto', 'breaker'],
      done: (s) => o(s).speed < 0.1 && o(s).breaker > 0.5,
      auto: async (api) => {
        await api.until(() => o(api.sim).speed < 0.05, 60);
        await api.set('panto', i(api.sim).wire > 1.5 ? 2 : 1);
        await api.until(() => o(api.sim).panto > 0.99, 20);
        await api.wait(0.5);
        await api.set('breaker', 1);
      },
    },
  ],
};

const change: Checklist = {
  id: 'change',
  title: 'From 1500 volts to 25,000',
  description: 'Paris has the old wire of the thirties, the new line a modern one. The train changes from one to the other at speed, with the pantographs down.',
  steps: [
    {
      text: 'Standing still, breaker open, pantograph down: choose the 1.5 kV wire',
      controls: ['wire', 'breaker', 'panto', 'brake'],
      done: (s) => i(s).wire > 1.5 || once(s, 'chopperSince', o(s).duty > 0.05 && o(s).speed > 5),
      auto: async (api) => {
        const s = api.sim;
        await api.set('battery', 1);
        await api.set('traction', 0);
        await api.set('cruise', 0);
        await api.set('brake', 1, 1);
        await api.until(() => o(s).speed < 0.05, 90);
        await api.set('breaker', 0);
        await api.set('panto', 0);
        await api.until(() => o(s).panto < 0.05, 6);
        await api.set('wire', 2);
      },
    },
    {
      text: 'Raise the 1.5 kV pantograph and pull away',
      detail: 'There is no use for a transformer now: direct current goes straight to the bridges, and their thyristors chop it into pulses, three hundred a second. You can hear them.',
      controls: ['panto', 'breaker', 'reverser', 'traction'],
      done: (s) => once(s, 'chopperSince', o(s).duty > 0.05 && o(s).speed > 5),
      auto: async (api) => {
        await ready(api);
        await api.set('traction', 1, 2);
        await api.until(() => o(api.sim).duty > 0.05 && o(api.sim).speed > 6, 30);
      },
    },
    {
      text: 'Reach 100 km/h',
      detail: 'Look at the current from the wire: 2700 amperes, as much as the old wire may give, for half the power. That is why the new line was built with 25,000 volts.',
      done: (s) => o(s).speed > 100 * KMH || i(s).wire === 1,
      auto: async (api) => {
        await api.until(() => o(api.sim).speed > 101 * KMH, 120);
      },
    },
    {
      text: 'Traction off, breaker OPEN, pantograph DOWN',
      detail: 'Signs beside the track announce the change. Between the two wires lies a piece without any voltage, and the train rolls through it.',
      controls: ['traction', 'breaker', 'panto'],
      done: (s) => (o(s).breaker < 0.5 && o(s).panto < 0.05) || i(s).wire === 1,
      auto: async (api) => {
        await api.set('traction', 0, 0.8);
        await api.wait(0.6);
        await api.set('breaker', 0);
        await api.set('panto', 0);
        await api.until(() => o(api.sim).panto < 0.05, 6);
      },
    },
    {
      text: 'Now under the 25 kV wire: raise the other pantograph, close the breaker',
      controls: ['wire', 'panto', 'breaker'],
      done: (s) => i(s).wire === 1 && o(s).breaker > 0.5,
      auto: async (api) => {
        await api.set('wire', 1);
        await api.wait(0.5);
        await api.set('panto', 1);
        await api.until(() => o(api.sim).contact > 0.5 && o(api.sim).panto > 0.99, 12);
        await api.wait(0.4);
        await api.set('breaker', 1);
      },
    },
    {
      text: 'Full traction, and past 160 km/h',
      detail: 'The same motors at twice the power, with a sixth of the current from the wire.',
      controls: ['traction'],
      done: (s) => i(s).wire === 1 && o(s).speed > 160 * KMH,
      auto: async (api) => {
        await api.set('traction', 1, 2);
        await api.until(() => o(api.sim).speed > 161 * KMH, 120);
      },
    },
  ],
};

const neutral: Checklist = {
  id: 'neutral',
  title: 'Through a neutral section',
  description: 'The grid has three phases, and each stretch of line hangs on two of them. Where the wire changes from one pair to the next there is a dead piece, and no current may be flowing when the pantograph runs into it.',
  steps: [
    {
      text: 'Run at 150 km/h or more',
      controls: ['traction'],
      done: (s) => o(s).speed > 149 * KMH || once(s, 'announced', o(s).neutral < 50),
      auto: (api) => reach(api, 160),
    },
    {
      text: 'Announce the neutral section',
      detail: 'Eight seconds to go.',
      controls: ['neutral'],
      done: (s) => once(s, 'announced', o(s).neutral < 50),
      auto: (api) => api.trigger('neutral'),
    },
    {
      text: 'Traction to zero, then the breaker OPEN',
      detail: 'In this order: a breaker that opens with no load makes no arc and lasts for years.',
      controls: ['traction', 'breaker'],
      done: (s) => (o(s).breaker < 0.5 && o(s).neutral < 50) || once(s, 'throughSeen', o(s).neutral < 0 && o(s).breaker < 0.5),
      auto: async (api) => {
        await api.set('traction', 0, 1);
        await api.wait(0.8);
        await api.set('breaker', 0);
      },
    },
    {
      text: 'Coast through',
      detail: 'Four hundred tonnes hardly notice: the train loses a kilometre an hour or two.',
      done: (s) => once(s, 'throughSeen', o(s).neutral < 0 && o(s).breaker < 0.5) && o(s).neutral > 50,
      auto: async (api) => {
        await api.until(() => o(api.sim).neutral < 0, 12);
        await api.until(() => o(api.sim).neutral > 50, 6);
      },
    },
    {
      text: 'Breaker CLOSED, traction again',
      controls: ['breaker', 'traction'],
      done: (s) => o(s).breaker > 0.5 && o(s).modeDrive > 0.5 && o(s).motorI > 100,
      auto: async (api) => {
        await api.wait(0.5);
        await api.set('breaker', 1);
        await api.wait(0.5);
        await api.set('traction', 1, 2);
        await api.until(() => o(api.sim).motorI > 150, 8);
      },
    },
  ],
};

const field: Checklist = {
  id: 'field',
  title: 'What field weakening is worth',
  description: 'Switch it off at speed, and see how a motor chokes on the voltage that it makes itself.',
  steps: [
    {
      text: 'Run at 240 km/h with full traction',
      controls: ['traction', 'shunt'],
      done: (s) => o(s).speed > 239 * KMH && i(s).traction > 0.9,
      auto: async (api) => {
        await api.set('shunt', 1);
        await reach(api, 241, 260);
      },
    },
    {
      text: 'Field weakening OFF',
      detail: 'All the current now goes through the field coils. The stronger field makes more voltage against the bridge, the current falls to less than half, and with it the pull. The bridge has nothing left to give.',
      controls: ['shunt'],
      done: (s) => held(s, 'fullFieldSince', i(s).shunt < 0.5 && o(s).field > 0.95 && o(s).motorI < 420, 4),
      auto: async (api) => {
        await api.set('shunt', 0);
        await api.wait(7);
      },
    },
    {
      text: 'Field weakening back to AUTO',
      detail: 'A weaker field, more current, more pull. It sounds the wrong way round, but the pull is the product of the two, and the current grows faster than the field shrinks.',
      controls: ['shunt'],
      done: (s) => held(s, 'weakSince', i(s).shunt > 0.5 && o(s).field < 0.8 && o(s).motorI > 480, 3),
      auto: async (api) => {
        await api.set('shunt', 1);
        await api.wait(6);
      },
    },
  ],
};

const bank: Checklist = {
  id: 'bank',
  title: 'Over a hill of Burgundy',
  description: 'The line climbs at 35 in a thousand. An ordinary express would crawl up such a hill, if it got up at all; the TGV takes a run at it.',
  steps: [
    {
      text: 'Run at 240 km/h or more on the level',
      controls: ['traction', 'grade'],
      done: (s) => o(s).speed > 239 * KMH || i(s).grade > 30,
      auto: (api) => reach(api, 245, 260),
    },
    {
      text: 'Gradient to 35 ‰ up, full traction',
      detail: 'The weight of the train alone now pulls back with 143 kN, more than the motors can give at this speed. It is meant to: the hills are short, and the run carries the train over.',
      controls: ['grade', 'traction'],
      done: (s) => held(s, 'climbSince', i(s).grade > 34 && i(s).traction > 0.9, 6),
      auto: async (api) => {
        await api.set('cruise', 0);
        await api.set('grade', 35, 2);
        await api.set('traction', 1);
        await api.wait(7);
      },
    },
    {
      text: 'Over the top: gradient 35 ‰ down, speed control holding 220 km/h',
      detail: 'Now the same weight pushes. The motors hold the train back as generators, and the resistors in the roof begin to glow.',
      controls: ['grade', 'cruise', 'setSpeed'],
      done: (s) => held(s, 'downSince', i(s).grade < -34 && o(s).modeBrake > 0.5 && o(s).electricBrake > 5e4, 6),
      auto: async (api) => {
        await api.set('setSpeed', 220, 0.5);
        await api.set('cruise', 1);
        await api.set('ebrake', 1);
        await api.set('grade', -35, 3);
        await api.until(() => o(api.sim).modeBrake > 0.5 && o(api.sim).electricBrake > 5e4, 120);
        await api.wait(7);
      },
    },
    {
      text: 'Back on the level',
      controls: ['grade'],
      done: (s) => Math.abs(i(s).grade) < 1,
      auto: (api) => api.set('grade', 0, 2),
    },
  ],
};

const slip: Checklist = {
  id: 'slip',
  title: 'Leaves on the rail',
  description: 'Steel on steel holds well when it is dry and badly when it is not. What the slip protection does, and what happens without it.',
  steps: [
    {
      text: 'Stand still, slip protection ON, rail covered with wet leaves',
      controls: ['rail', 'antislip', 'brake'],
      done: (s) => i(s).rail < 0.4,
      auto: async (api) => {
        await ready(api);
        await api.set('traction', 0);
        await api.set('cruise', 0);
        await api.set('grade', 0);
        await api.set('brake', 1, 1);
        await api.until(() => o(api.sim).speed < 0.05, 90);
        await api.set('antislip', 1);
        await api.set('rail', 0.3, 0.5);
      },
    },
    {
      text: 'Full traction: the wheels let go, and are caught',
      detail: 'As soon as an axle runs ahead of the others the control takes current off its bogie, then gives it back slowly. The current by bogie saws up and down.',
      controls: ['traction', 'brake'],
      done: (s) => once(s, 'slipSeen', o(s).slip > 0.4) && o(s).speed > 3,
      auto: async (api) => {
        await api.set('brake', 0, 0.5);
        await api.set('traction', 1, 1);
        await api.until(() => o(api.sim).speed > 4, 40);
      },
    },
    {
      text: 'Slip protection OFF',
      detail: 'Now nothing stops them: a slipping wheel holds even less than one that rolls. The motors race, until the overspeed relay opens the main breaker.',
      controls: ['antislip'],
      done: (s) => i(s).antislip < 0.5 && (o(s).slip > 8 || o(s).breaker < 0.5),
      auto: async (api) => {
        await api.set('antislip', 0);
        await api.until(() => o(api.sim).breaker < 0.5 || o(api.sim).slip > 15, 30);
      },
    },
    {
      text: 'Slip protection ON, dry rail, breaker closed: away again',
      controls: ['antislip', 'rail', 'breaker', 'traction'],
      done: (s) => held(s, 'gripSince', i(s).antislip > 0.5 && i(s).rail > 0.9 && o(s).slip < 0.3 && o(s).motorI > 100 && o(s).breaker > 0.5, 2),
      auto: async (api) => {
        await api.set('traction', 0);
        await api.set('antislip', 1);
        await api.set('rail', 1, 0.5);
        await api.until(() => o(api.sim).slip < 0.1, 15);
        await ready(api);
        await api.set('traction', 0.8, 1.5);
        await api.wait(4);
      },
    },
  ],
};

const stop: Checklist = {
  id: 'stop',
  title: 'Stop and put it to bed',
  description: 'Down from speed, and everything off in the right order.',
  steps: [
    {
      text: 'Traction to zero, speed control OFF',
      controls: ['traction', 'cruise'],
      done: (s) => i(s).traction < 0.02 && i(s).cruise < 0.5,
      auto: async (api) => {
        await api.set('cruise', 0);
        await api.set('traction', 0, 0.8);
      },
    },
    {
      text: 'Brake until it stands',
      controls: ['brake'],
      done: (s) => i(s).brake > 0.3 && o(s).speed < 0.05,
      auto: async (api) => {
        await api.set('brake', 0.7, 1);
        await api.until(() => o(api.sim).speed < 0.05, 200);
        await api.set('brake', 1, 0.5);
      },
    },
    {
      text: 'Reverser to the middle',
      controls: ['reverser'],
      done: (s) => i(s).reverser === 0,
      auto: (api) => api.set('reverser', 0),
    },
    {
      text: 'Main breaker OPEN, pantograph DOWN',
      controls: ['breaker', 'panto'],
      done: (s) => o(s).breaker < 0.5 && o(s).panto < 0.05,
      auto: async (api) => {
        await api.set('breaker', 0);
        await api.wait(0.6);
        await api.set('panto', 0);
        await api.until(() => o(api.sim).panto < 0.05, 6);
      },
    },
    {
      text: 'Battery OFF',
      controls: ['battery'],
      done: (s) => i(s).battery < 0.5,
      auto: (api) => api.set('battery', 0),
    },
  ],
};

export const checklists: Checklist[] = [start, express, brake, change, neutral, field, bank, slip, stop];
