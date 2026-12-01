/**
 * Atmosphere model shared by the surface, cloud and atmosphere-shell shaders.
 *
 * Units: planet radius = 1, body-fixed frame. Two exponential species (Rayleigh, Mie) plus an
 * absorber that follows the Rayleigh profile (ozone / methane). Optical depth toward the sun and
 * toward the camera is evaluated in closed form with Schueler's approximation of the Chapman
 * function, so only the view ray needs marching - and only in the shell shader.
 *
 * Radiometric convention used by the whole planet module: a white Lambertian surface facing the
 * sun has radiance `uSunColor * uSunIntensity`; phase functions below are pre-multiplied by pi
 * accordingly.
 */

export const GLSL_ATMOSPHERE_UNIFORMS = /* glsl */ `
uniform vec3 uAtmBetaR;     // Rayleigh scattering per planet radius at r = 1
uniform vec3 uAtmBetaM;     // Mie scattering (already includes dynamic haze)
uniform vec3 uAtmBetaMExt;  // Mie extinction
uniform vec3 uAtmBetaA;     // absorption with the Rayleigh profile
uniform vec4 uAtmShape;     // x = Rayleigh scale height, y = Mie scale height, z = shell top radius, w = Mie g
`;

export const GLSL_ATMOSPHERE = /* glsl */ `
float gChapman(float x, float mu) {
  float c = sqrt(1.5707963 * x);
  return c / ((c - 1.0) * mu + 1.0);
}

/**
 * Density-weighted path length from radius r to space along a direction whose cosine with the
 * local zenith is mu, for an exponential profile with scale height h and density 1 at r = 1.
 * Grows without bound (possibly to +inf) when the ray is blocked by the planet.
 */
float gAtmPath(float r, float mu, float h) {
  float x = r / h;
  float rho = exp(min((1.0 - r) / h, 40.0));
  if (mu >= 0.0) return h * rho * gChapman(x, mu);
  float rt = r * sqrt(max(1.0 - mu * mu, 0.0));
  float rho0 = exp(min((1.0 - rt) / h, 40.0));
  return h * max(2.0 * rho0 * sqrt(1.5707963 * rt / h) - rho * gChapman(x, -mu), 0.0);
}

/** Optical depth (RGB) from radius r to space along cos-zenith mu. */
vec3 gAtmDepth(float r, float mu) {
  float pr = gAtmPath(r, mu, uAtmShape.x);
  float pm = gAtmPath(r, mu, uAtmShape.y);
  return (uAtmBetaR + uAtmBetaA) * pr + uAtmBetaMExt * pm;
}

/** Sunlight transmittance at a point (radius r, cos sun-zenith mu), including the planet's shadow. */
vec3 gAtmSunTransmittance(float r, float mu) {
  vec3 t = exp(-gAtmDepth(r, mu));
  if (mu < 0.0) {
    float rt = r * sqrt(max(1.0 - mu * mu, 0.0));
    t *= smoothstep(1.0 - 0.6 * uAtmShape.x, 1.0 + 0.4 * uAtmShape.x, rt);
  }
  return t;
}

/**
 * Transmittance between a point p (unit direction pn, radius r) and the camera, where toCam is the
 * unit vector from p to the camera and the camera sits at radius camR. p must see the camera above
 * its horizon (dot(pn, toCam) >= 0).
 */
vec3 gAtmViewTransmittance(vec3 pn, float r, vec3 toCam, vec3 camPos, float camR) {
  vec3 d = gAtmDepth(r, max(dot(pn, toCam), 0.0));
  if (camR < uAtmShape.z) d -= gAtmDepth(camR, dot(camPos / camR, toCam));
  return exp(-max(d, vec3(0.0)));
}

float gPhaseR(float c) { return 0.1875 * (1.0 + c * c); }
/** Cornette-Shanks phase function (times pi). */
float gPhaseM(float c, float g) {
  float g2 = g * g;
  return 0.375 * (1.0 - g2) * (1.0 + c * c) / ((2.0 + g2) * pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5));
}

/**
 * Multiple-scattering stand-in (after Hillaire 2020: higher orders are close to isotropic and scale
 * with the column optical depth). Dust and haze (Mars, Venus, smog) get a large isotropic share, so
 * their limbs glow at every phase instead of only when back-lit; a clear Rayleigh sky gets a mild,
 * blue-weighted boost (the deep blue of Earth's limb is mostly second-order light).
 */
float gMsMie() {
  // Saturates gently: thin hazes (giants, Earth) stay close to single scattering and keep their
  // phase / terminator contrast; only optically thick dust and acid haze gain a real isotropic share.
  float t = dot(uAtmBetaMExt, vec3(0.3333)) * uAtmShape.y;
  return 0.02 + 0.6 * t * t / (t * t + 0.1);
}
vec3 gMsRayleigh() {
  vec3 t = uAtmBetaR * uAtmShape.x;
  return 1.0 + 0.8 * t / (t + 0.35);
}
/**
 * Mie phase (times pi) with the isotropic multiple-scattering floor. Light scattered n times is
 * tinted by the particle albedo n times, so the floor carries the haze colour once more (normalised
 * so the brightest channel is unchanged): Martian dust glows butterscotch, not grey.
 */
vec3 gPhaseMs(float c, float g) {
  vec3 tint = uAtmBetaM / max(max(uAtmBetaM.r, uAtmBetaM.g), max(uAtmBetaM.b, 1e-6));
  return vec3(gPhaseM(c, g)) + 0.25 * gMsMie() * tint;
}

/**
 * Closed-form single scattering for a ground-terminated view path (plane-parallel slab solution
 * with Chapman path lengths). Used for the low-detail rim glow and for sky light estimates.
 * muV / muS: cosines of the view and sun zenith angles at the ground point; cosT: scattering angle cosine.
 */
vec3 gAtmSlabInscatter(float muV, float muS, float cosT) {
  float pvR = gAtmPath(1.0, max(muV, 0.0), uAtmShape.x);
  float pvM = gAtmPath(1.0, max(muV, 0.0), uAtmShape.y);
  float psR = gAtmPath(1.0, muS, uAtmShape.x);
  float psM = gAtmPath(1.0, muS, uAtmShape.y);
  vec3 tv = (uAtmBetaR + uAtmBetaA) * pvR + uAtmBetaMExt * pvM;
  vec3 ts = (uAtmBetaR + uAtmBetaA) * min(psR, 1e4) + uAtmBetaMExt * min(psM, 1e4);
  vec3 src = uAtmBetaR * pvR * gPhaseR(cosT) * gMsRayleigh() + uAtmBetaM * pvM * gPhaseMs(cosT, uAtmShape.w);
  vec3 tot = tv + ts;
  return src / max(tot, vec3(1e-5)) * (1.0 - exp(-tot));
}
`;
