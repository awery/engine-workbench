import type { EngineDefinition } from '../../core/types';
import { checklists } from './checklists';
import { annunciators, controlGroups, controls, faults, gaugeGroups, gauges } from './spec';

export const olympus: EngineDefinition = {
  id: 'olympus',
  name: 'Concorde’s Olympus 593',
  category: 'gas-turbine',
  fuel: 'kerosene',
  summary: 'The Rolls-Royce/Snecma turbojet with reheat that took Concorde to Mach 2, between the intake that does half its compressing and the nozzle that finishes its work.',
  specs: [
    { label: 'Layout', value: 'Two-spool turbojet: 7 low-pressure and 7 high-pressure compressor stages, one turbine stage each' },
    { label: 'Thrust', value: '169 kN (38,000 lbf) with reheat, 139 kN without, at sea level, static' },
    { label: 'At Mach 2, 16,800 m', value: '41 kN (9,200 lbf) without reheat' },
    { label: 'Pressure ratio', value: 'Engine 15.5 : 1 on the ground; at Mach 2 intake 7.5 × engine 11.4 = 85 : 1' },
    { label: 'Air flow', value: '190 kg/s at take-off' },
    { label: 'Spool speeds', value: '6,500 and 8,530 rpm at 100 %; idle 61 % N2' },
    { label: 'Combustion', value: 'One annular chamber, 16 vaporising burners' },
    { label: 'Reheat', value: 'One spray ring; adds a fifth to the thrust and half again to the fuel flow' },
    { label: 'Intake', value: 'Movable ramps and spill door under computer control; 93 % of the pressure recovered at Mach 2' },
    { label: 'Nozzles', value: 'Primary of 36 petals; secondary with two buckets that widen the jet, trim it or reverse it' },
    { label: 'Fuel', value: 'Kerosene; 12,900 kg/h dry and 19,600 kg/h with reheat at take-off, 5,400 kg/h at Mach 2' },
    { label: 'Size', value: 'Engine 4.04 m long and 1.21 m across; 10.5 m with intake and nozzles' },
  ],
  status: 'available',
  controlGroups,
  controls,
  gaugeGroups,
  gauges,
  annunciators,
  faults,
  checklists,
  quick: { start: 'start', stop: 'shutdown', running: (sim) => sim.outputs.running > 0.5 },
  create: async (ctx) => (await import('./create')).createOlympus(ctx),
};
