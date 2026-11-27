/* =====================================================================
   TRUSS — prosedürel GLSL. Harici doku / HDR / model YOK.
   Işık modeli: sodyum buharı anahtar ışığı + prosedürel stüdyo ortamı,
   frezelenmiş çelik mikro-dokusu, Fresnel kenar kırılması, telemetri akışı.
   Renkler lineer uzayda; gamma + ton eşleme son işlem geçişinde.
   ===================================================================== */

const COMMON = /* glsl */ `
const vec3 SODIUM = vec3(1.0, 0.11, 0.009);
const vec3 BONE   = vec3(0.815, 0.776, 0.69);
const vec3 STEEL  = vec3(0.24, 0.235, 0.225);
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.0-2.0*f);
  return mix(mix(hash12(i), hash12(i+vec2(1.0,0.0)), u.x), mix(hash12(i+vec2(0.0,1.0)), hash12(i+vec2(1.0,1.0)), u.x), u.y);
}
`;

/* ---------------------------- KAFES ÜYELERİ ---------------------------- */
export const memberVert = /* glsl */ `
attribute vec3 aA;
attribute vec3 aB;
attribute vec4 aInfo;   // kind, group, thickness, rnd
attribute vec3 aExp;
uniform float uAssemble, uSplit, uLoad, uLoadX, uSplitDist, uHalfLen;
varying vec3 vN; varying vec3 vW; varying float vAlong; varying float vLen; varying vec4 vInfo; varying float vAsm;

vec3 deflect(vec3 p){
  float w = smoothstep(0.0, 6.0, p.y);
  float local = exp(-pow((p.x - uLoadX) / 9.0, 2.0));
  float global = cos(clamp(p.x / uHalfLen, -1.0, 1.0) * 1.5708);
  p.y -= uLoad * (local + 0.25 * global) * w * w;
  return p;
}

void main(){
  float kind = aInfo.x, grp = aInfo.y, thick = aInfo.z, rnd = aInfo.w;
  float off = (grp - 1.5) * uSplitDist * uSplit;
  vec3 A = aA; vec3 B = aB;
  A.x += off; B.x += off;
  A = deflect(A); B = deflect(B);

  float order = clamp((aA.x + aB.x) * 0.5 / (uHalfLen * 2.0) + 0.5, 0.0, 1.0);
  float footing = (kind > 3.5 && kind < 4.5) ? 0.45 : 0.0;
  float k = clamp(uAssemble * 1.9 - order * 0.75 - fract(rnd * 7.31) * 0.15 + footing, 0.0, 1.0);
  k = k * k * (3.0 - 2.0 * k);
  vAsm = k;
  vec3 ex = aExp * (1.0 - k);
  A += ex; B += ex;

  vec3 mid = (A + B) * 0.5;
  vec3 d = B - A; float len = max(length(d), 1e-4); vec3 dir = d / len;
  vec3 up = abs(dir.y) > 0.98 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 t1 = normalize(cross(up, dir)); vec3 t2 = cross(dir, t1);
  float th = thick * mix(0.35, 1.0, k);
  float L = len * mix(0.15, 1.0, k);
  vec3 wp = mid + dir * (position.y * L) + t1 * (position.x * th) + t2 * (position.z * th);
  vN = dir * normal.y + t1 * normal.x + t2 * normal.z;
  vW = wp; vAlong = position.y + 0.5; vLen = L; vInfo = aInfo;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

export const memberFrag = /* glsl */ `
${COMMON}
uniform float uTime, uStress, uFlow, uScanX, uScan, uRing, uRingX, uLoad, uLoadX;
uniform float uDefect, uDefectX, uSeal, uSealGroup, uTint, uFogDensity, uAnomalyX, uAnomaly;
uniform vec3 uFogColor, uLightDir;
varying vec3 vN; varying vec3 vW; varying float vAlong; varying float vLen; varying vec4 vInfo; varying float vAsm;

