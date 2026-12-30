/**
 * Custom GLSL for the HELIOS planet surface.
 * Vertex elevation displacement + neighbour-texel normals; one fragment shader
 * with seven optical layer modes selected through uLayerMode.
 */

export const GLOBE_VERTEX_SHADER = /* glsl */ `
precision highp float;

uniform sampler2D uTexA;

varying vec2 vUv;
varying vec3 vNormalW;
varying vec3 vWorldPos;

const float TWO_PI = 6.28318530718;
const float PI = 3.14159265359;

void main() {
  vUv = uv;

  vec2 texel = vec2(1.0 / 160.0, 1.0 / 80.0);
  float eC = texture2D(uTexA, uv).r * 2.0 - 1.0;
  float eE = texture2D(uTexA, uv + vec2(texel.x, 0.0)).r * 2.0 - 1.0;
  float eW = texture2D(uTexA, uv - vec2(texel.x, 0.0)).r * 2.0 - 1.0;
  float eN = texture2D(uTexA, uv + vec2(0.0, texel.y)).r * 2.0 - 1.0;
  float eS = texture2D(uTexA, uv - vec2(0.0, texel.y)).r * 2.0 - 1.0;

  // Land-only displacement: max(0, elevation) * 0.038 planet radii.
  float disp = max(0.0, eC) * 0.038;
  vec3 n = normalize(position);
  vec3 tU = n.z * n.z + n.x * n.x > 1e-6 ? normalize(vec3(n.z, 0.0, -n.x)) : vec3(1.0, 0.0, 0.0);
  vec3 tN = cross(n, tU);

  // Finite-difference slopes in tangent space (central difference across neighbour texels).
  float latAbs = asin(clamp(abs(n.y), 0.0, 1.0));
  float cosLat = max(0.22, cos(latAbs));
  float dhEast = (max(eE, 0.0) - max(eW, 0.0)) * 0.038;
  float dhNorth = (max(eN, 0.0) - max(eS, 0.0)) * 0.038;
  float slopeU = clamp(dhEast / (TWO_PI / 160.0) / cosLat, -0.85, 0.85);
  float slopeV = clamp(dhNorth / (PI / 80.0), -0.85, 0.85);

  vec3 displacedNormal = normalize(n - tU * slopeU * 0.72 - tN * slopeV * 0.72);

  vec3 displaced = position + n * disp;
  vec4 world = modelMatrix * vec4(displaced, 1.0);
  vWorldPos = world.xyz;
  vNormalW = normalize(mat3(modelMatrix) * displacedNormal);

  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const GLOBE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform sampler2D uTexA;
uniform sampler2D uTexB;
uniform sampler2D uTexC;
uniform vec3 uSunDir;
uniform float uTime;
uniform float uLayerMode;

varying vec2 vUv;
varying vec3 vNormalW;
varying vec3 vWorldPos;

struct Fields {
  float elevation;
  float temp;
  float moisture;
  float ice;
  float veg;
  float pop;
  float carbon;
  float precip;
  float storm;
  float fire;
  float haze;
  float wind;
};

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

vec3 naturalLayer(Fields f, float ndl, float day, vec3 N, vec3 V) {
  vec3 col;
  if (f.elevation <= 0.0) {
    float depth = clamp(-f.elevation, 0.0, 1.0);
    float shelf = smoothstep(0.14, 0.0, depth);
    vec3 deep = vec3(0.014, 0.060, 0.120);
    vec3 shallow = vec3(0.040, 0.235, 0.275);
    col = mix(deep, shallow, shelf * 0.85);
    col += 0.022 * vnoise(vUv * vec2(420.0, 210.0) + vec2(uTime * 0.01, 0.0));
  } else {
    vec3 desert = vec3(0.63, 0.47, 0.29);
    vec3 scrub = vec3(0.44, 0.41, 0.26);
    vec3 grass = vec3(0.30, 0.42, 0.21);
    vec3 rainforest = vec3(0.11, 0.29, 0.165);
    vec3 rock = vec3(0.39, 0.37, 0.34);

    float arid = 1.0 - smoothstep(0.12, 0.48, f.moisture);
    vec3 vegetation = mix(grass, rainforest, smoothstep(0.35, 0.82, f.veg));
    vegetation = mix(vegetation, scrub, smoothstep(0.32, 0.08, f.veg) * 0.8);
    col = mix(vegetation, desert, arid * smoothstep(0.58, 0.12, f.veg));
    col = mix(col, rock, smoothstep(0.46, 0.72, f.elevation) * 0.75);
    float detail = vnoise(vUv * vec2(540.0, 270.0));
    col *= 0.88 + 0.24 * detail;
  }

  vec3 iceColour = vec3(0.83, 0.88, 0.92);
  col = mix(col, iceColour, smoothstep(0.16, 0.74, f.ice) * 0.93);

  float oceanMask = 1.0 - step(0.0, f.elevation);
  vec3 H = normalize(uSunDir + V);
  float nh = max(dot(N, H), 0.0);
  float spec = pow(nh, 360.0) * 0.22;
  float oceanSparkle = 0.55 + 0.45 * vnoise(vUv * vec2(620.0, 310.0) + vec2(uTime * 0.02, 0.0));
  float glint = spec * oceanMask * (1.0 - smoothstep(0.2, 0.7, f.ice)) * day * oceanSparkle;

  vec3 lit = col * (0.028 + day * 1.18);
  lit += vec3(1.0, 0.93, 0.82) * glint;

  // Twilight amber ramp along the terminator.
  float tw = exp(-pow(ndl / 0.135, 2.0));
  lit += vec3(0.82, 0.36, 0.13) * tw * (0.08 + 0.22 * (1.0 - f.ice)) * (0.45 + 0.55 * clamp(dot(N, V), 0.0, 1.0));

  // Sulfate / reflective-veil haze.
  lit = mix(lit, vec3(0.54, 0.50, 0.44) * (0.05 + day * 0.78), clamp(f.haze * 0.42, 0.0, 0.5));

  // Wildfire embers.
  float emberA = vnoise(vUv * vec2(760.0, 380.0) + vec2(uTime * 0.7, 0.0));
  float emberB = vnoise(vUv * vec2(1280.0, 640.0) + vec2(0.0, -uTime * 1.4));
  float ember = smoothstep(0.22, 0.72, emberA) * 0.75 + smoothstep(0.55, 0.92, emberB) * 0.45;
  float flicker = 0.72 + 0.28 * sin(uTime * 6.0 + vUv.x * 450.0 + vUv.y * 160.0);
  lit = mix(lit, vec3(1.0, 0.33, 0.05) * flicker, clamp(f.fire * (0.5 + 0.55 * ember), 0.0, 0.92));

  // Night-side sodium / LED city clusters.
  float night = 1.0 - smoothstep(-0.18, 0.08, ndl);
  float cityNoise = smoothstep(0.4, 0.9, vnoise(vUv * vec2(880.0, 440.0)));
  float twinkle = 0.62 + 0.38 * sin(uTime * (2.2 + hash21(floor(vUv * vec2(160.0, 80.0))) * 4.0) + hash21(floor(vUv * vec2(777.0, 333.0))) * 31.0);
  vec3 sodium = vec3(1.0, 0.61, 0.26);
  vec3 led = vec3(0.70, 0.82, 1.0);
  vec3 cityColour = mix(sodium, led, smoothstep(0.42, 0.78, f.pop));
  float city = night * step(0.0, f.elevation) * smoothstep(0.08, 0.52, f.pop) * (0.35 + 0.65 * cityNoise) * twinkle;
  lit += cityColour * city * 1.35;

  return lit;
}

vec3 thermalLayer(Fields f, float ndl) {
  float t = clamp((f.temp + 42.0) / 88.0, 0.0, 1.0);
  vec3 cold = vec3(0.10, 0.14, 0.44);
  vec3 glacial = vec3(0.20, 0.52, 0.62);
  vec3 mid = vec3(0.17, 0.17, 0.16);
  vec3 ochre = vec3(0.62, 0.45, 0.22);
  vec3 hot = vec3(0.96, 0.30, 0.10);
  vec3 c;
  if (t < 0.22) c = mix(cold, glacial, smoothstep(0.02, 0.22, t));
  else if (t < 0.48) c = mix(glacial, mid, smoothstep(0.22, 0.48, t));
  else if (t < 0.80) c = mix(mid, ochre, smoothstep(0.48, 0.80, t));
  else c = mix(ochre, hot, smoothstep(0.80, 0.97, t));

  // Crisp 0 C isotherm with a derivative-aware line width.
  float w0 = fwidth(f.temp) * 1.25 + 0.06;
  float iso = 1.0 - smoothstep(w0 * 0.35, w0 * 1.5, abs(f.temp));
  c = mix(c, vec3(0.93, 0.97, 1.0), iso * 0.95);

  // Faint 10 C contours.
  float scaled = f.temp / 10.0;
  float dLine = abs(fract(scaled + 0.5) - 0.5);
  float wLine = fwidth(scaled) * 1.1 + 0.012;
  float minor = 1.0 - smoothstep(wLine * 0.4, wLine * 1.7, dLine);
  c = mix(c, vec3(0.86, 0.86, 0.83), minor * 0.16);

  c *= 0.78 + 0.3 * smoothstep(-0.35, 0.4, ndl);
  c += vec3(0.025, 0.03, 0.035) * smoothstep(0.0, 0.7, f.wind);
  return c;
}

vec3 windLayer(Fields f, float day) {
  vec3 base;
  if (f.elevation > 0.0) {
    base = mix(vec3(0.050, 0.062, 0.068), vec3(0.23, 0.25, 0.255), smoothstep(0.0, 0.82, f.elevation));
  } else {
    base = mix(vec3(0.020, 0.034, 0.048), vec3(0.042, 0.064, 0.078), smoothstep(-1.0, 0.0, f.elevation));
  }
  base *= 0.74 + 0.28 * day + 0.16 * f.wind;
  return base;
}

vec3 precipitationLayer(Fields f, float day) {
  vec3 base = mix(vec3(0.030, 0.055, 0.068), vec3(0.060, 0.105, 0.125), step(0.0, f.elevation));
  float band = 0.5 + 0.5 * sin(vUv.y * 92.0 + vUv.x * 34.0 + uTime * 0.22 + f.temp * 0.08);
  float p = smoothstep(0.14, 0.82, f.precip + 0.1 * (band - 0.5));
  vec3 rain = mix(vec3(0.15, 0.42, 0.53), vec3(0.86, 0.95, 0.98), smoothstep(0.42, 0.95, p));
  vec3 c = mix(base, rain, p * 0.94);
  float eye = smoothstep(0.45, 0.96, f.storm);
  vec3 eyewall = vec3(0.95, 0.58, 0.18) * (0.76 + 0.24 * sin(f.storm * 30.0 + uTime * 2.6));
  c = mix(c, eyewall, eye * 0.9);
  c *= 0.82 + 0.24 * day;
  return c;
}

vec3 biosphereLayer(Fields f, float day) {
  vec3 c;
  if (f.elevation <= 0.0) {
    float shelf = smoothstep(0.2, 0.0, -f.elevation);
    c = mix(vec3(0.022, 0.055, 0.078), vec3(0.035, 0.14, 0.17), shelf * 0.7);
  } else {
    vec3 sand = vec3(0.57, 0.51, 0.39);
    vec3 moss = vec3(0.32, 0.38, 0.20);
    vec3 emerald = vec3(0.075, 0.43, 0.27);
    c = mix(sand, moss, smoothstep(0.06, 0.4, f.veg));
    c = mix(c, emerald, smoothstep(0.4, 0.86, f.veg));
    c = mix(c, vec3(0.86, 0.89, 0.9), smoothstep(0.3, 0.85, f.ice) * 0.8);
    // Highlight active carbon sinks in saturated mineral green.
    c += vec3(0.04, 0.17, 0.085) * smoothstep(0.03, 0.35, -f.carbon);
    // Wildfire burn scars.
    c = mix(c, vec3(0.065, 0.052, 0.045), clamp(f.fire * 0.86, 0.0, 0.9));
  }
  c *= 0.22 + 0.86 * day;
  return c;
}

vec3 topographyLayer(Fields f, float ndl) {
  float e = f.elevation;
  vec3 c;
  if (e < 0.0) {
    c = mix(vec3(0.018, 0.050, 0.110), vec3(0.035, 0.19, 0.255), smoothstep(-1.0, 0.0, e));
  } else {
    c = vec3(0.12, 0.33, 0.21);
    c = mix(c, vec3(0.36, 0.44, 0.21), smoothstep(0.0, 0.16, e));
    c = mix(c, vec3(0.64, 0.54, 0.31), smoothstep(0.16, 0.38, e));
    c = mix(c, vec3(0.53, 0.44, 0.37), smoothstep(0.38, 0.62, e));
    c = mix(c, vec3(0.69, 0.66, 0.62), smoothstep(0.62, 0.82, e));
    c = mix(c, vec3(0.94, 0.93, 0.91), smoothstep(0.82, 0.98, e));
  }

  // fwidth anti-aliased procedural hypsometric contours.
  float scaledMinor = e * 10.0;
  float dMinor = abs(fract(scaledMinor + 0.5) - 0.5);
  float wMinor = fwidth(scaledMinor) * 1.05 + 0.007;
  float minor = 1.0 - smoothstep(wMinor * 0.35, wMinor * 1.55, dMinor);
  c = mix(c, vec3(0.95, 0.93, 0.87), minor * (e < 0.0 ? 0.22 : 0.36));

  float scaledMajor = e * 2.5;
  float dMajor = abs(fract(scaledMajor + 0.5) - 0.5);
  float wMajor = fwidth(scaledMajor) * 1.25 + 0.004;
  float major = 1.0 - smoothstep(wMajor * 0.4, wMajor * 1.55, dMajor);
  c = mix(c, vec3(0.98, 0.96, 0.90), major * 0.66);

  c *= 0.68 + 0.42 * smoothstep(-0.3, 0.6, ndl);
  return c;
}

vec3 carbonLayer(Fields f, float ndl) {
  vec3 sink = vec3(0.18, 0.65, 0.42);
  vec3 neutral = vec3(0.145, 0.155, 0.165);
  vec3 emit = vec3(0.92, 0.26, 0.12);
  float c = clamp(f.carbon, -1.0, 1.0);
  vec3 col = neutral;
  col = mix(col, sink, smoothstep(0.015, 0.42, -c));
  col = mix(col, emit, smoothstep(0.015, 0.42, c));
  // Subtle relief so geographic context survives the flux overlay.
  col *= 0.74 + 0.36 * smoothstep(-0.35, 0.45, ndl);
  col += vec3(0.02) * smoothstep(0.4, 0.8, f.elevation);
  return col;
}

void main() {
  vec4 a = texture2D(uTexA, vUv);
  vec4 b = texture2D(uTexB, vUv);
  vec4 c = texture2D(uTexC, vUv);

  Fields f;
  f.elevation = a.r * 2.0 - 1.0;
  f.temp = a.g * 110.0 - 55.0;
  f.moisture = a.b;
  f.ice = a.a;
  f.veg = b.r;
  f.pop = b.g;
  f.carbon = b.b * 2.0 - 1.0;
  f.precip = b.a;
  f.storm = c.r;
  f.fire = c.g;
  f.haze = c.b;
  f.wind = c.a;

  vec3 N = normalize(vNormalW);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);
  float ndl = dot(N, L);
  float day = smoothstep(-0.12, 0.22, ndl);

  int layer = int(floor(uLayerMode + 0.5));
  vec3 col;
  if (layer == 0) {
    col = naturalLayer(f, ndl, day, N, V);
  } else if (layer == 1) {
    col = thermalLayer(f, ndl);
  } else if (layer == 2) {
    col = windLayer(f, day);
  } else if (layer == 3) {
    col = precipitationLayer(f, day);
  } else if (layer == 4) {
    col = biosphereLayer(f, day);
  } else if (layer == 5) {
    col = topographyLayer(f, ndl);
  } else {
    col = carbonLayer(f, ndl);
  }

  // Gentle highlight roll-off so the ice caps and sun glint stay readable.
  col = col / (1.0 + col * 0.16);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

export const ATMOSPHERE_VERTEX_SHADER = /* glsl */ `
varying vec3 vNormalW;
varying vec3 vWorldPos;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const ATMOSPHERE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uSunDir;
uniform float uIntensity;
uniform float uHaze;

