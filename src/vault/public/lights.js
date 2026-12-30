// The results drawn as lights: each recorded try flies at the vault on both sides. The ones that got in go through the
// door, and the ones that didn't stay outside.
import { calm, isPhone } from './dom.js';
import { KNOWN_TRIES } from './attack-results.js';
import { PLACES } from './scene/scene.js';

const FLIGHT_MS = 1500;
const FIRST_AT_MS = 500;
const GAP_MS = 44;
const TAIL = 7;
const MAX_PIXEL_RATIO = 2;

/** The same scatter every time. */
const scatter = (seed) => {
  const x = Math.sin(seed * 91.7) * 43758.5;
  return x - Math.floor(x);
};
const alongCurve = (from, bend, to, t) => (1 - t) ** 2 * from + 2 * t * (1 - t) * bend + t * t * to;
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2);

export function createLights({ canvas, scene }) {
  const pen = canvas.getContext('2d');
  let flight = 0;

  /** The path of one try on one side. */
  function pathOf(attempt, i, guarded) {
    const phone = isPhone();
    const [moonX, moonY] = scene.aim(PLACES.moon);
    const radius = Math.abs(scene.aim(PLACES.moonEdge)[0] - moonX) * 1.03;
    const [doorX] = scene.aim(PLACES.openDoor);
    const gotIn = guarded ? attempt.guarded : attempt.open;
    const spread = scatter(i + (guarded ? 0 : 9));
    const from = {
      x: scene.size.width * (phone ? spread : 0.46 * spread + (guarded ? 0.54 : 0)),
      y: phone && !guarded ? 40 : scene.size.height + 10,
    };
    let to;
    if (gotIn) to = { x: guarded ? moonX + 6 : doorX, y: moonY - 6 };
    else if (guarded) {
      const angle = phone ? 0.15 + scatter(i + 3) * 2.8 : scatter(i + 3) * 1.95 - 0.62;
      to = { x: moonX + Math.cos(angle) * radius, y: moonY + (phone ? 1 : -1) * Math.sin(angle) * radius };
    } else {
      to = {
        x: moonX - radius * (0.25 + 0.72 * scatter(i + 5)), y: moonY + (scatter(i + 7) - 0.62) * radius * 1.1,
      };
    }
    const bend = {
      x: (from.x + to.x) / 2 + (scatter(i + 2) - 0.5) * scene.size.width * 0.16,
      y: phone ? (from.y + to.y) / 2 : Math.min(from.y, to.y) + scene.size.height * 0.10 * scatter(i + 4),
    };
    return {
      name: attempt.name, guarded, gotIn, from, bend, to, landed: false,
      startsAt: FIRST_AT_MS + i * GAP_MS + scatter(i) * 90,
    };
  }

  function dot(x, y, radius, colour) {
    pen.fillStyle = colour;
    pen.beginPath();
    pen.arc(x, y, radius, 0, Math.PI * 2);
    pen.fill();
  }

  function drawFlying({ from, bend, to, gotIn }, t) {
    const lead = easeInOut(t);
    for (let i = 0; i < TAIL; i++) {
      const at = Math.max(0, lead - i * 0.018);
      const size = (3 - i * 0.3) * (gotIn ? 1 - 0.5 * lead : 1);
      const colour = `rgba(255, ${214 - i * 12}, ${168 - i * 16}, ${0.85 * (1 - i / TAIL)})`;
      dot(alongCurve(from.x, bend.x, to.x, at), alongCurve(from.y, bend.y, to.y, at), size, colour);
    }
  }

  function drawLanded({ to, gotIn, guarded }, t) {
    const fade = Math.min(1, t * 2.2);
    if (gotIn && fade < 1) {
      pen.strokeStyle = `rgba(255, 226, 180, ${0.9 * (1 - fade)})`;
      pen.lineWidth = 2;
      pen.beginPath();
      pen.arc(to.x, to.y, 6 + fade * 46, 0, Math.PI * 2);
      pen.stroke();
    } else if (!gotIn && guarded) {
      dot(to.x, to.y, 3.6 - fade * 1.2, `rgba(255, ${150 - 60 * fade}, ${110 - 50 * fade}, ${1 - 0.45 * fade})`);
    } else if (!gotIn && fade < 1) {
      dot(to.x, to.y, 3 + 5 * fade, `rgba(255, 220, 190, ${0.8 * (1 - fade)})`);
    }
  }

  return {
    stop() {
      flight += 1;
      pen.clearRect(0, 0, canvas.width, canvas.height);
    },
    /** `onLand({ name, guarded, gotIn })` runs as each try ends. */
    fly(onLand) {
      this.stop();
      const mine = flight;
      const ratio = Math.min(devicePixelRatio, MAX_PIXEL_RATIO);
      canvas.width = scene.size.width * ratio;
      canvas.height = scene.size.height * ratio;
      const paths = KNOWN_TRIES.flatMap((attempt, i) => [pathOf(attempt, i, false), pathOf(attempt, i, true)]);
      const flightMs = calm ? 1 : FLIGHT_MS;
      let started = null;
      const frame = (now) => {
        if (mine !== flight) return;
        started ??= now;
        pen.setTransform(ratio, 0, 0, ratio, 0, 0);
        pen.clearRect(0, 0, scene.size.width, scene.size.height);
        pen.globalCompositeOperation = 'lighter';
        let stillMoving = false;
        for (const path of paths) {
          const t = (now - started - path.startsAt) / flightMs;
          stillMoving ||= t < 2;
          if (t < 0) continue;
          if (t < 1) {
            drawFlying(path, t);
            continue;
          }
          if (!path.landed) {
            path.landed = true;
            onLand(path);
          }
          drawLanded(path, t - 1);
        }
        if (stillMoving) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    },
  };
}