vec3 env(vec3 r){
  float h = r.y;
  vec3 c = mix(vec3(0.003, 0.0028, 0.0026), vec3(0.05, 0.046, 0.042), smoothstep(-0.35, 0.75, h));
  c += SODIUM * exp(-abs(h - 0.03) * 13.0) * 0.3;
  float az = atan(r.z, r.x);
  float strip = smoothstep(0.965, 0.995, cos(az * 3.0 + 0.6)) * smoothstep(0.04, 0.32, h) * (1.0 - smoothstep(0.55, 0.9, h));
  c += BONE * strip * 1.6;
  c += BONE * smoothstep(0.86, 1.0, h) * 0.22;
  return c;
}
vec3 heat(float t){
  t = clamp(t, 0.0, 1.4);
  vec3 a = vec3(0.0);
  vec3 b = SODIUM * 1.3;
  vec3 c = vec3(1.0, 0.62, 0.28) * 2.4;
  return t < 0.6 ? mix(a, b, t / 0.6) : mix(b, c, min((t - 0.6) / 0.6, 1.0));
}
vec3 tenant(float g){
  if (g < 0.5) return SODIUM;
  if (g < 1.5) return BONE;
  if (g < 2.5) return vec3(0.42, 0.40, 0.36);
  return vec3(0.9, 0.36, 0.12);
}

