# MINI HORIZON

A realistic-style 3D open-world driving simulator for desktop and mobile browsers, built with
**Three.js**, **JavaScript**, **HTML/CSS** and **Vite**. No game engine.

One continuous drive of about 11.5 km that loops back to the start, so the road never ends: a city
street, rolling countryside, a forested mountain pass with wide sweeping bends and a
viewpoint, a long bridge, open plains, and a long straight return leg with a second gorge crossing. There
is one road with no junctions or cross streets, but the city street now has five signal-controlled
mid-block pedestrian crossings with moving traffic and pedestrians. The scenery changes as you drive, and
each of the five regions (Harbor City, Lakeside Coast, Pine Forest, Mountain Pass and Sunset Desert) pays
a reward the first time you reach it.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
```

Production build: `npm run build` (output in `dist/`). Needs Node 18+ and a browser with WebGL.

Tests (no browser needed):

```bash
npm test                          # 61 logic tests + 5 camera tests: route, terrain, physics, economy, distance rewards, saves, signals, day/night cycle, automatic weather, automatic headlights, mobile detection, sideways landscape stage and touch input, desktop and mobile graphics presets plus auto governor, full-loop autopilot
node tests/carshape.test.mjs      # car body geometry: closed mesh, symmetric, continuous roof, wheel arches
node tests/imports.check.mjs      # every import resolves to a real export
```

## Controls

| Key | Action |
| --- | --- |
| W / Up | Accelerate |
| S / Down | Brake, then reverse |
| A D / Left Right | Steer |
| Space | Handbrake (hold in a turn to drift) |
| C | First / third person camera |
| H | Horn |
| E | Hold beside a pump to refuel |
| R | Roadside tow (5 L) when the tank is empty |
| Esc / P | Pause |

On a phone or tablet the keyboard hints are replaced by touch controls (see below). Desktop and
laptop browsers keep the keyboard controls, with no mobile buttons, sideways stage or forced
fullscreen.

## Playing on a phone or tablet

* **Detection:** only phones and tablets get the mobile layer (`src/core/mobile.js`): iPhone / iPod,
  Android phones and tablets, iPadOS (including its desktop user agent), and touch-first devices with
  a coarse pointer and no hover. Desktop and mouse/trackpad laptops — including touchscreen laptops —
  never see the mobile UI.
* **Automatic landscape and fullscreen, no popup:** on load and again from the real tap on Play /
  Resume, the game asks for fullscreen and locks the orientation to landscape where the browser
  supports it (Android Chrome, Edge, Samsung Internet and most in-app browsers). Every unsupported
  or rejected request fails quietly, so pages loaded inside Instagram Stories, the Instagram bio
  browser, WhatsApp or Facebook webviews keep working even when those webviews block fullscreen or
  orientation locking.
* **Sideways landscape stage (rotation-lock fallback):** there is no “Rotate your phone” gate and
  nothing ever pauses or blocks the game. When a phone/tablet viewport is still portrait (auto-rotate
  off, iPhone Safari without orientation lock, an in-app browser that refuses to rotate), the whole
  game is laid out as a landscape 844×390-style stage and turned 90° with CSS, filling the screen
  with no stretching or cropping. Turn the phone sideways by hand and it reads upright immediately;
  when the browser reports a real landscape viewport the CSS rotation is removed and mid-drive
  rotation keeps the controls working. Rendering, the HUD and touch hit-testing all use the logical
  landscape size, and safe-area insets are remapped to the rotated edges.
* **Touch controls:** large semi-transparent circular buttons (clamp 88–128 px, about 107 px on an
  844×390 phone — roughly 65% larger than the first mobile release) sit in the bottom corners:
  **← →** on the bottom-left for steering and **↑** (accelerate) / **↓** (brake, then reverse) on the
  bottom-right, with big bold arrows, generous spacing between the pairs, a clear pressed state and
  safe-area edges. Pause stays compact at the top centre; **camera**, **weather** and **horn** are
  larger buttons in the top-right corner just below the wallet — camera and weather side by side,
  with the horn directly below the camera. **Refuel** (hold) and **Tow** (tap)
  appear only when they are relevant. The speed, fuel, gear, minimap, wallet and prompt lift or
  shrink around the buttons so nothing important is covered, and the pause / how-to-play / settings
  panels are compacted for short landscape screens.
* **Input correctness:** buttons use Pointer Events with per-pointer tracking, so several thumbs can
  hold different buttons at once (for example steering left while accelerating). Releasing a button
  — including pointer cancel, lost capture, window blur, pausing or rotating the phone — stops that
  input at once, and throttle / brake drop to zero immediately. Menu panes remain scrollable; while
  driving, page scroll, pull-to-refresh, pinch zoom, long-press menus and text selection are
  suppressed, and the canvas fills the viewport without stretching the picture.

## The game

* **Fuel and money:** 50 L tank, 30 L at the start, 1,000 rupees, 100 rupees per litre.
* **Location discovery:** the loop crosses five regions: Harbor City, Lakeside Coast, Pine Forest,
  Mountain Pass and Sunset Desert. Entering a region for the first time pays **₹1,000** into the wallet
  and shows "New Location Discovered! +₹1,000" with the region name. Each region pays only once; the
  wallet and the list of discovered regions are saved, so reloading never pays twice.
* **Distance rewards:** every kilometre you drive (each completed 1,000 m on the odometer) pays
  **₹250** into the wallet automatically, with a "Distance reward" toast and chime. Multi-kilometre
  jumps (for example when loading an autopilot test) pay every completed milestone. The number of
  milestones already paid is saved, so reloading, pausing or re-saving never pays the same kilometre
  twice; a save from before this feature treats the kilometres already on its odometer as claimed
  (no retroactive payout). The pause screen shows the distance to the next reward.
* **Petrol stations:** three, each with a canopy, four digital dispensers with hoses and nozzles, a shop,
  price pylon, parking bays and entry/exit lanes. Stop beside a pump and hold **E**. The pump display counts
  litres and cost live, and the HUD shows what you bought. The HUD keeps the minimap, speedometer, gear,
  fuel gauge and wallet; there is no distance bar across the top of the screen.
* **Living city:** 28–30 AI vehicles (sedans, hatchbacks, vans, taxis and two buses) circulate the whole
  loop on the correct side of the road (left-hand traffic). City cars respawn out of sight at the street
  ends, so the city never empties. They obey the traffic lights at all five pedestrian crossings, slow for
  bends, keep their distance from the car in front and brake for you when you sit in their lane. Player
  cars collide with them. Vehicles beyond the preset's traffic distance (150–360 m) are hidden and
  their transform updates skipped until you get closer, and they stop casting shadows beyond the
  shadow range. 36 pedestrians walk the pavements, browse shop windows and wait on the kerb at
  each crossing.
* **Traffic signals:** five mid-block pedestrian crossings on the city straight (`harbor-gate`,
  `central`, `market`, `garden`, `south-gate`). Each has a signal head for each direction cycling
  **green → amber → red** (10 s green, 2.5 s amber, 0.75 s all-red) with staggered phase offsets so
  neighbouring crossings do not change together. Pure timing logic lives in `src/game/trafficLogic.js`
  and is unit-tested.
* **Automatic day/night cycle:** one full day lasts 10 real minutes — 5 minutes of daylight and
  5 minutes of night. The clock starts at 07:00, runs continuously (also in the menu, and at 0.2× speed
  while paused), and the 24-hour sweep is `src/game/dayCycle.js` (tested in Node). The sun rises at
  06:00, climbs to 62° at noon and sets at 18:00, sweeping across the sky so shadows lengthen and change
  direction. Sunrise and sunset pass through a golden-hour palette; at night a high moon becomes the
  shadow-casting key light, the sky shows stars and a soft moon, and distant mountains fade out. Sun,
  sky, fog, ambient light, exposure, bloom and all artificial lighting (streetlights, neon, lit windows,
  headlights) are smooth, continuous functions of the clock — there is no switch-over snap.
* **Automatic headlights:** when night falls the headlights fade on by themselves and fade back off
  when daylight returns, following the same continuous night factor as the sky (sunset/sunrise ramps,
  never a snap). The road ahead is lit by one lightweight additive ribbon (24 triangles, one draw call
  only while lit, no real lights or extra shadows) whose vertices are re-sampled along the route every
  frame, so the beam bends around curves, sits on hills and bridges, and still works when driving the
  other way or off-road. Projector lenses and daytime LEDs brighten with it, the rear LED tail lamps
  stay on and brighten at night (and flare when braking), and the existing partial daytime lights in
  rain are preserved. Pure levels live in `src/game/headlights.js` and are unit-tested.
* **Automatic weather and rain:** weather changes by itself every 5 minutes of active gameplay, cycling
  `clear → light rain → cloudy → heavy rain`, so at least one rain condition falls in every 5-minute slot
  and no dry spell outlasts one period. Each change blends over 12 seconds (sky overcast, cloud cover and
  colour, fog, sun/ambient light, wet asphalt, rain intensity), never switching abruptly. The countdown
  freezes while paused or in the menu, works independently of the day/night clock (rain runs day and
  night), and restarts from the current condition when `V` skips ahead manually. Rain is a single
  lightweight `LineSegments` draw call of at most 640 short streaks around the player (thinner on Low and
  Medium); the sky darkens slightly and the asphalt turns dark and glossy while lane markings stay
  legible. No puddles, reflections, particles, extra shadows or smoke are added.
* **Minimap:** round, heading-up, with road, bridge and fuel station markers.
* **Saving:** autosave every 15 s, on refuel, on pause, on tab close and immediately on a discovery or
  distance reward; manual save in the pause menu. Saves use a new key (v2), so a save from the first
  version of the game is not loaded.

## Graphics settings and automatic optimisation

Settings → Graphics quality offers **Auto** (the default), **Low**, **Medium**, **High** and **Ultra**,
with a live note showing the active preset, resolution scale and measured FPS.

| Preset | Pixel-ratio cap | MSAA | Sun shadows | AO / bloom | Sky clouds | HDRI re-bake (game clock) | Foliage LOD (near / mid / far) | Foliage shadows | AI traffic | Streetlights |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Low | 0.75× | off | off | off | none | every 90 s | 62 / 150 / 420 m | off | 150 m | 190 m |
| Medium | 1.0× | 2× | 1024 px, 64 m | off | 3 octaves, no fine detail | 40 s | 92 / 210 / 600 m | LOD0 trees &amp; rocks | 210 m | 250 m |
| High | 1.5× | 4× | 2048 px, 84 m | on | full (5 octaves) | 24 s | 128 / 260 / 820 m | LOD0 trees &amp; rocks | 300 m | 320 m |
| Ultra | 2.0× | 4× | 4096 px, 96 m | on | full (5 octaves) | 16 s | 140 / 285 / 920 m | LOD0 trees &amp; rocks | 360 m | 380 m |

Pixel-ratio caps never exceed the display's own device pixel ratio. Low renders without MSAA, shadows,
GTAO or bloom; High and Ultra use 16-sample ground-truth ambient occlusion and selective bloom. Low also
stops streaming foliage chunks beyond 640 m (Medium 820 m, High 1,000 m, Ultra 1,140 m).

**Auto** starts from a conservative hardware guess (software rasteriser or ≤2 cores / ≤2 GB RAM → Low;
Intel, integrated or mobile GPUs → Medium; 8+ cores, 8+ GB RAM and a discrete NVIDIA/AMD/Intel Arc GPU →
High; anything else → Medium). While playing it measures real frame times in 0.8 s windows: below 50 FPS
it first lowers the render resolution 10% at a time down to a 0.60× scale, then drops one preset tier;
above 57.5 FPS it restores resolution before climbing a tier again. A tier that had to be abandoned for
low FPS is remembered and not re-entered automatically, so quality cannot oscillate; choosing a preset by
hand resets that memory. Paused frames, hidden tabs and long stalls are ignored.

**Phones and tablets** use their own preset table (`MOBILE_GRAPHICS_PRESETS`), applied automatically in
every mobile browser including Instagram and WhatsApp in-app browsers. Auto on mobile starts on
**Medium**, tuned for a clear picture at a steady 60 FPS: a **2×** pixel-ratio cap with a 1.4 M-pixel
budget (a 844×390 phone still renders around 2× CSS pixels, so nothing looks blurry), 2-octave sky
clouds, lighter foliage streaming (LOD 44 / 140 / 420 / 580 m, 1.0 ms build budget), traffic to 180 m,
streetlights to 200 m and 65% rain density. Rendering stays cheap (no MSAA, shadows, ambient occlusion
or bloom passes). The other mobile tiers remain selectable: Low (1.5× / 0.75 M px), and High / Ultra
(3× / 2.4 M px / 3 clouds and 3× / 3.6 M px / 4 clouds) for powerful phones that want more detail.
Mobile-only savings also include half-resolution procedural detail textures (asphalt, bark, rock,
ground and foliage cards), a 2× anisotropy cap on road / material / city textures, a smaller city
sign atlas, a 256 px windscreen droplet map, 30 Hz CPU rain-streak and pedestrian updates (still drawn
every frame), a 15 Hz minimap blit and snappier touch steering / pedal easing. Mobile Auto keeps the
same FPS governor but reacts in 0.4 s windows with a 0.75× minimum resolution scale and a floor of
1× CSS pixels, so a slow frame rate lowers detail without ever turning the picture blurry. It never
climbs above the Medium default from headroom alone, and returning to Auto from High resets to it.
Desktop keeps its original presets, pixel-ratio caps, auto-detection, 2× ceiling, 0.45 floor and 0.55
governor minimum untouched.

## What is in the world

* Terrain with mountains (rock, scree, snow peaks), valleys, cliffs, haze and a procedural sky.
  A level, obstacle-free corridor is carved along the whole road; mountains start outside it and
  blend back in over wide, gentle slopes, so hillsides never cover the road.
* Lighting and post-processing: a procedural **HDR environment ("HDRI")** — an analytic HDR sky with an
  intense sun disc, scattering halo, sun-lit clouds, horizon haze, golden-hour warmth and ground bounce —
  is baked through `PMREMGenerator` and re-baked when the weather changes and periodically through the
  day/night sweep (every 90 / 40 / 24 / 16 s of game clock at Low / Medium / High / Ultra; about 41
  bakes per 10-minute loop at High), driving image-based reflections on paint, glass, chrome and wet
  tarmac. Ground-truth ambient occlusion (GTAO, High and Ultra only) adds contact shading in corners,
  under the car and along kerbs and guardrails. An HDR render target with MSAA (2× on Medium, 4× on
  High/Ultra, off on Low), selective bloom on lamps only (High/Ultra), cinematic colour grading and
  ACES tone mapping finish the frame. The procedural sky shader drops its cloud detail and
  sun-direction sampling on Medium and draws no clouds at all on Low. At night the city switches on emissive windows, neon shop signs, billboards and the
  streetlights; in rain, the asphalt material itself darkens and becomes glossier and the sky cloud
  palette greys over, with no puddles, additive streaks or reflection passes added. The car leaves no smoke or
  spray behind it.
* One continuous main road with high-resolution procedural asphalt (cracks, tyre marks, patches, repaired
  seams), dashed and double-yellow lane markings, edge lines, shoulders, unbroken guardrails outside town
  and signs. The city street is lined on **both pavements** with 62 realistic swan-neck LED streetlights
  (32 m apart per side, staggered 16 m, arms reaching out over the road): fluted cast-iron plinth with
  access hatch, tapered steel shaft with collar rings, curved swan-neck arm with scroll brace and a finned
  cobra-head luminaire. They **switch ON automatically as it gets dark and OFF again at dawn**, fading the
  frosted lens into an HDR emitter and bringing up a soft halo, a warm pool of light on the road and
  pavement, a faint volumetric shaft (stronger in rain) and a mirror streak on wet tarmac — all driven by
  the cycle's smooth night factor. The whole street is drawn with instancing (6 draw calls and about
  83 k triangles when all 62 poles are in range). All 62 poles stay in the world, but only lamps
  within the preset's range of the camera (190–380 m) are submitted to the GPU — the instanced buffers
  are compacted when the camera has moved a few metres — so outside the city the lamps cost nothing to
  draw. Each pole is also a collider. Placement leaves the station forecourt, pedestrian crossings,
  signal poles and street-tree pits clear. The city street also has five mid-block pedestrian crossings
  with zebra stripes, stop lines, lane arrows, tactile paving, kerbs, manhole covers, dustbins, bollards,
  benches and street trees; the loop still has no junctions or cross streets.
* Two gorge bridges (one on the outbound leg, one on the return leg) with deck, parapets, piers and abutments, with collision.
* Harbor City architecture: a mix of modern glass curtain-wall towers, precast residential towers,
  office blocks, hotels and classic shopfronts with balconies, awnings, recessed shop entrances, lit
  windows, illuminated shop signs, fascia boards and rooftop billboards. Two landmark buildings anchor the
  downtown: **Harbor City Mall** (three floors of glazing, a dome, marquee, CINEMA and FOOD HALL blades)
  and the **Grand Horizon Hotel** (twelve floors, entrance marquee, vertical HOTEL/GRAND blade and a
  cantilevered illuminated roof sign). Signs and billboards are packed into one runtime atlas and drawn in
  a handful of merged meshes. Parks with fountains, street trees, benches and flower planters fill gaps.
  No new engine was added: everything is still Three.js.
* Forests streamed in chunks and drawn with instancing and three levels of detail:
  pine, fir, oak, poplar, palm, bushes, scrub, grass and rocks. LOD switch distances and the chunk
  build time budget follow the graphics preset, only the nearest LOD of trees and rocks casts shadows,
  and chunks that fall well behind the camera are unloaded and their instance buffers disposed.
* Car: a lofted body with wheel arches, glass, grille, projector headlamps, tail lamps, plate,
  door handles, mirrors, alloy wheels with brake discs, a driver's cockpit, spring suspension,
  body roll and pitch.

## Assets and honest limitations

* **No downloaded 3D models are included.** Everything is generated in code. The build environment had no
  internet access, so licensed GLB files could not be fetched or checked.
* **Using your own car model:** put a licensed GLB at `assets/car.glb`, facing +Z. The game checks the file
  header and falls back to the built-in car if it is missing or invalid. Wheels do not spin on a GLB.
* **Visual checks were done in a headless browser** (screenshots of the city and mountain road at
  sunrise, noon, dusk, night and in the rain, including streetlight close-ups, the moon, landmarks,
  crossings and a red-light queue), so colours and exposure may look slightly different on a dedicated
  GPU. No reference screenshots were supplied with the brief, so the art direction follows the written
  description (GTA V / Forza Horizon style AAA realism) rather than a pixel match.
* **Day/night cycle limits:** the clock resets to 07:00 on page load (it is not stored in the save file,
  so the save format is unchanged), one day is always 10 minutes, and there is no user setting to change
  the speed or freeze time. Streetlights run on the clock only, so even dark heavy rain at midday still
  leaves them off (the car's automatic headlights respond to the clock, and keep their partial daytime
  lights in rain). Building and remote-street props
  outside the city have no streetlights. Automatic weather is not stored in the save file: every journey
  starts clear with a fresh 5-minute countdown.
* **Performance:** measured in a headless browser (Chromium, ANGLE D3D11 on an integrated Radeon GPU,
  1.25× DPR display) at one fixed city-night view in third person, 912×670 CSS pixels. Before the
  optimisation pass a composer frame issued about 1,337 draw calls and 3.83 M triangles at this view.
  Afterwards, medians of seven consecutive `composer.render()` calls gave:

  | Preset | Draw calls | Triangles | Render buffer | `composer.render()` |
  | --- | --- | --- | --- | --- |
  | Low | 543 | 1.77 M | 684×502 (0.75×) | 10.6 ms |
  | Medium | 733 | 2.38 M | 912×670 (1.0×) | 14.3 ms |
  | High | 1,268 | 4.04 M | 1,140×837 (display's 1.25×) | 22.3 ms |
  | Ultra | 1,386 | 4.29 M | 1,140×837 (display's 1.25×) | 28.7 ms |

  GPU timings in a headless browser are noisy and these come from one integrated-GPU laptop, so treat
  them as relative costs rather than a promise of 60 FPS on every machine. What made the difference:
  the composer render target and canvas now really use the preset's pixel-ratio cap and MSAA count
  (previously the composer rendered at full CSS size regardless of DPR); shadows, HDRI re-bakes and
  the sky-cloud shader scale with the preset; GTAO and bloom exist only on High/Ultra; foliage chunks
  beyond the streaming range are unloaded, leaf cards and small props stop casting shadows, and LOD
  distances moved in; AI vehicles are hidden and skipped beyond the traffic distance; streetlights
  outside the active range (190–380 m) are removed from the instance draw; and the per-frame night and
  wetness setters skip material writes when their value has not changed. Switching presets disposes the
  old render targets, passes and chunk GPU buffers. Auto mode then closed the loop on frame time as
  described above. For reference, in the earlier state of the project a composer frame at night took
  about 57 ms with ~1,785 draw calls and the 62 streetlights added roughly 83 k triangles and 6 draw
  calls when all were drawn.
* **Mobile testing limits:** the mobile layer was checked in Chromium with mobile device emulation
  (Android, iPhone, Instagram and WhatsApp user agents; 844×390 DPR 3 landscape, 568×320 small phone,
  390×844 portrait with auto-rotation off, multi-touch driving, reverse, pause/resume, camera and weather
  buttons, and a 1280×800 desktop regression run) and with unit tests for device detection, the sideways
  stage, touch input and desktop/mobile presets. Real-device behaviour still depends on the browser:
  iOS Safari has no fullscreen or orientation-lock API, so iOS relies on the sideways landscape stage;
  some in-app webviews reject fullscreen or orientation lock even after a tap, in which case the same
  sideways stage takes over with no popup and the game keeps playing.
* Starting takes a few seconds while terrain, city and textures are generated.

## Project layout

```
index.html              HUD markup and canvas
src/main.js             entry point
src/core/               constants, keyboard/touch input, mobile detection helpers, audio, LocalStorage save, graphics presets and auto governor
src/game/               route, layout, terrain, physics, colliders, signal timing, economy, car shape/model, headlights, cameras, weather cycle, game loop
src/world/              terrain, roads, bridge, city buildings & landmarks, living traffic/signals/pedestrians,
                        stations, vegetation, sky, HDR environment, post-processing
src/ui/                 menus, HUD, minimap, mobile shell (fullscreen / sideways landscape stage / touch controls)
tests/                  logic, car-shape and import tests
```
