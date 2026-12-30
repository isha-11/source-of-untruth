// The lock taken apart. Five rings stand for five pipeline steps; stages.js says which ring is which.
uniform float ringYaw[5];

const int RING_STEPS = 64;
const int SEARCH = 0, MODEL = 1, POLICY = 2, TOOL = 3, GUARD = 4;
const float RIM = 1.0, BRASS = 2.0, CORE = 3.0, BLADES = 4.0, GAP = 9.0;
const float INNER = 0.72;          // where the hole in every rim starts
const float BLADE_COUNT = 8.0;
const vec3 RING_GLOW = vec3(1.9, 0.84, 0.30);
const vec3 RING_SUN = normalize(vec3(-0.6, 0.65, -0.45));

float pixel;                       // the size of one pixel on the ring at hand, whose own size is 1

float roundedBox(vec2 p, vec2 half_, float corner) {
  vec2 q = abs(p) - half_ + corner;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - corner;
}

float roundedBox(vec3 p, vec3 half_, float corner) {
  vec3 q = abs(p) - half_ + corner;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - corner;
}

/** Turns `count` copies around the middle into one, lying along x. */
vec2 oneOf(float count, vec2 p, float turned) {
  float gap = TAU / count;
  float around = mod(atan(p.y, p.x) + turned + gap * 0.5, gap) - gap * 0.5;
  return length(p) * vec2(cos(around), sin(around));
}

void nearer(inout vec2 found, float d, float material) {
  if (d < found.x) found = vec2(d, material);
}

/** How wide the guard's blades leave the middle open. */
float bladeHole(float shut) { return mix(0.60, -0.02, shut); }

/** A ring of size 1 at the origin, facing -z: distance and material. */
vec2 ringSurface(vec3 p, int id, vec4 state) {
  float r = length(p.xy);
  float turned = state.w;
  if (state.y < 0.5) {
    float dash = abs(mod(atan(p.y, p.x) * 20.0 / TAU + turned * 1.2, 1.0) - 0.5) - 0.27;
    return vec2(max(length(vec2(r - 0.90, p.z)) - 0.017, dash * 0.30 * r) * 0.9, GAP);
  }
  float rim = roundedBox(vec2(r - (INNER + 1.0) * 0.5, p.z), vec2((1.0 - INNER) * 0.5, 0.10), 0.022);
  float groove = abs(r - 0.805) - 0.010;
  if (p.z < 0.0) rim = max(rim, -max(groove, abs(p.z + 0.10) - 0.018));
  if (id == SEARCH) {
    vec2 tooth = oneOf(40.0, p.xy, turned);
    rim = min(rim, roundedBox(vec3(tooth.x - 1.0, tooth.y, p.z), vec3(0.045, 0.042, 0.085), 0.012));
  } else if (id == TOOL) {
    vec2 tooth = oneOf(9.0, p.xy, turned);
    rim = min(rim, roundedBox(vec3(tooth.x - 1.03, tooth.y, p.z), vec3(0.11, 0.155, 0.075), 0.02));
  }
  vec2 found = vec2(rim, RIM);

  if (id == SEARCH) {
    for (int i = 0; i < 3; i++) {
      vec2 lens_ = vec2(r - 0.60 + float(i) * 0.13, p.z - 0.05 * float(i));
      nearer(found, roundedBox(lens_, vec2(0.020, 0.028), 0.006), BRASS);
    }
  } else if (id == MODEL) {
    vec2 spoke = oneOf(7.0, p.xy, turned);
    nearer(found, roundedBox(vec3(spoke.x - 0.47, spoke.y, p.z), vec3(0.26, 0.030, 0.040), 0.010), BRASS);
    nearer(found, roundedBox(vec2(r - 0.46, p.z), vec2(0.026, 0.055), 0.010), BRASS);
    nearer(found, roundedBox(vec2(r, p.z), vec2(0.225, 0.085), 0.020), BRASS);
    nearer(found, length(p + vec3(0.0, 0.0, 0.035)) - 0.155, CORE);
  } else if (id == POLICY) {
    if (state.z > 0.02) {
      for (int i = -1; i < 2; i++) {
        float slide = mix(-1.9, 0.0, state.z) * (i == 0 ? -1.0 : 1.0);
        nearer(found, roundedBox(p - vec3(slide, float(i) * 0.30, 0.0), vec3(0.78, 0.062, 0.05), 0.014), BRASS);
      }
    }
    nearer(found, roundedBox(vec3(abs(p.x) - 0.86, p.y, p.z + 0.09), vec3(0.075, 0.15, 0.045), 0.014), BRASS);
  } else if (id == TOOL) {
    vec2 w = rotate(p.xy, -turned);
    float square = (abs(w.x) + abs(w.y)) * 0.7071 - 0.255;
    nearer(found, roundedBox(vec2(square, p.z), vec2(0.078, 0.06), 0.012), BRASS);
  } else {
    float edge = bladeHole(state.z) - oneOf(BLADE_COUNT, p.xy, state.z * 1.2).x;
    nearer(found, max(max(r - 0.73, edge), abs(p.z - 0.01) - 0.02), BLADES);
  }
  return found;
}

