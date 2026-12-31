// Plain-Node tests for the camera rig state machine (uses Three.js math only, no browser).
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CameraRig } from '../src/game/cameras.js';
import { groundHeight } from '../src/game/terrain.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('  ok -', name);
}

const DT = 1 / 60;

function rigWithCamera() {
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 10000);
  const root = new THREE.Object3D();
  const eye = new THREE.Object3D();
  eye.position.set(0.35, 1.155, -0.06); // matches carModel.js driver eye point
  root.add(eye);
  const carModel = { root, eye };
  const rig = new CameraRig(camera, carModel);
  return { camera, rig, carModel };
}

function makeCar(x, z, heading, speed = 0) {
  const f = { x: -Math.sin(heading), z: -Math.cos(heading) };
  return {
    x, y: groundHeight(x, z), z, heading,
    speed, forwardSpeed: speed, vx: f.x * speed, vz: f.z * speed,
  };
}

function settle(rig, car, frames = 120) {
  for (let i = 0; i < frames; i++) rig.update(DT, car);
}

/** Angle (radians) of the car -> camera horizontal vector, compared with the heading. */
function behindError(car, camera) {
  const want = car.heading; // directly behind the car heading
  const got = Math.atan2(camera.position.x - car.x, camera.position.z - car.z);
  return Math.abs(Math.atan2(Math.sin(got - want), Math.cos(got - want)));
}

console.log('camera');

test('snap puts the chase camera directly behind the car at its new heading', () => {
  const { camera, rig } = rigWithCamera();
  rig.setMode('third', true);
  const car = makeCar(0, 76, 0);
  settle(rig, car, 60);
  assert.ok(behindError(car, camera) < 0.03, 'not behind the car initially');

  // respawn / teleport somewhere else facing a very different way
  const car2 = makeCar(20, -400, 2.1);
  rig.snap();
  rig.update(DT, car2);
  assert.ok(behindError(car2, camera) < 0.03, `camera swung ${(behindError(car2, camera) * 57.3).toFixed(1)} deg off after snap`);
  // height is reset to the new car, not left behind at the old one
  assert.ok(Math.abs(camera.position.y - (car2.y + 2.28)) < 0.4, `camera height ${camera.position.y} vs car ${car2.y}`);
});

test('setMode(mode, snap=true) works even when that mode is already active mid-transition', () => {
  const { camera, rig } = rigWithCamera();
  rig.setMode('third', true);
  const car = makeCar(0, 76, 0);
  settle(rig, car, 40);

  rig.setMode('first');
  rig.update(DT, car);
  rig.update(DT, car);
  rig.setMode('third'); // start easing back to third ...
  rig.update(DT, car);
  rig.update(DT, car);
  assert.ok(rig.transition > 0.4, 'expected to be mid-transition');

  // ... then startJourney / respawn asks for third-person with a hard cut
  rig.setMode('third', true);
  rig.update(DT, car);
  assert.equal(rig.transition, 0, 'transition should be cancelled by a snap');
  assert.ok(behindError(car, camera) < 0.03, 'camera should be snapped behind the car');
  const wantY = car.y + 2.28;
  assert.ok(Math.abs(camera.position.y - wantY) < 0.4, `camera height ${camera.position.y} vs ${wantY}`);
  assert.ok(Math.abs(camera.position.x - car.x) < 0.05 && camera.position.z > car.z + 5, 'camera not at the chase distance');
});

test('hard cuts also snap the field of view instead of zooming through it', () => {
  const { camera, rig } = rigWithCamera();
  rig.setMode('orbit', true);
  const parked = makeCar(0, 76, 0, 0);
  settle(rig, parked, 60);
  assert.ok(Math.abs(camera.fov - 48) < 0.6, `orbit fov ${camera.fov}`);

  rig.setMode('third', true);
  const fast = makeCar(0, 76, 0, 32); // speedRatio 32/34
  rig.update(DT, fast);
  const target = 58 + (32 / 34) * 10;
  assert.ok(Math.abs(camera.fov - target) < 0.3, `fov ${camera.fov} vs target ${target}`);
});

test('switching third -> first -> third by toggle settles cleanly', () => {
  const { camera, rig, carModel } = rigWithCamera();
  rig.setMode('third', true);
  const car = makeCar(0, 76, 0, 10);
  settle(rig, car, 30);
  const chase = camera.position.clone();

  rig.setMode('first');
  carModel.root.position.set(car.x, car.y, car.z);
  carModel.root.rotation.y = car.heading;
  carModel.root.updateMatrixWorld(true);
  settle(rig, car, 60);
  const eyeWorld = new THREE.Vector3();
  carModel.eye.getWorldPosition(eyeWorld);
  assert.ok(camera.position.distanceTo(eyeWorld) < 0.02, 'first-person camera not at the eye');
  assert.ok(Math.abs(camera.fov - (72 + (10 / 34) * 8)) < 0.6, `first-person fov ${camera.fov}`);

  rig.setMode('third');
  settle(rig, car, 90);
  assert.ok(rig.transition < 1e-3, `transition still ${rig.transition}`);
  assert.ok(camera.position.distanceTo(chase) < 0.25, 'third-person camera did not return to the chase position');
  assert.ok(behindError(car, camera) < 0.05);
});

test('orbit mode never sits below the ground', () => {
  const { camera, rig } = rigWithCamera();
  rig.setMode('orbit', true);
  for (const [x, z, h] of [[0, 76, 0], [690, -2500, 3.1], [-290, -2450, 1.2], [670, -3900, 0.4]]) {
    const car = makeCar(x, z, h);
    settle(rig, car, 25);
    const floor = groundHeight(camera.position.x, camera.position.z);
    assert.ok(camera.position.y >= floor + 0.65, `orbit camera under ground at ${x},${z}`);
  }
});

console.log(`\n${passed} camera tests passed`);
