# Engine Workbench

A workbench for understanding engines, in the browser. An engine stands on a test bench in 3D; you cut it open, watch the air, fuel, oil and exhaust move through it, read its gauges, and operate it yourself, including starting it, stalling it and breaking it.

**Try it: <https://awery.github.io/engine-workbench/>**

Six engines can be put on the bench:

- an air-cooled **flat-four aircraft engine** with a carburettor, twin magnetos and a constant-speed propeller;
- a **nine-cylinder radial**: a star of air-cooled cylinders round a single crank throw, with a gear-driven supercharger and a counterweight propeller;
- a **cross-plane V8** car engine with fuel injection, a control unit and liquid cooling, on a test bed with a dynamometer;
- a **locomotive diesel**: a turbocharged four-stroke V12 driving a traction alternator, worked by notches from idle to full power;
- a **single-spool turbojet**: axial compressor, annular combustion chamber, turbine and nozzle on one shaft;
- a **low-speed marine diesel**: a six-cylinder two-stroke crosshead engine as tall as a house, started on compressed air, reversible, and turning a ship's propeller directly.

The bench itself knows nothing about pistons or turbines: each engine plugs in through the same interface, and others (inline four, turbofan, turboprop, rocket) can follow.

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

The bench opens with the engine you used last. To go straight to one, name it in the address: `?engine=flat-four`, `?engine=radial-nine`, `?engine=v8-crossplane`, `?engine=locomotive-diesel`, `?engine=turbojet` or `?engine=marine-two-stroke`. The **Engine** tab lists them all.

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

### The nine-cylinder radial

Nine cylinders in a star work on one crank throw: cylinder 1's master rod carries the other eight link rods on its flange. Because the number is odd, the firing can skip every other cylinder round the star, 1-3-5-7-9-2-4-6-8, and still come out even: a pulse every 80 degrees. The exhaust stacks feed a collector ring with its outlet at the bottom, so the pulses of the top cylinders arrive late and unevenly spaced: that is the radial's lope, and it is what you hear.

- **Start** it as the ground crew of a bush plane would: magnetos off, pull the propeller through, fuel selector on, wobble pump to 4 or 5 psi, prime (the primer sprays into the blower case and the impeller spreads it to all nine cylinders), mixture AUTO RICH, magnetos BOTH, then hold the starter on **START + BOOST**. At cranking speed the magnetos give too feeble a spark; the booster coil sends a shower of sparks to the rear plugs until the engine catches.
- **Hydraulic lock.** While the engine stands, oil seeps past the rings into the cylinders that hang below the crankcase ("Stood for" under **Conditions**). After two days cylinder 5 holds so much that its piston cannot come up. Pulled through by hand, the propeller stops dead; cranked on the starter, the engine stops, and driven hard enough a rod bends. Drain the lower cylinders to clear it.
- **The overlay** lists the nine cylinders in firing order with their pressures.
- **Propeller.** The lever sets the speed the governor holds: engine oil pushes the blades to fine pitch, counterweights on their roots swing them to coarse. "Propeller pitch" under **Conditions** sets the blade angle by hand instead. At 2,300 rpm the blade tips are close to the speed of sound.
- **Procedures** include the start, a warm-up with the magneto and propeller checks and a dead-cut check, the shutdown, clearing a hydraulic lock, and an over-primed engine.
- **Cutaways**: a section through the plane of the cylinders, a quarter cut, a long section along the crankshaft, the supercharger section seen from behind, and the cam ring.
- **Faults**: oil in cylinder 5, either magneto dead, a live magneto whose earth lead has broken, a fouled plug, a bent push rod, carburettor icing, low-octane fuel, an oil leak, a flat battery.

### The cross-plane V8

The engine stands on a test bed, coupled to a **dynamometer**: that is the load, in place of a car. FREE leaves the engine unloaded; BRAKE applies a set torque, as a hill would; HOLD keeps a set speed whatever the pedal does, which is how a torque curve is measured. The arrow on the dynamometer's arm is the force on its load cell, and so the torque.

