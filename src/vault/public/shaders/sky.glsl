// Dusk, clouds, the sea, and the eclipse that comes when a guard is on.

vec3 skyColour(vec2 look) {
  float height = look.y + HORIZON;
  vec3 c = mix(vec3(0.92, 0.33, 0.17), vec3(0.50, 0.145, 0.25), smoothstep(-0.01, 0.16, height));
  c = mix(c, vec3(0.120, 0.085, 0.33), smoothstep(0.08, 0.36, height));
  c = mix(c, vec3(0.018, 0.040, 0.150), smoothstep(0.26, 0.62, height));
  vec3 dark = mix(vec3(0.060, 0.010, 0.018), vec3(0.003, 0.002, 0.010), smoothstep(-0.02, 0.4, height));
  c = mix(c, dark, eclipse * (0.55 + 0.45 * totality));
  c *= mix(1.0, 0.34, night * (1.0 - eclipse));

  vec2 grid = look * 46.0;
  vec2 cell = floor(grid);
  float star = hash(cell);
  vec2 place = 0.5 + 0.3 * (vec2(star, hash(cell + 3.0)) - 0.5);
  float twinkle = 0.7 + 0.3 * sin(time * 1.7 + star * 80.0);
  c += vec3(0.9, 0.92, 1.0) * smoothstep(0.09, 0.0, length(fract(grid) - place)) * step(0.90, star)
    * smoothstep(0.22, 0.55, height) * (0.30 + 0.6 * max(eclipse, night)) * twinkle;
  return c + vec3(1.4, 0.70, 0.36) * (ajar * 0.05 + doorOpen * 0.25) * exp(-length(look - KEYHOLE_CENTRE) * 3.2);
}

float cloudDensity(vec2 p, vec2 broadShift, vec2 fineShift) {
  vec2 broadAt = p * vec2(0.052, 0.19) + broadShift + vec2(time * 0.0022, 0.0);
  float broad = noiseAt(vec3(broadAt, 0.21)).r;
  float fine = noiseAt(vec3(p.x * 0.17 + time * 0.004 + fineShift.x, p.y * 0.55 + fineShift.y, 0.6)).r;
  return broad * 0.62 + fine * 0.38;
}

/** Cloud colour, and how much of the sky it covers. */
vec4 clouds(vec2 look) {
  float height = look.y + HORIZON;
  vec2 p = look * 8.0;
  float density = cloudDensity(p, vec2(0.0), vec2(0.0));
  float towardsSun = (density - cloudDensity(p, vec2(0.012, 0.05), vec2(0.02, 0.08))) * 7.0;
  float edges = smoothstep(0.25, 0.95, abs(look.x));
  float low = smoothstep(0.30, 0.02, height);
  float high = smoothstep(0.50, 0.36, height) * 0.55 * edges + 0.20 * smoothstep(0.62, 0.44, height);
  float cover = smoothstep(0.56 - 0.13 * low - 0.05 * edges, 0.80 - 0.10 * low, density)
    * max(low, high) * smoothstep(-0.004, 0.03, height);

  vec3 c = mix(vec3(0.30, 0.13, 0.30), vec3(1.35, 0.58, 0.36), clamp(0.45 + towardsSun + 0.25 * low, 0.0, 1.0));
  vec3 red = mix(vec3(0.030, 0.008, 0.016), vec3(0.42, 0.05, 0.05), clamp(0.3 + towardsSun, 0.0, 1.0));
  c = mix(c, red, eclipse * (0.4 + 0.6 * totality));
  c *= mix(1.0, 0.34, night * (1.0 - eclipse));
  vec2 toMessage = look / lens - onScreen(lights[0].xyz);
  c += lightColours[0] * lights[0].w * 0.16 * exp(-dot(toMessage, toMessage) * 7.0);
  c += vec3(1.5, 0.75, 0.35) * (ajar * 0.5 + doorOpen) * exp(-length(look - KEYHOLE_CENTRE) * 3.5);
  return vec4(c, cover * 0.94);
}

struct Water {
  bool hit;
  vec3 place;
  vec2 look;       // where the reflection looks
  float mirror;    // how much it reflects
};

