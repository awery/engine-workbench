import type { EngineDefinition } from '../../core/types';
import { checklists } from './checklists';
import { annunciators, controlGroups, controls, faults, gaugeGroups, gauges } from './spec';

export const tgv: EngineDefinition = {
  id: 'tgv-sud-est',
  name: 'TGV Sud-Est',
  category: 'rail',
  fuel: 'electricity',
  summary:
    'The first TGV in service, orange, between Paris and Lyon in 1981: 25,000 volts from a wire, a transformer, bridges of thyristors and twelve direct-current motors that hang from the bodies of the cars instead of the bogies. When it brakes, the motors turn into generators.',
  specs: [
    { label: 'Train', value: 'Two power cars and eight coaches on shared bogies, 200 m, 418 t with passengers' },
    { label: 'Power', value: '6450 kW under 25 kV 50 Hz, 3100 kW under 1500 V direct current' },
    { label: 'Motors', value: 'Twelve TAB 676, series wound: 535 kW at 1100 V and 530 A, 1560 kg each' },
    { label: 'Motor bogies', value: 'Six: two under each power car, one under the end of each coach next to it' },
    { label: 'Circuits', value: 'One bridge of thyristors and diodes for each bogie; under direct current the same thyristors work as a chopper' },
    { label: 'Drive', value: 'Motors hung from the body; a sliding shaft with tripod joints to each axle; gears 1 : 1.934' },
    { label: 'Wheels', value: '920 mm, bogies of 3.0 m wheelbase' },
    { label: 'Electric brake', value: 'On resistors, 1300 kW for each bogie, the fields fed from the battery' },
    { label: 'Speed', value: '260 km/h in service in 1981, 270 soon after; 380 on 26 February 1981 with a shortened train' },
    { label: 'Line', value: 'Climbs of 35 ‰, no level crossings, signals in the cab' },
    { label: 'Load', value: 'A roller stand that brakes the power car as the whole train would' },
  ],
  status: 'available',
  controlGroups,
  controls,
  gaugeGroups,
  gauges,
  annunciators,
  faults,
  checklists,
  quick: { start: 'start', stop: 'stop', running: (sim) => sim.outputs.running > 0.5 },
  create: async (ctx) => (await import('./create')).createTgv(ctx),
};
