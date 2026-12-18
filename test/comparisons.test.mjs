// Équivalences du rapport (« C'est comme… ») : catalogue, sélection, variété reproductible.
//
// Contrat attendu (voir le ticket #1) :
// - data/coefficients.json → comparisons = { readable: { count: {min, max}, duration: {min, max} }, catalog: [entrée…] }
// - entrée : { id, dimension: 'co2e'|'energy'|'water', theme, form: 'count'|'duration'|'distance',
//             value (g CO₂e, Wh ou L par unité), unit, icon, one, many (gabarits avec {n}), source,
//             estimate?: true, readable?: {min, max} }
// - quantity = total de la dimension / value ; durée en heures, distance en km.
// - comparisons(est, cfg, seed) dans src/report.mjs renvoie [voiture, énergie, eau, CO₂e libre].
// - comparisonText({ ...entrée, quantity }) remplace {n} par la quantité mise en forme.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { comparisonText, renderText, sigNum } from '../src/format.mjs'
import { renderHtml } from '../src/html.mjs'
import { buildReport, comparisons } from '../src/report.mjs'
import { readUsage } from '../src/transcripts.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const FIX = join(HERE, 'fixtures')
const BIN = join(ROOT, 'bin', 'empreinte.mjs')
const ENV = { ...process.env, CLAUDE_CONFIG_DIR: FIX, CLAUDE_CODE_SESSION_ID: '' }

const REAL = JSON.parse(readFileSync(join(ROOT, 'data', 'coefficients.json'), 'utf8'))
const CFG = REAL.comparisons
const CATALOG = Array.isArray(CFG?.catalog) ? CFG.catalog : []
const THEMES = ['alimentation', 'habillement', 'numerique', 'transport', 'maison', 'eau']
const DIMENSIONS = ['co2e', 'energy', 'water']
const TOTAL = { co2e: 'co2eG', energy: 'energyWh', water: 'waterL' }
const NBSP = '\u00a0'
const NNBSP = '\u202f'

const r = (central) => ({ low: central, central, high: central })
const est = (g, wh, l) => ({ co2eG: r(g), energyWh: r(wh), waterL: r(l) })
// Ordres de grandeur des vrais coefficients : ~380 g CO₂e et ~5 L d'eau par kWh.
const fromCo2 = (g) => est(g, g / 0.38, (g / 0.38) * 0.005)

// Coefficients simples (comme dans empreinte.test.mjs) : un appel Opus de N tokens de sortie
// donne 0,006 N Wh, 0,003 N g CO₂e et 0,016 N mL d'eau. Le catalogue est le vrai.
const TEST = {
  version: 'test',
  params: {
    e_out: { haiku: r(0.0005), sonnet: r(0.001), opus: r(0.002), fable: r(0.004) },
    w_in: r(0.5),
    w_cr: r(0.1),
    l_ref: { haiku: r(1e15), sonnet: r(1e15), opus: r(1e15), fable: r(1e15) },
    speed_fast: r(2),
    overhead: r(2),
    pue: r(1.5),
    grid_g_per_kwh: r(400),
    embodied_g_per_kwh: r(100),
    wue_onsite_l_per_kwh: r(1),
    water_offsite_l_per_kwh: r(2),
    web_search_wh: r(1),
  },
  comparisons: CFG,
}

const BASE = new Date('2026-12-18T12:00:00').getTime()
const DAY = 864e5

/** Un historique synthétique : 1e6 tokens de sortie → 6 kWh, 3 kg CO₂e, 16 L (coefficients TEST). */
function syntheticCalls(output = 1e6) {
  return [
    { ts: BASE - 3600e3, sessionId: 'aaaa-1', cwd: '/tmp/demo', model: 'claude-opus-5-5', speed: 'standard', input: 0, cacheWrite: 0, cacheRead: 0, output: output / 2, webSearches: 0, subagent: false },
    { ts: BASE - 1800e3, sessionId: 'bbbb-2', cwd: '/tmp/demo', model: 'claude-opus-5-5', speed: 'standard', input: 0, cacheWrite: 0, cacheRead: 0, output: output / 2, webSearches: 0, subagent: false },
  ]
}
const SESSIONS = new Map([
  ['aaaa-1', { id: 'aaaa-1', cwd: '/tmp/demo', customTitle: 'Une', aiTitle: '', firstPrompt: '' }],
  ['bbbb-2', { id: 'bbbb-2', cwd: '/tmp/demo', customTitle: 'Deux', aiTitle: '', firstPrompt: '' }],
])
/** 30 derniers jours glissants : chaque période est décalée d'un jour. */
const sliding = (i) => ({ label: '30 derniers jours', from: new Date(BASE - 30 * DAY + i * DAY), to: new Date(BASE + i * DAY) })

