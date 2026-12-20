# Engine Workbench

A workbench for understanding engines, in the browser. An engine stands on a test bench in 3D; you cut it open, watch the air, fuel, oil and exhaust move through it, read its gauges, and operate it yourself, including starting it, stalling it and breaking it.

Three engines can be put on the bench:

- an air-cooled **flat-four aircraft engine** with a carburettor, twin magnetos and a constant-speed propeller;
- a **cross-plane V8** car engine with fuel injection, a control unit and liquid cooling, on a test bed with a dynamometer;
- a **single-spool turbojet**: axial compressor, annular combustion chamber, turbine and nozzle on one shaft.

The bench itself knows nothing about pistons or turbines: each engine plugs in through the same interface, and others (radial, turbofan, locomotive and marine diesels, rocket) can follow.

## Running it

Needs Node 20.19 or newer (or 22.12+).

```sh
npm install
npm run dev        # then open the address it prints, usually http://localhost:5173
```

Other commands:

| Command | What it does |
|---|---|
| `npm run build` | Type-check and build the static site into `dist/` |
| `npm run preview` | Serve the built site |
| `npm test` | Geometry checks and the engine behaviour tests |
| `npm run sim:report` | Print operating points of the engine models, for calibration |

A machine with a real GPU is needed for a smooth view; the simulation itself is light. Checked in Firefox and Chrome.

The bench opens with the engine you used last. To go straight to one, name it in the address: `?engine=flat-four`, `?engine=v8-crossplane` or `?engine=turbojet`. The **Engine** tab lists them all.

## Using the bench

What follows applies to every engine; the examples are from the flat-four. Each engine's own controls, procedures and experiments are described further down.

**Start the engine.** Press **Auto-start** and watch the procedure being carried out, or open **Procedures** and do it by hand with the controls along the bottom. Each step says why it is there, and the control it needs is outlined. By hand, a cold start of the flat-four is: master on, fuel valve on, mixture rich, boost pump on, throttle open a finger width, three strokes of primer, then hold **START** until it fires.

**Look inside.** The **View** tab has the cutaways: for the flat-four a museum-style quarter cut, a plan section through both banks, a cross section through a valve, a long section along the crankshaft, and the gear train. Drag the "Move the cut" slider to walk the section plane through the engine. Turn the casings to glass with "Casing opacity". Click any part to read what it does.

**Light the room.** The bench starts as a dark studio. Under **View → Display**, "Backdrop" repaints the test cell in a lighter shade, or in any colour with the **+** chip. A paler backdrop also throws more light onto the engine. The choice is remembered.

**Follow the flows.** Blue is air, green is fuel, orange is exhaust, gold is oil, cyan is coolant, violet is the spark. In the intake the blue and green particles travel together: more green means a richer mixture. Inside the cylinders the charge is drawn as a volume: blue-green when fresh, white where the flame is, then orange cooling to grey as it expands.

**Slow it down.** At speed the view works like a stroboscope, showing the mechanism slowed so the four strokes can be followed. For the real thing in slow motion use the speed buttons in the top bar (1/100 to 4×), or pause and step a few degrees of crank at a time with `.` (space pauses).

**Play with the propeller.** With "Pitch control" on GOVERNOR the propeller lever sets an rpm and the governor finds the pitch. Switch it to MANUAL and move "Blade pitch" yourself: too fine and the engine overspeeds for little extra thrust, too coarse and the blades stall and the thrust collapses. Then raise the airspeed under **Conditions** and see why a coarse pitch works in flight.

**Break it.** **Conditions** has altitude, temperature, humidity and airspeed, and a list of faults: a dead magneto, a fouled plug, carburettor ice, an oil leak, a clogged filter, a stuck valve, a blocked fuel line, bad fuel, a flat battery. Each one shows up in the gauges and in how the engine runs and sounds.

**Temperatures.** "Temperature colours" repaints every part by its temperature (dark is cold, bright is hot).

Sound starts with your first click on the page. The speaker button mutes it.

### The cross-plane V8

The engine stands on a test bed, coupled to a **dynamometer**: that is the load, in place of a car. FREE leaves the engine unloaded; BRAKE applies a set torque, as a hill would; HOLD keeps a set speed whatever the pedal does, which is how a torque curve is measured. The arrow on the dynamometer's arm is the force on its load cell, and so the torque.

