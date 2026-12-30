#include <metal_stdlib>
using namespace metal;
// A mesma esfera de apps/web/app/core.tsx: mudou a fórmula lá, mude aqui.

struct Uniforms { float time, amp, freq, rot, aspect, scale, px, act, flow, wave, waveK, glow, soft, lift; };
struct Point { packed_float3 dir; packed_float2 seed; };
struct Dot { float4 position [[position]]; float size [[point_size]]; float b; float z; };

static float hash(float3 p) { return fract(sin(dot(p, float3(12.9898, 78.233, 37.719))) * 43758.5453); }
static float noise(float3 p) {
  float3 i = floor(p), f = fract(p); f = f * f * (3 - 2 * f);
  return mix(mix(mix(hash(i), hash(i + float3(1,0,0)), f.x), mix(hash(i + float3(0,1,0)), hash(i + float3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + float3(0,0,1)), hash(i + float3(1,0,1)), f.x), mix(hash(i + float3(0,1,1)), hash(i + float3(1,1,1)), f.x), f.y), f.z);
}
static float shock(float layer, constant Uniforms &u) {
  float r = mix(.36, 1., layer);
  return u.waveK * exp(-pow((r - u.wave) * 7, 2)) * (1 - clamp(u.wave, 0., 1.4) / 1.4);
}
static float3 place(float3 d, float layer, constant Uniforms &u) {
  float n = noise(d * u.freq + float3(0, u.time * .35, u.time * .21)) + .5 * noise(d * u.freq * 2.3 - float3(u.time * .3));
  return d * mix(.36, 1., layer) * (1 + (n - .75) * 1.6 * u.amp + shock(layer, u) * .35) * (1 + .022 * sin(u.time * 1.1 + layer * 2));
}
static float4 project(float3 p, constant Uniforms &u, thread float &z) {
  float c = cos(u.rot), s = sin(u.rot); p = float3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
  p = float3(p.x, .95 * p.y - .31 * p.z, .31 * p.y + .95 * p.z);
  z = p.z; float w = 3.3 - p.z;
  return float4(float2(p.x / u.aspect, p.y) * (2.3 / w) * u.scale + float2(0, u.lift), 0, 1);
}
static float current(float3 d, constant Uniforms &u) { return u.flow * pow(max(0., sin(dot(d, normalize(float3(.3, 1, .2))) * 7 - u.time * 2.6)), 14); }

vertex Dot brainPoint(uint id [[vertex_id]], const device Point *points [[buffer(0)]], constant Uniforms &u [[buffer(1)]]) {
  float3 d = points[id].dir; float2 s = points[id].seed; Dot o;
  o.position = project(place(d, s.x, u), u, o.z);
  float tw = .55 + .45 * sin(u.time * (.6 + s.y * 1.7) + s.y * 40);
  o.b = (.3 + .7 * s.x) * (.45 + .55 * tw) * (.6 + .7 * u.act) + current(d, u) * 1.3 + shock(s.x, u) * 1.6;
  o.size = u.px * u.glow * (.85 + 1.9 * pow(s.y, 3) * s.x) * (1 + .4 * o.z);
  return o;
}
vertex Dot brainLine(uint id [[vertex_id]], const device Point *points [[buffer(0)]], constant Uniforms &u [[buffer(1)]]) {
  float3 d = points[id].dir; Dot o; o.size = 1;
  o.position = project(place(d, points[id].seed.x, u), u, o.z);
  o.b = .05 + .16 * u.act + current(d, u) * .7;
  return o;
}
static float4 light(float b, float z, float a, constant Uniforms &u) {
  float3 col = mix(float3(.86, .89, .94), float3(.447, .875, 1), clamp(.25 + u.act * .9, 0., 1.));
  return float4(col * b, a * b * (.55 + .45 * smoothstep(-1.2, 1., z)));
}
fragment float4 brainPointColor(Dot in [[stage_in]], float2 at [[point_coord]], constant Uniforms &u [[buffer(1)]]) {
  float2 c = at - .5; float r = dot(c, c); if (r > .25) discard_fragment();
  float a = 1 - smoothstep(0., .25, r);
  return light(in.b, in.z, u.soft > .5 ? pow(a, 3) * .16 : a, u);
}
fragment float4 brainLineColor(Dot in [[stage_in]], constant Uniforms &u [[buffer(1)]]) { return light(in.b, in.z, 1, u); }

// os agentes: um pulso sai do núcleo (tarefa) ou volta (resultado)
struct Satellite { packed_float2 at; float t, live; };
struct Link { float4 position [[position]]; float size [[point_size]]; float t; float live; };
vertex Link agentVertex(uint id [[vertex_id]], const device Satellite *v [[buffer(0)]], constant Uniforms &u [[buffer(1)]]) {
  return { float4(float2(v[id].at), 0, 1), u.glow, v[id].t, v[id].live };
}
fragment float4 agentLine(Link in [[stage_in]], constant Uniforms &u [[buffer(1)]]) {
  float phase = fract(u.time * .55), head = in.live > 1.5 ? 1 - phase : phase, on = step(.5, in.live);
  return float4(.447, .875, 1, (mix(.045, .16, on) + on * exp(-pow((in.t - head) * 9, 2)) * .85) * smoothstep(0., .12, in.t));
}
fragment float4 agentDot(Link in [[stage_in]], float2 at [[point_coord]]) {
  float2 c = at - .5; float r = dot(c, c); if (r > .25) discard_fragment();
  float on = step(.5, in.live);
  return float4(mix(float3(.55, .58, .64), float3(.447, .875, 1), on), (1 - smoothstep(.05, .25, r)) * (.5 + .5 * on));
}

// o navegador junta a tela com cor vezes opacidade; sem este passo a esfera sai lavada
struct Quad { float4 position [[position]]; };
vertex Quad brainQuad(uint id [[vertex_id]]) { return { float4(id == 1 ? 3 : -1, id == 2 ? 3 : -1, 0, 1) }; }
// rim: centro x e y, raio (em pixels) e força da borda acesa do horizonte
fragment float4 brainCompose(Quad in [[stage_in]], texture2d<float> t [[texture(0)]], constant float4 &rim [[buffer(0)]]) {
  float4 c = t.read(uint2(in.position.xy)); c.rgb *= c.a;
  if (rim.w > .01) {
    float2 v = in.position.xy - rim.xy; float d = (length(v) - rim.z) / rim.z, side = 1 - smoothstep(.25, .8, abs(v.x) / rim.z);
    float glow = d > 0 ? exp(-d * 34) * .5 + exp(-d * 260) * .7 : exp(d * 13) * .3 + exp(d * 260) * .7;
    float a = glow * side * rim.w; c = float4(c.rgb + float3(.447, .875, 1) * a, min(1., c.a + a));
  }
  return c;
}
