// Rapport HTML autonome (aucune dépendance externe), clair et sombre.

import { co2, comparisonText, energy, rangeText, shortDate, water } from './format.mjs'

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch])

export function renderHtml(r) {
  const t = r.totals
  const span = r.period.from ? `${shortDate(r.period.from)} → ${shortDate(r.period.to)} · ` : ''
  const meta = `${span}${t.sessions} session${t.sessions > 1 ? 's' : ''} · ${t.calls.toLocaleString('fr-FR')} appels`

  const stat = (label, x, f) => `
    <div class="stat">
      <div class="label">${label}</div>
      <div class="value">${esc(f(x.central))}</div>
      <div class="range">intervalle ${esc(rangeText(x, f))}</div>
    </div>`

  const cards = r.comparisons
    .map((c) => `<li><span class="ico" aria-hidden="true">${c.icon}</span><span>${esc(comparisonText(c))}</span></li>`)
    .join('')

  const s = t.share
  const parts = [
    ['Contexte relu (cache)', s.cacheRead + s.context, 'var(--c1)'],
    ['Contexte écrit en cache', s.cacheWrite + s.input, 'var(--c2)'],
    ['Texte généré', s.output, 'var(--c3)'],
    ['Recherches web', s.web, 'var(--c4)'],
  ].filter(([, v]) => v >= 0.005)
  const shareBar = parts
    .map(([l, v, col]) => `<span style="flex:${v};background:${col}" title="${esc(l)} : ${Math.round(v * 100)} %"></span>`)
    .join('')
  const shareLegend = parts
    .map(([l, v, col]) => `<li><i style="background:${col}"></i>${esc(l)} <b>${Math.round(v * 100)} %</b></li>`)
    .join('')

  const days = r.byDay
  const max = Math.max(1e-9, ...days.map((d) => d.co2eG))
  const W = 640
  const H = 140
  const bw = days.length ? W / days.length : W
  const bars = days
    .map((d, i) => {
      if (!d.calls) return ''
      const h = Math.max(1, (d.co2eG / max) * (H - 20))
      return `<rect x="${(i * bw + bw * 0.15).toFixed(1)}" y="${(H - h).toFixed(1)}" width="${(bw * 0.7).toFixed(1)}" height="${h.toFixed(1)}" rx="2"><title>${esc(shortDate(d.day))} : ${esc(co2(d.co2eG))}</title></rect>`
    })
    .join('')
  const dayChart =
    days.length > 1
      ? `<section><h2>Par jour</h2><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="CO₂e par jour" preserveAspectRatio="none">${bars}</svg>
         <div class="axis"><span>${esc(shortDate(days[0].day))}</span><span>max ${esc(co2(max))}</span><span>${esc(shortDate(days.at(-1).day))}</span></div></section>`
      : ''

  const rows = r.sessions
    .slice(0, 10)
    .map(
      (x) => `<tr><td>${esc(x.title)}<div class="sub">${esc(x.project)} · ${esc(shortDate(x.first))} · ${x.calls} appels</div></td>
        <td class="num">${esc(co2(x.co2eG))}</td><td class="num">${esc(energy(x.energyWh))}</td></tr>`,
    )
    .join('')
  const sessions = r.sessions.length > 1 ? `<section><h2>Sessions les plus lourdes</h2><table>${rows}</table></section>` : ''

  const tips = r.tips.length ? `<section class="tips"><h2>Pour réduire</h2><ul>${r.tips.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>` : ''

  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Empreinte Claude</title>
<style>
:root{--bg:#fbfaf7;--fg:#1d1d1b;--mute:#6b6a65;--line:#e6e3dc;--card:#fff;--accent:#2f7d4f;
--c1:#2f7d4f;--c2:#8fbf9f;--c3:#d08a3c;--c4:#7a8cc2}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#151614;--fg:#ecebe6;--mute:#9c9b94;--line:#2b2c29;--card:#1c1d1b;--accent:#6cc08b;--c1:#6cc08b;--c2:#3e7a55;--c3:#e0a35f;--c4:#97a6d6}}
:root[data-theme="dark"]{--bg:#151614;--fg:#ecebe6;--mute:#9c9b94;--line:#2b2c29;--card:#1c1d1b;--accent:#6cc08b;--c1:#6cc08b;--c2:#3e7a55;--c3:#e0a35f;--c4:#97a6d6}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:760px;margin:0 auto;padding:28px 16px 48px}
h1{font-size:22px;margin:0}h2{font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:var(--mute);margin:0 0 12px;font-weight:600}
.meta{color:var(--mute);margin:4px 0 24px}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
.stat{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px}
.stat .label{color:var(--mute);font-size:13px}.stat .value{font-size:26px;font-weight:650;font-variant-numeric:tabular-nums;margin-top:2px}
.stat .range{color:var(--mute);font-size:12px}
section{margin-top:28px}
ul.cmp{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(2,1fr);gap:10px}
ul.cmp li{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px;display:flex;gap:10px;align-items:center}
.ico{font-size:22px}
.share{display:flex;height:14px;border-radius:7px;overflow:hidden;gap:2px}
ul.legend{list-style:none;padding:0;margin:10px 0 0;display:flex;flex-wrap:wrap;gap:6px 18px;color:var(--mute);font-size:13px}
ul.legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;vertical-align:-1px}ul.legend b{color:var(--fg);font-weight:600}
svg{width:100%;height:140px;display:block}svg rect{fill:var(--accent)}
.axis{display:flex;justify-content:space-between;color:var(--mute);font-size:12px;margin-top:4px}
table{width:100%;border-collapse:collapse}td{padding:9px 0;border-top:1px solid var(--line);vertical-align:top}
td.num{text-align:right;white-space:nowrap;padding-left:14px;font-variant-numeric:tabular-nums}.sub{color:var(--mute);font-size:12px}
.tips ul{margin:0;padding-left:18px}.tips li{margin-bottom:8px}
footer{margin-top:32px;color:var(--mute);font-size:12px}
footer a{color:inherit}
@media (max-width:560px){.stats{grid-template-columns:1fr}ul.cmp{grid-template-columns:1fr}}
</style></head>
<body><main>
<h1>🌍 Empreinte de tes sessions Claude · ${esc(r.period.label)}</h1>
<div class="meta">${esc(meta)}</div>
${
  t.calls
    ? `<div class="stats">${stat('Climat', t.co2eG, co2)}${stat('Énergie', t.energyWh, energy)}${stat('Eau', t.waterL, water)}</div>
<section><h2>C'est comme…</h2><ul class="cmp">${cards}</ul></section>
<section><h2>D'où vient l'énergie</h2><div class="share">${shareBar}</div><ul class="legend">${shareLegend}</ul></section>
${dayChart}${sessions}${tips}`
    : '<p>Aucun appel Claude sur cette période.</p>'
}
<footer>Estimation : valeur centrale, intervalle 5–95 %. Inférence seule : l'entraînement du modèle ajouterait de l'ordre de 50 %.
Méthode et sources : <a href="https://github.com/OlivierRecher/claude-empreinte/blob/main/METHODOLOGY.md">METHODOLOGY.md</a> · coefficients ${esc(r.coefficientsVersion)}</footer>
</main></body></html>`
}
