// Lecture des transcripts locaux de Claude Code (~/.claude/projects/**/*.jsonl).
// Rien ne sort de la machine : on lit les compteurs de tokens et les titres.

import { createReadStream } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'

/** Dossiers « projects » de Claude Code à lire. */
export async function projectDirs(env = process.env) {
  const roots = env.CLAUDE_CONFIG_DIR
    ? env.CLAUDE_CONFIG_DIR.split(',').map((s) => s.trim()).filter(Boolean)
    : [join(homedir(), '.claude'), join(homedir(), '.config', 'claude')]
  const dirs = []
  for (const r of roots) {
    const p = join(r, 'projects')
    if (await isDir(p)) dirs.push(p)
  }
  return dirs
}

async function isDir(p) {
  try {
    return (await stat(p)).isDirectory()
  } catch {
    return false
  }
}

async function* walkJsonl(dir) {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const p = join(dir, e.name)
    if (e.isDirectory()) yield* walkJsonl(p)
    else if (e.isFile() && e.name.endsWith('.jsonl')) yield p
  }
}

/**
 * Lit tous les appels API facturés.
 * - dédoublonne par message.id + requestId (une ligne par bloc de contenu) ;
 * - inclut les sous-agents (rattachés à la session parente via sessionId) ;
 * - ignore les messages « <synthetic> » générés localement.
 * @param {{ since?: Date, dirs?: string[] }} opts
 */
export async function readUsage({ since, dirs, files } = {}) {
  const calls = new Map()
  const sessions = new Map()
  const sinceMs = since ? since.getTime() : -Infinity
  if (files) {
    for (const f of files) await readFile(f, calls, sessions, sinceMs).catch(() => {})
    return { calls: [...calls.values()].sort((a, b) => a.ts - b.ts), sessions }
  }
  dirs ??= await projectDirs()
  for (const dir of dirs) {
    for await (const file of walkJsonl(dir)) {
      if (since) {
        try {
          if ((await stat(file)).mtimeMs < sinceMs) continue
        } catch {
          continue
        }
      }
      await readFile(file, calls, sessions, sinceMs)
    }
  }
  return { calls: [...calls.values()].sort((a, b) => a.ts - b.ts), sessions }
}

async function readFile(file, calls, sessions, sinceMs) {
  const rl = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity })
  const isSub = /[\\/]subagents[\\/]/.test(file)
  for await (const line of rl) {
    if (line.length < 20) continue
    const head = line.slice(0, 200)
    const interesting =
      line.includes('"usage"') ||
      head.includes('"custom-title"') ||
      head.includes('"ai-title"') ||
      (!isSub && head.includes('"type":"user"'))
    if (!interesting) continue
    let o
    try {
      o = JSON.parse(line)
    } catch {
      continue
    }
    const sid = o.sessionId
    if (!sid) continue
    const s = session(sessions, sid)
    if (o.type === 'custom-title' && o.customTitle) s.customTitle = o.customTitle
    else if (o.type === 'ai-title' && o.aiTitle) s.aiTitle = o.aiTitle
    else if (o.type === 'user' && !isSub && !o.isSidechain && !s.firstPrompt) s.firstPrompt = promptText(o)
    else if (o.type === 'assistant' && o.message?.usage) {
      const m = o.message
      if (!m.model || m.model === '<synthetic>') continue
      const ts = Date.parse(o.timestamp)
      if (!(ts >= sinceMs)) continue
      const u = m.usage
      const call = {
        ts,
        sessionId: sid,
        cwd: o.cwd ?? s.cwd ?? '',
        model: m.model,
        speed: u.speed === 'fast' ? 'fast' : 'standard',
        input: num(u.input_tokens),
        cacheWrite: num(u.cache_creation_input_tokens),
        cacheRead: num(u.cache_read_input_tokens),
        output: num(u.output_tokens),
        webSearches: num(u.server_tool_use?.web_search_requests),
        subagent: isSub || o.isSidechain === true,
      }
      if (o.cwd && !s.cwd) s.cwd = o.cwd
      const key = `${m.id ?? ''}:${o.requestId ?? ''}`
      const prev = key === ':' ? undefined : calls.get(key)
      // Plusieurs lignes par réponse : on garde la plus complète.
      if (!prev || call.output > prev.output) calls.set(key === ':' ? `${file}:${ts}` : key, call)
    }
  }
}

function session(map, id) {
  let s = map.get(id)
  if (!s) map.set(id, (s = { id, cwd: '', customTitle: '', aiTitle: '', firstPrompt: '' }))
  return s
}

function promptText(o) {
  if (o.isMeta || o.toolUseResult) return ''
  const c = o.message?.content
  const text = typeof c === 'string' ? c : Array.isArray(c) ? c.find((b) => b?.type === 'text')?.text ?? '' : ''
  const t = text.trim()
  if (!t || t.startsWith('<') || t.startsWith('Caveat:')) return ''
  return t.replace(/\s+/g, ' ')
}

const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0)

/** Fichiers d'une session : son transcript et ceux de ses sous-agents. */
export async function sessionFiles(transcriptPath) {
  const files = [transcriptPath]
  const sub = join(transcriptPath.replace(/\.jsonl$/, ''), 'subagents')
  for await (const f of walkJsonl(sub)) files.push(f)
  return files
}

/** Titre lisible d'une session : titre T3 Code / personnalisé > titre auto > 1er message. */
export function sessionTitle(s) {
  const t = s?.customTitle || s?.aiTitle || s?.firstPrompt || '(sans titre)'
  return t.length > 60 ? `${t.slice(0, 57)}…` : t
}

export function projectName(cwd) {
  const name = cwd ? basename(cwd) : '?'
  return name.length > 24 ? `${name.slice(0, 23)}…` : name
}
