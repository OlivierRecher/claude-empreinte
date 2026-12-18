import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { co2, comparisonText, duration, energy, rangeText, sig, water } from '../src/format.mjs'
import { addCall, centralParams, compute, estimate, modelClass, sampleRange } from '../src/footprint.mjs'
import { buildReport } from '../src/report.mjs'
import { readUsage, sessionFiles } from '../src/transcripts.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIX = join(HERE, 'fixtures')
const r = (central, low = central, high = central) => ({ low, central, high })

// Coefficients simples, calculables à la main (indépendants des vrais coefficients).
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
  comparisons: JSON.parse(readFileSync(join(HERE, '..', 'data', 'coefficients.json'), 'utf8')).comparisons,
}

test('modelClass reconnaît les familles de modèles', () => {
  assert.equal(modelClass('claude-opus-5-5'), 'opus')
  assert.equal(modelClass('claude-sonnet-4-5-20250929'), 'sonnet')
  assert.equal(modelClass('claude-haiku-5-5'), 'haiku')
  assert.equal(modelClass('claude-fable-5-2'), 'fable')
  assert.equal(modelClass('claude-3-5-sonnet-20241022'), 'sonnet')
  assert.equal(modelClass('claude-mythos-1'), 'fable')
  assert.equal(modelClass('gpt-5'), null)
})

test('readUsage dédoublonne, ignore <synthetic> et inclut les sous-agents', async () => {
  const { calls, sessions } = await readUsage({ dirs: [join(FIX, 'projects')] })
  assert.equal(calls.length, 4)
  assert.deepEqual(calls.map((c) => c.model), ['claude-opus-4-8', 'claude-opus-5-5', 'claude-haiku-5-5', 'claude-sonnet-5-5'])
  const sub = calls.find((c) => c.model === 'claude-haiku-5-5')
  assert.equal(sub.subagent, true)
  assert.equal(sub.sessionId, '11111111-aaaa')
  const fast = calls.find((c) => c.model === 'claude-sonnet-5-5')
  assert.equal(fast.speed, 'fast')
  assert.equal(fast.webSearches, 2)
  assert.equal(sessions.get('11111111-aaaa').customTitle, 'Bug du panier')
  assert.equal(sessions.get('22222222-bbbb').firstPrompt, 'Ancienne session')
})

test('readUsage filtre par date', async () => {
  const { calls } = await readUsage({ dirs: [join(FIX, 'projects')], since: new Date('2026-12-01T00:00:00Z') })
  assert.equal(calls.length, 3)
})

test('sessionFiles ajoute les transcripts des sous-agents', async () => {
  const files = await sessionFiles(join(FIX, 'projects', '-tmp-demo', '11111111-aaaa.jsonl'))
  assert.equal(files.length, 2)
  const { calls } = await readUsage({ files })
  assert.equal(calls.length, 3)
})

test('compute : calcul vérifié à la main', async () => {
  const { calls } = await readUsage({ dirs: [join(FIX, 'projects')], since: new Date('2026-12-01T00:00:00Z') })
  const agg = {}
  for (const c of calls) addCall(agg, c)
  const p = Object.fromEntries(
    Object.entries(TEST.params).map(([k, v]) => [k, 'central' in v ? v.central : Object.fromEntries(Object.entries(v).map(([c, x]) => [c, x.central]))]),
  )
  const res = compute(agg, p)
  // (L_ref immense : terme de contexte négligeable)
  // opus : 0,2 + 0,01 + 1 + 4 = 5,21 ; sonnet rapide : 0,8 + 0,5 + 4,2 = 5,5 ; haiku : 1,25 + 0,15 = 1,4
  // serveur = 12,11 × 2 + 2 recherches × 1 Wh = 26,22 Wh ; data center = × 1,5 = 39,33 Wh
  assert.ok(Math.abs(res.energyWh - 39.33) < 1e-9)
  // CO2 = 0,03933 kWh × (400 + 100) = 19,665 g
  assert.ok(Math.abs(res.co2eG - 19.665) < 1e-9)
  // Eau = 0,02622 × 1 + 0,03933 × 2 = 0,10488 L
  assert.ok(Math.abs(res.waterL - 0.10488) < 1e-9)
  const total = Object.values(res.share).reduce((a, b) => a + b, 0)
  assert.ok(Math.abs(total - 1) < 1e-9)
})