- **Start** it with the key: ON runs the fuel pump for two seconds to fill the rail, START cranks. A control unit does the rest: there is no choke and no mixture lever.
- **Firing order.** The overlay lists the cylinders in the order they fire, a quarter of a stroke apart. Open **Exhaust pulses** beneath it: each bank's manifold receives its four pulses 180, 270, 180 and 90 degrees apart, not evenly. That, and nothing else, is the V8 burble; it is what you hear.
- **Procedures** include a power run that sweeps the speed at full throttle, a load that lugs the engine down until it stalls, an experiment with the spark timing until the engine knocks, and finding a dead cylinder from the gauges.
- **Cutaways**: a front corner sawn out, a cross section through both banks, a long section through crankshaft and dynamometer, the left bank's moving parts laid bare, and the timing chain.
- **Faults**: a dead coil, a clogged injector, a vacuum leak, a weak fuel pump, low-octane fuel, a stuck thermostat, a broken belt, oil loss, a flat battery.

### The turbojet

There are no strokes to follow here: the overlay shows pressure and temperature at each station along the engine instead, and the **compressor map** with the working point moving on it.

- **Start** it: the electric starter spins the shaft, the igniters spark, and the HP fuel cock is opened at 10 % speed. Fuel without a flame, or too early, and you learn what a blow-out run is for.
- **Thrust lever.** With the fuel control on GOVERNED the lever asks for a speed and the control adds fuel only as fast as the compressor can take it. Switch it to DIRECT and slam the lever to see why: the compressor **surges**.
- **Procedures** include a full power run, a failed start and the blow-out that clears the fuel, a relight in flight, and provoking a surge on purpose.
- **Cutaways**: a quarter of the casings removed, a long section coloured by gas temperature, and sections through a compressor stage, the combustion chamber and the turbine.
- **Faults**: dead igniters, a worn-out battery, a bleed valve stuck open or shut, compressor damage, intake icing, a failed tank pump, an oil leak.

## What is simulated

Each engine is a physical model, not an animation with numbers attached.

### Flat-four

- **Cylinders**: each one is integrated through its cycle by crank angle: gas exchange through the valves, compression, a finite-duration burn whose speed depends on mixture, residual gas and how many plugs fire, heat loss to the walls, and an autoignition integral for detonation.
- **Induction**: throttle plate, venturi and float carburettor with idle and main circuits, mixture control, a manifold that fills and empties, fuel that wets the walls when cold (which is why priming matters, and how flooding happens), carburettor icing and carb heat.
- **Ignition**: two magnetos firing one plug each per cylinder, an impulse coupling on the left one for starting, plug fouling.
- **Electrics**: battery, starter motor with its current draw and heating, alternator.
- **Oil**: quantity, viscosity with temperature, pump, relief valve, bearing damage and seizure when pressure is lost.
- **Heat**: head, barrel, exhaust and oil temperatures driven by the heat the combustion model rejects and by the cooling airflow.
- **Propeller**: blade-element model with induced flow, blade stall, a governor or manual pitch.

Reference figures from the model at sea level, 15 °C: 176 hp at 2,700 rpm and full throttle, about 3.8 kN of static thrust, a 700 rpm idle, a 50 rpm drop on one magneto at 1,800 rpm.

Known simplifications: the manifold pressure at idle reads a little low (about 9.5 inHg where a real engine shows 10 to 12); the four cylinders share one manifold state; fuel is drawn green rather than its real blue so that it can be told from the air; the thermal model can be sped up ("Thermal speed") so that warming up does not take ten minutes.

### Cross-plane V8

- **Cylinders**: all eight integrated by crank angle as in the flat-four, with one plug each and a wedge combustion chamber, on a crankshaft whose four pins lie in two planes at right angles.
- **Fuel**: an in-tank pump and a rail at 4 bar, one injector per port, fuel that wets the port walls when cold.
- **Control unit**: measures the air, injects to a target mixture, corrects each bank from its own oxygen sensor once warm, holds the idle with the throttle, cuts the fuel on the over-run and at the rev limit, sets the spark from a map and takes advance away when the knock sensor hears detonation. It sets fault codes.
- **Exhaust**: each bank's manifold is a volume that fills and empties with every pulse, which gives the uneven pressure trace the overlay shows and the sound is built from.
- **Cooling**: water pump, thermostat, radiator and electric fan; coolant that boils over, and a head gasket that fails, if the heat cannot get away.
- **Oil and electrics**: as in the flat-four, with an alternator on the accessory belt.
- **Dynamometer**: a brake that holds a torque, or a machine that holds a speed and drives the engine when it gives nothing.

Reference figures at sea level, 15 °C: 320 kW (430 hp) at 5,900 rpm, 590 N·m between 4,000 and 4,600 rpm, a 650 rpm warm idle.

### Turbojet

