// Modèle d'estimation : fonctions pures, sans I/O.
// Les tokens d'un appel sont convertis en « équivalents tokens de sortie »
// (avec un surcoût qui croît avec la longueur du contexte), multipliés par
// l'énergie d'un token de sortie du modèle, puis par les facteurs serveur
// (overhead), data center (PUE), électricité (gCO2e/kWh), fabrication du
// matériel et eau. Formule et sources : METHODOLOGY.md. Les bornes viennent d'un tirage
// Monte-Carlo sur les incertitudes de chaque coefficient (intervalle 5–95 %).

export const CLASSES = ['haiku', 'sonnet', 'opus', 'fable']

/** Classe de modèle à partir de son identifiant (claude-opus-5-5 → opus). */
export function modelClass(model) {
  const m = String(model ?? '').toLowerCase()
  if (m.includes('fable') || m.includes('mythos')) return 'fable'
  for (const c of ['opus', 'sonnet', 'haiku']) if (m.includes(c)) return c
  return null
}

export function emptyTally() {
  return { calls: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, outCtx: 0, inCtx: 0, webSearches: 0 }
}

/**
 * Ajoute un appel à un agrégat { "opus|standard": tally, ... }.
 * outCtx = Σ output × L et inCtx = Σ (input + cacheWrite) × L, où L est la
 * taille du contexte de l'appel : ils servent au terme « contexte long »
 * f(L) = 1 + L / L_ref (chaque token traité relit le cache KV de tout le contexte).
 */
export function addCall(agg, call) {
  const cls = modelClass(call.model) ?? 'opus'
  const key = `${cls}|${call.speed === 'fast' ? 'fast' : 'standard'}`
  const t = (agg[key] ??= emptyTally())
  const ctx = call.input + call.cacheWrite + call.cacheRead
  t.calls += 1
  t.input += call.input
  t.cacheWrite += call.cacheWrite
  t.cacheRead += call.cacheRead
  t.output += call.output
  t.outCtx += call.output * ctx
  t.inCtx += (call.input + call.cacheWrite) * ctx
  t.webSearches += call.webSearches ?? 0
  return agg
}

export function mergeAgg(into, from) {
  for (const [k, t] of Object.entries(from)) {
    const d = (into[k] ??= emptyTally())
    for (const f of Object.keys(d)) d[f] += t[f]
  }
  return into
}

/** Jeu de paramètres « central » (une seule valeur par coefficient). */
export function centralParams(coeffs) {
  return pick(coeffs.params, (r) => r.central)
}

function pick(params, f) {
  const out = {}
  for (const [k, v] of Object.entries(params)) {
    out[k] = isRange(v) ? f(v) : pick(v, f)
  }
  return out
}

const isRange = (v) => v && typeof v === 'object' && 'central' in v

/**
 * Calcul déterministe pour un jeu de paramètres plat.
 * Renvoie l'énergie (Wh, au compteur du data center), le CO2e (g), l'eau (L)
 * et la part d'énergie de chaque poste.
 */
export function compute(agg, p) {
  const parts = { output: 0, context: 0, input: 0, cacheWrite: 0, cacheRead: 0, web: 0 }
  for (const [key, t] of Object.entries(agg)) {
    const [cls, speed] = key.split('|')
    const e = p.e_out[cls] * (speed === 'fast' ? p.speed_fast : 1)
    // E_accel = e_out × [(output + w_in × (input + cache_write)) × (1 + L/L_ref) + w_cr × cache_read]
    parts.output += e * t.output
    parts.input += e * p.w_in * t.input
    parts.cacheWrite += e * p.w_in * t.cacheWrite
    parts.context += (e * (t.outCtx + p.w_in * t.inCtx)) / p.l_ref[cls]
    parts.cacheRead += e * p.w_cr * t.cacheRead
    parts.web += (p.web_search_wh ?? 0) * t.webSearches
  }
  const accelWh = parts.output + parts.context + parts.input + parts.cacheWrite + parts.cacheRead
  const serverWh = accelWh * p.overhead + parts.web
  const facilityWh = serverWh * p.pue
  const co2eG = (facilityWh / 1000) * (p.grid_g_per_kwh + p.embodied_g_per_kwh)
  const waterL = (serverWh / 1000) * p.wue_onsite_l_per_kwh + (facilityWh / 1000) * p.water_offsite_l_per_kwh
  const share = {}
  const tot = accelWh + parts.web / p.overhead || 1
  for (const [k, v] of Object.entries(parts)) share[k] = (k === 'web' ? v / p.overhead : v) / tot
  return { energyWh: facilityWh, co2eG, waterL, share }
}

/**
 * Estimation avec bornes. Chaque coefficient suit une loi log-normale
 * asymétrique calée sur (low, central, high) = (P5, médiane, P95).
 * Convention : `low` est toujours le côté « moindre impact » (pour L_ref,
 * c'est donc la plus grande valeur).
 */
export function estimate(agg, coeffs, { samples = 4000, seed = 42 } = {}) {
  const central = compute(agg, centralParams(coeffs))
  const rnd = mulberry32(seed)
  const draws = { energyWh: [], co2eG: [], waterL: [] }
  for (let i = 0; i < samples; i++) {
    const shared = { e_out: gauss(rnd), l_ref: gauss(rnd) }
    const p = pickSample(coeffs.params, rnd, shared)
    const r = compute(agg, p)
    draws.energyWh.push(r.energyWh)
    draws.co2eG.push(r.co2eG)
    draws.waterL.push(r.waterL)
  }
  const out = { share: central.share }
  for (const k of ['energyWh', 'co2eG', 'waterL']) {
    const s = draws[k].sort((a, b) => a - b)
    out[k] = { central: central[k], low: quantile(s, 0.05), high: quantile(s, 0.95) }
  }
  return out
}

// Les coefficients d'un même groupe (e_out, l_ref) partagent un tirage :
// si on sous-estime Opus, on sous-estime probablement Sonnet aussi.
function pickSample(params, rnd, shared, group = '') {
  const out = {}
  for (const [k, v] of Object.entries(params)) {
    if (isRange(v)) out[k] = sampleRange(v, group in shared ? shared[group] : gauss(rnd))
    else out[k] = pickSample(v, rnd, shared, k)
  }
  return out
}

const Z95 = 1.6448536269514722

export function sampleRange({ low, central, high }, z) {
  // Côté haut : on s'écarte vers `high`, côté bas vers `low`, de |z| / 1,645 fois l'écart.
  const bound = z >= 0 ? high : low
  const k = Math.abs(z) / Z95
  if (bound === central) return central
  if (central > 0 && bound > 0) return central * Math.exp(k * Math.log(bound / central))
  return Math.max(0, central + k * (bound - central))
}

function quantile(sorted, q) {
  if (!sorted.length) return 0
  const i = (sorted.length - 1) * q
  const lo = Math.floor(i)
  const hi = Math.ceil(i)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo)
}

export function mulberry32(a) {
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function gauss(rnd) {
  let u = 0
  while (u === 0) u = rnd()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd())
}
