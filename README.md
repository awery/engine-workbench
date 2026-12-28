# Engine Workbench

A workbench for understanding engines, in the browser. An engine stands on a test bench in 3D; you cut it open, watch the air, fuel, oil and exhaust move through it, read its gauges, and operate it yourself, including starting it, stalling it and breaking it.

**Try it: <https://awery.github.io/engine-workbench/>**

Sixteen engines can be put on the bench:

- an air-cooled **flat-four aircraft engine** with a carburettor, twin magnetos and a constant-speed propeller;
- a **nine-cylinder radial**: a star of air-cooled cylinders round a single crank throw, with a gear-driven supercharger and a counterweight propeller;
- a **cross-plane V8** car engine with fuel injection, a control unit and liquid cooling, on a test bed with a dynamometer;
- a **turbocharged inline four** of the kind most cars now carry: two litres, direct injection, a camshaft that shifts its own timing, and a clutch to a dynamometer that can also play the part of the car;
- a **two-rotor Wankel engine** in the pattern of the Mazda RX-7's: no pistons and no valves, two three-sided rotors that roll round inside their housings, with a turbocharger, two plugs to each rotor and a taste for oil;
- a **locomotive diesel**: a turbocharged four-stroke V12 driving a traction alternator, worked by notches from idle to full power;
- the **Napier Deltic** of the Class 55 locomotives: eighteen cylinders in a triangle, thirty-six pistons that meet in pairs, and three crankshafts, one of which has to turn the other way;
- the **Flying Scotsman**: a whole steam locomotive on rollers, coal fire, boiler, superheater, three cylinders and all the rods, worked with regulator and cut-off;
- the **TGV Sud-Est**, the orange train of 1981: a whole power car on rollers, 25,000 volts from the wire, a transformer, bridges of thyristors and direct-current motors that turn into generators when it brakes;
- a **single-spool turbojet**: axial compressor, annular combustion chamber, turbine and nozzle on one shaft;
- a **two-spool turbofan** of the kind airliners fly on: a big fan on one shaft, the core on another, most of the thrust from air that never burns, and a thrust reverser;
- a **free-turbine turboprop**: a small reverse-flow gas generator whose exhaust drives a separate power turbine, a two-stage planetary gearbox and a four-bladed propeller that governs, reverses and feathers;
- **Concorde's Olympus 593**: a two-spool turbojet with reheat, shown with what made it fly at Mach 2: the intake with its movable ramps and shock waves in front, and the two variable nozzles behind;
- a **low-speed marine diesel**: a six-cylinder two-stroke crosshead engine as tall as a house, started on compressed air, reversible, and turning a ship's propeller directly;
- the **triple-expansion steam engine of a Liberty ship**: the same steam at work in three cylinders one after the other, link gear, condenser and air pump, worked by hand to the orders of the bridge;
- a **liquid-propellant rocket engine**: kerosene and liquid oxygen fed by a turbopump that a small gas generator drives, fired downwards on a vertical test stand, with a sea-level bell and a vacuum extension.

The bench itself knows nothing about pistons or turbines: each engine plugs in through the same interface, and others can follow.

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
| `npm run sim:faults` | Print what each fault does to the gauges, which takes minutes; `npm run sim:faults -- -t turbofan` for one engine |
| `npm run pictures` | Take the pictures of the engine list and the one shown with links again; needs Chrome and Node 22. `npm run pictures turbojet` takes one engine, `npm run pictures preview` the one for links |

A machine with a real GPU is needed for a smooth view; the simulation itself is light. Checked in Firefox and Chrome.

The bench opens with the engine you used last. To go straight to one, name it in the address: `?engine=flat-four`, `?engine=radial-nine`, `?engine=v8-crossplane`, `?engine=inline-four-car`, `?engine=wankel-rotary`, `?engine=locomotive-diesel`, `?engine=napier-deltic`, `?engine=steam-locomotive`, `?engine=tgv-sud-est`, `?engine=turbojet`, `?engine=turbofan`, `?engine=turboprop`, `?engine=olympus`, `?engine=marine-two-stroke`, `?engine=triple-expansion` or `?engine=liquid-rocket`. The **Engine** tab lists them all, with a picture of each.

The address follows what you look at, so a copied link shows someone else the same thing: `cut` is the cutaway (`none` for the whole engine), `at` how far it has been moved, in millimetres, and `view` where the camera stands and what it looks at. What is as the engine comes is left out.

## Using the bench

What follows applies to every engine; the examples are from the flat-four. Each engine's own controls, procedures and experiments are described further down.

**Start the engine.** Press **Auto-start** and watch the procedure being carried out, or open **Procedures** and do it by hand with the controls along the bottom. Each step says why it is there, and the control it needs is outlined. By hand, a cold start of the flat-four is: master on, fuel valve on, mixture rich, boost pump on, throttle open a finger width, three strokes of primer, then hold **START** until it fires.

**Look inside.** The **View** tab has the cutaways: for the flat-four a museum-style quarter cut, a plan section through both banks, a cross section through a valve, a long section along the crankshaft, and the gear train. Drag the "Move the cut" slider to walk the section plane through the engine. Turn the casings to glass with "Casing opacity". Click any part to read what it does.

**Light the room.** The bench starts as a dark studio. Under **View → Display**, "Backdrop" repaints the test cell in a lighter shade, or in any colour with the **+** chip. A paler backdrop also throws more light onto the engine. The choice is remembered.

**Follow the flows.** Blue is air, green is fuel, orange is exhaust, gold is oil, cyan is coolant, violet is the spark. In the intake the blue and green particles travel together: more green means a richer mixture. Inside the cylinders the charge is drawn as a volume: blue-green when fresh, white where the flame is, then orange cooling to grey as it expands.

**Slow it down.** At speed the view works like a stroboscope, showing the mechanism slowed so the four strokes can be followed. For the real thing in slow motion use the speed buttons in the top bar (1/100 to 4×), or pause and step a few degrees of crank at a time with `.` (space pauses).

**Play with the propeller.** With "Pitch control" on GOVERNOR the propeller lever sets an rpm and the governor finds the pitch. Switch it to MANUAL and move "Blade pitch" yourself: too fine and the engine overspeeds for little extra thrust, too coarse and the blades stall and the thrust collapses. Then raise the airspeed under **Conditions** and see why a coarse pitch works in flight.

**See where the heat goes.** The panel below the four strokes divides the heat of the petrol between the propeller shaft, friction, the cooling fins and the oil, the exhaust, and what is not burned at all. At full throttle with a rich mixture about a quarter of the fuel goes to waste: pull the mixture lever back and watch that bar shrink. The steam locomotive, Concorde's Olympus and the marine diesel have the same panel. Each names its own parts, but a colour means the same on all of them: blue is useful work, green work lost on the way, violet heat carried off by cooling, yellow heat that leaves with the exhaust, magenta fuel not burned. Where the view is too low for it the panel folds down to its title; click that to open it.

**Break it.** **Conditions** has altitude, temperature, humidity and airspeed, and a list of faults: a dead magneto, a fouled plug, carburettor ice, an oil leak, a clogged filter, a stuck valve, a blocked fuel line, bad fuel, a flat battery. Each one shows up in the gauges and in how the engine runs and sounds.

**Look back.** Click a gauge to see how it has moved, over the last minute, five or twenty. Open as many as you like: they share one line of time, so pointing at one shows what the others read at that moment.

**Find the fault.** Under **Conditions**, "Hide a fault from me" lets the bench pick the fault. Start the engine, or keep it running; some time in the first minute something goes wrong, and nothing says what. Only faults that move the gauges clearly are picked, but some show only at power, or when the power is changed. Watch the gauges and their records, then name the fault from the list; a wrong name is crossed out. Once you have found it, or asked to be told, the records show when it came in.

**Temperatures.** "Temperature colours" repaints every part by its temperature (dark is cold, bright is hot).

**Panels, and phones.** The three buttons with a panel on them in the top bar show and put away the settings, the controls and the instruments. On a phone the view has the screen to itself and the panels open one at a time: held upright, as a sheet under the view; on its side, as a column beside it. The engine's own display waits folded under **Engine display** in the corner of the view, and under **Engine** in the settings the figures of the engine on the bench wait folded under **Details**, so that the list of the other engines comes right after its name. Drag with one finger to turn, pinch to zoom, move with two, and tap a part, a gauge or a warning light to read what it is about. If the graphics cannot keep up, the picture is drawn coarser while it moves and sharpens when it rests.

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

### The turbocharged inline four

