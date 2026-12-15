// Mise en forme du rapport pour le terminal (français).

const nf = (d) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: 0 })

/** Valeur arrondie à 2 chiffres significatifs (entier au-delà de 100). */
export function sigNum(x, digits = 2) {
  if (!Number.isFinite(x) || x === 0) return 0
  const a = Math.abs(x)
  if (a >= 100) return Math.round(x)
  const d = Math.max(0, digits - 1 - Math.floor(Math.log10(a)))
  return Number(x.toFixed(d))
}

/**
 * Nombre à la française. Le séparateur de milliers reste l'espace fine
 * insécable (U+202F) : l'espace normale est réservée à la séparation
 * nombre / unité.
 */
export function sig(x, digits = 2) {
  const v = sigNum(x, digits)
  const a = Math.abs(v)
  const d = a >= 100 || a === 0 ? 0 : Math.max(0, digits - 1 - Math.floor(Math.log10(a)))
  return nf(d).format(v)
}

/** Choisit l'unité après arrondi : 999,7 g → « 1 kg », pas « 1 000 g ». */
function scaled(x, steps) {
  let i = 0
  while (i < steps.length - 1 && Math.abs(x) >= steps[i + 1][0]) i++
  while (i < steps.length - 1 && Math.abs(sigNum(x / steps[i][0])) >= steps[i + 1][0] / steps[i][0]) i++
  return `${sig(x / steps[i][0])} ${steps[i][1]}`
}

export const energy = (wh) => scaled(wh, [[1, 'Wh'], [1e3, 'kWh'], [1e6, 'MWh']])
export const co2 = (g) => scaled(g, [[1, 'g CO₂e'], [1e3, 'kg CO₂e'], [1e6, 't CO₂e']])
export const water = (l) => scaled(l, [[1e-3, 'mL'], [1, 'L'], [1e3, 'm³']])
const distance = (km) => scaled(km, [[1e-3, 'm'], [1, 'km']])

export function duration(hours) {
  const s = Math.round(hours * 3600)
  if (s < 60) return `${Math.max(1, s)} s`
  const min = Math.round(hours * 60)
  if (min < 60) return `${min} min`
  if (min < 24 * 60) {
    const h = Math.floor(min / 60)
    const m = min % 60
    return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`
  }
  const days = hours / 24
  return sigNum(days) < 60 ? plural(days, 'jour', 'jours') : `${sig(days / 30.4)} mois`
}

// En français, le pluriel commence à 2 (« 1,5 cycle »), sur la valeur affichée.
function plural(n, one, many) {
  return `${sig(n)} ${Math.abs(sigNum(n)) >= 2 ? many : one}`
}

/** Date courte ; une clé de jour « AAAA-MM-JJ » est lue en heure locale. */
export function shortDate(v) {
  const d = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00`) : new Date(v)
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
}

/** Phrase d'équivalence, sans icône. */
export function comparisonText(c) {
  switch (c.kind) {
    case 'car':
      return `${distance(c.km)} en voiture thermique`
    case 'device':
      return `${c.label} ${duration(c.hours)}`
    case 'washing':
      return plural(c.cycles, 'cycle de lave-linge', 'cycles de lave-linge')
    case 'phone':
      return `${plural(c.charges, 'recharge', 'recharges')} de smartphone`
    case 'water':
      if (c.unit === 'glass') return plural(c.count, "verre d'eau", "verres d'eau")
      if (c.unit === 'bottle') return plural(c.count, "bouteille d'eau de 1,5 L", "bouteilles d'eau de 1,5 L")
      return plural(c.count, 'douche de 5 min', 'douches de 5 min')
    default:
      return ''
  }
}

/** « 2,6 – 48 kg CO₂e » : l'unité n'est écrite qu'une fois quand elle est commune. */
export function rangeText(x, f) {
  const a = f(x.low)
  const b = f(x.high)
  const cut = (s) => [s.slice(0, s.indexOf(' ')), s.slice(s.indexOf(' ') + 1)]
  const [na, ua] = cut(a)
  const [, ub] = cut(b)
  return ua === ub ? `${na} – ${b}` : `${a} – ${b}`
}

function colors(enabled) {
  const w = (code) => (s) => (enabled ? `\x1b[${code}m${s}\x1b[0m` : s)
  return { bold: w('1'), dim: w('2'), green: w('32'), cyan: w('36'), yellow: w('33') }
}

