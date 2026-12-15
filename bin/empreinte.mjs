#!/usr/bin/env node
// empreinte : impact écologique de tes sessions Claude Code, depuis tes transcripts locaux.

import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { co2, comparisonText, renderLine, renderText } from '../src/format.mjs'
import { renderHtml } from '../src/html.mjs'
import { buildReport } from '../src/report.mjs'
import { readUsage, sessionFiles } from '../src/transcripts.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const HELP = `empreinte : impact écologique de tes sessions Claude (énergie, CO₂e, eau)

Usage
  empreinte                  30 derniers jours
  empreinte aujourdhui       depuis minuit
  empreinte semaine          7 derniers jours
  empreinte tout             tout l'historique
  empreinte session [id]     une session (par défaut : la session en cours,
                             sinon la plus récente du dossier courant)
  empreinte methode          comment c'est calculé, avec les sources
  empreinte statusline       pour la barre d'état de Claude Code (lit stdin)

Options
  --jours N                  N derniers jours
  --depuis AAAA-MM-JJ        depuis une date
  --projet TEXTE             seulement les dossiers dont le chemin contient TEXTE
  --html [fichier]           rapport visuel (HTML autonome)
  --json                     données brutes pour d'autres outils
  --ligne                    résumé sur une ligne
  --sans-couleur             désactive les couleurs

Tout est calculé en local à partir de ~/.claude/projects ; rien n'est envoyé.`

function parseArgs(argv) {
  const o = { cmd: 'mois', arg: undefined }
  const rest = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const val = () => {
      const v = argv[++i]
      if (v === undefined || v.startsWith('--')) fail(`${a} attend une valeur`)
      return v
    }
    if (a === '-h' || a === '--help' || a === '--aide' || a === 'aide' || a === 'help') o.cmd = 'aide'
    else if (a === '--json') o.json = true
    else if (a === '--ligne' || a === '--line') o.line = true
    else if (a === '--sans-couleur' || a === '--no-color') o.noColor = true
    else if (a === '--jours' || a === '--days') o.days = Number(val())
    else if (a === '--depuis' || a === '--since') o.since = val()
    else if (a === '--projet' || a === '--project') o.project = val()
    // Le fichier HTML n'est pris que s'il ressemble à un chemin, pour ne pas avaler une commande.
    else if (a === '--html') o.html = /\.html?$|[\\/]/i.test(argv[i + 1] ?? '') ? argv[++i] : true
    else if (a.startsWith('-')) fail(`option inconnue : ${a}`)
    else rest.push(a)
  }
  if (rest[0]) {
    const alias = {
      today: 'aujourdhui', jour: 'aujourdhui', "aujourd'hui": 'aujourdhui',
      week: 'semaine', month: 'mois', all: 'tout', method: 'methode', méthode: 'methode',
    }
    o.cmd = alias[rest[0]] ?? rest[0]
    o.arg = rest[1]
  }
  return o
}

async function readStdin() {
  if (process.stdin.isTTY) return ''
  let s = ''
  for await (const chunk of process.stdin) s += chunk
  return s
}

function fail(msg) {
  console.error(`empreinte : ${msg}\n\n${HELP}`)
  process.exit(2)
}

function period(o) {
  const now = new Date()
  if (o.since !== undefined) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(o.since)
    const d = m && new Date(+m[1], m[2] - 1, +m[3])
    if (!d || d.getFullYear() !== +m[1] || d.getMonth() !== m[2] - 1 || d.getDate() !== +m[3]) fail(`date invalide : ${o.since} (format AAAA-MM-JJ)`)
    return { label: `depuis le ${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}`, from: d }
  }
  if (o.days !== undefined) {
    if (!Number.isFinite(o.days) || o.days <= 0 || o.days > 36500) fail('--jours attend un nombre de jours entre 1 et 36 500')
    return { label: `${o.days} derniers jours`, from: new Date(now.getTime() - o.days * 864e5) }
  }
  switch (o.cmd) {
    case 'aujourdhui': {
      const d = new Date(now)
      d.setHours(0, 0, 0, 0)
      return { label: "aujourd'hui", from: d }
    }
    case 'semaine':
      return { label: '7 derniers jours', from: new Date(now.getTime() - 7 * 864e5) }
    case 'tout':
      return { label: "tout l'historique" }
    case 'mois':
      return { label: '30 derniers jours', from: new Date(now.getTime() - 30 * 864e5) }
    default:
      fail(`commande inconnue : ${o.cmd}`)
  }
}