vec3 ringNormal(vec3 p, int id, vec4 state) {
  vec3 n = vec3(0.0);
  float reach = max(0.0015, pixel * 0.5);
  for (int i = ZERO; i < 4; i++) n += CORNERS[i] * ringSurface(p + CORNERS[i] * reach, id, state).x;
  return normalize(n);
}

/** What the metal reflects: the dusk, a sharp line where the sea begins, the sun, and a bright band of cloud. */
vec3 dusk(vec3 look) {
  vec3 c = mix(vec3(1.35, 0.56, 0.32), vec3(0.09, 0.08, 0.36), smoothstep(-0.02, 0.62, look.y));
  c = mix(vec3(0.15, 0.045, 0.13), c, smoothstep(-0.10, -0.06, look.y));
  c += vec3(1.5, 1.05, 0.80) * smoothstep(0.02, 0.0, abs(look.y - 0.30 - look.x * 0.12) - 0.06) * 0.5;
  float sun = max(dot(look, RING_SUN), 0.0);
  c += vec3(1.7, 1.2, 0.9) * (pow(sun, 10.0) * 0.7 + smoothstep(0.955, 0.975, sun) * 1.6);
  return mix(c, c * vec3(0.55, 0.10, 0.12), totality);
}

/** Turns a ring towards or away from the camera: sideways on a wide screen, up and down on a phone. */
vec3 yawed(vec3 p, float angle) {
  if (portrait > 0.5) p.yz = rotate(p.yz, -angle);
  else p.xz = rotate(p.xz, angle);
  return p;
}

/** A line drawn on the metal. `d` is the distance to it, negative inside. */
float drawn(float d) { return smoothstep(pixel, -pixel, d); }

/** Fine circles left by the lathe. They fade out before they would be too small to see. */
vec3 brushed(vec3 normal, vec2 p) {
  const float LINES = 230.0;
  float seen = smoothstep(0.022, 0.009, pixel);
  float r = length(p);
  if (normal.z > -0.97 || r > 0.98 || seen == 0.0) return normal;
  return normalize(normal + vec3(p / max(r, 0.01), 0.0) * sin(r * LINES) * 0.035 * seen);
}

/** Each blade lies on the next one, so its edge is bright and throws a shadow. */
vec3 bladeColour(vec3 c, vec2 p, float shut) {
  float gap = TAU / BLADE_COUNT;
  float hole = bladeHole(shut);
  vec2 q = oneOf(BLADE_COUNT, p, shut * 1.2);
  float pastEdge = q.x - hole;
  for (int i = 1; i < 4; i++) {
    vec2 other = rotate(q, float(i) * gap);
    if (other.y > 0.0 && other.x > hole) pastEdge = min(pastEdge, other.x - hole);
  }
  c *= 0.40 + 0.55 * smoothstep(0.0, 0.30, pastEdge);
  c = mix(c, vec3(0.020, 0.008, 0.016), shut * 0.80);
  vec3 lit = mix(vec3(1.5, 0.95, 0.65), vec3(1.9, 0.42, 0.26), shut);
  return c + lit * drawn(abs(pastEdge - 0.008) - 0.004) * 0.8;
}

