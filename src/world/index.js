import * as THREE from 'three';
import { ColliderGrid } from '../game/colliders.js';
import { createTerrain } from './terrainMesh.js';
import { createRoad } from './roadMesh.js';
import { createStations } from './stations.js';
import { createCity } from './city.js';
import { createLivingCity } from './living.js';
import { createVegetation } from './vegetation.js';
import { createEnvironment } from './environment.js';
import { WeatherSystem } from './weather.js';
import { setTextureQuality } from './textures.js';

/**
 * Assembles the whole MINI HORIZON world: terrain, road network, city, petrol stations and the
 * streamed vegetation, plus the sky / lighting / weather. Returns the collision grid and the
 * handles the game loop needs (station pump displays, vegetation streaming, weather state).
 * `opts.mobile` selects the lighter phone texture budgets; desktop is unchanged.
 */
export function buildWorld(scene, renderer, opts = {}) {
  const mobile = !!opts.mobile;
  setTextureQuality(mobile);
  const colliders = new ColliderGrid(24);
  const world = new THREE.Group();
  world.name = 'world';

  const terrain = createTerrain({ mobile });
  world.add(terrain.group);
  const road = createRoad(colliders);
  world.add(road.root);
  const stations = createStations(colliders, { mobile });
  world.add(stations.group);
  const city = createCity(colliders, { mobile });
  world.add(city.group);
  const living = createLivingCity(colliders);
  world.add(living.group);
  const vegetation = createVegetation(colliders, city.trees);
  world.add(vegetation.root);
  scene.add(world);

  const environment = createEnvironment(scene, renderer);
  const weather = new WeatherSystem(scene, environment.sun, environment.hemi, renderer, environment);

  return {
    colliders,
    world,
    environment,
    weather,
    road,
    stations,
    city,
    living,
    vegetation,
    /** Build the plants around a point before the first frame there so nothing pops in. */
    prime(x, z, radius = 260) { vegetation.prime(x, z, radius); },
    /**
     * Per frame: advance the living city (AI traffic, signals, pedestrians) and stream vegetation.
     * `focus` is the player's car (or a camera target) so traffic can yield to it.
     */
    update(camera, budgetMs = 3, dt = 0, focus = null) {
      if (dt > 0) living.update(dt, camera, focus);
      road.cull(camera);
      stations.update(camera);
      city.update(camera);
      vegetation.update(camera, budgetMs);
    },
    /** Apply a graphics preset (src/core/graphics.js) to every streamed/culled subsystem. */
    setQuality(profile) {
      if (!profile) return;
      environment.setQuality(profile);
      vegetation.setQuality(profile);
      living.setQuality(profile);
      road.setQuality(profile);
      weather.setQuality(profile);
    },
    /**
     * Per frame: advance the automatic day/night clock + weather blend, update the sky,
     * sun/moon, ambient light and shadows, and fade the city's artificial lighting
     * (neon, lit windows, streetlights, headlights) smoothly with the night factor.
     * `autoActive` is true only during active gameplay: the automatic weather countdown
     * only ticks then, so it is frozen in the menu and while paused.
     */
    updateWeather(dt, focus = null, autoActive = true) {
      weather.update(dt, focus, autoActive);
      environment.applyWeather(weather, dt);
      road.setWetness(weather.wetRoad);
      terrain.update(dt);
      // nightAmount is 0 in full daylight and 1 in full darkness, with smooth ramps through
      // dawn and dusk: streetlights, neon, glows and headlights follow it continuously.
      const night = Math.min(1, Math.max(0, weather.nightAmount || 0));
      city.setNight(night);
      road.setNight(night);
      living.setNight(night);
    },
    setWeather(state, instant = false, resetAutoTimer = false) {
      weather.setWeather(state, instant, resetAutoTimer);
    },
  };
}