const catalog = () => {
  assert.ok(CATALOG.length > 0, 'data/coefficients.json doit décrire les équivalences dans comparisons.catalog')
  return CATALOG
}
const byId = (id, cfg = CFG) => cfg.catalog.find((e) => e.id === id)
const findByLabel = (part) => {
  const e = catalog().find((x) => x.one?.includes(part))
  assert.ok(e, `aucune entrée du catalogue dont le libellé contient « ${part} »`)
  return e
}
const rangeOf = (e, cfg) => e.readable ?? cfg.readable[e.form === 'duration' ? 'duration' : 'count']
/** Écart (en log) entre une quantité et la plage de lisibilité de l'entrée ; 0 si lisible. */
function gap(e, q, cfg) {
  const { min, max } = rangeOf(e, cfg)
  if (q < min) return Math.log(min / q)
  if (q > max) return Math.log(q / max)
  return 0
}
const text = (e, quantity) => comparisonText({ ...e, quantity })
const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch])

/**
 * Vérifie une sélection : 4 lignes (voiture, énergie, eau, CO₂e libre), thèmes distincts hors voiture,
 * quantité = total / valeur unitaire, et chaque ligne hors voiture lisible ou, à défaut, la plus proche
 * de la plage parmi les candidates compatibles (même dimension, thème libre).
 */
function checkSelection(out, totals, cfg = CFG, ctx = '') {
  assert.equal(out.length, 4, `${ctx} : 4 équivalences attendues, obtenu ${out.map((c) => c.id)}`)
  assert.equal(out[0].id, 'car', `${ctx} : la voiture en première ligne`)
  assert.equal(out[1].dimension, 'energy', `${ctx} : 2e ligne énergie`)
  assert.equal(out[2].dimension, 'water', `${ctx} : 3e ligne eau`)
  assert.equal(out[3].dimension, 'co2e', `${ctx} : 4e ligne CO₂e libre`)
  assert.equal(new Set(out.map((c) => c.id)).size, 4, `${ctx} : 4 équivalences distinctes ${out.map((c) => c.id)}`)
  const themes = out.slice(1).map((c) => c.theme)
  assert.equal(new Set(themes).size, 3, `${ctx} : thèmes hors voiture distincts ${themes}`)
  for (const c of out) {
    const e = byId(c.id, cfg)
    assert.ok(e, `${ctx} : ${c.id} vient du catalogue`)
    assert.equal(c.dimension, e.dimension)
    assert.equal(c.theme, e.theme)
    const expected = totals[TOTAL[e.dimension]].central / e.value
    assert.ok(Number.isFinite(c.quantity) && c.quantity > 0, `${ctx} : quantité de ${c.id} = ${c.quantity}`)
    assert.ok(Math.abs(c.quantity - expected) <= 1e-9 * expected, `${ctx} : ${c.id} = total ${e.dimension} / ${e.value}`)
    const t = comparisonText(c)
    assert.ok(t && !/NaN|undefined|\{n\}|Infinity/.test(t), `${ctx} : texte de ${c.id} : « ${t} »`)
    if (e.form !== 'duration') assert.notEqual(sigNum(c.quantity), 0, `${ctx} : ${c.id} ne s'affiche pas « 0 »`)
  }
  for (const [i, c] of out.entries()) {
    if (i === 0) continue
    const others = out.slice(1).filter((x) => x !== c).map((x) => x.theme)
    const pool = cfg.catalog.filter((e) => e.id !== 'car' && e.dimension === c.dimension && !others.includes(e.theme))
    const best = Math.min(...pool.map((e) => gap(e, c.quantity * (byId(c.id, cfg).value / e.value), cfg)))
    assert.ok(
      gap(byId(c.id, cfg), c.quantity, cfg) <= best + 1e-9,
      `${ctx} : ${c.id} (${c.quantity}) doit être lisible, ou la candidate la plus proche de la plage`,
    )
  }
}

// ---------------------------------------------------------------- Catalogue

