// Construit le rapport (données seules, sans mise en forme).

import { addCall, centralParams, compute, estimate, modelClass, mulberry32 } from './footprint.mjs'
import { projectName, sessionTitle } from './transcripts.mjs'

/**
 * @param {object[]} calls  appels déjà filtrés sur la période
 * @param {Map} sessions    métadonnées des sessions
 * @param {object} coeffs   data/coefficients.json
 * @param {{ label: string, from?: Date, to?: Date }} period
 */
export function buildReport(calls, sessions, coeffs, period) {
  const p = centralParams(coeffs)
  const all = {}
  const byDay = new Map()
  const bySession = new Map()
  const byModel = new Map()
  const tokens = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }
  let maxCtx = 0
  let ctxSum = 0

  for (const c of calls) {
    addCall(all, c)
    for (const k of Object.keys(tokens)) tokens[k] += c[k]
    const ctx = c.input + c.cacheWrite + c.cacheRead
    ctxSum += ctx
    if (ctx > maxCtx) maxCtx = ctx
    bucket(byDay, dayKey(c.ts), c)
    const s = bucket(bySession, c.sessionId, c)
    s.maxCtx = Math.max(s.maxCtx ?? 0, ctx)
    s.first = Math.min(s.first ?? Infinity, c.ts)
    s.last = Math.max(s.last ?? 0, c.ts)
    s.cwd ||= c.cwd
    bucket(byModel, c.model, c)
  }

  const est = estimate(all, coeffs)
  const central = (b) => compute(b.agg, p)

  // Tous les jours calendaires de la période, y compris ceux sans activité.
  const days = []
  if (calls.length) {
    const start = new Date(period.from && period.from.getTime() > 0 ? period.from : calls[0].ts)
    start.setHours(0, 0, 0, 0)
    const lastDay = dayKey(Math.max(calls.at(-1).ts, period.to ? period.to.getTime() : 0))
    for (let d = start; days.length < 3700; d.setDate(d.getDate() + 1)) {
      const day = dayKey(d.getTime())
      const b = byDay.get(day)
      days.push(b ? { day, calls: b.calls, ...pickMain(central(b)) } : { day, calls: 0, energyWh: 0, co2eG: 0, waterL: 0 })
      if (day >= lastDay) break
    }
  }

  const sessionRows = [...bySession.entries()]
    .map(([id, b]) => {
      const meta = sessions.get(id) ?? { id }
      return {
        id,
        title: sessionTitle(meta),
        project: projectName(meta.cwd || b.cwd),
        first: b.first,
        last: b.last,
        calls: b.calls,
        maxContext: b.maxCtx,
        ...pickMain(central(b)),
      }
    })
    .sort((a, b) => b.co2eG - a.co2eG)

  const models = [...byModel.entries()]
    .map(([model, b]) => ({ model, class: modelClass(model), calls: b.calls, ...pickMain(central(b)) }))
    .sort((a, b) => b.co2eG - a.co2eG)

  const from = period.from ?? (calls[0] ? new Date(calls[0].ts) : undefined)
  const to = period.to ?? new Date()
  const seed = seedOf([period.label, from ? dayKey(from.getTime()) : '', dayKey(to.getTime()), ...[...bySession.keys()].sort()])

  const report = {
    tool: 'claude-empreinte',
    coefficientsVersion: coeffs.version,
    period: {
      label: period.label,
      from: from?.toISOString(),
      to: to.toISOString(),
    },
    totals: {
      calls: calls.length,
      sessions: bySession.size,
      tokens,
      avgContext: calls.length ? ctxSum / calls.length : 0,
      maxContext: maxCtx,
      energyWh: est.energyWh,
      co2eG: est.co2eG,
      waterL: est.waterL,
      share: est.share,
    },
    comparisons: comparisons(est, coeffs.comparisons, seed),
    byDay: days,
    byModel: models,
    sessions: sessionRows,
  }
  report.tips = tips(report, p)
  return report
}

function bucket(map, key, call) {
  let b = map.get(key)
  if (!b) map.set(key, (b = { agg: {}, calls: 0 }))
  addCall(b.agg, call)
  b.calls += 1
  return b
}

const pickMain = (r) => ({ energyWh: r.energyWh, co2eG: r.co2eG, waterL: r.waterL })