Two litres in four cylinders: a turbocharger blows the cylinders full, so that the small engine pulls like a much larger one when asked and burns little fuel when not. It stands on the same kind of test bed, but behind a **clutch** this time, and the dynamometer has a fourth mode: ROAD makes it a 1450 kg car in six gears.

- **Start** it with the key, as the V8. The control unit holds the boost back until the engine is warm.
- **Turbo lag.** Floor the pedal at 1800 rpm and the torque comes in two parts: at once what the engine can draw in by itself, then, over two or three seconds, the rest as the exhaust spins the turbocharger up. The overlay's **compressor map** shows the working point climbing towards the surge line; lift off with the diverter valve failed and watch it thrown back across it.
- **Cam timing.** A phaser turns the intake camshaft against its sprocket, up to 50 degrees. The overlay's **control unit maps** show the advance it looks up from speed and load, with the spark advance and the boost it asks for; "Intake cam" under **Calibration** overrides it, and the cam timing procedure measures what each setting is worth.
- **Clutch.** In ROAD mode move off from rest as in a car: clutch down, first gear, a little pedal, let the clutch up. Too little pedal and it stalls, too much and the clutch slips and heats. The 0–100 km/h time is measured for you.
- **The overlay** lists the four cylinders in firing order, 1-3-4-2, and folds open the compressor map, the control unit's maps, or the exhaust pulses ahead of the turbine.
- **Procedures** include a warm-up, a power run, turbo lag, the cam timing experiment and pulling away through the gears.
- **Cutaways**: a quarter cut, a cross section through cylinder 1 and its valves, a long section through crankshaft, clutch and dynamometer, the turbocharger sawn through, and the timing chain with the cam phaser.
- **Faults**: a wastegate stuck shut, a split charge-air hose, a failed diverter valve, a stuck cam phaser, a dead coil, low-octane fuel, a worn clutch, a thermostat stuck open, oil loss, a flat battery.

### The two-rotor Wankel

A rotary engine does in one turning movement what a piston engine does by going up and down. The rotor has three flanks, and each of them shuts in a chamber between itself and the housing. As the rotor rolls round, every chamber grows, shrinks, grows and shrinks again: the four strokes, always in the same places, all three chambers at once. The rotor turns at a third of the speed of the shaft, so each of the two rotors gives one power stroke for every turn. The engine stands on the test bed of the V8, with the same dynamometer.

- **Start** it with the key and leave it running: started cold and switched off at once, it floods. Raw petrol lies in the housings, washes the oil off the seals and wets the plugs, and the next start fails. Then hold the pedal on the floor and crank: the control unit injects nothing, and the rotors sweep the petrol out.
- **Look at the rotor.** The bench opens with the front housing off. Slow it down and follow one chamber, the way the overlay does with all six: in at the upper left, squeezed at the plugs on the right, out at the lower left. **Rotor gear** shows the two gears that keep the rotor in step, **Side intake port** the port that the rotor's own flank opens and shuts.
- **Two plugs.** The chamber is long and thin, and one flame would not reach its ends in time. "Spark plugs" under **Calibration** switches off the leading or the trailing ones, to see what each is worth.
- **Compression test.** Six chambers, six pressures, and the pattern names the culprit: an apex seal parts two chambers, so when one is worn, two of the three on that rotor read low. Fold open **Compression and seals** in the overlay for the figures, and **Pressure and ports** for the pressure through the three turns of a cycle.
- **Hot and cold.** With "Temperature colours" on, one side of the housing glows and the other stays cool: the fire always passes the same place.
- **Procedures** include the start, a warm-up, a power run, the rev limiter and its buzzer, the two plugs, boost and knock, the compression test, clearing a flooded engine, and a shutdown that spares both the seals and the turbocharger.
- **Cutaways**: the rotor with the front housing taken off, a cross section, a quarter cut, a long section, the side intake port, the rotor gear, and the turbocharger.
- **Faults**: a worn apex seal, a flooded engine, a failed oil metering pump, a leaking coolant seal, a dead leading plug, a wastegate stuck shut, a split charge-air hose, low-octane fuel, a blocked oil cooler, a flat battery.

### The locomotive diesel

A diesel has no throttle plate and no spark: the governor moves the fuel racks, and the heat of compression lights the fuel. The engine stands coupled to its **traction alternator**, which feeds a bank of resistors in place of the traction motors.

- **Start** it as on a locomotive: battery switch, control and fuel pump, hold the start switch on PRIME until the oil pressure is up, then START. With "Engine run" and "Generator field" on, the **throttle** has an idle position and eight notches; each notch asks the governor for a speed and the alternator for a power.
- **The overlay** lists the twelve cylinders in firing order with their pressures, shows what the governor is doing (speed against the speed asked for, fuel rack against its limit, boost, air excess), and keeps a record of **the last 40 seconds**: pull the throttle open and watch the rack jump, the boost follow seconds later, and the power wait for the boost.
- **Procedures** include a run through the notches, turbo lag and smoke with and without the fuel limiter, moving the injection timing, tripping the overspeed, and finding a dead cylinder from the exhaust temperatures.
- **Cutaways**: a quarter cut, a cross section through both banks, the valve gear, a long section, one bank laid bare, the turbocharger, and the timing gears.
- **Faults**: an injector stuck shut, a fouled turbocharger, a fouled intercooler, dead radiator fans, oil loss, a sticking fuel rack, weak batteries.

### The Napier Deltic

The engine that ran in pairs in the twenty-two Class 55 locomotives of British Railways. Three banks of six cylinders form a triangle that stands on its point, with a crankshaft in each corner. Every cylinder is a tube open at both ends, with two pistons that meet in the middle: no cylinder head, no valves. One piston uncovers the exhaust ports near its end, the other the inlet ports near the other end, and air from a blower pushes the burned gas through the tube from end to end. The engine is coupled to its main generator, which feeds a bank of resistors or the motors of a train.

- **Start** it: battery switch, control and fuel pump, hold the start switch on PRIME until the oil pressure is up, then on START. There is no starter motor: the batteries drive the main generator, and it turns the engine. Then switch the "Generator field" on and move the **power handle**. It has no notches; the governor holds any speed from 600 to 1500 rpm, and the generator takes a load to match.
- **The overlay** shows the pressure in the eighteen cylinders in the order they fire: one wave that runs along the row, evenly, because a cylinder fires every 20 degrees. That is where the famous drone comes from. A cylinder that has stopped firing is a dent in the wave: it is only squeezed and lets go again, and its bar stays grey.
- **Why one crank turns back** folds open under it: the triangle in outline, moving with the engine, with a switch to try it with all three crankshafts turning alike. Each crank pin works an exhaust piston of one bank and an inlet piston of the next. Follow the pins round the triangle, and the only way to have the exhaust pistons a modest 20 degrees ahead is to let the lowest crankshaft turn the other way.
- **Port timing** shows how far the ports of one cylinder are uncovered and what the pressure does meanwhile: the exhaust opens first and lets the pressure off, and shuts first, so that the blower can fill the cylinder. **The last 40 seconds** is a record of speed, fuel racks, scavenge pressure and generator output.
- **Let it idle too long** and oil gathers in the exhaust collector drum over the engine. Open up, and it leaves as a cloud of blue smoke; with the drains blocked and some six litres or more in the drum, it catches fire and the flames stand out of the stack.
- **Take a train** with "Generator feeds" on TRAIN. The one engine on the bench stands for both in the locomotive. Under **Conditions** are the number of coaches, the gradient, and "Train clock", which sets how much faster than the engine the train lives.
- **Procedures** are starting, warming up, opening up to full power, a look at the ports with the engine slowed down, a long idle and its smoke, dropping the load, finding a dead cylinder, an express out of London, and shutting down.
- **Cutaways**: the triangle, a quarter cut, the upper bank from above, a long section, the phasing gears, and the blower.
- **Faults**: an injector stuck shut, a cracked liner, a sheared blower drive, blocked drum drains, a broken fan shaft, a sheared pump shaft, a sticking governor, weak batteries.

### The Flying Scotsman

Gresley's three-cylinder express engine of the London and North Eastern Railway, class A3, with the double chimney it was given in 1958. An engine of this kind is a boiler, a fire and a motor that keep one another going, so the exhibit is the whole locomotive. It stands on a testing plant: rollers under the six driving wheels, brakes on the rollers that play the part of the train, and a drawbar that weighs the pull.