vec3 shadeRing(vec3 p, float material, int id, vec4 state, vec3 normal, vec3 worldNormal, vec3 place, vec3 look) {
  float r = length(p.xy);
  float glow = state.x;
  float shut = state.z;
  if (material == GAP) {
    float shimmer = pow(0.5 + 0.5 * cos(atan(p.y, p.x) * 2.0 - time * 1.7), 10.0);
    return vec3(1.25, 1.1, 1.05) * (0.62 + 0.35 * glow) + vec3(2.2, 1.35, 0.75) * shimmer * (0.25 + glow);
  }
  vec3 albedo = material == RIM ? vec3(1.0, 0.53, 0.34) : vec3(1.0, 0.80, 0.62);
  float facing = max(dot(worldNormal, -look), 0.0);
  vec3 c = albedo * dusk(reflect(look, worldNormal)) * (0.72 + 0.9 * pow(1.0 - facing, 4.0));
  c += albedo * max(dot(worldNormal, RING_SUN), 0.0) * 0.30;

  if (material == RIM && normal.z < -0.6) {
    vec2 mark = oneOf(60.0, p.xy, state.w * 0.6);
    float isLong = step(mod(floor((atan(p.y, p.x) + state.w * 0.6) * 60.0 / TAU + 0.5), 5.0), 0.5);
    float line = drawn(max(abs(mark.y) - mix(0.005, 0.009, isLong), abs(mark.x - 0.905) - mix(0.034, 0.050, isLong)));
    c = mix(c, vec3(1.45, 1.05, 0.80) + RING_GLOW * glow * 1.2, line);
  }
  if (material == RIM) {
    float inGroove = smoothstep(0.018, 0.004, abs(r - 0.805)) * step(p.z, -0.05);
    c = mix(c, c * 0.25 + RING_GLOW * glow * 1.5, inGroove);
  }
  if (material <= BRASS) c += RING_GLOW * glow * smoothstep(0.80, 0.70, r) * 0.30;
  if (material == CORE) {
    vec3 inside = mix(vec3(0.60, 0.26, 0.14), RING_GLOW * 1.35, 0.25 + 0.75 * glow);
    c = c * 0.25 + inside * (0.45 + 0.65 * facing);
  }
  if (material == BLADES) c = bladeColour(c, p.xy, shut);
  if (id == POLICY && material == BRASS) c += vec3(1.4, 0.75, 0.30) * shut * 0.35;

  vec3 toMessage = lights[0].xyz - place;
  float d = length(toMessage);
  c += albedo * lightColours[0] * lights[0].w * (max(dot(worldNormal, toMessage / d), 0.0) * 0.6 + 0.25)
    / (d * d * 0.9 + 0.25);
  return c * mix(0.70, 1.0, clamp(glow * 1.4 + 0.35, 0.0, 1.0));
}

/** Draws the nearest ring this ray meets over `c`. Returns true if it met one. */
bool drawRings(vec3 look, inout vec3 c) {
  float nearest = 1e3;
  bool any = false;
  for (int id = ZERO; id < 5; id++) {
    float size = ringPlace[id].w;
    if (size < 0.02) continue;
    vec3 from = camera - ringPlace[id].xyz;
    float along = dot(from, look);
    float reach = 1.2 * size;
    float h = along * along - dot(from, from) + reach * reach;
    if (h < 0.0) continue;
    float t = max(-along - sqrt(h), 0.01);
    float leave = -along + sqrt(h);
    if (t > nearest) continue;

    vec4 state = ringState[id];
    vec3 localFrom = yawed(from / size, ringYaw[id]);
    vec3 localLook = yawed(look, ringYaw[id]);
    pixel = 2.0 * lens * zoom * t / (resolution.y * size);
    vec3 p;
    float material = 0.0;
    t /= size;
    for (int i = ZERO; i < RING_STEPS; i++) {
      p = localFrom + localLook * t;
      vec2 found = ringSurface(p, id, state);
      if (found.x < pixel * 0.3) {
        material = found.y;
        break;
      }
      t += found.x * 0.95;
      if (t * size > leave) break;
    }
    if (material == 0.0 || t * size > nearest) continue;
    nearest = t * size;
    any = true;
    vec3 normal = ringNormal(p, id, state);
    if (material == RIM) normal = brushed(normal, p.xy);
    c = shadeRing(p, material, id, state, normal, yawed(normal, -ringYaw[id]), camera + look * nearest, look);
  }
  return any;
}