- **Start** it with the key: ON runs the fuel pump for two seconds to fill the rail, START cranks. A control unit does the rest: there is no choke and no mixture lever.
- **Firing order.** The overlay lists the cylinders in the order they fire, a quarter of a stroke apart. Open **Exhaust pulses** beneath it: each bank's manifold receives its four pulses 180, 270, 180 and 90 degrees apart, not evenly. That, and nothing else, is the V8 burble; it is what you hear.
- **Procedures** include a power run that sweeps the speed at full throttle, a load that lugs the engine down until it stalls, an experiment with the spark timing until the engine knocks, and finding a dead cylinder from the gauges.
- **Cutaways**: a front corner sawn out, a cross section through both banks, a long section through crankshaft and dynamometer, the left bank's moving parts laid bare, and the timing chain.
- **Faults**: a dead coil, a clogged injector, a vacuum leak, a weak fuel pump, low-octane fuel, a stuck thermostat, a broken belt, oil loss, a flat battery.

### The locomotive diesel

A diesel has no throttle plate and no spark: the governor moves the fuel racks, and the heat of compression lights the fuel. The engine stands coupled to its **traction alternator**, which feeds a bank of resistors in place of the traction motors.

- **Start** it as on a locomotive: battery switch, control and fuel pump, hold the start switch on PRIME until the oil pressure is up, then START. With "Engine run" and "Generator field" on, the **throttle** has an idle position and eight notches; each notch asks the governor for a speed and the alternator for a power.
- **The overlay** lists the twelve cylinders in firing order with their pressures, shows what the governor is doing (speed against the speed asked for, fuel rack against its limit, boost, air excess), and keeps a record of **the last 40 seconds**: pull the throttle open and watch the rack jump, the boost follow seconds later, and the power wait for the boost.
- **Procedures** include a run through the notches, turbo lag and smoke with and without the fuel limiter, moving the injection timing, tripping the overspeed, and finding a dead cylinder from the exhaust temperatures.
- **Cutaways**: a quarter cut, a cross section through both banks, the valve gear, a long section, one bank laid bare, the turbocharger, and the timing gears.
- **Faults**: an injector stuck shut, a fouled turbocharger, a fouled intercooler, dead radiator fans, oil loss, a sticking fuel rack, weak batteries.

### The turbojet

There are no strokes to follow here: the overlay shows pressure and temperature at each station along the engine instead, and the **compressor map** with the working point moving on it.

- **Start** it: the electric starter spins the shaft, the igniters spark, and the HP fuel cock is opened at 10 % speed. Fuel without a flame, or too early, and you learn what a blow-out run is for.
- **Thrust lever.** With the fuel control on GOVERNED the lever asks for a speed and the control adds fuel only as fast as the compressor can take it. Switch it to DIRECT and slam the lever to see why: the compressor **surges**.
- **Procedures** include a full power run, a failed start and the blow-out that clears the fuel, a relight in flight, and provoking a surge on purpose.
- **Cutaways**: a quarter of the casings removed, a long section coloured by gas temperature, and sections through a compressor stage, the combustion chamber and the turbine.
- **Faults**: dead igniters, a worn-out battery, a bleed valve stuck open or shut, compressor damage, intake icing, a failed tank pump, an oil leak.

### The marine diesel

Everything about this engine is slow and large: half a metre of bore, two metres of stroke, 127 turns a minute at full power. It is drawn at true speed, with two figures standing by it for scale. There is no gearbox and no clutch: the crankshaft turns the propeller, so to go astern the engine itself is stopped and started the other way round.

- **Two strokes, no valves in the usual sense.** Near the bottom of its stroke the piston uncovers a ring of ports and air from the scavenge receiver sweeps up the cylinder, pushing the burned gas out through the one exhaust valve in the cover. Open **Scavenge ports** or **Cover and exhaust valve** in slow motion to watch it. The overlay shows where each of the six units is in its turn.
- **Start** it: oil pump, jacket water and preheater (it is never started cold), fuel pumps, blowers on AUTO, turning gear out, main starting air valve open. Then hold **START**: air at 30 bar is let into each cylinder in turn and pushes the pistons round until the fuel lights. Every start takes a bite out of the air bottles.
- **Manoeuvre** with the direction handle and the speed lever, whose positions are the telegraph orders from dead slow to sea speed. Going **astern**, the fuel cams are turned on the camshaft and the air distributor set over: watch the camshaft in the **Scavenge ports** view. The thrust arrow at the propeller and the ship's speed show what comes of it; forty-five thousand tonnes answer slowly ("Ship response" under **Conditions** hurries them).
- **Indicator card.** Fold it open in the overlay: pressure in one cylinder against the position of its piston, as an engineer takes it. The area of the loop is the work of that cylinder.
- **Procedures** include working up to sea speed, stopping and going astern, a crash stop with the starting air used as a brake, running without the auxiliary blowers, a dock trial with the ship moored, moving the injection timing, and finding a leaking exhaust valve from the pressures and exhaust temperatures of the six units.
- **Cutaways**: a quarter cut, a cross section from bedplate to exhaust valve, the cover and exhaust valve, the scavenge ports, a long section, the running gear (crank, connecting rod, crosshead, piston rod), the turbocharger and air cooler, and the chain drive of the camshaft.
- **Faults**: a leaking exhaust valve, a fuel pump cut out, a scavenge fire, a starting air leak, failed blowers, a failed jacket water pump, a fouled turbocharger. **Conditions** add the sea: its temperature, the load of the hull, a seaway that lifts the propeller out of the water.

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