- **Start** it with a fire that has only been kept in: dampers open and blower on to wake it, then, with 13.5 bar on the gauge, cylinder cocks open, full forward gear, brake off and a little regulator. The first steam turns to water on the cold iron, and water cannot be compressed: shut the cocks only after a few turns of the wheels.
- **Two handles for one job.** The regulator lets steam in; the cut-off decides for how much of the stroke. The procedure "Regulator or cut-off?" does the same work first with a wide regulator and a short cut-off, then the other way round, and compares the coal and water.
- **Be the fireman**, or leave that to AUTO. The exhaust draws air through the fire, so the harder the engine works the harder its fire burns. Shut the regulator at speed without opening the blower first and the draught is gone: the flames come out of the fire hole.
- **Mind the water.** Too much is carried over into the cylinders; too little leaves the top of the firebox dry, and its fusible plugs melt.
- **The overlay** follows the heat from the firebox to the blast pipe, with the pressure and temperature at each place, and shows where the heat of the coal ends up; about a tenth of it reaches the pistons. Fold open **Indicator diagram** for the pressure on both sides of a piston against its position, for any of the three cylinders; point at it to read it off.
- **Procedures** are raising steam and moving off, working up to express speed, regulator against cut-off, a climb, slipping and sanding, and stopping safely.
- **Cutaways**: the boiler opened as in a museum, a long section, the firebox with its brick arch, a cross section with the tubes and superheater, the smokebox, the right-hand and the inside cylinder, and the two levers that work the inside valve from the movements of the outer two.
- **Faults**: worn conjugated gear, an inside big end short of oil, broken valve rings, a leaking smokebox door, dirty tubes, a clinkered fire, a failed injector, a weak safety valve, cocks stuck shut, foaming water.

Raising steam from cold takes most of a day in life. Under **Conditions**, "Boiler clock" and "Train response" set how much faster than life the boiler and the train react.

### The TGV Sud-Est

The first TGV in service, which carried passengers between Paris and Lyon from 1981 on. An electric train has no fire to look into, so what this exhibit shows is the current: follow its light from the wire through the pantograph, the breaker, the transformer and the thyristors into the motors. One power car stands on rollers that brake it as the whole train of 418 tonnes would; the train's other motor bogies are simulated with it.

- **Start** it with the battery: that wakes the relays and a small compressor, and compressed air lifts the pantograph. Close the main breaker, wait for 7 bar of air, reverser forward, brake off, traction up. The procedure does it for you.
- **How a thyristor doses.** It lets nothing through until it is fired, and goes out by itself when its half wave has passed, a hundredth of a second later at most. Fired late, the motors get the tail of each half wave; fired early, nearly all of it. Set the bench to 1/100 to see the four rows of the rack take turns, with the moving line in the **waveforms** to show where in the wave they are.
- **Two wires.** Under the old lines' 1500 volts of direct current there is no wave to wait for, and nothing for a transformer to do. The same thyristors then work as choppers, on and off 300 times a second, and the train has less than half its power. "Overhead wire" under **Conditions** changes it; mind which pantograph is up.
- **Weaken the field.** Above 200 km/h or so the motors make as much voltage of their own as they are given, and no more current will go in. Leading part of it past the field coils brings the pull back. **Pull and speed**, the overlay's second chart, shows what that is worth, and where the pull meets the drag.
- **Brake with the motors.** Fed with field current from the battery they turn into generators, and resistors in the raised roof give the train's energy to the wind, red hot. None of it needs the wire: try it with the pantograph down.
- **Procedures** are waking it up, working up to 260 km/h, braking with the motors, changing from 1500 to 25,000 volts at speed, a neutral section, field weakening, a climb of 35 in a thousand, leaves on the rail, and putting it to bed.
- **Cutaways**: opened behind the cab, a long section, the thyristors, the transformer, a section across a motor, a bogie from above with its sliding shafts, the brake resistors, and the cab.
- **Faults**: a thyristor that no longer fires, a motor bogie cut out, a dead blower, a stopped oil pump, worn brushes, blocked air in the brake resistors, a bouncing pantograph, a weak wire, a leaking brake pipe, a failing battery, a dragging brake.

At life's own pace the train needs five minutes and fifteen kilometres to reach 260 km/h. Under **Conditions**, "Train clock" sets how much faster than life the train gains speed; it stands at six times.

### The turbojet

There are no strokes to follow here: the overlay shows pressure and temperature at each station along the engine instead, and the **compressor map** with the working point moving on it.

- **Start** it: the electric starter spins the shaft, the igniters spark, and the HP fuel cock is opened at 10 % speed. Fuel without a flame, or too early, and you learn what a blow-out run is for.
- **Thrust lever.** With the fuel control on GOVERNED the lever asks for a speed and the control adds fuel only as fast as the compressor can take it. Switch it to DIRECT and slam the lever to see why: the compressor **surges**.
- **Procedures** include a full power run, a failed start and the blow-out that clears the fuel, a relight in flight, and provoking a surge on purpose.
- **Cutaways**: a quarter of the casings removed, a long section coloured by gas temperature, and sections through a compressor stage, the combustion chamber and the turbine.
- **Faults**: dead igniters, a worn-out battery, a bleed valve stuck open or shut, compressor damage, intake icing, a failed tank pump, an oil leak.

### The turbofan

Two shafts turn here: the fan and the booster behind it on the low-pressure shaft (N1), the core compressor on the high-pressure shaft (N2). The overlay shows pressure and temperature at each station of both streams, how the thrust divides between fan air and core gas, and the **spool-matching** chart: fan speed against core speed, with the steady running line and the working point leaving it in an acceleration.

- **Start** it on APU air: the air turbine starter turns the core, fuel goes in at 22 % N2, and the starter cuts out at 56 %. The fan hardly stirs until hot gas reaches its turbine.
- **Thrust lever.** The engine control holds the fan speed the lever asks for and meters the fuel so that neither compressor stalls. On a warm day it runs the fan faster to keep the rated thrust, up to 30 °C.
- **Reverse thrust**: lift the reverse lever at idle. The sleeve slides aft, blocker doors close the bypass duct and the fan air leaves forward through the cascades, while the core jet still pushes the other way.
- **Procedures** include a take-off power run, reverse thrust, a failed start and the dry motoring that clears it, and an experiment on what the aircraft's bleed air costs.
- **Cutaways**: a quarter cut, a long section, sections through the fan, the core compressor and the combustor, and one through the reverser.
- **Faults**: fan blade damage, a worn turbine, bleed valves stuck shut, misrigged stator vanes, a start valve stuck open, dead igniters, an oil leak, a jammed reverser.

### The turboprop

Air comes in at the back, runs forward through the compressor into the combustion chamber, and turns back twice before it leaves through two stacks just behind the gearbox. The gas generator and the propeller are joined only by the gas: they turn at their own speeds, and the two stroboscopes show it. The overlay shows the three limits the operator works against, **torque, ITT and gas generator speed**, with the nearest one marked, the gas at each station, and a fold-away **propeller panel**: the blade angle from reverse to feather, a section of the blade with the air meeting it, and the propeller speed against the governor's setting.

- **Three levers.** The condition lever admits the fuel at the start, selects low or high idle and cuts the fuel off; the power lever asks the fuel control for a gas generator speed; the propeller lever sets the speed the governor holds, from 1,600 to 2,000 rpm, or feathers the blades.
- **Limits.** Advance the power lever and see which limit comes first: torque on a cold day, ITT on a hot one, gas generator speed high and fast. Nothing stops you passing torque or ITT; the power run procedure finds which one binds.
- **Beta and reverse.** On the ground, behind idle, the power lever takes the blades from the governor: through the beta range down to zero thrust, then into reverse, where the fuel control raises the gas generator speed as well.
- **Feathering.** After an engine failure in flight the propeller windmills and drags; turn its blades edge-on and the drag falls by more than half.
- **Procedures** include a start, the power run, beta and reverse on the ground, an engine failure in flight with feathering, a dry motoring run, and a hot start provoked on purpose with a weak battery.
- **Cutaways**: a quarter cut, a long section, sections through the exhaust stacks, the combustion section, the impeller and the reduction gearbox, and the propeller hub with its pitch-change piston.
- **Faults**: dead igniters, a weak battery, an air leak at the fuel control, a propeller governor failed fine, metal in the gearbox, a worn hot section, icing, an oil leak.

### Concorde's Olympus 593

