// Draws the rings straight onto the page, at the full resolution of the screen and with several rays for each pixel, so
// that their metal stays sharp. tone.glsl, common.glsl, glow.glsl and rings.glsl come before this file.
uniform int raysPerPixel;    // 1 to 4
out vec4 colour;

const vec2 WITHIN_PIXEL[4] = vec2[](
  vec2(-0.125, -0.375), vec2(0.125, 0.375), vec2(0.375, -0.125), vec2(-0.375, 0.125));

void main() {
  vec4 sum = vec4(0.0);
  for (int i = ZERO; i < raysPerPixel; i++) {
    vec3 look = rayThrough(v + WITHIN_PIXEL[i] / resolution);
    vec3 c = vec3(0.0);
    if (!drawRings(look, c)) continue;
    c += ringHalos() + beamLight() + messageGlow();
    c += flash * mix(vec3(1.0, 0.8, 0.6), vec3(1.0, 0.4, 0.3), eclipse) * 0.16;
    sum += vec4(tone(c, v), 1.0);
  }
  if (sum.a == 0.0) discard;
  colour = vec4(withGrain(sum.rgb / sum.a), sum.a / float(raysPerPixel));
}
