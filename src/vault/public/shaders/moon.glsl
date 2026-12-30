// The moon is the vault: a hollow shell with a round door, a keyhole, a dial of sixty marks and four portholes.
// Distances are measured from the moon's centre. The door faces the camera, towards negative z.
const vec3 MOON = vec3(0.0, 0.46, 10.0);
const float RADIUS = 3.7;
const float SHELL = 0.62;
const float DOOR = 1.62;
const float DOOR_DEPTH = sqrt(RADIUS * RADIUS - DOOR * DOOR);
const float DIAL_MARKS = 60.0;
const vec2 KEYHOLE_CENTRE = vec2(0.0, 0.045);
const vec3 SUN = normalize(vec3(-0.62, 0.62, -0.52));
const vec3 FILL = normalize(vec3(0.75, -0.35, -0.45));

const float ROCK = 1.0, DOOR_ROCK = 2.0, PORTHOLE = 3.0, METAL = 4.0;

float doorAngle, doorCos, doorSin;

void setDoor() {
  doorAngle = ajar * 1.12 + doorOpen * 1.95;
  doorCos = cos(doorAngle);
  doorSin = sin(doorAngle);
}

bool doorMoved() { return doorAngle >= 0.02; }

/** Distance to the keyhole's outline: a round top on a skirt that widens. Negative inside. */
float keyhole(vec2 p) {
  p *= 1.12;
  p.y -= 0.30;
  vec2 q = vec2(abs(p.x), p.y);
  float skirt = 0.135 + 0.17 * smoothstep(-0.10, -1.08, q.y);
  return min(length(p) - 0.33, max(q.x - skirt, max(q.y, -1.04 - q.y)));
}

float smoothMax(float a, float b, float width) {
  float h = max(width - abs(a - b), 0.0) / width;
  return max(a, b) + h * h * width * 0.25;
}

/** The same point as the door sees it, undoing the swing on its right-hand hinge. */
vec3 toDoor(vec3 p) {
  vec3 hinge = vec3(DOOR + 0.06, 0.0, -DOOR_DEPTH);
  p -= hinge;
  p.xz = vec2(doorCos * p.x + doorSin * p.z, -doorSin * p.x + doorCos * p.z);
  return p + hinge;
}

/** Distance to the nearest dial mark. Every fifth mark is longer. */
float dialMark(float angle, float r, float thin, float thick) {
  float step60 = TAU / DIAL_MARKS;
  float turned = angle + dial;
  float across = mod(turned + step60 * 0.5, step60) - step60 * 0.5;
  float isLong = step(mod(floor((turned + step60 * 0.5) / step60), 5.0), 0.5);
  return max(abs(across * r) - mix(thin, thick, isLong),
    abs(r - DOOR - mix(0.30, 0.36, isLong)) - mix(0.10, 0.17, isLong));
}

