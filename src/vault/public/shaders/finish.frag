// Scales the picture up, sets the title into it and lets bright parts glow. tone.glsl comes before this file.
uniform sampler2D scene, front, title;
uniform vec2 titleOffset;
uniform float titleShown, titleScale, titleDark;
uniform vec3 darkInk;
out vec4 colour;

const vec3 LIGHT_INK = vec3(1.7, 1.6, 1.52);

// Bicubic sampling with five bilinear reads.
vec4 smoothRead(sampler2D image, vec2 uv) {
  vec2 size = vec2(textureSize(image, 0));
  vec2 p = uv * size - 0.5;
  vec2 f = fract(p);
  p -= f;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 middle = w1 + w2;
  vec2 c0 = (p - 0.5) / size;
  vec2 c1 = (p + 0.5 + w2 / middle) / size;
  vec2 c2 = (p + 2.5) / size;
  return max(vec4(0.0),
    texture(image, vec2(c1.x, c0.y)) * middle.x * w0.y
    + texture(image, vec2(c0.x, c1.y)) * w0.x * middle.y
    + texture(image, c1) * middle.x * middle.y
    + texture(image, vec2(c2.x, c1.y)) * w3.x * middle.y
    + texture(image, vec2(c1.x, c2.y)) * middle.x * w3.y);
}

void main() {
  vec3 c = smoothRead(scene, v).rgb;
  // `front` is what lies before the title (rgb) and how much of the title still shows through it (a).
  vec4 before = smoothRead(front, v);
  vec2 at = (v - 0.5) / titleScale + 0.5 + titleOffset;
  float ink = texture(title, vec2(at.x, 1.0 - at.y)).a * titleShown;
  c = mix(c, before.rgb + before.a * mix(LIGHT_INK, darkInk * 0.8, titleDark), smoothstep(0.0, 1.0, ink));

  vec3 glow = textureLod(scene, v, 3.0).rgb * 0.5 + textureLod(scene, v, 4.5).rgb * 0.3
    + textureLod(scene, v, 6.0).rgb * 0.2;
  c += max(glow - 0.45, 0.0) * 0.38;
  c = mix(c, darkInk, smoothstep(0.0, 1.0, ink) * titleDark * 0.93);

  colour = vec4(withGrain(tone(c, v)), 1.0);
}
