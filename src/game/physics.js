// Lightweight arcade car physics (no external physics engine).
// Heading 0 faces -Z; positive heading turns left (towards -X).
//   forward = (-sin h, -cos h)      right = (cos h, -sin h)

import { WORLD, groundHeight, groundGradient, roadContact, clamp, lerp } from './terrain.js';

export const CAR = {
  wheelBase: 2.7,
  trackWidth: 1.58,
  bodyRadius: 1.0, // collision circle radius
  circleOffset: 1.2, // distance of the front/rear collision circles from centre
  maxSpeed: 38, // m/s (~137 km/h)
  maxReverse: 9,
  engineAccel: 9.5, // m/s^2 at standstill
  brakeDecel: 15,
  reverseAccel: 5.5,
  handbrakeDecel: 7,
  rollingDecel: 0.5,
  engineBrakeDecel: 2.0,
  drag: 0.0010,
  gripNormal: 9,
  gripHandbrake: 1.5,
  gripOffRoad: 6,
  // suspension (second-order spring on ride height, pitch and roll)
  springK: 95,
  springC: 15,
};

export function createCar(x = 0, z = 0, heading = 0) {
  const y = groundHeight(x, z);
  return {
    x,
    y,
    z,
    heading,
    vx: 0,
    vz: 0,
    steer: 0, // current wheel angle (radians, + = left)
    yawRate: 0,
    pitch: 0,
    roll: 0,
    vy: 0,
    pitchVel: 0,
    rollVel: 0,
    // read-only telemetry for audio / camera / HUD
    speed: 0, // m/s, always >= 0
    forwardSpeed: 0, // signed
    lateralSpeed: 0,
    accelLong: 0, // smoothed longitudinal acceleration
    accelLat: 0, // smoothed lateral acceleration
    skid: 0, // 0..1
    braking: false,
    reversing: false,
    onRoad: true,
    bridge: false,
    roadS: 0,
    impact: 0, // last collision strength (reset each step)
    atEdge: false,
    odometer: 0,
    stepDistance: 0,
  };
}

export function forwardVec(h) {
  return { x: -Math.sin(h), z: -Math.cos(h) };
}

export function rightVec(h) {
  return { x: Math.cos(h), z: -Math.sin(h) };
}

/**
 * Advance the car by dt seconds.
 * input: { throttle 0..1, brake 0..1, steer -1..1 (+ = left), handbrake bool }
 * env:   { colliders: ColliderGrid | null, engineOn: bool }
 */
// Module-level scratch state: stepCar runs synchronously and non-reentrantly, so reusing
// these per-call objects removes hundreds of short-lived allocations per second (GC pauses
// on phones) without changing any maths.
const SCRATCH_CONTACT = { onRoad: false, lateral: 0, s: 0, bridge: false };
const SCRATCH_GRAD = { x: 0, z: 0 };
let _collideCar = null;
let _collideImpact = 0;
function _onCollide(nx, nz, pen) {
  const car = _collideCar;
  car.x += nx * pen;
  car.z += nz * pen;
  const vn = car.vx * nx + car.vz * nz;
  if (vn < 0) {
    if (-vn > _collideImpact) _collideImpact = -vn;
    car.vx -= nx * vn * 1.25;
    car.vz -= nz * vn * 1.25;
    car.vx *= 0.97;
    car.vz *= 0.97;
  }
}