A turbojet with two shafts, no bypass, and reheat. Half of the exhibit is not engine: in front stands the intake, a square mouth with a movable roof, and behind it the primary nozzle with its 36 petals and the two buckets of the secondary nozzle. At Mach 2 those two ends produce more of the thrust than the engine between them, and the overlay shows it: below the gas at each station it divides the thrust between **intake, engine and nozzle**. Below that it shows **where the heat of the kerosene goes**: none of it is work done on the aircraft while that stands still, and more than a third is at Mach 2. Fold open **What the ramps gain** for the share of the pressure the intake saves at each Mach number, against what one plain shock wave would leave.

- **Start** it from the ground cart. The long shafts of an engine that has stood for a few hours are slightly bent by the heat left in it, so the debow switch holds it at a low speed until they have straightened; run it straight up and it shakes.
- **Take off with reheat.** Fuel sprayed into the jet pipe behind the turbines adds a sixth to the thrust and half to the fuel flow. Watch the primary nozzle open to make room for the hotter gas while N1 and N2 stay where they were.
- **Fly it.** Mach number and altitude are under **Conditions**. In the **Intake** view the shocks take shape above Mach 1, and beyond Mach 1.6 the ramps come down to keep them weak. By Mach 2 the intake compresses the air more than sevenfold before the first blade touches it.
- **Work the intake by hand.** Take the intake control out of AUTO, close the throttle at Mach 2 and leave the spill door shut: the air the engine no longer takes has nowhere to go, the shocks are thrown out of the mouth, and the engine surges.
- **Reverse**: the buckets of the secondary nozzle close behind the jet and turn it forward, above and below.
- **Procedures** include the start with debow, a take-off with reheat, the climb through Mach 1 to Mach 2, the descent and reverse, a relight in flight, and the shutdown.
- **Cutaways**: a quarter cut, a long section, the intake with its shock waves, the compressors, the combustion chamber with its sixteen vaporising burners, and the reheat with the nozzles.
- **Faults**: compressor damage, a jammed primary nozzle, jammed intake ramps, jammed buckets, a dead reheat igniter, a failed acceleration control, a worn turbine, dead igniters, an oil leak.

### The marine diesel

Everything about this engine is slow and large: half a metre of bore, two metres of stroke, 127 turns a minute at full power. It is drawn at true speed, with two figures standing by it for scale. There is no gearbox and no clutch: the crankshaft turns the propeller, so to go astern the engine itself is stopped and started the other way round.

- **Two strokes, no valves in the usual sense.** Near the bottom of its stroke the piston uncovers a ring of ports and air from the scavenge receiver sweeps up the cylinder, pushing the burned gas out through the one exhaust valve in the cover. Open **Scavenge ports** or **Cover and exhaust valve** in slow motion to watch it. The overlay shows where each of the six units is in its turn.
- **Start** it: oil pump, jacket water and preheater (it is never started cold), fuel pumps, blowers on AUTO, turning gear out, main starting air valve open. Then hold **START**: air at 30 bar is let into each cylinder in turn and pushes the pistons round until the fuel lights. Every start takes a bite out of the air bottles.
- **Manoeuvre** with the direction handle and the speed lever, whose positions are the telegraph orders from dead slow to sea speed. Going **astern**, the fuel cams are turned on the camshaft and the air distributor set over: watch the camshaft in the **Scavenge ports** view. The thrust arrow at the propeller and the ship's speed show what comes of it; forty-five thousand tonnes answer slowly ("Ship response" under **Conditions** hurries them).
- **Where the heat goes.** The overlay divides the heat of the fuel oil between the shaft, friction, the water and oil, the air cooler and the exhaust. Close to half of it reaches the shaft, against a tenth that reaches the pistons of the steam locomotive.
- **Indicator card.** Fold it open in the overlay: pressure in one cylinder against the position of its piston, as an engineer takes it. The area of the loop is the work of that cylinder.
- **Procedures** include working up to sea speed, stopping and going astern, a crash stop with the starting air used as a brake, running without the auxiliary blowers, a dock trial with the ship moored, moving the injection timing, and finding a leaking exhaust valve from the pressures and exhaust temperatures of the six units.
- **Cutaways**: a quarter cut, a cross section from bedplate to exhaust valve, the cover and exhaust valve, the scavenge ports, a long section, the running gear (crank, connecting rod, crosshead, piston rod), the turbocharger and air cooler, and the chain drive of the camshaft.
- **Faults**: a leaking exhaust valve, a fuel pump cut out, a scavenge fire, a starting air leak, failed blowers, a failed jacket water pump, a fouled turbocharger. **Conditions** add the sea: its temperature, the load of the hull, a seaway that lifts the propeller out of the water.

### The Liberty ship's engine

Over 2,700 Liberty ships were built in the Second World War, and each had an engine of this pattern: 2,500 horsepower at 76 turns a minute, a design already old when it was chosen, because works that had never made a turbine could build it and crews knew how to run it. It is the opposite of the marine diesel on the same bench: no governor, no pump that oils it, no control but valves, levers and the people who stand by them.

- **Three times the same steam.** It pushes on the small high pressure piston, then on the medium one, then on the low pressure piston, eight times as large as the first. The overlay follows it from the boilers to the condenser and shows the work each cylinder does: close to a third each. Fold open **Indicator diagrams** for the pressure on both sides of each piston, or for all three drawn to one scale of volume, against the curve one single cylinder without losses would follow.
- **The vacuum is worth a third of the power.** The condenser turns the steam back into water with sea water, the air pump on the back of the engine clears it out, and the last cylinder works mostly below the pressure of the air. Stop the circulating pump and see what is left.
- **Start** it as the watch would: sea water through the condenser, drains open, steam on, the turning gear creeping while the iron warms. Then turning gear out, answer the telegraph, links across, and open the throttle. In half the places it can stop in, the high pressure piston cannot start the engine; the **bypass** sends steam to the other two.
- **Reverse** it by shifting the links. Two eccentrics for each valve, one set for ahead and one for astern, hold the ends of a curved link, and whichever end stands under the valve rod drives the valve. The view **Valve gear** shows it best, slowed down.
- **Link up** at sea. Pulled toward the middle, the links shut off the steam earlier and let it expand further: nearly the same speed as with a throttled engine, for a tenth less steam. A screw at each arm does it for one cylinder alone, with a surprise: less steam let into the last cylinder makes it do more.
- **Procedures** are warming through and getting under way, throttling against linking up, sharing the work between the cylinders, going astern, heavy weather with a hand on the throttle, the condenser, and finishing with the engine.
- **Cutaways**: the cylinders opened, a long section as in the builders' drawing, the valves and ports, the cylinders from above, the valve gear, a section across the low pressure cylinder, and the condenser with its pumps.
- **Faults**: air leaking in, a broken air pump, weed over the sea inlet, a leaking condenser tube, broken HP rings, a valve off its face, a slipped eccentric, a crank pin short of oil, water in the fuel. **Conditions** add the sea, its temperature and its waves, the fouling of the hull, and a berth to be moored to.

Hours of warming and minutes of coasting are shortened by "Heat clock" and "Ship response" under **Conditions**; the engine itself always turns at its true speed.

### The rocket engine

The engine hangs nozzle down in a vertical test stand, under its run tanks of liquid oxygen and kerosene, with a bank of helium bottles beside it and a flame deflector below that turns the exhaust away; two figures stand by for scale. One turbopump, turning thirty thousand times a minute, feeds both propellants into the chamber at a hundred bar. A small gas generator drives its turbine, burning a little of the same propellants very rich, and throws its dark gas away through a duct beside the bell. The overlay lists pressure and temperature from the tanks to the nozzle exit, and folds open a **nozzle wall pressure** chart: the pressure along the wall from the injector to the exit, against the pressure of the air outside and the level at which the flow lets go of the wall.