const SPARK = '▁▂▃▄▅▆▇█'

function bar(frac, width = 20) {
  const n = Math.round(Math.max(0, Math.min(1, frac)) * width)
  return '█'.repeat(n) + '░'.repeat(width - n)
}

/** Rapport texte complet. */
export function renderText(r, { color = false } = {}) {
  const c = colors(color)
  const t = r.totals
  const L = []
  const range = (x, f) => c.dim(`(${rangeText(x, f)})`)

  L.push(c.bold(`🌍 Empreinte de tes sessions Claude · ${r.period.label}`))
  const span = r.period.from ? `${shortDate(r.period.from)} → ${shortDate(r.period.to)} · ` : ''
  L.push(c.dim(`   ${span}${t.sessions} session${t.sessions > 1 ? 's' : ''} · ${nf(0).format(t.calls)} appels`))
  if (!t.calls) {
    L.push('', '   Aucun appel Claude sur cette période.')
    return L.join('\n')
  }
  L.push('')
  const row = (label, val, rng) => `   ${label.padEnd(10)}${c.bold(val.padEnd(14))}${rng}`
  L.push(row('Climat', co2(t.co2eG.central), range(t.co2eG, co2)))
  L.push(row('Énergie', energy(t.energyWh.central), range(t.energyWh, energy)))
  L.push(row('Eau', water(t.waterL.central), range(t.waterL, water)))
  L.push('')
  L.push(c.bold("   C'est comme…"))
  for (const k of r.comparisons) L.push(`   ${k.icon}  ${comparisonText(k)}`)

  L.push('')
  L.push(c.bold("   D'où vient l'énergie"))
  const s = t.share
  const parts = [
    ['Contexte relu (cache)', s.cacheRead + s.context],
    ['Contexte écrit en cache', s.cacheWrite + s.input],
    ['Texte généré', s.output],
    ['Recherches web', s.web],
  ].filter(([, v]) => v >= 0.005)
  for (const [label, v] of parts) L.push(`   ${label.padEnd(24)}${c.cyan(bar(v))} ${String(Math.round(v * 100)).padStart(3)} %`)

  if (r.byDay.length > 1) {
    const max = Math.max(...r.byDay.map((d) => d.co2eG))
    const spark = r.byDay.map((d) => (d.calls ? SPARK[Math.min(7, Math.floor((d.co2eG / (max || 1)) * 7.999))] : '·')).join('')
    const top = r.byDay.reduce((a, b) => (b.co2eG > a.co2eG ? b : a))
    L.push('')
    L.push(c.bold('   Par jour  ') + c.green(spark) + c.dim(`  max ${co2(top.co2eG)} le ${shortDate(top.day)}`))
  }

  if (r.sessions.length > 1) {
    L.push('')
    L.push(c.bold('   Sessions les plus lourdes'))
    for (const x of r.sessions.slice(0, 5)) {
      L.push(`   ${co2(x.co2eG).padStart(13)}  ${x.title}  ${c.dim(`${x.project} · ${shortDate(x.first)}`)}`)
    }
  }

  if (r.byModel.length > 1) {
    L.push('')
    L.push(c.bold('   Par modèle'))
    const tot = r.byModel.reduce((a, m) => a + m.co2eG, 0) || 1
    for (const m of r.byModel.slice(0, 5)) L.push(`   ${m.model.padEnd(24)}${co2(m.co2eG).padStart(13)}  ${c.dim(`${Math.round((m.co2eG / tot) * 100)} %`)}`)
  }

  if (r.tips.length) {
    L.push('')
    for (const tip of r.tips) L.push(`   ${c.yellow('➜')} ${tip}`)
  }
  L.push('')
  L.push(c.dim('   Estimation : valeur centrale (intervalle 5–95 %), inférence seule : l\'entraînement du modèle'))
  L.push(c.dim('   ajouterait de l\'ordre de 50 %. Méthode et sources : empreinte methode'))
  return L.join('\n')
}

/** Version courte, une ligne (pour une barre d'état ou un hook). */
export function renderLine(r) {
  const t = r.totals
  if (!t.calls) return '🌍 0 g CO₂e'
  const car = r.comparisons.find((k) => k.kind === 'car')
  return `🌍 ${co2(t.co2eG.central)} · ${energy(t.energyWh.central)} · ${water(t.waterL.central)} ≈ ${comparisonText(car)}`
}