test('catalogue : au moins 10 équivalences CO₂e hors voiture sur 4 thèmes (dont le steak de bœuf), 6 énergie et 4 eau', () => {
  const cat = catalog()
  const co2e = cat.filter((e) => e.dimension === 'co2e' && e.id !== 'car')
  assert.ok(co2e.length >= 10, `CO₂e hors voiture : ${co2e.length}`)
  assert.ok(new Set(co2e.map((e) => e.theme)).size >= 4, `thèmes CO₂e : ${[...new Set(co2e.map((e) => e.theme))]}`)
  assert.ok(
    co2e.some((e) => e.theme === 'alimentation' && /steak de bœuf/.test(e.one)),
    'le steak de bœuf figure dans le thème alimentation',
  )
  assert.ok(cat.filter((e) => e.dimension === 'energy').length >= 6, 'au moins 6 équivalences énergie')
  assert.ok(cat.filter((e) => e.dimension === 'water').length >= 4, 'au moins 4 équivalences eau')
  assert.equal(new Set(cat.map((e) => e.id)).size, cat.length, 'identifiants uniques')
})

test('catalogue : la voiture thermique est une entrée CO₂e de 142 g/km', () => {
  const car = byId('car', { catalog: catalog() })
  assert.ok(car, "entrée d'id « car »")
  assert.equal(car.dimension, 'co2e')
  assert.equal(car.form, 'distance')
  assert.equal(car.unit, 'km')
  assert.equal(car.value, 142)
  assert.equal(car.icon, '🚗')
})

test('catalogue : chaque entrée porte un thème connu et des champs complets', () => {
  for (const e of catalog()) {
    assert.ok(THEMES.includes(e.theme), `${e.id} : thème « ${e.theme} »`)
    assert.ok(DIMENSIONS.includes(e.dimension), `${e.id} : dimension « ${e.dimension} »`)
    assert.ok(['count', 'duration', 'distance'].includes(e.form), `${e.id} : forme « ${e.form} »`)
    assert.ok(typeof e.id === 'string' && e.id, 'id')
    assert.ok(Number.isFinite(e.value) && e.value > 0, `${e.id} : valeur unitaire`)
    assert.ok(typeof e.unit === 'string' && e.unit, `${e.id} : unité`)
    assert.ok(typeof e.icon === 'string' && e.icon, `${e.id} : icône`)
    assert.ok(typeof e.one === 'string' && e.one.includes('{n}'), `${e.id} : libellé singulier avec {n}`)
  }
  for (const k of ['count', 'duration']) {
    const b = CFG.readable?.[k]
    assert.ok(b && b.min > 0 && b.max > b.min, `plage de lisibilité par défaut « ${k} »`)
  }
})

test("catalogue : aucune équivalence eau n'utilise l'eau virtuelle d'un aliment ou d'un produit", () => {
  const water = catalog().filter((e) => e.dimension === 'water')
  assert.ok(water.length > 0)
  for (const e of water) assert.equal(e.theme, 'eau', `${e.id} : une équivalence eau reste dans le thème eau`)
  for (const e of catalog().filter((x) => ['alimentation', 'habillement'].includes(x.theme))) {
    assert.equal(e.dimension, 'co2e', `${e.id} : un aliment ou un vêtement sert d'équivalence CO₂e uniquement`)
  }
})

test('catalogue : chaque entrée a une source, reprise dans le tableau « Comparaisons » de METHODOLOGY.md', () => {
  const md = readFileSync(join(ROOT, 'METHODOLOGY.md'), 'utf8')
  const start = md.indexOf('## Comparaisons')
  assert.ok(start >= 0, 'section Comparaisons')
  const end = md.indexOf('\n## ', start + 3)
  const section = md.slice(start, end < 0 ? undefined : end)
  for (const e of catalog()) {
    assert.ok(typeof e.source === 'string' && e.source.trim().length > 5, `${e.id} : source`)
    const line = section.split('\n').find((l) => l.startsWith('|') && l.includes(`\`${e.id}\``))
    assert.ok(line, `${e.id} : ligne du tableau « Comparaisons » citant \`${e.id}\``)
    // La ligne reprend la source de l'entrée : son URL quand elle en a une, et le reste de la
    // référence (organisme, base, hypothèse) tel qu'écrit dans le catalogue.
    const url = e.source.match(/https?:\/\/\S+/)?.[0]
    if (url) assert.ok(line.includes(`](${url})`), `${e.id} : la ligne cite l'URL ${url} en lien`)
    const reference = (url ? e.source.replace(url, '') : e.source).trim()
    if (reference) assert.ok(line.includes(reference), `${e.id} : la ligne reprend la référence « ${reference} »`)
    if (e.estimate) assert.match(line, /estimation/i, `${e.id} : valeur estimée signalée comme telle`)
    if (/estimation/i.test(e.source)) assert.equal(e.estimate, true, `${e.id} : source estimée → estimate: true`)
  }
})