- **Start** it the way a test crew does: service the stand, press the tanks with helium, purge the manifolds with nitrogen, and chill the oxygen pump with a bleed of liquid oxygen until it is colder than −161 °C. The start sequence itself takes about two seconds: arm the igniters, spin the turbopump with helium, open the main oxygen valve for the oxygen lead, then the main fuel valve. The kerosene pushes a slug of igniter fluid ahead of it, which lights on meeting the oxygen with a green flash. Light the gas generator the same way, oxygen first, and its turbine takes over from the helium.
- **The order matters.** Fuel before oxygen, an oxygen lead held too long, igniters armed late, no chill-down, no tank pressure, the main fuel shut before the oxygen: each has its consequence, from a wasted cartridge to a hard start that damages the injector face or bursts the chamber. Each cartridge lights once, so after any start, good or bad, the stand has to be serviced.
- **Redline cutoffs** watch turbopump speed, gas generator temperature, throat wall temperature, vibration, pump suction and chamber pressure, and shut the engine down in order: gas generator first, oxygen before fuel, then the purge. The **Cutoff** button does the same. Safe the redlines and nothing stops the engine but you.
- **Throttle** from 100 % down to 40 % chamber pressure, and set the **mixture ratio** between 2.0 and 2.5. Throttled deep at sea level the flow separates inside the bell and the engine chugs.
- **Altitude.** Under **Conditions**, take the outside pressure away up to 100 km: the exit pressure passes the outside pressure at about 4 km, the thrust and specific impulse climb, and the plume opens out. The **vacuum extension** bolts a radiation-cooled skirt to the bell that is worth some 5 % more thrust in space, and tears the flow off its wall at sea level.
- **Procedures** include the start, throttle and mixture, a climb to vacuum, and the shutdown.
- **Cutaways**: a long section through the chamber and the turbopump, a quarter cut, the injector face from below, and the turbopump.
- **Faults**: missing igniter fluid, a failed oxygen tank pressurisation, clogged cooling channels, a failing turbopump bearing, a stuck gas generator throttle valve, blocked injector elements, and combustion instability.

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

The account of the heat (here, on the Olympus and on the marine diesel) counts every way out for itself, none as what is left over. The sum comes within 5 % of the heat in the fuel, which the tests check. The useful share is shown as it is, and the others are scaled to make up the rest.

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

### Turbocharged inline four

- **Cylinders**: all four integrated by crank angle as in the V8, with four valves each, fuel sprayed straight into the cylinder during the intake stroke (its evaporation cools the charge; a cold engine still loses some to the walls), the intake valve timing moved by the cam phaser, and an autoignition integral that knocks sooner the more boost and the hotter the charge.
- **Turbocharger**: the shared turbine and compressor, with a compressor map whose speed lines turn over at the surge line; a wastegate the control unit opens to hold the boost it wants; a diverter valve that lets the charge round again when the throttle shuts; an air-to-air intercooler and a charge pipe that can split.
- **Fuel**: an in-tank pump at 5 bar, a cam-driven high-pressure pump and a rail held between 45 and 220 bar.
- **Control unit**: as in the V8, and also the boost target and wastegate, the cam advance from a map, an overboost cut, knock retard that takes boost away as well as spark, and fault codes for each of these.
- **Clutch and load**: a dry single-plate clutch with its torsional damper, which slips, heats and fades when hot; the dynamometer as for the V8, or a car with six gears, rolling resistance and air drag.
- **Cooling, oil and electrics**: as in the V8; the turbocharger shaft is fed from the engine's oil.

Reference figures at sea level, 15 °C: 179 kW (240 hp) at 6,000 rpm, 395 N·m at 3,500 rpm and over 375 from 2,500 to 4,000, 1.2 bar of boost, a 760 rpm warm idle; in ROAD mode, 0 to 100 km/h in about 6.4 s.

Known simplifications: the four cylinders share one intake manifold state; the gearbox is its ratios alone, with no shift time or driveline wind-up.

### Two-rotor Wankel

- **Chambers**: all six integrated by shaft angle, over the three turns a cycle takes, with the volume the rotor leaves them and the ports it uncovers: side intake ports opened and shut by the flanks, peripheral exhaust ports by the corners. The shapes that are drawn are the ones that are calculated with: housing, flanks and ports all follow from the rotor's radius and eccentricity.
- **Seals**: neighbouring chambers leak into one another past the apex seal between them, the more the slower the engine turns, the drier the seal and the more worn it is. The film of oil on the seals is fed by a metering pump, burned, and washed off by petrol.
- **Combustion**: a flame lit by two plugs that is slow to cross a long, thin, moving chamber, a share of the charge that never burns, much old gas left at idle (hence the uneven beat), and an autoignition integral for detonation, which in the end breaks a seal.
- **Turbocharger**: the shared turbine and compressor, a wastegate the control unit works, an air-to-air intercooler and a charge hose that can split.
- **Control unit**: air-flow metering, enrichment under boost, closed loop at light load, two spark maps, idle control, knock retard that takes boost away as well, over-run, rev-limit and overboost cuts, and no fuel at all when cranked with the pedal on the floor.
- **Heat**: a hot and a cool side of each housing, rotors cooled by the oil inside them, coolant, an oil cooler that has some two fifths of the heat to get rid of, and the turbocharger.

Reference figures at sea level, 15 °C: 149 kW (200 hp) at 6,500 rpm, 277 N·m at 4,000 rpm with 0.6 bar of boost, 370 g of petrol for each kilowatt-hour at full power, a quarter of a litre of oil an hour, 8 bar on the compression tester, a 750 rpm warm idle.

Known simplifications: each chamber is one zone of gas, though a real one is almost cut in two by the waist of the housing near top dead centre; leakage past the side and corner seals is not told apart from that past the apex seals; the smaller Mazda parts, such as the two-stage turbine inlet and the air pump, are left out.

### Locomotive diesel

- **Cylinders**: all twelve integrated by crank angle, with compression ignition: the fuel is injected by a cam-driven pump, waits out an ignition delay that depends on the pressure and temperature it meets, then burns partly at once and partly as it mixes. Too little air for the fuel and the rest leaves as smoke.
- **Turbocharger**: a turbine driven by the exhaust and a compressor on the same shaft, with its own inertia, which is where turbo lag comes from; an intercooler; manifolds that fill and empty.
- **Governor**: holds the speed of each notch by moving the fuel racks, held back by a limiter that follows the boost pressure; an overspeed trip that stays out until it is reset.
- **Load**: a traction alternator whose output is set by the notch and its field switch.
- **Starting, oil, cooling**: batteries and starter, an electric pump that brings the oil pressure up before cranking, a low-oil shutdown, radiators with fans.

Reference figures at sea level, 15 °C: 2,400 kW (3,220 hp) at 1,050 rpm in notch 8 with 2.3 bar of boost; idle at 450 rpm.

### Napier Deltic

- **Phasing**: the angles of the thirty-six crank throws follow from the triangle, with the exhaust pistons 20 degrees ahead of the inlet pistons. The three cylinders of a row fire 40 degrees apart, the six throws of a crankshaft stand 60 degrees apart, and the eighteen fire in the published order, one every 20 degrees.
- **Cylinders**: all eighteen integrated by crank angle, with the volume and the port openings worked out from where the two pistons stand, and with the compression ignition of the other diesels. Because the exhaust piston runs ahead it does most of the work, about nine tenths.
- **Scavenging**: air flows in and gas flows out by the pressure on either side of the ports; how well a cylinder is swept follows from how much air goes through it. The blower is geared to the crankshafts: its pressure grows with the square of the speed and is there at once, but it cannot make up for thin air.
- **Governor, trips and load**: a governor that moves the fuel racks, a load regulator that weakens the field of the generator when the engine cannot carry it, trips for overspeed, low oil pressure and low water. There is no flywheel, which is why a governor that sticks loses the engine in less than a second when the load is dropped.
- **Oil in the exhaust**: oil that passes the pistons at idle, drains that carry it off slowly, and what is left boiling off or burning once the exhaust is hot.
- **Train**: six motors whose counter-voltage grows with speed, up to fourteen coaches, gradients, brakes, and a clock of its own.
- **Starting, oil, water**: the generator as a starter on 96 volts, oil that is thick in the cold, a thermostat, and a radiator whose fan is driven by a shaft from the phasing gears.

Reference figures at sea level, 15 °C, with those of the real engine in brackets: 1,230 kW (1,230) at 1,500 rpm, 218 g of fuel for each kilowatt-hour (221), scavenge pressure 0.26 bar, exhaust 350 °C, peak pressure 86 bar. The generator gives 676 V and 1,690 A (660 V and 1,650 A). A locomotive with eleven coaches pulls 223 kN from a stand (222) and 141 kN at 52 km/h (136), and is close to 100 km/h after two minutes. Idle is 600 rpm.

Known simplifications: the distance between the crankshafts (1.2 m), the length of the rods and the spacing of the cylinders are not in the sources and are worked out from the outer dimensions of the engine; the generator turns at the speed of the engine; the three crankshafts and their gears count as one stiff rotating mass, so the twisting that broke quill shafts in the real engine is not there; the three manifolds and the drum are one volume of exhaust gas, without pressure waves; how fast the oil gathers in the drum, and when it catches fire, is estimated so that a long idle shows; the field of the traction motors is weakened smoothly once the generators give their full voltage, where a locomotive does it in steps; in the locomotive the drum and its silencer sat under the roof, here they stand free over the engine.

