// Construit le rapport (données seules, sans mise en forme).

import { addCall, centralParams, compute, estimate, modelClass } from './footprint.mjs'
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

  const report = {
    tool: 'claude-empreinte',
    coefficientsVersion: coeffs.version,
    period: {
      label: period.label,
      from: (period.from ?? (calls[0] ? new Date(calls[0].ts) : undefined))?.toISOString(),
      to: (period.to ?? new Date()).toISOString(),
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
    comparisons: comparisons(est, coeffs.comparisons),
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

/** Équivalences parlantes, calculées sur la valeur centrale. */
export function comparisons(est, c) {
  const wh = est.energyWh.central
  const g = est.co2eG.central
  const l = est.waterL.central
  const out = []

  out.push({ kind: 'car', icon: '🚗', km: g / c.car_g_per_km })

  const devices = [
    ['kettle', '🫖', 'une bouilloire allumée'],
    ['microwave', '🍲', 'un micro-ondes allumé'],
    ['oven', '🔥', 'un four électrique allumé'],
    ['tv', '📺', 'une télé allumée'],
    ['laptop', '💻', 'un ordinateur portable allumé'],
    ['led', '💡', 'une ampoule LED allumée'],
  ]
  const fits = (h) => h >= 3 / 60 && h <= 12
  let dev = devices.find(([k]) => fits(wh / c.devices_w[k]))
  if (!dev) dev = wh / c.devices_w.kettle > 12 ? null : devices.at(-1)
  if (dev) out.push({ kind: 'device', icon: dev[1], device: dev[0], label: dev[2], watts: c.devices_w[dev[0]], hours: wh / c.devices_w[dev[0]] })
  else out.push({ kind: 'washing', icon: '🧺', cycles: wh / c.washing_cycle_wh })

  out.push({ kind: 'phone', icon: '📱', charges: wh / c.phone_charge_wh })

  if (l < 24 * c.glass_l) out.push({ kind: 'water', icon: '🥛', unit: 'glass', count: l / c.glass_l })
  else if (l < c.shower_l) out.push({ kind: 'water', icon: '🧴', unit: 'bottle', count: l / c.bottle_l })
  else out.push({ kind: 'water', icon: '🚿', unit: 'shower', count: l / c.shower_l })
  return out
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