Water seaSurface(vec2 look) {
  float height = look.y + HORIZON;
  if (height >= 0.0) return Water(false, vec3(0.0), look, 1.0);
  float t = min(-WATER / max(-height, 0.004), 70.0);
  vec3 place = vec3(camera.x + look.x * t, WATER, camera.z + t);
  vec2 p = place.xz;
  float roughness = 0.052 * smoothstep(60.0, 4.0, t) * smoothstep(-2.0, 9.0, t) + 0.004;
  vec3 swell = noiseAt(vec3(p.x * 0.21, p.y * 0.10, time * 0.030)).rgb - 0.5;
  vec3 chop = noiseAt(vec3(p.x * 0.95 + 3.0, p.y * 0.46, time * 0.065)).rgb - 0.5;
  vec2 tilt = vec2(swell.x + chop.x * 0.7, (swell.y + chop.y * 0.7) * 1.7) * roughness * 2.0;

  vec2 fromTouch = (p - vec2(0.0, 4.2)) * vec2(1.0, 0.8);
  float r = length(fromTouch);
  float ring = cos(r * 7.0 - ripple.x * 9.0) * exp(-pow(r - ripple.x * 1.5, 2.0) * 1.6);
  tilt += fromTouch / (r + 0.2) * ring * ripple.y * 0.055 / (1.0 + r * 0.35);

  vec2 mirrored = vec2(look.x + tilt.x * 1.1, -height - HORIZON + 0.004 + abs(tilt.y) * 1.25);
  mirrored.y = max(mirrored.y, 0.002 - HORIZON);
  float mirror = 0.10 + 0.86 * pow(1.0 - clamp(-height * 1.2, 0.0, 1.0), 4.2);
  return Water(true, place, mirrored, mirror);
}

/** The sea's own colour over its reflection, with the light from the keyhole and from the message lying on it. */
vec3 seaColour(vec3 reflected, Water water, float height, float shut) {
  vec3 deep = mix(vec3(0.010, 0.022, 0.070), vec3(0.010, 0.001, 0.004), eclipse);
  vec3 c = reflected * water.mirror * vec3(0.88, 0.92, 1.0) + deep * mix(1.0, 0.5, night);
  vec3 mist = mix(vec3(0.20, 0.09, 0.09), vec3(0.02, 0.004, 0.006), eclipse) * mix(1.0, 0.35, night * (1.0 - eclipse));
  c = mix(c, c * 0.7 + mist, exp(height * 44.0));

  float distance = MOON.z - water.place.z;
  float width = doorMoved() ? mix(0.6, 2.1, min(ajar + doorOpen, 1.0)) + 0.16 * distance : 0.20 + 0.055 * distance;
  float x = water.place.x + ajar * (1.0 - doorOpen) * (0.5 + 0.16 * distance);
  float glitter = noiseAt(vec3(water.place.x * 0.8, water.place.z * 0.35, time * 0.05)).g * 0.5
    + noiseAt(vec3(water.place.x * 2.3, water.place.z * 0.7, time * 0.09)).g * 0.5;
  c += GLOW * exp(-pow(x / width, 2.0)) * (0.25 + 0.75 * smoothstep(0.25, 0.85, glitter + 0.10))
    * (0.10 + 0.16 * keyholeGlow + ajar * 0.20 + doorOpen * 0.30) * shut
    * exp(-max(distance - 2.0, 0.0) * 0.12) * (0.35 + water.mirror);

  vec2 fromMessage = uv - onScreen(vec3(lights[0].x, -1.9 - lights[0].y * 0.8, lights[0].z));
  return c + lightColours[0] * lights[0].w * 0.15 * exp(-abs(fromMessage.x) * 7.0) * exp(-abs(fromMessage.y) * 2.0)
    * (1.0 - 0.7 * totality);
}

/** The guard's shadow slides over the moon and leaves a ring of light. `p` is measured on the moon's disc. */
vec3 eclipseOver(vec3 c, vec2 p) {
  if (eclipse <= 0.001) return c;
  float rim = RADIUS * 1.075 * 1.035;
  float fromShadow = length(p - mix(vec2(9.4, 1.5), vec2(0.0), eclipse));
  float angle = atan(p.y, p.x);
  float flare = noiseAt(vec3(cos(angle) * 0.55, sin(angle) * 0.55, time * 0.01)).r * 0.6
    + noiseAt(vec3(cos(angle) * 1.7, sin(angle) * 1.7, time * 0.013)).g * 0.6;
  float shown = smoothstep(0.72, 1.0, eclipse);
  float outside = max(fromShadow - rim, 0.0);
  c += shown * smoothstep(rim - 0.03, rim, fromShadow) * (vec3(2.3, 0.55, 0.30) * exp(-outside * 6.5)
    + vec3(1.0, 0.13, 0.11) * exp(-outside * (1.0 + 1.7 * flare)) * (0.25 + 0.9 * flare));
  vec3 shadow = vec3(0.006, 0.004, 0.010) + vec3(0.024, 0.012, 0.020) * max(0.0, 1.0 - fromShadow / rim);
  c = mix(c, shadow, smoothstep(rim + 0.02, rim - 0.02, fromShadow));

  vec2 bead = p - normalize(vec2(1.0, 0.42)) * rim;
  float d = length(bead);
  float streak = 0.35 * exp(-abs(bead.y - bead.x * 0.42) * 14.0) * exp(-d * 0.9);
  return c + lightColours[0] * lights[0].w * shown * (0.10 / (d * d * 5.0 + 0.05) + 0.12 * exp(-d * 1.8) + streak);
}
