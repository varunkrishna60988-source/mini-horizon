import * as THREE from 'three';
import { groundHeight, clamp, lerp } from './terrain.js';

function lerpAngle(a, b, t) {
  const d = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + d * t;
}

// How much of the chase boom may remain when terrain rises behind the car, and the
// clearance kept between the camera sightline and the ground.
const MIN_BOOM = 0.3;
const BOOM_CLEARANCE = 0.55;
const BOOM_STEPS = 10;

/**
 * Smooth camera rig with three behaviours: 'third' (chase), 'first' (driver's eyes)
 * and 'orbit' (slow turntable used behind the menus). Switching blends smoothly.
 */
export class CameraRig {
  constructor(camera, carModel) {
    this.camera = camera;
    this.carModel = carModel;
    this.mode = 'orbit';
    this.camHeading = 0;
    this.orbitAngle = 0.6;
    this.fov = 62;
    this.transition = 0; // 1 -> just switched, decays to 0
    this.camY = 0;
    this.camInit = false;
    this.boom = 1; // 0.3..1 fraction of the chase distance currently clear of terrain
    this._snapHeading = true; // next update starts the camera aligned with the car
    this._snapFov = false;
    this._fromPos = new THREE.Vector3();
    this._fromQuat = new THREE.Quaternion();
    this._pos = new THREE.Vector3();
    this._quat = new THREE.Quaternion();
    this._look = new THREE.Vector3();
    this._m = new THREE.Matrix4();
    this._eye = new THREE.Vector3();
    this._eyeQ = new THREE.Quaternion();
    this._up = new THREE.Vector3(0, 1, 0);
  }

  /**
   * Switch behaviour. `snap` cuts straight to the new view (used when a journey
   * starts or loads); otherwise the camera eases over from where it is now.
   * Calling it again with the current mode and snap=true still re-snaps cleanly.
   */
  setMode(mode, snap = false) {
    if (mode === this.mode) {
      if (!snap) return;
      this.transition = 0;
    } else {
      this._fromPos.copy(this.camera.position);
      this._fromQuat.copy(this.camera.quaternion);
      this.mode = mode;
      this.transition = snap ? 0 : 1;
    }
    this.camInit = false;
    this.boom = 1;
    this._snapHeading = true;
    if (snap) this._snapFov = true;
  }

  /** Hard-reset the view behind the car (respawn, teleport) with no swing-around. */
  snap() {
    this.transition = 0;
    this.camInit = false;
    this.boom = 1;
    this._snapHeading = true;
  }