### Nine-cylinder radial

- **Cylinders**: all nine integrated by crank angle as in the flat-four. The link rods hinge on the master rod's flange, off the crank pin's centre, so no two cylinders move quite alike: top dead centre falls up to four degrees from where the star would put it, and the compression ratio runs from 5.8 to 6.2 : 1.
- **Supercharger**: an impeller geared at ten times crank speed raises the manifold pressure above the outside air, 36.5 inHg at take-off, heats the charge and takes power from the crankshaft.
- **Induction**: an updraught carburettor with automatic mixture control and an enrichment valve that adds fuel in AUTO RICH above 30 inHg, a primer, a wobble pump and an engine-driven fuel pump, carburettor icing, and carb heat from a muff on the exhaust.
- **Ignition**: two magnetos, one for the front plugs and one for the rear, and a booster coil for starting.
- **Oil**: a dry sump with its own tank, a pump, and oil that drains into the lower cylinders while the engine stands, which is where hydraulic locks and bent rods come from.
- **Heat**: head, exhaust and oil temperatures. The heads are cooled by the air the propeller drives between the fins, as much as the cowl flaps let through.
- **Propeller**: the blade-element model of the flat-four, with counterweight constant-speed pitch change.

Reference figures at sea level, 15 °C: 459 hp at 2,300 rpm and 36.5 inHg, 395 hp at 2,200 rpm and 33.5 inHg, about 9.9 kN of static thrust, a 620 rpm idle with the throttle closed, a drop of 65 rpm on either magneto at 1,750 rpm.

Known simplifications: one manifold state serves all nine cylinders; the simulated blades are a quarter wider than those drawn, which is what it takes to match the published thrust.

### Cross-plane V8

- **Cylinders**: all eight integrated by crank angle as in the flat-four, with one plug each and a wedge combustion chamber, on a crankshaft whose four pins lie in two planes at right angles.
- **Fuel**: an in-tank pump and a rail at 4 bar, one injector per port, fuel that wets the port walls when cold.
- **Control unit**: measures the air, injects to a target mixture, corrects each bank from its own oxygen sensor once warm, holds the idle with the throttle, cuts the fuel on the over-run and at the rev limit, sets the spark from a map and takes advance away when the knock sensor hears detonation. It sets fault codes.
- **Exhaust**: each bank's manifold is a volume that fills and empties with every pulse, which gives the uneven pressure trace the overlay shows and the sound is built from.
- **Cooling**: water pump, thermostat, radiator and electric fan; coolant that boils over, and a head gasket that fails, if the heat cannot get away.
- **Oil and electrics**: as in the flat-four, with an alternator on the accessory belt.
- **Dynamometer**: a brake that holds a torque, or a machine that holds a speed and drives the engine when it gives nothing.

Reference figures at sea level, 15 °C: 320 kW (430 hp) at 5,900 rpm, 590 N·m between 4,000 and 4,600 rpm, a 650 rpm warm idle.

### Locomotive diesel

- **Cylinders**: all twelve integrated by crank angle, with compression ignition: the fuel is injected by a cam-driven pump, waits out an ignition delay that depends on the pressure and temperature it meets, then burns partly at once and partly as it mixes. Too little air for the fuel and the rest leaves as smoke.
- **Turbocharger**: a turbine driven by the exhaust and a compressor on the same shaft, with its own inertia, which is where turbo lag comes from; an intercooler; manifolds that fill and empty.
- **Governor**: holds the speed of each notch by moving the fuel racks, held back by a limiter that follows the boost pressure; an overspeed trip that stays out until it is reset.
- **Load**: a traction alternator whose output is set by the notch and its field switch.
- **Starting, oil, cooling**: batteries and starter, an electric pump that brings the oil pressure up before cranking, a low-oil shutdown, radiators with fans.

