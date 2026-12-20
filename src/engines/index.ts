import type { EngineDefinition } from '../core/types';
import { flatFour } from './flat-four';
import { turbojet } from './turbojet';
import { v8 } from './v8';

/**
 * Every engine the workbench knows about.
 *
 * To add one, write a folder like `flat-four/`, `v8/` or `turbojet/` that
 * exports an `EngineDefinition` (see `core/types.ts` and the README) and list
 * it here; `shared/` has the helpers the existing engines build on.
 * Entries marked `planned` show what the bench is designed to take next; they
 * appear in the engine picker but cannot be loaded yet. The picker groups the
 * engines by category, in the order the categories first appear here, and
 * shows the available ones first within each.
 */
const planned = (id: string, name: string, category: EngineDefinition['category'], summary: string, specs: [string, string][]): EngineDefinition => ({
  id,
  name,
  category,
  summary,
  specs: specs.map(([label, value]) => ({ label, value })),
  status: 'planned',
});

export const ENGINES: EngineDefinition[] = [
  flatFour,
  planned('radial-nine', 'Nine-cylinder radial', 'aircraft-piston', 'Cylinders in a star round a single crank throw, with a master rod and a supercharger. The classic big aircraft engine.', [
    ['Layout', '9 cylinders, single row, air-cooled'],
    ['To explore', 'Master and link rods, cam ring, supercharger, hydraulic lock'],
  ]),
  v8,
  planned('inline-four-car', 'Inline-four car engine', 'automotive', 'Water-cooled, fuel-injected, twin overhead camshafts, with a clutch and a dynamometer brake as the load.', [
    ['Layout', '4 cylinders in line, 16 valves, liquid-cooled'],
    ['To explore', 'Injection and ignition maps, variable valve timing, cooling circuit, turbocharger'],
  ]),
  planned('locomotive-diesel', 'Locomotive diesel', 'rail', 'A heavy medium-speed diesel that never touches the wheels: it turns an alternator, and electric motors on the axles do the pulling. The driver picks one of eight power notches and a governor holds the speed that goes with it.', [
    ['Layout', 'V12, four-stroke, turbocharged and intercooled, driving a traction alternator'],
    ['To explore', 'Compression ignition and injection timing, throttle notches and the governor, turbocharger lag and smoke, the alternator as the load, pre-lubrication and starting'],
  ]),
  turbojet,
  planned('turbofan', 'Two-spool turbofan', 'gas-turbine', 'A core engine driving a large fan through a second shaft: most of the thrust comes from air that never burns.', [
    ['Layout', 'Fan, low and high pressure spools, bypass duct'],
    ['To explore', 'Bypass ratio, spool matching, bleed air, reverse thrust'],
  ]),
  planned('turboprop', 'Free-turbine turboprop', 'gas-turbine', 'A gas generator whose exhaust drives a separate power turbine, a reduction gearbox and a propeller.', [
    ['Layout', 'Reverse-flow core, free power turbine, planetary gearbox'],
    ['To explore', 'Torque and temperature limits, beta range, feathering'],
  ]),
  planned('marine-two-stroke', 'Low-speed marine diesel', 'marine', 'The largest engines made: a two-stroke crosshead diesel as tall as a house, turning a ship propeller at a hundred revolutions a minute.', [
    ['Layout', '6 cylinders in line, two-stroke, uniflow scavenged, turbocharged'],
    ['To explore', 'Crosshead and piston rod, scavenging, starting on compressed air, reversing'],
  ]),
  planned('liquid-rocket', 'Liquid-propellant rocket engine', 'rocket', 'Turbopumps force fuel and oxidiser into a chamber at hundreds of bar; the nozzle turns heat into exhaust velocity.', [
    ['Layout', 'Gas-generator cycle, regeneratively cooled chamber and nozzle'],
    ['To explore', 'Start and shutdown sequence, mixture ratio, throttling, nozzle expansion at altitude'],
  ]),
];

export function findEngine(id: string): EngineDefinition | undefined {
  return ENGINES.find((e) => e.id === id);
}