test('catalogue : aucune équivalence ne convertit de l’énergie en CO₂e via un mix électrique', () => {
  for (const e of catalog()) {
    for (const k of Object.keys(e)) assert.doesNotMatch(k, /mix|grid|kwh|per_kwh/i, `${e.id} : champ ${k}`)
  }
  // À énergie et eau fixes, le CO₂e ne change aucune quantité énergie ou eau, et inversement :
  // chaque quantité vaut le total de sa dimension divisé par la valeur unitaire.
  for (const totals of [est(3, 6000, 16), est(300_000, 6000, 16), est(3000, 5, 16), est(3000, 6000, 0.02)]) {
    for (let seed = 0; seed < 20; seed++) checkSelection(comparisons(totals, CFG, seed), totals, CFG, `seed ${seed}`)
  }
})

test("catalogue : aucune liste codée en dur dans report.mjs, ni switch dans comparisonText()", () => {
  const fmt = readFileSync(join(ROOT, 'src', 'format.mjs'), 'utf8')
  const rep = readFileSync(join(ROOT, 'src', 'report.mjs'), 'utf8')
  const start = fmt.indexOf('export function comparisonText')
  assert.ok(start >= 0)
  const body = fmt.slice(start, fmt.indexOf('\n}\n', start))
  assert.doesNotMatch(body, /switch\s*\(/, 'pas de switch par type dans comparisonText()')
  for (const old of ['devices_w', 'glass_l', 'shower_l', 'phone_charge_wh', 'washing_cycle_wh', 'car_g_per_km']) {
    assert.ok(!rep.includes(old), `report.mjs ne lit plus ${old}`)
  }
  for (const e of catalog().filter((x) => x.id !== 'car')) {
    for (const src of [rep, fmt]) {
      assert.ok(!src.includes(`'${e.id}'`) && !src.includes(`"${e.id}"`), `${e.id} n'est pas codé en dur`)
      const label = e.one.replace('{n}', '').trim()
      assert.ok(!src.includes(label), `« ${label} » n'est pas codé en dur`)
    }
  }
})

// ---------------------------------------------------------------- Sélection

/** Catalogue factice : ids inédits, pour prouver que tout passe par les données. */
const FAKE = {
  readable: { count: { min: 0.5, max: 100 }, duration: { min: 0.05, max: 12 } },
  catalog: [
    { id: 'car', dimension: 'co2e', theme: 'transport', form: 'distance', value: 142, unit: 'km', icon: '🚗', one: '{n} en voiture thermique', many: '{n} en voiture thermique', source: 'test' },
    { id: 'grille-pain', dimension: 'energy', theme: 'maison', form: 'duration', value: 800, unit: 'h', icon: '🍞', one: 'un grille-pain allumé {n}', many: 'un grille-pain allumé {n}', source: 'test' },
    { id: 'arrosoir', dimension: 'water', theme: 'eau', form: 'count', value: 10, unit: 'arrosoir', icon: '🪴', one: `{n} arrosoir de 10${NBSP}L`, many: `{n} arrosoirs de 10${NBSP}L`, source: 'test' },
    { id: 'croissant', dimension: 'co2e', theme: 'alimentation', form: 'count', value: 100, unit: 'croissant', icon: '🥐', one: "l'empreinte de {n} croissant", many: "l'empreinte de {n} croissants", source: 'test' },
  ],
}

test('sélection : un catalogue factice aux ids inédits est sélectionné et formaté sans changer le code', () => {
  const totals = est(300, 400, 25)
  const out = comparisons(totals, FAKE, 1)
  assert.deepEqual(out.map((c) => c.id), ['car', 'grille-pain', 'arrosoir', 'croissant'])
  assert.deepEqual(out.map(comparisonText), [
    '2,1 km en voiture thermique',
    'un grille-pain allumé 30 min',
    `2,5 arrosoirs de 10${NBSP}L`,
    "l'empreinte de 3 croissants",
  ])
  assert.deepEqual(out.map((c) => c.icon), ['🚗', '🍞', '🪴', '🥐'])
})

test('sélection : 4 équivalences (voiture, énergie, eau, CO₂e libre) pour plusieurs ordres de grandeur', () => {
  for (const g of [2, 50, 500, 3000, 50_000]) {
    for (let seed = 0; seed < 30; seed++) checkSelection(comparisons(fromCo2(g), CFG, seed), fromCo2(g), CFG, `${g} g, seed ${seed}`)
  }
})

test('sélection : hors voiture, deux équivalences ne viennent jamais du même thème', () => {
  for (const g of [1, 2, 20, 200, 3000, 20_000, 50_000, 500_000]) {
    for (let seed = 0; seed < 100; seed++) {
      const out = comparisons(fromCo2(g), CFG, seed)
      const themes = out.filter((c) => c.id !== 'car').map((c) => c.theme)
      assert.equal(new Set(themes).size, themes.length, `${g} g, seed ${seed} : ${themes}`)
    }
  }
  // Une ligne libre lisible mais du même thème que l'énergie est écartée au profit d'un autre thème.
  const cfg = {
    ...FAKE,
    catalog: [
      ...FAKE.catalog.filter((e) => e.id !== 'croissant'),
      { id: 'canape', dimension: 'co2e', theme: 'maison', form: 'count', value: 100, unit: 'canapé', icon: '🛋️', one: "l'empreinte de {n} canapé", many: "l'empreinte de {n} canapés", source: 'test' },
      { id: 'repas', dimension: 'co2e', theme: 'alimentation', form: 'count', value: 1, unit: 'repas', icon: '🍽️', one: "l'empreinte de {n} repas", many: "l'empreinte de {n} repas", source: 'test' },
    ],
  }
  for (let seed = 0; seed < 30; seed++) assert.equal(comparisons(est(300, 400, 25), cfg, seed)[3].id, 'repas')
})

test('sélection : seules les candidates lisibles sont tirées quand il y en a', () => {
  const cfg = {
    ...FAKE,
    catalog: [
      ...FAKE.catalog.filter((e) => e.dimension !== 'energy'),
      { id: 'petit', dimension: 'energy', theme: 'maison', form: 'count', value: 10_000, unit: 'x', icon: '·', one: '{n} petit', many: '{n} petits', source: 'test' },
      { id: 'lisible-a', dimension: 'energy', theme: 'maison', form: 'count', value: 200, unit: 'x', icon: '·', one: '{n} a', many: '{n} a', source: 'test' },
      { id: 'lisible-b', dimension: 'energy', theme: 'maison', form: 'duration', value: 400, unit: 'h', icon: '·', one: 'b {n}', many: 'b {n}', source: 'test' },
      { id: 'grand', dimension: 'energy', theme: 'maison', form: 'count', value: 1, unit: 'x', icon: '·', one: '{n} grand', many: '{n} grands', source: 'test' },
      { id: 'trop-long', dimension: 'energy', theme: 'maison', form: 'duration', value: 10, unit: 'h', icon: '·', one: 'c {n}', many: 'c {n}', source: 'test' },
    ],
  }
  const seen = new Set()
  for (let seed = 0; seed < 50; seed++) {
    const line = comparisons(est(300, 1000, 25), cfg, seed)[1]
    assert.ok(['lisible-a', 'lisible-b'].includes(line.id), `seed ${seed} : ${line.id} n'est pas lisible`)
    seen.add(line.id)
  }
  assert.equal(seen.size, 2, 'le tirage varie entre les candidates lisibles')
  // Avec le vrai catalogue, à un total hebdomadaire typique (3 kg CO₂e, 7,9 kWh, 39 L), aucune ligne
  // n'a besoin du repli : chaque quantité est dans sa plage (nombre dans [min, max], durée en heures).
  let readableLines = 0
  for (let seed = 0; seed < 50; seed++) {
    const out = comparisons(fromCo2(3000), CFG, seed)
    checkSelection(out, fromCo2(3000), CFG, `3 kg, seed ${seed}`)
    for (const c of out.slice(1)) {
      const { min, max } = rangeOf(byId(c.id), CFG)
      if (c.quantity >= min && c.quantity <= max) readableLines++
    }
  }
  assert.equal(readableLines, 150, `${readableLines} lignes lisibles sur 150 à 3 kg CO₂e`)
})

test('sélection : sans candidate lisible, repli sur la plus proche de la plage (écart en log)', () => {
  const entry = (id, dimension, theme, form, value) => ({ id, dimension, theme, form, value, unit: form === 'duration' ? 'h' : 'x', icon: '·', one: `{n} ${id}`, many: `{n} ${id}`, source: 'test' })
  const cfg = {
    ...FAKE,
    catalog: [
      FAKE.catalog[0],
      // 1 500 Wh : 0,1 (5× sous la borne) contre 150 (1,5× au-dessus) → 150, même si 0,1 est plus proche en absolu.
      entry('trop-petit', 'energy', 'maison', 'count', 15_000),
      entry('un-peu-grand', 'energy', 'maison', 'count', 10),
      // 25 L : 1 000 et 200 → 200.
      entry('mille', 'water', 'eau', 'count', 0.025),
      entry('deux-cents', 'water', 'eau', 'count', 0.125),
      // 300 g : 0,03 et 0,3 → 0,3.
      entry('minuscule', 'co2e', 'alimentation', 'count', 10_000),
      entry('petit', 'co2e', 'habillement', 'count', 1000),
    ],
  }
  for (let seed = 0; seed < 20; seed++) {
    const out = comparisons(est(300, 1500, 25), cfg, seed)
    assert.deepEqual(out.map((c) => c.id), ['car', 'un-peu-grand', 'deux-cents', 'petit'], `seed ${seed}`)
  }
  // Durées : 1 500 h et 30 h, toutes deux au-delà de 12 h → 30 h.
  const dur = {
    ...cfg,
    catalog: [
      ...cfg.catalog.filter((e) => e.dimension !== 'energy'),
      entry('veilleuse', 'energy', 'maison', 'duration', 1),
      entry('radiateur', 'energy', 'maison', 'duration', 50),
    ],
  }
  assert.equal(comparisons(est(300, 1500, 25), dur, 3)[1].id, 'radiateur')
})

test('sélection : le repli fonctionne à quelques grammes et à des dizaines de kg', async () => {
  for (const g of [0.5, 2, 5, 30_000, 50_000, 80_000]) {
    for (let seed = 0; seed < 40; seed++) checkSelection(comparisons(fromCo2(g), CFG, seed), fromCo2(g), CFG, `${g} g, seed ${seed}`)
  }
  // Les transcripts de test, avec les vrais coefficients : moins d'un gramme.
  const { calls, sessions } = await readUsage({ dirs: [join(FIX, 'projects')] })
  const rep = buildReport(calls, sessions, REAL, { label: 'test', to: new Date(BASE) })
  assert.ok(rep.totals.co2eG.central < 2)
  checkSelection(rep.comparisons, rep.totals, CFG, 'fixtures')
  // Plusieurs mois d'usage intensif (dizaines de kg).
  const big = buildReport(syntheticCalls(15e6), SESSIONS, TEST, sliding(0))
  assert.ok(big.totals.co2eG.central >= 40_000)
  checkSelection(big.comparisons, big.totals, CFG, 'dizaines de kg')
})

// ---------------------------------------------------------------- Variété et reproductibilité

test('reproductibilité : même périmètre et mêmes données → mêmes équivalences', async () => {
  const { calls, sessions } = await readUsage({ dirs: [join(FIX, 'projects')] })
  const per = () => ({ label: '30 derniers jours', from: new Date(BASE - 30 * DAY), to: new Date(BASE) })
  const first = buildReport(calls, sessions, REAL, per())
  checkSelection(first.comparisons, first.totals, CFG, 'fixtures')
  assert.deepEqual(buildReport(calls, sessions, REAL, per()).comparisons, first.comparisons)
  const a = buildReport(syntheticCalls(), SESSIONS, TEST, sliding(4))
  const b = buildReport(syntheticCalls(), SESSIONS, TEST, sliding(4))
  checkSelection(a.comparisons, a.totals, CFG, 'synthétique')
  assert.deepEqual(a.comparisons, b.comparisons)
  for (let seed = 0; seed < 10; seed++) assert.deepEqual(comparisons(fromCo2(3000), CFG, seed), comparisons(fromCo2(3000), CFG, seed))
})

test('reproductibilité : deux exécutions de « tout --json » donnent les mêmes équivalences', () => {
  const run = () => JSON.parse(execFileSync('node', [BIN, 'tout', '--json'], { env: ENV })).comparisons
  const first = run()
  assert.equal(first.length, 4)
  assert.equal(first[0].id, 'car')
  assert.deepEqual(run(), first)
})

test('variété : 30 jours glissants donnent au moins 3 combinaisons et tous les thèmes CO₂e lisibles', () => {
  const reports = Array.from({ length: 30 }, (_, i) => buildReport(syntheticCalls(), SESSIONS, TEST, sliding(i)))
  const totals = reports[0].totals
  for (const rep of reports) assert.deepEqual(rep.totals.co2eG, totals.co2eG, 'total identique sur toutes les périodes')
  const combos = new Set(reports.map((rep) => rep.comparisons.map((c) => c.id).join('+')))
  assert.ok(combos.size >= 3, `${combos.size} combinaison(s) : ${[...combos]}`)
  const readableThemes = new Set(
    catalog()
      .filter((e) => e.dimension === 'co2e' && e.id !== 'car' && gap(e, totals.co2eG.central / e.value, CFG) === 0)
      .map((e) => e.theme),
  )
  assert.ok(readableThemes.size >= 3, `thèmes CO₂e lisibles à ${totals.co2eG.central} g : ${[...readableThemes]}`)
  const shown = new Set(reports.map((rep) => rep.comparisons[3].theme))
  for (const t of readableThemes) assert.ok(shown.has(t), `le thème CO₂e « ${t} » n'apparaît jamais (vus : ${[...shown]})`)
})

test('variété : sur des périodes glissantes, chaque entrée lisible du catalogue apparaît au moins une fois', () => {
  // 120 périodes plutôt que 30 : le tirage est pseudo-aléatoire, l'échantillon doit couvrir tout le catalogue lisible.
  const reports = Array.from({ length: 120 }, (_, i) => buildReport(syntheticCalls(), SESSIONS, TEST, sliding(i)))
  const totals = reports[0].totals
  const readable = catalog().filter((e) => e.id !== 'car' && gap(e, totals[TOTAL[e.dimension]].central / e.value, CFG) === 0)
  assert.ok(readable.length >= 8, `entrées lisibles : ${readable.map((e) => e.id)}`)
  const shown = new Set(reports.flatMap((rep) => rep.comparisons.map((c) => c.id)))
  const missing = readable.filter((e) => !shown.has(e.id)).map((e) => e.id)
  assert.deepEqual(missing, [], 'entrées lisibles jamais affichées')
})

// ---------------------------------------------------------------- Rendu

test('format : chaque entrée du catalogue au singulier (1) et au pluriel (2,5)', () => {
  const unitAfterNumber = /\d (?=(?:m?L|cL|min|h|km|m|k?g|k?Wh|W)\b)/
  for (const e of catalog()) {
    const many = e.many ?? e.one
    for (const tpl of [e.one, many]) {
      assert.equal(tpl.split('{n}').length, 2, `${e.id} : un seul {n} dans « ${tpl} »`)
      assert.doesNotMatch(tpl, unitAfterNumber, `${e.id} : espace insécable avant l'unité dans « ${tpl} »`)
      assert.doesNotMatch(tpl, / {2}|^ | $/, `${e.id} : espaces superflues dans « ${tpl} »`)
    }
    if (e.form === 'count') {
      assert.equal(text(e, 1), e.one.replace('{n}', '1'), `${e.id} singulier`)
      assert.equal(text(e, 1.5), e.one.replace('{n}', '1,5'), `${e.id} : singulier jusqu'à 2`)
      assert.equal(text(e, 2.5), many.replace('{n}', '2,5'), `${e.id} pluriel`)
      assert.equal(text(e, 1.96), many.replace('{n}', '2'), `${e.id} : accord sur la valeur affichée`)
    } else if (e.form === 'duration') {
      assert.equal(text(e, 1), e.one.replace('{n}', '1 h'), `${e.id} : 1 h`)
      assert.equal(text(e, 2.5), many.replace('{n}', '2 h 30'), `${e.id} : 2 h 30`)
    } else {
      assert.equal(text(e, 1), e.one.replace('{n}', '1 km'), `${e.id} : 1 km`)
      assert.equal(text(e, 2.5), many.replace('{n}', '2,5 km'), `${e.id} : 2,5 km`)
    }
  }
})

test('format : libellés exacts en français (accords, articles, fr-FR, espaces insécables)', () => {
  const car = byId('car', { catalog: catalog() })
  assert.equal(text(car, 0.42), '420 m en voiture thermique')
  assert.equal(text(car, 0.9999), '1 km en voiture thermique')
  assert.equal(text(car, 27), '27 km en voiture thermique')
  const glass = findByLabel("verre d'eau")
  assert.equal(text(glass, 1), "1 verre d'eau")
  assert.equal(text(glass, 1234.5), `1${NNBSP}235 verres d'eau`)
  const bottle = findByLabel(`bouteille d'eau de 1,5${NBSP}L`)
  assert.equal(text(bottle, 33), `33 bouteilles d'eau de 1,5${NBSP}L`)
  const shower = findByLabel(`douche de 5${NBSP}min`)
  assert.equal(text(shower, 2), `2 douches de 5${NBSP}min`)
  const washing = findByLabel('cycle de lave-linge')
  assert.equal(text(washing, 1.46), '1,5 cycle de lave-linge')
  assert.equal(text(washing, 2), '2 cycles de lave-linge')
  const kettle = findByLabel('une bouilloire allumée')
  assert.equal(text(kettle, 4.97), 'une bouilloire allumée 4 h 58')
  const steak = findByLabel('steak de bœuf')
  assert.match(text(steak, 0.4), /(^|\s)0,4 steak de bœuf\b/)
  assert.match(text(steak, 1), /(^|\s)1 steak de bœuf\b/)
  assert.match(text(steak, 2.5), /(^|\s)2,5 steaks de bœuf\b/)
})

test('rapport texte : la voiture ouvre les 4 lignes de « C\'est comme… »', () => {
  const rep = buildReport(syntheticCalls(), SESSIONS, TEST, sliding(0))
  assert.equal(rep.comparisons[0].id, 'car')
  assert.deepEqual(rep.comparisons.map((c) => c.dimension), ['co2e', 'energy', 'water', 'co2e'])
  const lines = renderText(rep).split('\n')
  const i = lines.findIndex((l) => l.includes("C'est comme…"))
  const block = lines.slice(i + 1, lines.indexOf('', i + 1))
  assert.equal(block.length, 4, block.join('\n'))
  assert.ok(block[0].startsWith('   🚗  ') && block[0].endsWith('en voiture thermique'), block[0])
  assert.deepEqual(block, rep.comparisons.map((c) => `   ${c.icon}  ${comparisonText(c)}`))
})

test('rapport HTML : 4 équivalences, voiture en tête, icône décorative et texte autonome', () => {
  const rep = buildReport(syntheticCalls(), SESSIONS, TEST, sliding(0))
  assert.equal(rep.comparisons[0].id, 'car')
  assert.deepEqual(rep.comparisons.map((c) => c.dimension), ['co2e', 'energy', 'water', 'co2e'])
  const html = renderHtml(rep)
  assert.ok(html.includes('ul.cmp{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(2,1fr);gap:10px}'), 'grille à 2 colonnes inchangée')
  const ul = /<ul class="cmp">(.*?)<\/ul>/s.exec(html)
  assert.ok(ul)
  const items = [...ul[1].matchAll(/<li><span class="ico" aria-hidden="true">(.*?)<\/span><span>(.*?)<\/span><\/li>/g)]
  assert.equal(items.length, 4, ul[1])
  assert.equal((ul[1].match(/<li>/g) ?? []).length, 4)
  assert.equal(items[0][1], '🚗')
  rep.comparisons.forEach((c, k) => {
    assert.equal(items[k][1], c.icon)
    assert.equal(items[k][2], esc(comparisonText(c)), 'le texte se suffit à lui-même')
    assert.ok(!items[k][2].includes(c.icon), "l'icône n'est pas dans le texte")
  })
})

test('CLI --json : voiture en tête et champs stables id, dimension, quantity, unit', () => {
  const json = JSON.parse(execFileSync('node', [BIN, 'tout', '--json'], { env: ENV }))
  assert.equal(json.comparisons.length, 4)
  assert.equal(json.comparisons[0].id, 'car')
  assert.equal(json.comparisons[0].unit, 'km')
  assert.ok(Math.abs(json.comparisons[0].quantity - json.totals.co2eG.central / 142) < 1e-12)
  for (const c of json.comparisons) {
    assert.equal(typeof c.id, 'string')
    assert.ok(DIMENSIONS.includes(c.dimension), c.dimension)
    assert.ok(typeof c.quantity === 'number' && Number.isFinite(c.quantity), `${c.id} : quantity`)
    assert.equal(typeof c.unit, 'string')
  }
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8')
  for (const f of ['comparisons', 'id', 'dimension', 'quantity', 'unit']) assert.ok(readme.includes(`\`${f}\``), `README : champ \`${f}\` documenté`)
})

test("barre d'état et --ligne : toujours la voiture seule, sans changement visible", () => {
  const status = execFileSync('node', [BIN, 'statusline'], {
    env: ENV,
    input: JSON.stringify({ transcript_path: join(FIX, 'projects', '-tmp-demo', '11111111-aaaa.jsonl') }),
  }).toString()
  assert.equal(status, '🌍 0,59 g CO₂e ≈ 🚗 4,1 m\n')
  assert.equal(execFileSync('node', [BIN, 'tout', '--ligne'], { env: ENV }).toString(), '🌍 0,79 g CO₂e · 2,1 Wh · 10 mL ≈ 5,6 m en voiture thermique\n')
  assert.equal(execFileSync('node', [BIN, 'session', '1111', '--ligne'], { env: ENV }).toString(), '🌍 0,59 g CO₂e · 1,5 Wh · 7,7 mL ≈ 4,1 m en voiture thermique\n')
})