### Steam locomotive

- **Steam**: pressure, volume, heat and boiling point from the steam tables for wet and dry steam, and Callendar's equation for superheated steam, within one per cent of the tables over the range the engine uses.
- **Cylinders**: the six ends of three double-acting cylinders followed by crank angle. Steam flows through the ports as the valves uncover them, expands, is caught and compressed again, gives heat to the iron and takes some back; what condenses lies in the cylinder as water until the cocks or the exhaust carry it off.
- **Valve gear**: the rods of the Walschaerts gear solved as a linkage, from the return crank to the valve, and the inside valve from the sum of the outer two, as Gresley's levers do it. That the inside cylinder does more than its share at speed comes from the overshoot of those levers.
- **Fire**: coal on the grate that gives off gas and burns down to ash, air through the grate and through the fire hole, radiation to the firebox and the remaining heat through the tubes and the superheater. Too little air over the fire and the gas leaves as smoke.
- **Draught**: the momentum of the exhaust in the double chimney, plus the blower, against the resistance of the fire bed and the tubes.
- **Boiler**: heat and water balanced as they change, the level in the glass with its swell when steam is drawn, safety valves, two injectors, priming, and the fusible plugs.
- **Wheels, rail and train**: 67 tonnes on the coupled wheels and a grip that falls once they slip, sand, the mass and resistance of the train, gradients and the brake.

Reference figures: 146 kN of tractive effort at 85 % of the boiler pressure; at 100 km/h with the regulator wide open and 25 % cut-off, 1,340 kW on the pistons for 2.9 kg/s of steam at 350 °C, close to 8 kg for each kilowatt-hour, and some 25 kg of coal a minute, about three quarters of what one fireman can keep up for long. At 35 % the engine gives 1,700 kW and the boiler no longer holds its pressure.

Known simplifications: the fire is one bed and one volume of gas; coal burns by the air it gets rather than by its chemistry; the draught is a momentum balance and not a calculation of the nozzles; the steam chests share one volume, so the three cylinders do not rob one another of pressure; how far the inside valve overshoots is a formula in the speed, not a calculation of bending levers; the tender counts as weight and resistance, but a firing platform stands in its place.

### TGV Sud-Est

- **Motors**: series-wound direct-current motors, with a field that saturates, copper, iron and brush losses, and an automatic control that holds the current asked for until the voltage or the power runs out, then weakens the field.
- **Bridges and choppers**: the firing angle follows from the voltage the motors need, and one wave of voltage and current is worked out instant by instant, with the ripple the smoothing coils leave; under direct current the same for the chopper's pulses. The power factor, and the current drawn from the wire, follow from the angle.
- **Supply**: a wire that sags under load, a transformer with its losses, neutral sections, auxiliaries, and a breaker that opens for each of the reasons a real one has.
- **Electric brake**: the motors as generators on fixed resistors, fields fed from the battery; what they cannot give the discs and blocks add. It grows weaker as the train slows, because a slow motor makes less voltage.
- **Wheels, rail and train**: a grip that falls with speed, with rain or leaves and with slip; slip protection that takes the current back; the published resistance of the train; gradients; air for brakes and pantographs.
- **Heat** in motors, transformer, resistors and discs.

Reference figures: 199 kN at the start and 195 kN up to 110 km/h; from 150 km/h on 6.2 to 6.4 MW at the rims of the wheels; one motor at 246 km/h 537 kW from 1100 V and 528 A; 3.0 to 3.1 MW under 1500 V; 260 km/h after 5 minutes and 15 km; on the level the pull meets the drag at 306 km/h, on 35 in a thousand at 135 km/h; a full stop from 260 km/h takes 3.7 km, with the emergency brake 2.6 km.

What is published and what is not: the rating of the motors, the gears and wheels, the power under both wires, the weight and resistance of the train and the principle of the brake come from published sources. The resistance of the windings, the way the iron saturates, the voltages of the transformer, the limit of 2700 A under 1500 V and how fast things warm up do not; they are chosen so that the published figures come out.

Known simplifications: the two motors of a bogie are taken to be connected side by side; all six motor bogies behave alike except for a fault or a slipping axle; the chopper is an ideal switch, without the circuit that puts its thyristors out; the shapes and places of the apparatus inside the body follow what is written about the train and not its drawings.

### Marine two-stroke

- **Cylinders**: six two-stroke cycles integrated by crank angle. Air comes in through ports the piston uncovers and gas leaves through the exhaust valve; how well the cylinder is swept depends on the pressure difference between scavenge and exhaust receivers, so an engine without enough air chokes on its own exhaust. Compression ignition as in the locomotive, with fuel cams that can be turned for running astern.
- **Air**: scavenge and exhaust receivers, a turbocharger, an air cooler that works against the sea temperature, and two electric blowers in series with it for starting and low load.
- **Governor**: a speed setting from the lever, the fuel index, limiters by speed (shaft torque) and by scavenge pressure, shut-downs for overspeed and for lost oil pressure.
- **Starting air**: bottles, a compressor that refills them, a distributor that opens each cylinder's starting valve over the first part of its down stroke, and the reversing gear.
- **Propeller and ship**: a fixed propeller whose thrust and torque depend on its speed and the ship's, a hull with resistance and a great deal of mass, a quay to be moored to, and waves.
- **Auxiliaries**: oil and jacket water pumps, the preheater, the fuel pumps, and the heat that all of them carry to the sea.

Reference figures, loaded ship in calm water: 9.5 MW at 127 rpm with 2.5 bar of scavenge pressure, about 140 bar at the end of compression and 180 bar peak, a little over 1,000 kN of thrust at 14 knots. Dead slow is 32 rpm.

Known simplifications: one turbocharger serves all six cylinders through receivers at constant pressure; the exhaust cams are not shifted for running astern, where their timing comes out five degrees early; the propeller shaft is a few metres long where a ship's runs for tens of metres.

### Triple-expansion engine

- **Steam**: the same steam tables as the locomotive's. Three valve chests, six cylinder ends and the condenser are spaces with their own mass and energy, and the pressures between the cylinders settle where each takes away what the one before it delivers.
- **Cylinders**: followed degree by degree, with steam throttled through the ports as the valves uncover them, compression of what is caught, and an exchange of heat with the iron. Water that cannot get out lifts the relief valves, and in the end a cover.
- **Valve gear**: each Stephenson link solved as a linkage, with its two eccentric rods, drag link and curved link, for any position of the reversing gear and of the screw at each arm. The model is moved by the same solution.
- **Condenser**: heat from the steam through the tubes to the sea, air that leaks in and the air pump that takes it out at a rate that goes with the engine, and sea water in the feed when a tube leaks.
- **Boilers**: heat and water as a store, eight oil burners and somebody who watches the gauge. They are here to supply steam, not as an exhibit.
- **Bearings**: heat of friction, oil that runs out between two rounds of the oilers, and cooling water.
- **Propeller and ship**: the same model as the marine diesel's, with this ship's figures.

Reference figures, loaded ship in calm water at 15 °C: 1,820 kW (2,440 hp) on the pistons at 76 rpm and 11 knots, shared 32, 33 and 35 %, with 4.4 and 0.3 bar in the two receivers and 25.7 inches of vacuum; 6.7 kg of steam for each kilowatt-hour and just under a tonne of oil an hour.

Known simplifications: the weight and inertia of pistons and rods and the friction of the valves are not felt in the turning force; the steam in each space is the same throughout; what the small auxiliary engines use is left out; the shaft is shorter than in the ship, where forty metres more of it run through the tunnel. Clearances, leaks and the pace of warming are not in the sources: they are chosen so that the engine does what is recorded of it.

### Turbojet

- **Compressor**: a map of pressure ratio and efficiency against flow and speed, with a surge line that moves with the bleed valve, blade damage and intake icing.
- **Combustion chamber**: light-up, blow-out, unburned fuel that pools and torches, the temperature rise from the fuel actually burned.
- **Turbine and nozzle**: the work balance on the one shaft, a nozzle that chokes, thrust from mass flow and jet velocity, ram effect and windmilling in flight.
- **Fuel control**: a governor on the thrust lever with an acceleration limit, or direct control of the fuel flow.
- **Starting, oil, electrics, heat**: starter-generator and battery, igniters, oil pressure and temperature, metal temperatures and turbine damage from over-temperature.

Reference figures at sea level, static: 15.3 kN of thrust at 13,800 rpm, 24 kg/s of air at a pressure ratio of 5.5, 880 °C at the turbine, idle at 40 %.

### Turbofan