varying vec3 vNormalW;
varying vec3 vWorldPos;

void main() {
  vec3 N = normalize(vNormalW);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);

  // View-angle Fresnel on the back-facing shell: rim-bright, planet-hidden in the centre.
  float ndv = dot(N, V);
  float fresnel = pow(clamp(1.0 + ndv, 0.0, 1.0), 3.2);
  fresnel *= smoothstep(-0.15, 0.55, ndv + 0.35);

  float sunScatter = 0.22 + 0.95 * smoothstep(-0.45, 0.65, dot(N, L));
  float twilight = exp(-pow(dot(N, L) / 0.22, 2.0));

  vec3 rayleigh = vec3(0.24, 0.48, 0.86);
  vec3 amber = vec3(0.95, 0.50, 0.20);
  vec3 col = mix(rayleigh, amber, twilight * 0.55);
  col = mix(col, vec3(0.55, 0.50, 0.44), clamp(uHaze, 0.0, 0.7));

  float alpha = fresnel * sunScatter * uIntensity;
  gl_FragColor = vec4(col * alpha, 1.0);
}
`;

export const CLOUD_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalW;
varying vec3 vWorldPos;

void main() {
  vUv = uv;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const CLOUD_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform sampler2D uTexA;
uniform sampler2D uTexB;
uniform sampler2D uTexC;
uniform vec3 uSunDir;
uniform float uTime;
uniform float uCloudBias;

varying vec2 vUv;
varying vec3 vNormalW;
varying vec3 vWorldPos;

float hash31(vec3 p) {
  p = fract(p * vec3(127.1, 311.7, 74.7));
  p += dot(p, p.yzx + 19.19);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash31(i);
  float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
    mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
    f.z
  );
}

float fbm3(vec3 p) {
  float amp = 0.5;
  float sum = 0.0;
  float norm = 0.0;
  for (int i = 0; i < 5; i++) {
    sum += amp * noise3(p);
    norm += amp;
    p = p * 2.07 + vec3(1.7, 9.2, 3.4);
    amp *= 0.5;
  }
  return sum / norm;
}

void main() {
  float lat = (vUv.y - 0.5) * 3.14159265;
  float absLat = abs(lat) * 57.29578;

  float moisture = texture2D(uTexA, vUv).b;
  float ice = texture2D(uTexA, vUv).a;
  float storm = texture2D(uTexC, vUv).r;
  float precip = texture2D(uTexB, vUv).a;

  // Atmospheric circulation bands: wet ITCZ, clearer subtropics, storm-track cloud belts.
  float itcz = exp(-pow(absLat / 8.5, 2.0));
  float subtropics = 1.0 - 0.5 * exp(-pow((absLat - 24.0) / 9.0, 2.0));
  float stormTracks = exp(-pow((absLat - 50.0) / 16.0, 2.0));
  float band = 0.34 + 0.34 * itcz + 0.30 * stormTracks + 0.14 * moisture;
  band *= subtropics;

  vec3 p = normalize(vWorldPos);
  vec3 drift = vec3(uTime * 0.006, 0.0, uTime * 0.004);
  float base = fbm3(p * 3.3 + drift + vec3(0.0, uTime * 0.002, 0.0));
  float detail = fbm3(p * 8.5 - drift * 2.0);
  vec2 texel = vec2(1.0 / 160.0, 1.0 / 80.0);
  float stormE = texture2D(uTexC, vUv + vec2(texel.x * 1.5, 0.0)).r;
  float stormW = texture2D(uTexC, vUv - vec2(texel.x * 1.5, 0.0)).r;
  float stormN = texture2D(uTexC, vUv + vec2(0.0, texel.y * 1.5)).r;
  float stormS = texture2D(uTexC, vUv - vec2(0.0, texel.y * 1.5)).r;

  float density = mix(base, detail, 0.42) * 1.05 + band * 0.82 - 0.64 + uCloudBias * 0.35 + precip * 0.18;

  // Cyclones: swirl high-detail cloud bands around the local storm-field gradient and
  // clear a small eye at the pressure peak. The pattern is anchored to each storm cell,
  // never to the planet's rotation axis.
  if (storm > 0.2) {
    vec2 grad = vec2(stormE - stormW, (stormN - stormS) * 2.0);
    float gradMag = length(grad);
    vec2 dir = grad / max(gradMag, 1e-4);
    vec2 tang = vec2(-dir.y, dir.x);
    float phase = uTime * 0.55;
    vec2 rot = dir * cos(phase) + tang * sin(phase);
    vec2 reach = rot * texel * (1.8 + 2.6 * storm);
    float armA = texture2D(uTexC, vUv + reach).r;
    float armB = texture2D(uTexC, vUv - reach).r;
    float arms = smoothstep(0.06, 0.5, armA - armB + 0.22);
    density += storm * (0.26 + 0.34 * arms + 0.22 * detail) * smoothstep(0.2, 0.55, storm);
    float eye = smoothstep(0.62, 0.9, storm) * (1.0 - smoothstep(0.04, 0.22, gradMag));
    density -= eye * 0.32;
  }

  float alpha = smoothstep(0.3, 0.64, density);
  alpha = clamp(alpha * (0.64 + 30.0 * storm * 0.01), 0.0, 0.94);

  vec3 N = normalize(vNormalW);
  vec3 L = normalize(uSunDir);
  float ndl = dot(N, L);
  float day = smoothstep(-0.16, 0.28, ndl);
  float rim = 0.62 + 0.38 * pow(1.0 - abs(dot(N, normalize(cameraPosition - vWorldPos))), 2.0);
  vec3 litColour = mix(vec3(0.085, 0.11, 0.15), vec3(0.96, 0.95, 0.92), 0.08 + day * 0.92);
  litColour = mix(litColour, vec3(0.95, 0.66, 0.42), exp(-pow(ndl / 0.14, 2.0)) * 0.35);
  litColour *= rim;

  gl_FragColor = vec4(litColour, alpha);
}
`;
