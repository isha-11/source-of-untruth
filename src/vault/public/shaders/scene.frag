// One picture of the vault. common.glsl, moon.glsl, sky.glsl and glow.glsl come before this file.
layout(location = 0) out vec4 colour;
layout(location = 1) out vec4 front;   // what lies in front of the title

const int MOON_STEPS = 76, HAZE_STEPS = 14;
const float TAKEN_APART = 0.02;

/** The moon as this ray meets it, over `c`. Reflections and the opened lock use a flat disc, which costs far less. */
vec3 moonOver(vec3 c, vec3 look, vec2 lookAt, vec2 disc, float shut, bool reflected) {
  vec3 from = camera - MOON;
  float d = length(disc);
  if (!reflected && apart < TAKEN_APART) {
    float along = dot(from, look);
    float reach = RADIUS + (doorMoved() ? 2.6 : 0.06);
    float h = along * along - dot(from, from) + reach * reach;
    if (h <= 0.0) return c;
    float t = max(-along - sqrt(h), 0.02);
    float leave = -along + sqrt(h);
    for (int i = ZERO; i < MOON_STEPS; i++) {
      vec3 p = from + look * t;
      vec2 found = vaultSurface(p);
      if (found.x < 0.0014 * t) return shadeVault(p, found.y, 0.0016 * t + 0.002, look, lookAt, shut);
      t += found.x * (doorMoved() ? 0.82 : 0.9);
      if (t > leave) break;
    }
    if (d >= RADIUS * 1.08) return c;
    // The ray went through the opening, so it sees the light inside.
    float r = length((from + look * ((MOON.z - DOOR_DEPTH - camera.z) / look.z)).xy);
    if (r >= DOOR + 0.1 && camera.z <= 5.0) return c;
    vec3 tint = mix(vec3(1.0), vec3(1.05, 1.25, 1.60), exp(-length(lookAt - KEYHOLE_CENTRE) * mix(3.2, 2.0, doorOpen)));
    return GLOW * tint * (0.62 + 0.38 * (noiseAt(vec3(disc * 0.17, time * 0.008)).r - 0.5)) * (1.0 + 0.25 * keyholeGlow)
      * mix(shut, 1.0, doorOpen);
  }
  if (d >= RADIUS) return c;
  vec3 p = vec3(disc, -sqrt(max(RADIUS * RADIUS - d * d, 0.0)));
  c = rock(p, p / RADIUS, false, look);
  if (!reflected) {
    vec3 hollow = vec3(0.10, 0.035, 0.06) + GLOW * 0.42 * exp(-d * d * 0.9) * (0.25 + keyholeGlow);
    c = mix(c, hollow, smoothstep(DOOR + 0.05, DOOR - 0.05, d)) * mix(1.0, 0.62, apart);
  }
  vec2 onDoor = disc * 0.66;
  float locked = 1.0 - apart;
  c = mix(c, GLOW * 1.25, opening(onDoor) * locked * shut);
  float toLight = max(doorMoved() ? d - DOOR : keyhole(onDoor), 0.0);
  return c + locked * GLOW * 0.25 * exp(-toLight * 2.0) * shut * (0.5 + keyholeGlow + ajar + doorOpen);
}

/** Each frame looks a little to the side, so that the blend pass smooths the edges. */
vec3 pixelRay() {
  vec2 nudge = (fract(vec2(0.7548777, 0.5698403) * mod(frameIndex, 64.0)) - 0.5) * 0.9 / resolution;
  return rayThrough(v + nudge);
}

/** A different value for each pixel and frame, to hide the haze's few steps. */
float jitter() {
  vec2 dither = gl_FragCoord.xy + 5.588238 * mod(frameIndex, 32.0);
  return fract(52.9829189 * fract(dot(dither, vec2(0.06711056, 0.00583715))));
}

/** Haze lit by the shaft from the keyhole or the open door, and by the message. */
vec3 hazeLight(vec3 look, vec2 lookAt, float height, float shut) {
  float reach = (MOON.z - DOOR_DEPTH - 0.5 - camera.z) / look.z;
  if (height < 0.0) reach = min(reach, -WATER / max(-height, 0.004) * length(vec3(lookAt, 1.0)));
  float stride = max(reach, 0.1) / float(HAZE_STEPS);
  float offset = jitter();
  vec3 sum = vec3(0.0);
  for (int i = ZERO; i < HAZE_STEPS; i++) {
    vec3 p = camera + look * (float(i) + offset) * stride;
    vec3 fromLamp = p - (MOON + vec3(0.0, 0.0, 1.2));
    float shaft = opening(fromLamp.xy * ((-DOOR_DEPTH - 1.2) / fromLamp.z));
    float thickness = noiseAt(p * 0.16 + vec3(time * 0.012, 0.0, 0.0)).r;
    sum += GLOW * shaft * (0.35 + 1.1 * thickness) / (1.0 + dot(fromLamp, fromLamp) * 0.05);
    float r = length(lights[0].xyz - p);
    sum += lightColours[0] * lights[0].w * exp(-r) / (r * r + 0.12) * 0.12;
  }
  float strength = doorMoved() ? 0.020 : 0.020 + 0.030 * keyholeGlow;
  return sum * stride * strength * shut * mix(1.0, 0.5, doorOpen);
}

void main() {
  vec3 look = pixelRay();
  setDoor();
  vec2 lookAt = look.xy / look.z;
  float height = lookAt.y + HORIZON;
  float shut = 1.0 - smoothstep(0.55, 1.0, eclipse);

  Water water = seaSurface(lookAt);
  vec3 seen = water.hit ? normalize(vec3(water.look, 1.0)) : look;
  vec2 disc = water.look * (MOON.z - camera.z) + camera.xy - MOON.xy;
  float d = length(disc);

  vec3 c = skyColour(water.look);
  c += mix(vec3(1.05, 0.42, 0.26) * (0.20 + keyholeGlow * 0.14), vec3(0.0), eclipse)
    * exp(-max(d - RADIUS, 0.0) * 0.75) * (1.0 - 0.5 * night) * (1.0 - doorOpen);
  c = eclipseOver(moonOver(c, seen, water.look, disc, shut, water.hit), disc);

  vec4 cloud = clouds(water.look);
  if (d < RADIUS + 0.3) cloud.a *= 1.0 - doorOpen;
  c = mix(c, cloud.rgb, cloud.a);

  vec4 ahead = vec4(cloud.rgb * cloud.a, 1.0 - cloud.a);
  if (water.hit) {
    c = seaColour(c, water, height, shut);
    ahead = vec4(c, 0.0);
  }

  vec3 haze = hazeLight(look, lookAt, height, shut);
  vec2 toMessage = uv - onScreen(lights[0].xyz);
  float messageDistance = dot(toMessage, toMessage);
  vec3 message = lightColours[0] * lights[0].w;
  haze += message * (1.0 - 0.75 * smoothstep(0.7, 1.0, eclipse))
    * (0.0055 / (messageDistance + 0.0026) + 0.06 * exp(-messageDistance * 10.0));
  c += haze;
  ahead.rgb += haze;

  if (apart > TAKEN_APART) {
    vec3 line = beamLight();
    c += ringHalos() + line + messageGlow();
    ahead.rgb += line;
  }
  c += flash * mix(vec3(1.0, 0.8, 0.6), vec3(1.0, 0.4, 0.3), eclipse) * 0.16;
  colour = vec4(c, 0.0);
  front = ahead;
}