test('compute : reproduit la vérification (b) de METHODOLOGY.md', () => {
  const coeffs = JSON.parse(readFileSync(join(HERE, '..', 'data', 'coefficients.json'), 'utf8'))
  const agg = addCall({}, { model: 'claude-opus-5-5', input: 0, cacheWrite: 2000, cacheRead: 100000, output: 500 })
  const res = compute(agg, centralParams(coeffs))
  // f = 1 + 102 000 / 50 000 = 3,04 ; E_accel = 3e-4 × [(500 + 0,25 × 2 000) × 3,04 + 0,005 × 100 000] = 1,062 Wh
  // E_site = 1,062 × 1,57 × 1,12 = 1,8674 Wh ; CO2e = 1,8674e-3 × (340 + 40) = 0,7096 g
  assert.ok(Math.abs(res.energyWh - 1.062 * 1.57 * 1.12) < 1e-9)
  assert.ok(Math.abs(res.co2eG - 1.062 * 1.57 * 1.12e-3 * 380) < 1e-9)
  // Eau = E_serveur × 0,5 + E_site × 4,5
  assert.ok(Math.abs(res.waterL - (1.062 * 1.57 * 0.5 + 1.062 * 1.57 * 1.12 * 4.5) / 1000) < 1e-12)
})

test('sampleRange : P5 → low, médiane → central, P95 → high', () => {
  const x = { low: 1, central: 2, high: 8 }
  assert.ok(Math.abs(sampleRange(x, -1.6448536269514722) - 1) < 1e-9)
  assert.equal(sampleRange(x, 0), 2)
  assert.ok(Math.abs(sampleRange(x, 1.6448536269514722) - 8) < 1e-9)
  assert.equal(sampleRange({ low: 0, central: 0, high: 0 }, 1), 0)
  assert.ok(sampleRange({ low: 0, central: 1, high: 2 }, -3) >= 0)
})

test('estimate : low ≤ central ≤ high avec les vrais coefficients', () => {
  const coeffs = JSON.parse(readFileSync(join(HERE, '..', 'data', 'coefficients.json'), 'utf8'))
  const agg = addCall({}, { model: 'claude-opus-5-5', input: 2, cacheWrite: 2000, cacheRead: 100000, output: 500 })
  const e = estimate(agg, coeffs)
  for (const k of ['energyWh', 'co2eG', 'waterL']) {
    assert.ok(e[k].low <= e[k].central && e[k].central <= e[k].high, `${k} ${JSON.stringify(e[k])}`)
    assert.ok(e[k].low > 0)
  }
  assert.deepEqual(estimate(agg, coeffs), e, 'déterministe (graine fixe)')
})

test('format : nombres et unités à la française', () => {
  assert.equal(sig(0.0123), '0,012')
  assert.equal(sig(1234.5), '1 235')
  assert.equal(co2(1500), '1,5 kg CO₂e')
  assert.equal(co2(12.34), '12 g CO₂e')
  assert.equal(energy(551), '551 Wh')
  assert.equal(energy(27_400), '27 kWh')
  assert.equal(water(0.42), '420 mL')
  assert.equal(duration(1.6), '1 h 36')
  assert.equal(duration(0.25), '15 min')
  assert.equal(duration(72), '3 jours')
  assert.equal(rangeText({ low: 2600, high: 48000 }, co2), '2,6 – 48 kg CO₂e')
  assert.equal(rangeText({ low: 450, high: 2700 }, co2), '450 g CO₂e – 2,7 kg CO₂e')
})

test('format : l\'unité est choisie après arrondi (relecture #7, #8, #9)', () => {
  assert.equal(energy(999.6), '1 kWh')
  assert.equal(co2(999.7), '1 kg CO₂e')
  assert.equal(water(0.9996), '1 L')
  assert.equal(duration(59.7 / 60), '1 h')
  assert.equal(duration(59.6 / 3600), '1 min')
  assert.equal(duration(23.995), '1 jour')
  assert.equal(duration(36), '1,5 jour')
  assert.equal(rangeText({ low: 1.5e9, high: 2.5e9 }, energy), '1 500 – 2 500 MWh')
  assert.equal(rangeText({ low: 999.6, high: 999.9 }, energy), '1 – 1 kWh')
  const catalog = TEST.comparisons.catalog ?? []
  const washing = catalog.find((e) => e.one?.includes('cycle de lave-linge'))
  const car = catalog.find((e) => e.id === 'car')
  assert.ok(washing && car, 'lave-linge et voiture dans comparisons.catalog')
  assert.equal(comparisonText({ ...washing, quantity: 1.46 }), '1,5 cycle de lave-linge')
  assert.equal(comparisonText({ ...washing, quantity: 1.5 }), '1,5 cycle de lave-linge')
  assert.equal(comparisonText({ ...washing, quantity: 2 }), '2 cycles de lave-linge')
  assert.equal(comparisonText({ ...car, quantity: 0.9999 }), '1 km en voiture thermique')
  assert.equal(comparisonText({ ...car, quantity: 0.42 }), '420 m en voiture thermique')
})