/** The nearest surface: its distance and its material. */
vec2 vaultSurface(vec3 p) {
  float fromCentre = length(p);
  float r = length(p.xy);
  float facing = step(p.z, 0.0);

  float shell = smoothMax(fromCentre - RADIUS, (RADIUS - SHELL) - fromCentre, 0.05);
  float dialBand = smoothstep(0.0, 0.03, r - DOOR - 0.10) * smoothstep(0.0, 0.03, DOOR + 0.62 - r);
  shell += dialBand * 0.055 * facing;
  float mark = dialMark(atan(p.y, p.x), r, 0.012, 0.026);
  shell = mix(shell, shell - 0.045, smoothstep(0.014, 0.0, mark) * facing);
  shell = smoothMax(shell, p.z < 0.0 ? DOOR + 0.035 - r : -1.0, 0.05);
  vec2 nearest = vec2(shell, ROCK);

  vec3 d = toDoor(p);
  float depth = length(d);
  float dr = length(d.xy);
  float face = depth - RADIUS;
  face += 0.05 * smoothstep(0.035, 0.0, abs(dr - DOOR * 0.80) - 0.016);
  face += 0.035 * smoothstep(0.03, 0.0, abs(dr - DOOR * 0.55) - 0.010);
  face -= 0.05 * smoothstep(0.02, -0.03, dr - DOOR * 0.53);
  float door = smoothMax(smoothMax(face, (RADIUS - SHELL) - depth, 0.05), dr - DOOR, 0.07);
  door = smoothMax(door, -keyhole(d.xy), 0.05);
  if (d.z > 0.0) door = max(door, d.z);
  if (door < nearest.x) nearest = vec2(door, DOOR_ROCK);

  if (d.z < 0.0) {
    float quarter = TAU / 4.0;
    float around = mod(atan(d.y, d.x), quarter) - quarter * 0.5;
    vec2 port = vec2(dr * cos(around) - DOOR * 0.675, dr * sin(around));
    float height = depth - RADIUS - 0.03;
    float glass = max(length(port) - 0.105, abs(height) - 0.05) - 0.02;
    if (glass < nearest.x) nearest = vec2(glass, PORTHOLE);
    float rim = length(vec2(length(port) - 0.15, height - 0.01)) - 0.026;
    if (rim < nearest.x) nearest = vec2(rim, METAL);
  }
  if (doorMoved() && d.z < 0.0) {
    float spacing = TAU / 14.0;
    float around = mod(atan(d.y, d.x) + spacing * 0.5, spacing) - spacing * 0.5;
    vec3 bolt = vec3(dr * cos(around) - DOOR - 0.08, dr * sin(around), d.z + DOOR_DEPTH - SHELL * 0.52 + 0.12);
    float bolts = max(length(bolt.yz) - 0.105, abs(bolt.x) - 0.26) - 0.02;
    if (bolts < nearest.x) nearest = vec2(bolts, METAL);
  }
  return nearest;
}

vec3 vaultNormal(vec3 p, float size) {
  vec3 n = vec3(0.0);
  for (int i = ZERO; i < 4; i++) n += CORNERS[i] * vaultSurface(p + CORNERS[i] * size).x;
  return normalize(n);
}

/** Moon rock in the evening light, at a point measured in the door's or the shell's own place. */
vec3 rock(vec3 p, vec3 normal, bool isDoor, vec3 look) {
  vec2 at = p.xy / RADIUS * 0.5 + 0.5;
  vec4 ground = textureLod(slopeAndSeas, at, 0.0);
  vec3 grain = textureLod(grainAndTint, at, 0.0).rgb;
  float worn = isDoor ? 0.34 : mix(0.25, 1.0, smoothstep(DOOR + 0.62, DOOR + 0.85, length(p.xy)));
  vec3 bumps = vec3(grain.xy, 0.0) * 0.55 - ground.xyz * worn * 0.85;
  normal = normalize(normal + bumps - normal * dot(bumps, normal));
  vec3 albedo = mix(vec3(1.0, 0.60, 0.38), vec3(0.52, 0.19, 0.20), ground.a * (isDoor ? 0.55 : 0.95)) * grain.z;
  vec3 light = vec3(1.10, 0.66, 0.46) * pow(max(dot(normal, SUN), 0.0), 1.7)
    + vec3(0.20, 0.07, 0.21) * max(dot(normal, FILL), 0.0) + vec3(0.040, 0.026, 0.075);
  vec3 edge = vec3(0.9, 0.34, 0.26) * pow(1.0 - max(dot(normal, -look), 0.0), 3.0) * 0.22;
  return albedo * (light + edge) * mix(1.0, 0.26, night * (1.0 - eclipse));
}

vec3 porthole(vec3 onDoor, vec3 normal) {
  vec2 row = onDoor.y > 0.0 ? slotLights.xy : slotLights.zw;
  float lit = onDoor.x < 0.0 ? row.x : row.y;
  return mix(vec3(0.10, 0.05, 0.07), vec3(4.2, 2.1, 0.75), lit) * (0.7 + 0.3 * normal.y);
}

vec3 metal(vec3 normal, vec3 look) {
  float shine = pow(max(dot(normal, normalize(SUN - look)), 0.0), 22.0) * 1.5 + 0.35 * max(normal.y, 0.0);
  vec3 c = vec3(0.13, 0.07, 0.08) + vec3(1.05, 0.66, 0.45) * shine;
  c += vec3(1.2, 0.55, 0.22) * (ajar + doorOpen) * max(-normal.x + 0.1, 0.0) * 0.30;
  return c * mix(1.0, 0.4, night * (1.0 - eclipse));
}