void main(){
  float kind = vInfo.x, grp = vInfo.y, rnd = vInfo.w;
  bool concrete = kind > 3.5 && kind < 4.5;
  vec3 N = normalize(vN);
  vec3 toCam = cameraPosition - vW;
  float dist = length(toCam);
  vec3 V = toCam / dist;

  // Frezelenmiş çelik: eksen boyunca anizotropik mikro çizik + taneli yüzey
  float s = vAlong * vLen;
  float brush = vnoise(vec2(s * 30.0, rnd * 91.0 + dot(N, vec3(3.1, 7.7, 1.3)) * 5.0));
  float pit = vnoise(vW.xz * 9.0 + vW.y * 3.0);
  vec3 albedo = concrete
    ? vec3(0.075, 0.07, 0.066) * (0.75 + 0.5 * pit)
    : vec3(0.34, 0.33, 0.315) * (0.8 + 0.35 * brush);
  float metal = concrete ? 0.0 : 1.0;

  float NdL = max(dot(N, uLightDir), 0.0);
  float NdV = clamp(dot(N, V), 0.0, 1.0);
  float fres = pow(1.0 - NdV, 5.0);
  vec3 R = reflect(-V, N);
  vec3 F0 = mix(vec3(0.04), albedo * 1.7 + 0.08, metal);
  vec3 F = F0 + (1.0 - F0) * fres;
  vec3 key = vec3(1.0, 0.76, 0.56) * 1.1;
  vec3 H = normalize(uLightDir + V);
  float rough = concrete ? 8.0 : mix(40.0, 140.0, brush);
  float sp = pow(max(dot(N, H), 0.0), rough) * (rough + 2.0) / 60.0;

  vec3 diffuse = albedo * (1.0 - metal * 0.82) * (0.035 + NdL * key);
  vec3 col = diffuse + env(R) * F + sp * key * F * NdL * 2.2;
  col += vec3(0.9, 0.86, 0.8) * fres * 0.12 * metal;

  // Canlı telemetri sinyali: kordonlar boyunca +x yönünde, ayaklarda yukarı akar
  float sig = 0.0;
  if (kind < 0.5) {
    float p = fract(vW.x * 0.034 - uTime * 0.21 + rnd);
    sig = smoothstep(0.0, 0.004, p) * (1.0 - smoothstep(0.004, 0.06, p));
  } else if (kind > 2.5 && kind < 3.5) {
    float p = fract(vW.y * 0.12 - uTime * 0.45 + rnd);
    sig = smoothstep(0.0, 0.02, p) * (1.0 - smoothstep(0.02, 0.16, p));
  }
  col += SODIUM * sig * uFlow * 7.0;

  // Yapısal gerilim alanı + TCO anomali sıcak noktası + tekil yük
  float st = 0.5 + 0.5 * sin(vW.x * 0.23 + uTime * 0.7 + grp * 1.7) * sin(vW.x * 0.071 - uTime * 0.3);
  float an = exp(-pow((vW.x - uAnomalyX) / 2.6, 2.0));
  float ld = uLoad * 1.8 * exp(-pow((vW.x - uLoadX) / 5.0, 2.0)) * smoothstep(3.0, 6.0, vW.y);
  float h = st * 0.42 * uStress + an * (0.75 * uStress + uAnomaly) + ld;
  h *= (kind > 1.5 && kind < 2.5) ? 1.2 : 0.9;
  if (concrete) h *= 0.0;
  col = mix(col, col * 0.55, clamp(uStress, 0.0, 1.0) * 0.45) + heat(h) * h;

  // Muayene ışık taraması
  float sd = vW.x - uScanX;
  float band = exp(-sd * sd * 2.5);
  float inspected = smoothstep(-16.0, -0.5, sd) * step(sd, 0.0);
  col += BONE * band * uScan * 2.8;
  col += SODIUM * inspected * uScan * 0.05;

  // Zimmet kusuru → iş emri sıcak bölgesi
  float df = exp(-pow((vW.x - uDefectX) / 1.5, 2.0)) * uDefect;
  float blink = 0.55 + 0.45 * sin(uTime * 13.0);
  col = mix(col, SODIUM * 3.2 * blink, clamp(df, 0.0, 1.0) * 0.85);

  // Kasa: düğüm çerçeveleri boyunca imza doğrulama dalgası
  if (kind > 0.5 && kind < 1.5) {
    float rw = exp(-pow((vW.x - uRingX) / 0.9, 2.0));
    col += BONE * rw * uRing * 4.5;
    col += SODIUM * uRing * 0.14 * step(uRingX, vW.x);
  }

  // Kiracı modülleri: ayrık renk kimliği + mühür darbesi
  vec3 tc = tenant(grp);
  col = mix(col, col * 0.45 + tc * (0.05 + 0.18 * NdL), uTint * 0.8);
  col += tc * fres * uTint * 0.9;
  float sealHit = uSeal * (1.0 - step(0.5, abs(grp - uSealGroup)));
  col += tc * sealHit * (0.5 + fres * 2.5) * 1.6;

  // Montaj sırasında uçuşan parçaların kenar ışıması
  col += SODIUM * (1.0 - vAsm) * 1.4 * step(0.001, 1.0 - vAsm);

  float fog = 1.0 - exp(-dist * uFogDensity);
  col = mix(col, uFogColor, fog);
  gl_FragColor = vec4(col, 1.0);
}
`;

/* ---------------------------- TOPOGRAFİK ARAZİ ---------------------------- */
export const terrainVert = /* glsl */ `
varying vec3 vW; varying vec3 vNrm;
void main(){
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz; vNrm = normal;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

export const terrainFrag = /* glsl */ `
${COMMON}
uniform float uTime, uFogDensity, uScanX, uScan, uRadar, uMap, uHalfLen, uSplit, uSplitDist;
uniform vec3 uFogColor, uLightDir;
varying vec3 vW; varying vec3 vNrm;

float isoLine(float v, float width){
  float fw = max(fwidth(v), 1e-4);
  float d = abs(fract(v - 0.5) - 0.5) / fw;
  float l = 1.0 - smoothstep(width * 0.5, width * 0.5 + 1.0, d);
  return l * (1.0 - smoothstep(0.18, 0.45, fw));
}

void main(){
  vec3 N = normalize(vNrm);
  float dist = length(cameraPosition - vW);
  float diff = max(dot(N, uLightDir), 0.0);
  float slope = 1.0 - N.y;
  vec3 col = vec3(0.0055, 0.0052, 0.0048) + vec3(0.03, 0.025, 0.02) * diff * (0.6 + slope);
  col *= 0.85 + 0.3 * vnoise(vW.xz * 0.9);

  float h = vW.y;
  float minor = isoLine(h / 0.75, 1.0);
  float major = isoLine(h / 3.75, 1.7);
  col += BONE * (minor * (0.03 + 0.05 * uMap) + major * (0.09 + 0.12 * uMap));

  float gx = isoLine(vW.x / 10.0, 1.0);
  float gz = isoLine(vW.z / 10.0, 1.0);
  col += BONE * max(gx, gz) * (0.025 + 0.04 * uMap);

  // Kafesin gölge izdüşümü (ışık yönüne göre kaydırılmış yumuşak bant)
  float shz = vW.z - uLightDir.z / max(uLightDir.y, 0.2) * -6.0;
  float sh = (1.0 - smoothstep(1.2, 3.2, abs(shz))) * (1.0 - smoothstep(uHalfLen + uSplitDist * 1.5 * uSplit, uHalfLen + 3.0 + uSplitDist * 1.5 * uSplit, abs(vW.x)));
  col *= 1.0 - sh * 0.6;

  // Radar halkası (filo uplink taraması)
  float r = length(vW.xz);
  float rr = mod(uTime * 15.0, 190.0);
  float ring = exp(-pow((r - rr) * 0.45, 2.0)) * (1.0 - rr / 190.0);
  col += SODIUM * ring * 0.22 * uRadar;

  float sd = vW.x - uScanX;
  col += SODIUM * exp(-sd * sd * 0.35) * uScan * 0.1;

  float fog = 1.0 - exp(-dist * uFogDensity);
  col = mix(col, uFogColor, fog);
  gl_FragColor = vec4(col, 1.0);
}
`;

/* ---------------------------- FİLO GÖVDELERİ ---------------------------- */
export const fleetVert = /* glsl */ `
attribute float aBeacon;
varying vec3 vW; varying vec3 vN; varying vec3 vL; varying float vB;
void main(){
  mat4 im = mat4(1.0);
  #ifdef USE_INSTANCING
    im = instanceMatrix;
  #endif
  vec4 w = modelMatrix * im * vec4(position, 1.0);
  vW = w.xyz; vL = position; vB = aBeacon;
  vN = normalize(mat3(modelMatrix * im) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

export const fleetFrag = /* glsl */ `
${COMMON}
uniform float uTime, uFogDensity, uMap;
uniform vec3 uFogColor, uLightDir;
varying vec3 vW; varying vec3 vN; varying vec3 vL; varying float vB;
void main(){
  vec3 N = normalize(vN);
  float diff = max(dot(N, uLightDir), 0.0);
  vec3 col = vec3(0.012, 0.0115, 0.011) + vec3(0.05, 0.042, 0.036) * diff;
  vec3 a = abs(vL) * 2.0;
  vec3 fw = fwidth(a) * 1.2;
  vec3 m = smoothstep(1.0 - fw * 1.5, 1.0 - fw * 0.5, a);
  float edge = max(min(m.x, m.y), max(min(m.y, m.z), min(m.x, m.z)));
  col += BONE * edge * (0.16 + 0.4 * uMap);
  float top = step(0.5, N.y);
  float blink = step(0.5, fract(uTime * 0.9 + vW.x * 0.13));
  col += SODIUM * top * vB * (0.4 + 2.6 * blink);
  float dist = length(cameraPosition - vW);
  col = mix(col, uFogColor, 1.0 - exp(-dist * uFogDensity));
  gl_FragColor = vec4(col, 1.0);
}
`;

/* ---------------------------- UPLINK IŞINLARI ---------------------------- */
export const beamVert = /* glsl */ `
attribute float aT; attribute float aR;
varying float vT; varying float vR; varying vec3 vW;
void main(){
  vT = aT; vR = aR;
  vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

export const beamFrag = /* glsl */ `
${COMMON}
uniform float uTime, uBeams, uFogDensity;
varying float vT; varying float vR; varying vec3 vW;
void main(){
  float p = fract(vT * 1.4 - uTime * 0.7 + vR);
  float pulse = smoothstep(0.0, 0.04, p) * (1.0 - smoothstep(0.04, 0.22, p));
  float dist = length(cameraPosition - vW);
  float a = uBeams * (0.1 + pulse * 0.9) * exp(-dist * uFogDensity * 0.8);
  gl_FragColor = vec4(SODIUM * (0.5 + pulse * 3.5) * a, a);
}
`;

/* ---------------------------- KİRACI MÜHÜR DÜZLEMLERİ ---------------------------- */
export const sealVert = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

export const sealFrag = /* glsl */ `
${COMMON}
uniform float uTime, uSplit, uSeal;
varying vec2 vUv;
void main(){
  vec2 p = abs(vUv * 2.0 - 1.0);
  float e = max(p.x, p.y);
  float fe = fwidth(e);
  float frame = smoothstep(0.955 - fe, 0.955, e);
  float hv = fract((vUv.x + vUv.y) * 16.0 - uTime * 0.25);
  float fh = fwidth((vUv.x + vUv.y) * 16.0);
  float hatch = smoothstep(0.5 - fh, 0.5, hv) * (1.0 - smoothstep(0.62, 0.62 + fh, hv));
  float tick = step(0.9, p.x) * step(0.9, p.y);
  float a = (frame * 0.7 + hatch * 0.16 + tick * 0.4) * uSplit + uSeal * (hatch * 0.5 + frame);
  vec3 c = mix(BONE, SODIUM * 2.0, clamp(uSeal * 1.5, 0.0, 1.0));
  gl_FragColor = vec4(c * a, a);
}
`;

/* ---------------------------- SON İŞLEM: ODAK DERİNLİĞİ + GRENLİ FİLM ---------------------------- */
export const postVert = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export const postFrag = /* glsl */ `
${COMMON}
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 uRes;
uniform float uNear, uFar, uFocus, uAperture, uMaxR, uGlowR, uTime, uDim, uGrain, uIntro;
varying vec2 vUv;

float linearDepth(float d){
  float z = d * 2.0 - 1.0;
  return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
}
float coc(vec2 uv){
  float d = linearDepth(texture2D(tDepth, uv).r);
  return clamp(uAperture * abs(1.0 - uFocus / d), 0.0, 1.0);
}
vec3 aces(vec3 x){ return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }

void main(){
  vec2 uv = vUv;
  vec3 col = texture2D(tColor, uv).rgb;
  float c0 = coc(uv);
  float rad = c0 * uMaxR;
  if (rad > 0.6) {
    vec3 acc = col; float wsum = 1.0;
    for (int i = 0; i < 20; i++) {
      float fi = float(i) + 0.5;
      float r = sqrt(fi / 20.0);
      float a = fi * 2.39996323;
      vec2 o = vec2(cos(a), sin(a)) * r * rad;
      vec2 suv = uv + o / uRes;
      float cs = coc(suv) * uMaxR;
      float w = clamp(cs - r * rad + 1.0, 0.0, 1.0);
      acc += texture2D(tColor, suv).rgb * w; wsum += w;
    }
    col = acc / wsum;
  }
  // Sodyum ışıması (eşikli geniş toplama)
  vec3 glow = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    float fi = float(i) + 0.5;
    float a = fi * 2.39996323;
    float r = sqrt(fi / 12.0);
    glow += max(texture2D(tColor, uv + vec2(cos(a), sin(a)) * r * uGlowR / uRes).rgb - 0.85, 0.0);
  }
  col += glow / 12.0 * 1.1;

  col *= mix(1.0, 0.42, uDim);
  vec2 q = uv - 0.5; q.x *= uRes.x / uRes.y;
  col *= 1.0 - smoothstep(0.3, 1.15, length(q)) * 0.7;
  col = aces(col * 1.25);
  col = pow(col, vec3(1.0 / 2.2));
  col = mix(col, col * vec3(1.02, 0.99, 0.95), 0.6);
  col *= uIntro;

  float g = hash12(gl_FragCoord.xy + fract(uTime * 7.13) * 517.0) - 0.5;
  col += g * uGrain * (1.0 - col * 0.5);
  col += (hash12(gl_FragCoord.xy * 1.37 + 11.0) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}
`;