test('shortDate lit les clés de jour en heure locale (relecture #1)', () => {
  const out = execFileSync('node', ['-e', "import('./src/format.mjs').then(f => console.log(f.shortDate('2026-12-10')))"], {
    cwd: join(HERE, '..'),
    env: { ...process.env, TZ: 'America/Los_Angeles' },
  })
  assert.equal(out.toString().trim(), '10 déc.')
})

test('buildReport : les jours sans activité sont présents (relecture #2)', async () => {
  const { calls, sessions } = await readUsage({ dirs: [join(FIX, 'projects')] })
  const rep = buildReport(calls, sessions, TEST, { label: 'test' })
  assert.equal(rep.byDay[0].day, '2026-11-01')
  assert.equal(rep.byDay.at(-1).day, '2026-12-10')
  assert.equal(rep.byDay.length, 40)
  assert.equal(rep.byDay.filter((d) => d.calls).length, 2)
})

test('CLI : arguments invalides refusés (relecture #4, #5, #6, #10)', () => {
  const bin = join(HERE, '..', 'bin', 'empreinte.mjs')
  const env = { ...process.env, CLAUDE_CONFIG_DIR: FIX, CLAUDE_CODE_SESSION_ID: '' }
  const run = (...args) => {
    try {
      return { code: 0, out: execFileSync('node', [bin, ...args], { env, stdio: 'pipe' }).toString() }
    } catch (e) {
      return { code: e.status, out: e.stderr.toString() }
    }
  }
  for (const bad of [['--jours', 'abc'], ['--jours', '0'], ['--jours', '--json'], ['--jours', '200000000'], ['--depuis', '2026-02-30'], ['--depuis', '10/12/2026'], ['--projet', '--json']]) {
    assert.equal(run(...bad).code, 2, bad.join(' '))
  }
  const html = run('--html', 'tout', '--ligne')
  assert.equal(html.code, 0)
  assert.match(html.out, /Rapport visuel : .*empreinte-\d+\.html/)
  const ses = run('session', '1111', '--json')
  const j = JSON.parse(ses.out)
  assert.equal(j.period.to, '2026-12-10T10:01:00.000Z')
})

test('buildReport : comparaisons et sessions', async () => {
  const { calls, sessions } = await readUsage({ dirs: [join(FIX, 'projects')] })
  const rep = buildReport(calls, sessions, TEST, { label: 'test' })
  assert.equal(rep.totals.sessions, 2)
  assert.equal(rep.sessions[0].title, 'Bug du panier')
  const car = rep.comparisons[0]
  assert.equal(car.id, 'car')
  assert.ok(Math.abs(car.quantity - rep.totals.co2eG.central / 142) < 1e-12)
  assert.ok(rep.comparisons.some((c) => c.dimension === 'energy'))
  assert.ok(rep.comparisons.some((c) => c.dimension === 'water'))
})

test('CLI : --json et statusline sur les transcripts de test', () => {
  const bin = join(HERE, '..', 'bin', 'empreinte.mjs')
  const env = { ...process.env, CLAUDE_CONFIG_DIR: FIX, CLAUDE_CODE_SESSION_ID: '' }
  const json = JSON.parse(execFileSync('node', [bin, 'tout', '--json'], { env }))
  assert.equal(json.totals.calls, 4)
  const line = execFileSync('node', [bin, 'statusline'], {
    env,
    input: JSON.stringify({ transcript_path: join(FIX, 'projects', '-tmp-demo', '11111111-aaaa.jsonl') }),
  }).toString()
  assert.match(line, /^🌍 .+ CO₂e ≈ 🚗 /)
  const text = execFileSync('node', [bin, 'session', '1111', '--sans-couleur'], { env }).toString()
  assert.match(text, /Bug du panier/)
})