/** Light leaking out: the cut edges of the keyhole and doorway, the seam round the door, and the dial's marks. */
vec3 leaks(vec3 c, vec3 p, vec3 onDoor, bool isDoor, float shut) {
  float r = length(p.xy);
  float depth = length(p);
  float toKeyhole = keyhole(onDoor.xy);
  if (isDoor) {
    c += GLOW * smoothstep(0.16, 0.0, toKeyhole) * step(depth, RADIUS - 0.015) * (0.75 + 0.5 * keyholeGlow) * shut;
    c += GLOW * 0.10 * exp(-max(toKeyhole, 0.0) * 5.0) * (0.6 + keyholeGlow) * shut;
  } else {
    c += GLOW * (ajar * 0.75 + doorOpen * 0.5) * smoothstep(RADIUS - 0.02, RADIUS - SHELL * 0.8, depth);
  }
  if (!doorMoved()) c += GLOW * exp(-pow((r - DOOR - 0.02) * 26.0, 2.0)) * (0.34 + 0.55 * keyholeGlow) * shut;
  if (isDoor) return c;

  float band = smoothstep(DOOR + 0.12, DOOR + 0.16, r) * smoothstep(DOOR + 0.60, DOOR + 0.55, r) * step(p.z, 0.0);
  c = mix(c, c * 0.62, band);
  float mark = smoothstep(0.014, 0.0, dialMark(atan(p.y, p.x), r, 0.011, 0.024));
  c += band * mark * (vec3(1.30, 0.86, 0.60) * mix(0.75, 0.35, night) + GLOW * keyholeGlow * 0.35) * shut;
  float up = p.y - DOOR - 0.62;
  float pointer = max(abs(p.x) * 1.5 + up, -up - 0.17);
  return mix(c, vec3(1.6, 0.9, 0.5), smoothstep(0.02, -0.01, pointer) * 0.9);
}

vec3 shadeVault(vec3 p, float material, float size, vec3 look, vec2 lookAt, float shut) {
  vec3 normal = vaultNormal(p, size);
  bool isRock = material < 2.5;
  bool isDoor = material == DOOR_ROCK;
  bool isInside = isRock && length(p) < RADIUS - SHELL + 0.12;
  vec3 onDoor = material == ROCK ? p : toDoor(p);
  vec3 c;
  if (isInside) {
    float fromGlow = length(lookAt - KEYHOLE_CENTRE);
    c = GLOW * (0.46 + 0.45 * (noiseAt(p * 0.2).r - 0.5)) * (0.8 + 0.25 * ajar + 0.2 * doorOpen);
    c += vec3(1.3, 1.0, 0.70) * exp(-fromGlow * fromGlow * mix(26.0, 3.2, doorOpen));
  } else if (isRock) {
    c = leaks(rock(onDoor, normal, isDoor, look), p, onDoor, isDoor, shut);
  } else {
    c = material == PORTHOLE ? porthole(onDoor, normal) : metal(normal, look);
  }
  for (int i = 0; i < 2; i++) {
    vec3 toLight = lights[i].xyz - (p + MOON);
    float d = length(toLight);
    toLight /= d;
    float glint = pow(max(dot(normal, normalize(toLight - look)), 0.0), 30.0);
    float shine = max(dot(normal, toLight), 0.0) * 0.95 + glint * 0.5;
    c += (isRock ? vec3(1.0, 0.66, 0.50) : vec3(0.8)) * lightColours[i] * lights[i].w * shine / (d * d * 0.55 + 0.16);
  }
  return c + vec3(1.0, 0.45, 0.2) * keyholeGlow * 0.22 * exp(-dot(p.xy, p.xy) * 0.5) * (1.0 - totality);
}

/** How much light comes through the wall at this point of the door's plane: the keyhole, or the gap the door left. */
float opening(vec2 p) {
  if (!doorMoved()) return smoothstep(0.03, -0.03, keyhole(p));
  float width = max(abs(doorCos), 0.02) * DOOR;
  float centre = DOOR - doorCos * DOOR;
  float clear = doorCos > 0.0 ? smoothstep(0.95, 1.05, length(vec2((p.x - centre) / width, p.y / DOOR))) : 1.0;
  return smoothstep(DOOR + 0.04, DOOR - 0.06, length(p)) * clear;
}
