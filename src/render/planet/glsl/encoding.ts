/**
 * 8-bit encodings of the baked fields. Bake passes encode, runtime shaders decode -
 * keep both directions here so they cannot drift apart.
 */
export const GLSL_ENCODING = /* glsl */ `
/** Height in km (sea floor negative), +-25 km, signed log: ~4 m steps at sea level, zero maps to exactly 128/255. */
float gEncodeHeight(float km) {
  float s = sign(km) * log(1.0 + min(abs(km), 25.0) * 10.0) / 5.5255;
  return (128.0 + 127.0 * s) / 255.0;
}
float gDecodeHeight(float e) {
  float s = (e * 255.0 - 128.0) / 127.0;
  return sign(s) * (exp(abs(s) * 5.5255) - 1.0) * 0.1;
}

/** Ice margin in deg C, +-40, signed log: ~0.05 C steps around the melting point. */
float gEncodeMargin(float c) {
  float s = sign(c) * log(1.0 + min(abs(c), 40.0) * 0.5) / 3.0445;
  return (128.0 + 127.0 * s) / 255.0;
}
float gDecodeMargin(float e) {
  float s = (e * 255.0 - 128.0) / 127.0;
  return sign(s) * (exp(abs(s) * 3.0445) - 1.0) * 2.0;
}

/** Normal offset components in [-1, 1]; zero maps to exactly 127/255 so flat ground stays flat. */
vec3 gEncodeDelta(vec3 d) { return (127.0 + 127.0 * clamp(d, vec3(-1.0), vec3(1.0))) / 255.0; }
vec3 gDecodeDelta(vec3 e) { return (e * 255.0 - 127.0) / 127.0; }
`;