export function stepCar(car, input, dt, env = {}) {
  dt = Math.min(dt, 1 / 20);
  const engineOn = env.engineOn !== false;
  const ch = Math.cos(car.heading), sh = Math.sin(car.heading);
  const fx = -sh, fz = -ch;
  const rx = ch, rz = -sh;

  let vF = car.vx * fx + car.vz * fz;
  let vR = car.vx * rx + car.vz * rz;
  const prevVF = vF;

  const contact = roadContact(car.x, car.z, SCRATCH_CONTACT);
  car.onRoad = contact.onRoad;
  car.bridge = contact.bridge;
  car.roadS = contact.s;
  const surface = car.onRoad ? 1 : 0;

  const throttle = engineOn ? clamp(input.throttle || 0, 0, 1) : 0;
  const brake = clamp(input.brake || 0, 0, 1);
  const handbrake = !!input.handbrake;

  // ---- longitudinal forces ----
  let accel = 0;
  car.braking = false;
  car.reversing = false;

  if (throttle > 0) {
    if (vF < -0.6) {
      accel += CAR.brakeDecel * throttle; // switching from reverse: brake first
      car.braking = true;
    } else {
      const speedRatio = clamp(vF / CAR.maxSpeed, 0, 1);
      accel += CAR.engineAccel * throttle * (1 - speedRatio * speedRatio) * (surface ? 1 : 0.8);
    }
  }
  if (brake > 0) {
    if (vF > 0.8) {
      accel -= CAR.brakeDecel * brake;
      car.braking = true;
    } else if (engineOn) {
      const rr = clamp(-vF / CAR.maxReverse, 0, 1);
      accel -= CAR.reverseAccel * brake * (1 - rr * rr);
      car.reversing = true;
    } else {
      accel -= Math.sign(vF) * Math.min(Math.abs(vF) / dt, CAR.brakeDecel) * brake;
    }
  }
  if (handbrake) {
    accel -= Math.sign(vF) * Math.min(CAR.handbrakeDecel, Math.abs(vF) / dt);
  }
  if (throttle === 0 && brake === 0) {
    accel -= Math.sign(vF) * Math.min(Math.abs(vF) / dt, CAR.engineBrakeDecel);
  }
  const roll = CAR.rollingDecel * (surface ? 1 : 3.5);
  accel -= Math.sign(vF) * Math.min(Math.abs(vF) / dt, roll);
  accel -= Math.sign(vF) * CAR.drag * vF * vF * (surface ? 1 : 2.2);

  vF += accel * dt;

  // world-space velocity before the car turns
  const wvx = fx * vF + rx * vR;
  const wvz = fz * vF + rz * vR;

  // ---- steering (speed sensitive, smoothed) ----
  const speedFactor = clamp(Math.abs(vF) / 32, 0, 1);
  const maxSteer = lerp(0.56, 0.1, speedFactor * speedFactor * 0.6 + speedFactor * 0.4);
  const target = clamp(input.steer || 0, -1, 1) * maxSteer;
  const rate = Math.abs(target) > Math.abs(car.steer) ? 7 : 11;
  car.steer += (target - car.steer) * Math.min(1, rate * dt);
  let yawRate = (vF * Math.tan(car.steer)) / CAR.wheelBase;
  if (handbrake && Math.abs(vF) > 4) yawRate *= 1.45;
  yawRate = clamp(yawRate, -2.2, 2.2);
  car.yawRate = yawRate;
  car.heading += yawRate * dt;

  // ---- lateral grip: the tyres bleed sideways slip in the new car frame ----
  const ch2 = Math.cos(car.heading), sh2 = Math.sin(car.heading);
  const f2x = -sh2, f2z = -ch2;
  const r2x = ch2, r2z = -sh2;
  vF = wvx * f2x + wvz * f2z;
  vR = wvx * r2x + wvz * r2z;
  let grip = surface ? CAR.gripNormal : CAR.gripOffRoad;
  // wet road reduces grip (weather system sets env.wetness 0..1)
  const wetness = env.wetness || 0;
  grip *= (1 - wetness * 0.45);
  if (handbrake && Math.abs(vF) > 2) grip = CAR.gripHandbrake;
  vR *= Math.exp(-grip * dt);
  car.vx = f2x * vF + r2x * vR;
  car.vz = f2z * vF + r2z * vR;

  // ---- slope: gentle pull downhill (grades are capped at ~8.5% on the road) ----
  const g = groundGradient(car.x, car.z, SCRATCH_GRAD);
  car.vx -= g.x * 6.5 * dt;
  car.vz -= g.z * 6.5 * dt;

  // ---- integrate ----
  const ox = car.x;
  const oz = car.z;
  car.x += car.vx * dt;
  car.z += car.vz * dt;

  // ---- collisions ----
  car.impact = 0;
  if (env.colliders) {
    _collideCar = car;
    _collideImpact = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let side = 1; side >= -1; side -= 2) {
        const cx = car.x + f2x * CAR.circleOffset * side;
        const cz = car.z + f2z * CAR.circleOffset * side;
        env.colliders.collideCircle(cx, cz, CAR.bodyRadius, _onCollide);
      }
    }
    car.impact = _collideImpact;
    _collideCar = null;
  }

  // ---- world edges (soft invisible walls) ----
  car.atEdge = false;
  if (car.x < WORLD.xMin) { car.x = WORLD.xMin; if (car.vx < 0) car.vx *= -0.2; car.atEdge = true; }
  else if (car.x > WORLD.xMax) { car.x = WORLD.xMax; if (car.vx > 0) car.vx *= -0.2; car.atEdge = true; }
  if (car.z < WORLD.zEnd) { car.z = WORLD.zEnd; if (car.vz < 0) car.vz *= -0.2; car.atEdge = true; }
  else if (car.z > WORLD.zStart) { car.z = WORLD.zStart; if (car.vz > 0) car.vz *= -0.2; car.atEdge = true; }

  // ---- telemetry ----
  const moved = Math.hypot(car.x - ox, car.z - oz);
  car.stepDistance = moved;
  car.odometer += moved;
  const ch3 = Math.cos(car.heading), sh3 = Math.sin(car.heading);
  car.forwardSpeed = car.vx * -sh3 + car.vz * -ch3;
  car.lateralSpeed = car.vx * ch3 + car.vz * -sh3;
  car.speed = Math.hypot(car.vx, car.vz);
  const aLong = (car.forwardSpeed - prevVF) / dt;
  const aLat = car.yawRate * car.forwardSpeed;
  car.accelLong = lerp(car.accelLong, clamp(aLong, -30, 30), Math.min(1, dt * 6));
  car.accelLat = lerp(car.accelLat, clamp(aLat, -20, 20), Math.min(1, dt * 6));
  const slip = Math.abs(car.lateralSpeed) / 7;
  car.skid = clamp(
    Math.max(slip, handbrake && car.speed > 4 ? 0.8 : 0, car.braking && car.speed > 20 ? 0.3 : 0),
    0,
    1
  );

  // ---- suspension: ride height, pitch and roll are damped springs towards the
  //      plane through the four contact patches ----
  // contact patch coordinates along the car's forward / right axes (no per-call vectors)
  const hx = -sh3, hz = -ch3; // forward
  const rx3 = ch3, rz3 = -sh3; // right
  const bx0 = car.x, bz0 = car.z;
  const hf = groundHeight(bx0 + hx * 1.35, bz0 + hz * 1.35);
  const hr = groundHeight(bx0 - hx * 1.35, bz0 - hz * 1.35);
  const hl = groundHeight(bx0 + rx3 * -0.8, bz0 + rz3 * -0.8);
  const hrr = groundHeight(bx0 + rx3 * 0.8, bz0 + rz3 * 0.8);
  const targetY = (hf + hr + hl + hrr) / 4;
  const targetPitch = Math.atan2(hr - hf, 2.7);
  const targetRoll = Math.atan2(hl - hrr, 1.6);
  const { springK: k, springC: c } = CAR;
  car.vy += (k * (targetY - car.y) - c * car.vy) * dt;
  car.pitchVel += (k * (targetPitch - car.pitch) - c * car.pitchVel) * dt;
  car.rollVel += (k * (targetRoll - car.roll) - c * car.rollVel) * dt;
  car.y += car.vy * dt;
  car.pitch += car.pitchVel * dt;
  car.roll += car.rollVel * dt;
  if (car.y < targetY - 0.12) { car.y = targetY - 0.12; car.vy = Math.max(0, car.vy); } // never sink into the road
  return car;
}