Reference figures at sea level, 15 °C: 2,400 kW (3,220 hp) at 1,050 rpm in notch 8 with 2.3 bar of boost; idle at 450 rpm.

### Marine two-stroke

- **Cylinders**: six two-stroke cycles integrated by crank angle. Air comes in through ports the piston uncovers and gas leaves through the exhaust valve; how well the cylinder is swept depends on the pressure difference between scavenge and exhaust receivers, so an engine without enough air chokes on its own exhaust. Compression ignition as in the locomotive, with fuel cams that can be turned for running astern.
- **Air**: scavenge and exhaust receivers, a turbocharger, an air cooler that works against the sea temperature, and two electric blowers in series with it for starting and low load.
- **Governor**: a speed setting from the lever, the fuel index, limiters by speed (shaft torque) and by scavenge pressure, shut-downs for overspeed and for lost oil pressure.
- **Starting air**: bottles, a compressor that refills them, a distributor that opens each cylinder's starting valve over the first part of its down stroke, and the reversing gear.
- **Propeller and ship**: a fixed propeller whose thrust and torque depend on its speed and the ship's, a hull with resistance and a great deal of mass, a quay to be moored to, and waves.
- **Auxiliaries**: oil and jacket water pumps, the preheater, the fuel pumps, and the heat that all of them carry to the sea.

Reference figures, loaded ship in calm water: 9.5 MW at 127 rpm with 2.5 bar of scavenge pressure, about 140 bar at the end of compression and 180 bar peak, a little over 1,000 kN of thrust at 14 knots. Dead slow is 32 rpm.

Known simplifications: one turbocharger serves all six cylinders through receivers at constant pressure; the exhaust cams are not shifted for running astern, where their timing comes out five degrees early; the propeller shaft is a few metres long where a ship's runs for tens of metres.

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
                   the stroboscope, the cylinder-gas shaders, the sound worklet's plumbing,
                   and for the two diesels diesel.ts (a compression-ignition cylinder)
                   and turbo.ts (a turbocharger)
    flat-four/     the first engine
      sim.ts         the simulation
      model/         geometry of every part, built in code
      view.ts, view/ the 3D rig, its animation, flows and gas shader
      audio.ts, audio/  sound synthesised from the simulated exhaust pulses
      spec.ts        controls, gauges, warning lights and faults, as data
      checklists.ts  procedures, each step able to check and to perform itself
      partsInfo.ts   what each part is and does
    radial/        the same layout; params.ts works out the articulated rods, and model/
                   adds the supercharger section and a test stand with tank, firewall and battery
    v8/            the same layout; its view adds the firing-order and exhaust-pulse overlay
    turbojet/      the same layout, with cycle.ts (the gas-turbine cycle and compressor map)
                   and a gas-path overlay in place of the stroke display
    locomotive/    the same layout; its overlay adds the governor's meters and a record
                   of the last 40 seconds
    marine/        the same layout; its overlay adds the manoeuvring meters and the indicator card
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

The engines marked "Planned" in the Engine tab (inline four, turbofan, turboprop, rocket) are placeholders for this. Nothing in `core/` or `ui/` assumes strokes, cylinders or a propeller: the turbojet publishes a shaft speed and turbine temperatures, draws its own gas path, and offers its own start sequence as a checklist; the V8 brings its own load, a dynamometer, where the flat-four has a propeller, the locomotive an alternator and the marine engine a ship.

`engines/shared/` holds what a new engine can take as it is: `RigKit` (meshes, materials, part registration and the temperature view in one place), `Stroboscope`, `WorkletVoice` for a sound synthesiser, the gas shaders for piston engines, `BladeElementPropeller`, which both aircraft engines turn, and `DieselCylinder` and `Turbocharger`, on which both diesels are built.

Things worth copying from the existing engines:

- Keep geometry in `model/` as functions that return closed solids; [test/model.test.ts](test/model.test.ts) checks every one for a positive volume, which catches inside-out faces before they show up as holes in a section.
- Do not let two solids share a face exactly where a section will show it (a gasket between head and block, say): leave a hair of clearance, or the two faces flicker.
- Record what the view needs (pressure, temperature, flame progress by crank angle) in the simulation, so that the view can show a slowed-down picture at any speed without re-simulating.
- Write the behaviour tests first for anything the operator can get wrong: [test/flat-four.test.ts](test/flat-four.test.ts) runs every procedure and every fault against the bare simulation in a few seconds.