- **Compressor**: a map of pressure ratio and efficiency against flow and speed, with a surge line that moves with the bleed valve, blade damage and intake icing.
- **Combustion chamber**: light-up, blow-out, unburned fuel that pools and torches, the temperature rise from the fuel actually burned.
- **Turbine and nozzle**: the work balance on the one shaft, a nozzle that chokes, thrust from mass flow and jet velocity, ram effect and windmilling in flight.
- **Fuel control**: a governor on the thrust lever with an acceleration limit, or direct control of the fuel flow.
- **Starting, oil, electrics, heat**: starter-generator and battery, igniters, oil pressure and temperature, metal temperatures and turbine damage from over-temperature.

Reference figures at sea level, static: 15.3 kN of thrust at 13,800 rpm, 24 kg/s of air at a pressure ratio of 5.5, 880 °C at the turbine, idle at 40 %.

## How it is put together

```
src/
  core/            the bench: knows nothing about any particular engine
    types.ts       the contract between the bench and an engine
    Workbench.ts   loads an engine and runs the simulate-and-draw loop
    Stage.ts       scene, camera, lights
    Cutaway.ts     section planes and filled cut faces
    FlowSystem.ts  particles that travel along paths
    Parts.ts       picking, highlighting and name tags
    script.ts      automatic runs of a checklist
    geom.ts        solid-modelling helpers (lathe, sweep, CSG)
    ...
  ui/              panels generated from an engine's specs
  engines/
    index.ts       the list of engines
    shared/        what engines have in common: rig building, thermal colours,
                   the stroboscope, the cylinder-gas shader, the sound worklet's plumbing
    flat-four/     the first engine
      sim.ts         the simulation
      model/         geometry of every part, built in code
      view.ts, view/ the 3D rig, its animation, flows and gas shader
      audio.ts, audio/  sound synthesised from the simulated exhaust pulses
      spec.ts        controls, gauges, warning lights and faults, as data
      checklists.ts  procedures, each step able to check and to perform itself
      partsInfo.ts   what each part is and does
    v8/            the same layout; its view adds the firing-order and exhaust-pulse overlay
    turbojet/      the same layout, with cycle.ts (the gas-turbine cycle and compressor map)
                   and a gas-path overlay in place of the stroke display
test/              geometry and behaviour tests, one pair of files per engine
scripts/           the calibration reports
```

There are no model files or textures: every part is generated from dimensions in code, which is what lets the section planes cut real solids.

## Adding an engine

An engine is an `EngineDefinition` (see [src/core/types.ts](src/core/types.ts)): a description in data, and a factory that builds three objects.

1. **Describe it.** Name, category, specs, and lists of `controls`, `gauges`, `annunciators`, `faults` and `checklists`. The whole user interface is generated from these, so a new engine needs no UI code.
2. **Simulate it.** Implement `EngineSim`: named `inputs` the controls write to, `outputs` in SI units the gauges read, `faults`, and `step(dt)`. It may emit messages for the operator and timed signals for sound and effects.
3. **Draw it.** Implement `EngineView`: build meshes under `root`, registering each material with the cutaway (`casing`, `internal`, `fluid` or `fixture`) and each part with the part registry; declare flow groups and cut presets; animate everything in `update()`.
4. **Give it a voice** (optional). Implement `EngineAudio` and connect to the audio bus.
5. **List it** in [src/engines/index.ts](src/engines/index.ts). Use `create: async (ctx) => (await import('./create')).createMyEngine(ctx)` so its code is only loaded when it is put on the bench.

The engines marked "Planned" in the Engine tab (radial, inline four, locomotive diesel, turbofan, turboprop, marine two-stroke, rocket) are placeholders for this. Nothing in `core/` or `ui/` assumes strokes, cylinders or a propeller: the turbojet publishes a shaft speed and turbine temperatures, draws its own gas path, and offers its own start sequence as a checklist; the V8 brings its own load, a dynamometer, where the flat-four has a propeller.

`engines/shared/` holds what a new engine can take as it is: `RigKit` (meshes, materials, part registration and the temperature view in one place), `Stroboscope`, `WorkletVoice` for a sound synthesiser, and the gas shader for piston engines.

Things worth copying from the existing engines:

- Keep geometry in `model/` as functions that return closed solids; [test/model.test.ts](test/model.test.ts) checks every one for a positive volume, which catches inside-out faces before they show up as holes in a section.
- Do not let two solids share a face exactly where a section will show it (a gasket between head and block, say): leave a hair of clearance, or the two faces flicker.
- Record what the view needs (pressure, temperature, flame progress by crank angle) in the simulation, so that the view can show a slowed-down picture at any speed without re-simulating.
- Write the behaviour tests first for anything the operator can get wrong: [test/flat-four.test.ts](test/flat-four.test.ts) runs every procedure and every fault against the bare simulation in a few seconds.