export function dayKey(ts) {
  const d = new Date(ts)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// La voiture thermique ouvre toujours le bloc ; c'est aussi la seule équivalence de la barre d'état.
const ANCHOR = 'car'
const TOTAL = { co2e: 'co2eG', energy: 'energyWh', water: 'waterL' }
// Lignes après la voiture : énergie, eau, puis une équivalence CO₂e libre.
const SLOTS = ['energy', 'water', 'co2e']

/**
 * Équivalences parlantes, calculées sur la valeur centrale, tirées de cfg.catalog.
 * Hors voiture, les trois lignes viennent de thèmes distincts. On garde les combinaisons dont
 * l'écart total à la plage de lisibilité (en log) est minimal : 0 dès qu'une combinaison lisible
 * existe, sinon chaque ligne est la candidate la plus proche de sa plage. Le tirage parmi elles
 * est pseudo-aléatoire, reproductible pour une même graine.
 */
export function comparisons(est, cfg, seed = 0) {
  const quantity = (e) => est[TOTAL[e.dimension]].central / e.value
  const line = ({ readable, ...e }) => ({ ...e, quantity: quantity(e) })
  const anchor = cfg.catalog.find((e) => e.id === ANCHOR)
  const pools = SLOTS.map((dim) =>
    cfg.catalog.filter((e) => e.id !== ANCHOR && e.dimension === dim).map((e) => ({ e, gap: gap(quantity(e), rangeOf(e, cfg)) })),
  )

  const combos = []
  for (const a of pools[0]) {
    for (const b of pools[1]) {
      if (b.e.theme === a.e.theme) continue
      for (const c of pools[2]) {
        if (c.e.theme === a.e.theme || c.e.theme === b.e.theme) continue
        combos.push({ picks: [a.e, b.e, c.e], gap: a.gap + b.gap + c.gap })
      }
    }
  }
  const best = Math.min(...combos.map((x) => x.gap))
  let pool = combos.filter((x) => x.gap <= best + 1e-9).map((x) => x.picks)

  // Le thème de la ligne libre est tiré d'abord, pour que chaque univers tourne à parts égales.
  const rnd = mulberry32(seed)
  const pick = (values) => values[Math.floor(rnd() * values.length)]
  const free = SLOTS.length - 1
  const theme = pick(unique(pool.map((p) => p[free].theme)))
  pool = pool.filter((p) => p[free].theme === theme)
  for (let i = 0; i < SLOTS.length; i++) {
    const id = pick(unique(pool.map((p) => p[i].id)))
    pool = pool.filter((p) => p[i].id === id)
  }
  return [anchor, ...(pool[0] ?? [])].filter(Boolean).map(line)
}

const rangeOf = (e, cfg) => e.readable ?? cfg.readable[e.form === 'duration' ? 'duration' : 'count']

/** Écart (en log) entre une quantité et une plage ; 0 si elle est dedans. */
function gap(q, { min, max }) {
  if (!(q > 0)) return Infinity
  if (q < min) return Math.log(min / q)
  if (q > max) return Math.log(q / max)
  return 0
}

const unique = (values) => [...new Set(values)]

/** Graine du tirage : même périmètre (période au jour près, sessions), même rapport. */
function seedOf(parts) {
  let h = 0x811c9dc5
  for (const ch of parts.join('\n')) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193)
  return h >>> 0
}

function tips(r, p) {
  const t = []
  const s = r.totals.share
  const reread = s.cacheRead + s.context
  if (reread > 0.35 && r.totals.avgContext > 60_000) {
    t.push(
      `Le contexte relu à chaque appel pèse ${pct(reread)} de l'énergie (contexte moyen ${kTok(r.totals.avgContext)}). ` +
        `Une session par tâche (/clear ou nouveau fil) réduit ce poste d'autant plus que les sessions sont longues.`,
    )
  }
  if (s.cacheWrite > 0.2) {
    t.push(
      `Les écritures de cache pèsent ${pct(s.cacheWrite)} : reprendre un vieux fil après plus d'une heure, changer de modèle en cours de route ` +
        `ou ajouter de gros résultats d'outils (fichiers entiers, logs) réécrit tout le contexte.`,
    )
  }
  const heavy = r.byModel.filter((m) => m.class === 'opus' || m.class === 'fable').reduce((a, m) => a + m.co2eG, 0)
  const total = r.byModel.reduce((a, m) => a + m.co2eG, 0)
  if (total > 0 && heavy / total > 0.8 && p.e_out.sonnet > 0) {
    const ratio = p.e_out.opus / p.e_out.sonnet
    t.push(
      `${pct(heavy / total)} de l'empreinte vient d'Opus/Fable. Sonnet consomme environ ${ratio.toFixed(1).replace('.', ',')}× moins par token : ` +
        `pour les tâches simples, /model sonnet (ou un sous-agent Haiku pour explorer le code).`,
    )
  }
  return t.slice(0, 2)
}

const pct = (x) => `${Math.round(x * 100)} %`
const kTok = (n) => `${Math.round(n / 1000)} k tokens`