- **Two spools**: the fan and three booster stages driven by a four-stage low-pressure turbine, a nine-stage compressor driven by a single-stage high-pressure turbine, each shaft with its own inertia. The light core accelerates first and the heavy fan follows.
- **Two streams**: the fan air divides between the bypass duct and the core, each with its own nozzle, which can choke. Between the components the ducts are small volumes whose pressures are part of the state, so the gas path behaves through cranking, windmilling, surge, and air dumped from one stream into the other.
- **Compressor stability**: surge margins for the booster and the core compressor, both of which can stall and recover. Variable bleed valves let booster air into the bypass duct at low core speed, and variable stator vanes in the core compressor close down at low speed.
- **Engine control**: the fan speed governed from the lever, with acceleration and deceleration limits in fuel per unit of delivery pressure that are worked out from the model itself when it loads; flat rating to 30 °C, an idle floor on N2.
- **Reverser**: a translating sleeve, blocker doors and cascades; reverse thrust from the fan air, a hold at reverse idle until the sleeve is fully out, a fan-speed limit in reverse, and a lock in the air.
- **Starting, air, oil, electrics, heat**: the bleed duct with APU and engine bleed and the aircraft's air users, the air turbine starter and its clutch, igniters, unburned fuel that pools and torches, the oil system, generator and battery, metal temperatures and turbine wear.

Reference figures at sea level, static: 107.7 kN of thrust at 5,200 rpm on the fan, 336 kg/s of air at a bypass ratio of 5.3 and an overall pressure ratio of 27, 860 °C exhaust gas temperature, 4,080 kg/h of fuel; ground idle at 60 % N2 and 27 % N1.

### Turboprop

- **Gas generator**: the three axial stages and the centrifugal stage on one compressor map, with a bleed valve open at low speed; a combustion chamber with light-up, flame-out and pooled fuel that burns off in the stacks; the compressor turbine balancing the compressor on their shaft.
- **Power turbine** on its own shaft, the expansion shared between the two turbines by their flow capacities; its torque is greatest at standstill and falls as it speeds up. The stacks add a little jet thrust.
- **Fuel control**: the power lever sets a gas generator speed, with an acceleration schedule in proportion to compressor delivery pressure, a minimum flow, and a topping governor that takes fuel away if the propeller overspeeds. Torque and ITT are left to the operator, as on the real thing.
- **Propeller**: four blades as a blade-element model, with stall and slipstream; a governor that meters oil into and out of the hub to hold the speed; the beta valve below the flight idle stop; an overspeed governor at 106 %; feathering by springs and counterweights when the oil goes; windmilling in flight.
- **Gearbox**: two planetary stages, 4 : 1 and 3.75 : 1, the torque read from the reaction on the first stage's ring gear, and a chip detector for gear wear, which grows quickly with torque.
- **Starting, oil, electrics, heat**: a 24 V starter-generator and battery, igniters, oil pressure and temperature with a cooler, metal temperatures and over-temperature damage to the compressor turbine, the lag of the ITT probe, and ice on the inlet screen unless the inertial separator is in bypass.

Reference figures at sea level, static: 750 kW and 3,580 N·m at 2,000 propeller rpm and 99 % gas generator speed, 3.5 kg/s of air at a pressure ratio of 7.7, 775 °C ITT, 270 kg/h of fuel and 17.8 kN of thrust; low idle at 52 %, with about 2.6 kN from the propeller on its flight idle stop. Full reverse gives about −5.6 kN.

Known simplifications: the compressor is one map rather than an axial and a centrifugal stage matched to each other, and each turbine a flow capacity and an efficiency rather than a map; the blade-element propeller is generous with static thrust, and stalls abruptly when driven far past the torque limit standing still; there is no propeller brake or autofeather.

### Olympus 593

- **Intake**: the exact relations for oblique shocks, for the fan of weak waves from the ramp and for the last normal shock, at any Mach number and ramp angle; the match between the air the mouth catches and the air the engine takes, with the spill door, the vane that lets in extra air at low speed, and the buzz that follows when neither suffices.
- **Two spools** of seven compressor stages and one turbine stage each, every compressor on its own map with a surge line, the spaces between them small volumes whose pressures are part of the state, as in the turbofan.
- **Primary nozzle** as the control that keeps the spools in step over 180 °C of intake temperature: it holds the pressure behind the turbines in proportion to the compressor delivery pressure, and so opens by itself when the reheat lights.
- **Reheat**: spray, igniter, flame holding, a fuel flow in proportion to that of the engine, and interlocks on N1.
- **Secondary nozzle**: the jet widening inside a cushion of cool air between the walls and the buckets, which stand at 21° for take-off, straight at Mach 1.1 and closed for reverse.
- **Engine control**: N2 governed from the throttle within the limits of four ratings (N1, N2, temperature), with acceleration and deceleration limits.
- **Starting, bow of the shafts, oil cooled by fuel, electrics, heat**, with the metal temperatures at Mach 2, where the air reaches the engine at 120 °C and leaves the compressor at 580 °C.

Reference figures: 139 kN dry and 162 kN with reheat at sea level, static (170 kN at the contingency rating), 187 kg/s of air at a pressure ratio of 15.5, 710 °C behind the turbines, idle at 61 % N2. At Mach 2.02 and 16,800 m: 41 kN on 5,440 kg/h of fuel, the intake recovering 92 % of the pressure and compressing 7.5 : 1, the engine 11.4 : 1 after it.

Known simplifications: each turbine is a flow capacity and an efficiency; the flow in the duct behind the last shock is a loss figure, not a calculation; how the thrust divides between intake, engine and nozzle depends on where one draws the lines between them, and published shares are drawn differently (they give the intake more).

### Rocket engine

- **Chamber and nozzle**: the flame temperature and characteristic velocity of kerosene and oxygen from tables against the mixture ratio, at 97.5 % of the theoretical figures; the chamber pressure that passes the propellant flow through the throat; isentropic flow through the bell with one ratio of specific heats, the thrust from momentum and exit pressure, and flow separation when the wall pressure falls below 40 % of the outside pressure, with the side loads that come of it.
- **Turbopump**: one shaft carrying the oxygen pump, the fuel pump and the turbine, each pump with a head and a torque that follow its speed and flow, and an oxygen inducer that cavitates when the pressure at its inlet comes too close to the boiling pressure of the oxygen. The turbine is driven by the gas generator, whose gas temperature follows its own mixture ratio.
- **Feed system**: run tanks with ullage pressure held by helium regulators, the helium bank, chill-down of the oxygen pump metal, manifolds and cooling channels that fill before propellant reaches the injector, and valves that move at the speed of their actuators. The four flows, the main oxygen and fuel and the gas generator's two, are found at every step by balancing the pump pressures against the valves, the lines and the injectors.
- **Starting**: igniter fluid that lights on contact with oxygen, the oxygen lead, propellant that pools in a chamber that has not lit and goes off when it does, and the helium spin start.
- **Control**: the chamber pressure held by the gas generator control valve and the mixture ratio by a trim valve in the oxygen line, with the controller taking over at mainstage, and the redline cutoffs.
- **Heat**: the throat wall cooled by the kerosene running through channels in its copper liner on its way to the injector, the radiation-cooled vacuum extension, the turbine blades, and damage to the injector face and the wall.

Reference figures at sea level and full throttle: 97 bar in the chamber, 850 kN of thrust at a specific impulse of 281 s, 309 kg/s of propellant at a mixture ratio of 2.4, the turbopump at 30,000 rpm taking 5.6 MW from a gas generator burning 8.5 kg/s at 715 °C, pump discharge pressures of 127 bar for the oxygen and 139 bar for the kerosene. In a vacuum, 941 kN and 311 s; with the extension, 991 kN and 327 s. At 40 % the engine gives 302 kN at sea level, with the flow separated at an area ratio of 11.