function pickSession(calls, wanted) {
  if (wanted) {
    const ids = [...new Set(calls.map((c) => c.sessionId))].filter((id) => id.startsWith(wanted))
    if (!ids.length) fail(`aucune session ne commence par « ${wanted} »`)
    if (ids.length > 1) fail(`plusieurs sessions commencent par « ${wanted} » : ${ids.slice(0, 5).join(', ')}`)
    return ids[0]
  }
  const env = process.env.CLAUDE_SESSION_ID || process.env.CLAUDE_CODE_SESSION_ID
  if (env && calls.some((c) => c.sessionId === env)) return env
  const cwd = process.cwd()
  const here = calls.filter((c) => c.cwd === cwd && !c.subagent)
  const last = (here.length ? here : calls).at(-1)
  if (!last) fail('aucune session trouvée')
  return last.sessionId
}

async function main() {
  const o = parseArgs(process.argv.slice(2))
  if (o.cmd === 'aide') return console.log(HELP)
  if (o.cmd === 'methode') {
    const md = readFileSync(join(ROOT, 'METHODOLOGY.md'), 'utf8')
    return console.log(md)
  }

  const coeffs = JSON.parse(readFileSync(join(ROOT, 'data', 'coefficients.json'), 'utf8'))
  let per
  let calls
  let sessions
  if (o.cmd === 'statusline') {
    // Barre d'état de Claude Code : reçoit {session_id, transcript_path, …} sur stdin.
    const input = await readStdin()
    let info = {}
    try {
      info = JSON.parse(input || '{}')
    } catch {}
    if (!info.transcript_path) return console.log('🌍 –')
    ;({ calls, sessions } = await readUsage({ files: await sessionFiles(info.transcript_path) }))
    const r = buildReport(calls, sessions, coeffs, { label: 'session' })
    const car = r.comparisons.find((k) => k.kind === 'car')
    return console.log(calls.length ? `🌍 ${co2(r.totals.co2eG.central)} ≈ 🚗 ${comparisonText(car).replace(' en voiture thermique', '')}` : '🌍 0 g CO₂e')
  }
  if (o.cmd === 'session') {
    ;({ calls, sessions } = await readUsage())
    const id = pickSession(calls, o.arg)
    calls = calls.filter((c) => c.sessionId === id)
    const s = sessions.get(id)
    per = {
      label: `session « ${(s?.customTitle || s?.aiTitle || s?.firstPrompt || id).slice(0, 50)} »`,
      from: new Date(calls[0].ts),
      to: new Date(calls.at(-1).ts),
    }
  } else {
    per = period(o)
    ;({ calls, sessions } = await readUsage({ since: per.from }))
  }
  if (o.project) calls = calls.filter((c) => c.cwd.toLowerCase().includes(o.project.toLowerCase()))
  if (o.project) per.label += ` · projet « ${o.project} »`

  const report = buildReport(calls, sessions, coeffs, per)

  if (o.json) return console.log(JSON.stringify(report, null, 2))
  if (o.html) {
    const file = o.html === true ? join(tmpdir(), `empreinte-${Date.now()}.html`) : resolve(o.html)
    writeFileSync(file, renderHtml(report))
    console.log(o.line ? renderLine(report) : renderText(report, { color: false }))
    return console.log(`\nRapport visuel : ${file}`)
  }
  if (o.line) return console.log(renderLine(report))
  const color = !o.noColor && !process.env.NO_COLOR && process.stdout.isTTY
  console.log(renderText(report, { color }))
}

main().catch((e) => {
  console.error(`empreinte : ${e?.message ?? e}`)
  process.exit(1)
})