  update(dt, car) {
    const speedRatio = clamp(car.speed / 34, 0, 1);
    let targetFov = 62;

    if (this._snapHeading) {
      this.camHeading = car.heading;
      this.camInit = false;
      this._snapHeading = false;
    }

    if (this.mode === 'first') {
      this.carModel.root.updateMatrixWorld(true);
      this.carModel.eye.getWorldPosition(this._eye);
      this.carModel.eye.getWorldQuaternion(this._eyeQ);
      this._pos.copy(this._eye);
      this._quat.copy(this._eyeQ);
      targetFov = 72 + speedRatio * 8;
    } else if (this.mode === 'third') {
      // follow the direction of travel a little so drifts look good
      let desired = car.heading;
      if (car.speed > 6 && car.forwardSpeed > 0) {
        const travel = Math.atan2(-car.vx, -car.vz);
        desired = lerpAngle(car.heading, travel, 0.35);
      }
      const dist = 5.85 + speedRatio * 1.15;
      const height = 2.28 + speedRatio * 0.35;
      // First update after a switch / respawn: start aligned behind the car, with
      // no stale height or boom from wherever the camera used to be.
      if (!this.camInit) {
        this.camHeading = desired;
        this.camY = car.y + height;
        this.boom = 1;
        this.camInit = true;
      }
      this.camHeading = lerpAngle(this.camHeading, desired, 1 - Math.exp(-dt * 3.6));
      const fx = -Math.sin(this.camHeading);
      const fz = -Math.cos(this.camHeading);
      // height is low-pass filtered so hills and bumps never shake the picture
      const wantY = car.y + height;
      this.camY += (wantY - this.camY) * (1 - Math.exp(-dt * 4.8));

      const bx = -fx * dist, bz = -fz * dist; // horizontal boom, car -> camera
      const focusY = car.y + 1.02;

      // Pull the camera in when a slope, rock face or hairpin bank rises behind the
      // car: march outward from the car and stop at the first blocked sample.
      let allowed = 1;
      for (let k = 1; k <= BOOM_STEPS; k++) {
        const t = MIN_BOOM + (1 - MIN_BOOM) * (k / BOOM_STEPS);
        const ground = groundHeight(car.x + bx * t, car.z + bz * t) + BOOM_CLEARANCE;
        const lineY = focusY + (this.camY - focusY) * t;
        if (lineY < ground) {
          allowed = MIN_BOOM + (1 - MIN_BOOM) * ((k - 1) / BOOM_STEPS);
          break;
        }
      }
      // snap inward immediately (never be inside terrain), ease back out gently
      if (allowed < this.boom) this.boom = allowed;
      else this.boom += (allowed - this.boom) * (1 - Math.exp(-dt * 2.5));

      const px = car.x + bx * this.boom;
      const pz = car.z + bz * this.boom;
      // keep some height while the boom is shortened so the car stays in view
      let py = focusY + (this.camY - focusY) * (0.55 + 0.45 * this.boom);

      // Safety pass: make sure the actual sightline (car focus -> camera) clears the
      // ground even after the low-pass height filter or a shortened boom.
      let lift = py;
      for (let k = 1; k <= BOOM_STEPS; k++) {
        const r = k / BOOM_STEPS;
        const t = this.boom * r;
        const ground = groundHeight(car.x + bx * t, car.z + bz * t) + BOOM_CLEARANCE;
        const need = focusY + (ground - focusY) / r;
        if (need > lift) lift = need;
      }
      if (lift > py) py = lift;
      const floor = groundHeight(px, pz) + 1.05;
      if (py < floor) py = floor;
      if (py > this.camY) this.camY = py; // remember the lift so it eases back down
      this._pos.set(px, py, pz);
      this._look.set(car.x + fx * 6.2, car.y + 1.02, car.z + fz * 6.2);
      this._m.lookAt(this._pos, this._look, this._up);
      this._quat.setFromRotationMatrix(this._m);
      targetFov = 58 + speedRatio * 10;
    } else {
      // orbit
      this.orbitAngle += dt * 0.14;
      const r = 6.8;
      const ox = car.x + Math.sin(this.orbitAngle) * r;
      const oz = car.z + Math.cos(this.orbitAngle) * r;
      let oy = car.y + 2.0;
      const floor = groundHeight(ox, oz) + 0.7;
      if (oy < floor) oy = floor;
      this._pos.set(ox, oy, oz);
      this._look.set(car.x, car.y + 0.78, car.z);
      this._m.lookAt(this._pos, this._look, this._up);
      this._quat.setFromRotationMatrix(this._m);
      this.camHeading = car.heading;
      targetFov = 48;
    }

    if (this._snapFov) {
      // a hard cut should cut the field of view too, not zoom into place
      this.fov = targetFov;
      this._snapFov = false;
    } else {
      this.fov = lerp(this.fov, targetFov, 1 - Math.exp(-dt * 4));
    }
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }

    if (this.transition > 0.001) {
      this.transition = Math.max(0, this.transition - dt / 0.55);
      const k = this.transition * this.transition * (3 - 2 * this.transition); // eased
      this.camera.position.lerpVectors(this._pos, this._fromPos, k);
      this.camera.quaternion.slerpQuaternions(this._quat, this._fromQuat, k);
    } else {
      this.camera.position.copy(this._pos);
      this.camera.quaternion.copy(this._quat);
    }
  }
}