Known simplifications: the combustion figures are tables at one chamber pressure, and the gas does not change its make-up as it expands; the pumps follow one simple characteristic each and the turbine an efficiency, rather than maps; separation is a single pressure criterion rather than a model of the boundary layer; the plume is drawn from the exit conditions rather than computed; there is no pogo and no gimbal.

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
    memory.ts      what the steps of a checklist remember having seen
    geom.ts        solid-modelling helpers (lathe, sweep, CSG)
    Mystery.ts     the hidden fault: when it comes, and whether it has been found
    GaugeRecord.ts what the gauges have read over the last twenty minutes
    ...
  ui/              panels generated from an engine's specs
    address.ts     what the address of the page says, and how it is written
    pictures/      the engines, for the list
  engines/
    index.ts       the list of engines
    shared/        what engines have in common: rig building, thermal colours,
                   the stroboscope, the cylinder-gas shaders, the sound worklet's plumbing
                   (worklet.ts on the page, processor.js on the audio thread),
                   simBase.ts (messages and signals of a simulation), forceArrow.ts,
                   for the petrol engines petrolCharge.ts (the burning charge) and dynamometer.ts,
                   testCell.ts (radiator, fan, tank, battery and the like), turboModel.ts (a car's
                   turbocharger) and loop.ts (belts and chains), charts.ts (the charts that fold open),
                   for the propeller engines propeller.ts and propellerModel.ts,
                   for the three diesels diesel.ts (a compression-ignition cylinder),
                   turbo.ts (a turbocharger, also the inline four's and the rotary's), for the four gas turbines
                   gasTurbine.ts (the thermodynamics), blading.ts and gasColor.ts, and components.ts
                   (compressor maps and turbines, for the two with twin spools), for the two steam
                   engines steamTable.ts (water and steam), steamSpace.ts (a space that steam passes
                   through) and clouds.ts, for the two ships screw.ts and screwModel.ts (the
                   propeller and the hull), recordChart.ts (the last forty seconds as a chart),
                   heatTally.ts and heatPanel.ts (where the heat of the fuel goes, counted and shown),
                   and solids.ts (simple bodies)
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
    inline-four/   the same layout, with ecu.ts (the control unit's maps); its overlay adds
                   the compressor map, and its test bed a clutch and a car in six gears
    wankel/        the same layout; params.ts works out the housing, the flanks and the ports, and
                   its overlay follows the six chambers and reads the compression of each
    turbojet/      the same layout, with cycle.ts (the gas-turbine cycle and compressor map)
                   and a gas-path overlay in place of the stroke display
    turbofan/      the same layout as the turbojet; its cycle carries two shafts and two streams,
                   and its overlay the spool-matching chart
    turboprop/     the same layout, with a gas generator and a free power turbine on two shafts;
                   its overlay shows the binding limit and a fold-away propeller panel
    olympus/       the same layout, with intake.ts (the shock waves) beside cycle.ts; its overlay
                   divides the thrust between intake, engine and nozzle
    locomotive/    the same layout; its overlay adds the governor's meters and a record
                   of the last 40 seconds
    deltic/        the same layout; params.ts works out the phasing of the three crankshafts, and
                   model/ is split by engine, moving parts and plant; its overlay shows the
                   eighteen cylinders as one wave, the triangle and the timing of the ports
    steam/         the same layout, with valvegear.ts (the rods), and model/ split by boiler,
                   cylinders, running gear and frame; its overlay shows the heat on its way and the
                   indicator diagram
    tgv/           the same layout, with circuit.ts (one wave of the supply behind the thyristors);
                   its overlay follows the current from the wire to the motors and draws the waveforms
                   and the pull against speed
    marine/        the same layout; its overlay adds the manoeuvring meters and the indicator card
    liberty/       the same layout, with linkgear.ts (the Stephenson links); its overlay follows the
                   steam through the three cylinders and draws their indicator diagrams
    rocket/        the same layout, with cycle.ts (combustion, nozzle flow and the sizing of the engine);
                   its overlay shows the propellants and gas and a fold-away nozzle wall pressure chart
test/              geometry and behaviour tests, one pair of files per engine, and a few for
                   the bench itself: loading, procedures, the hidden fault and sound
scripts/           the calibration reports, and what takes the pictures
public/            the picture that links to the site are shown with
```

There are no model files, and no images but the pictures of the engine list: every part is generated from dimensions in code, the paint of the TGV included, which is what lets the section planes cut real solids.

## Adding an engine

An engine is an `EngineDefinition` (see [src/core/types.ts](src/core/types.ts)): a description in data, and a factory that builds three objects.

1. **Describe it.** Name, category, fuel, specs, and lists of `controls`, `gauges`, `annunciators`, `faults` and `checklists`. The whole user interface is generated from these, so a new engine needs no UI code. Only a category or a fuel that is not in the list yet needs a label in `core/types.ts` and a symbol in `ui/engineIcons.ts`.
2. **Simulate it.** Implement `EngineSim`: named `inputs` the controls write to, `outputs` in SI units the gauges read, `faults`, and `step(dt)`. Extending `SimBase` gives it messages for the operator, held back so that they do not repeat, and timed signals for sound and effects.
3. **Draw it.** Implement `EngineView`: build meshes under `root`, registering each material with the cutaway (`casing`, `internal`, `fluid` or `fixture`) and each part with the part registry; declare flow groups and cut presets; animate everything in `update()`.
4. **Give it a voice** (optional). Implement `EngineAudio` with a `WorkletVoice`, and write the synthesiser as a class that extends `EngineProcessor`: `start()` sets off the sound of an event, `render()` writes the next samples, and the rest is done for you, from starting every event at its exact sample to going away with the engine. Import it with `?worker&url`, not `?url`, so that the shared part is bundled into it.
5. **List it** in [src/engines/index.ts](src/engines/index.ts). Use `create: async (ctx) => (await import('./create')).createMyEngine(ctx)` so its code is only loaded when it is put on the bench.
6. **Take its picture** for the engine list with `npm run pictures my-engine`. If it comes out small or off centre, give it a line in `POSES` in [scripts/pictures.mjs](scripts/pictures.mjs).
7. **Say which faults can be hidden.** `onGauges: true` on a fault means that it can be found from the gauges alone, and lets the bench pick it. Tell [test/faultGauges.ts](test/faultGauges.ts) how the engine is run, print what each fault does with `npm run sim:faults -- -t my-engine`, and the `fault-gauges` tests then hold you to it: some gauge has to end up an eighth of its scale away from where it would have been. A checklist that puts in a fault itself needs `setsFault: true`, so that it is not offered during a search.

Nothing in `core/` or `ui/` assumes strokes, cylinders or a propeller: the turbojet publishes a shaft speed and turbine temperatures, draws its own gas path, and offers its own start sequence as a checklist; the V8 brings its own load, a dynamometer, where the flat-four has a propeller, the diesel locomotive an alternator, the Deltic a generator that can feed a train, the steam locomotive and the TGV a train and the two marine engines a ship; the rocket has no load at all, only its thrust on the stand.

`engines/shared/` holds what a new engine can take as it is: `RigKit` (meshes, materials, part registration and the temperature view in one place), `Stroboscope`, `WorkletVoice` and `EngineProcessor` for a sound synthesiser, the one on the page and the other on the audio thread, `StrokeTable` (the rows at the top of a piston engine's display, one for each cylinder) and the helpers the displays are drawn with, the slider-crank and the four-stroke cycle, `RecordChart`, a record of the last forty seconds drawn as small charts one above the other, which the locomotive and the Deltic show, `HeatTally` and `HeatPanel`, which count and show where the heat of the fuel goes, sparks, the colour of exhaust gas, `ForceArrow` for showing a force where it acts, with its figures, the gas shaders for piston engines, `PetrolCharge`, which plays the recorded combustion in the cylinders of the four petrol engines with pistons, `Dynamometer`, the test bed of the V8, the inline four and the rotary, the turbocharger as it is drawn and what stands round it on the bed, which the last two share, `BladeElementPropeller`, which all three propeller engines turn, with the blades and the blur they are drawn with, `DieselCylinder`, on which all three diesels are built, `Turbocharger`, which they share with the inline four and the rotary, the steam table and steam spaces of the two steam engines, the `Screw` that drives both ships, and the thermodynamics, blade rows and gas colours the four gas turbines share.

Things worth copying from the existing engines:

- Keep geometry in `model/` as functions that return closed solids; [test/model.test.ts](test/model.test.ts) checks every one for a positive volume, which catches inside-out faces before they show up as holes in a section.
- Do not let two solids share a face exactly where a section will show it (a gasket between head and block, say): leave a hair of clearance, or the two faces flicker.
- Record what the view needs (pressure, temperature, flame progress by crank angle) in the simulation, so that the view can show a slowed-down picture at any speed without re-simulating.
- Let a checklist step that has to remember something keep it in `checkMemory` ([src/core/memory.ts](src/core/memory.ts)), not in a variable of its own: it is cleared at every run and every reset, so a procedure can be run twice.
- Write the behaviour tests first for anything the operator can get wrong: [test/flat-four.test.ts](test/flat-four.test.ts) runs every procedure and every fault against the bare simulation in a few seconds.
