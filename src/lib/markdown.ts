import type {
  Movie,
  RoomMessage,
  WritersRoomSession,
} from '../types'
import { PERSONAS_BY_ID, type PersonaId } from '../personas'
import { SKELETONS_BY_ID } from '../skeletons'

function downloadBlob(filename: string, content: string, mime = 'text/markdown') {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  setTimeout(() => {
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }, 0)
}

function sanitizeFilename(name: string): string {
  return name
    .replace(/[^a-z0-9-_ ]/gi, '')
    .replace(/\s+/g, '_')
    .slice(0, 80) || 'untitled'
}

/* ---------------- Beat map export ---------------- */

export function movieToMarkdown(movie: Movie): string {
  const lines: string[] = []
  lines.push(`# ${movie.title}`)
  lines.push('')

  if (movie.theme || movie.protagonistWant || movie.protagonistNeed) {
    lines.push('## Premise')
    if (movie.theme) lines.push(`- **Theme (controlling idea):** ${movie.theme}`)
    if (movie.protagonistName) lines.push(`- **Protagonist:** ${movie.protagonistName}`)
    if (movie.protagonistWant) lines.push(`- **Wants:** ${movie.protagonistWant}`)
    if (movie.protagonistNeed) lines.push(`- **Needs:** ${movie.protagonistNeed}`)
    if (movie.skeletonId) {
      const sk = SKELETONS_BY_ID[movie.skeletonId]
      if (sk) lines.push(`- **Skeleton:** ${sk.name} — ${sk.source}`)
    }
    lines.push('')
  }

  if (movie.characters.length > 0) {
    lines.push('## Characters')
    movie.characters.forEach((c) => lines.push(`- ${c.name}`))
    lines.push('')
  }

  lines.push('## Beats')
  lines.push('')
  const sortedBeats = [...movie.beats].sort((a, b) => a.order - b.order)
  const beatById = new Map(movie.beats.map((b) => [b.id, b]))
  const edgesBySource = new Map(movie.edges.map((e) => [e.fromId, e]))
  const charById = new Map(movie.characters.map((c) => [c.id, c.name]))

  sortedBeats.forEach((beat, i) => {
    const num = i + 1
    const slotTag = beat.slotName ? ` *(${beat.slotName})*` : ''
    lines.push(`### ${num}. ${beat.title}${slotTag}`)
    if (beat.summary) lines.push(beat.summary)
    if (beat.subtext) lines.push(`> *Subtext:* ${beat.subtext}`)
    const meta: string[] = []
    if (beat.want) meta.push(`**Wants:** ${beat.want}`)
    if (beat.obstacle) meta.push(`**Obstacle:** ${beat.obstacle}`)
    if (typeof beat.valueCharge === 'number') {
      const charge = beat.valueCharge
      const chargeStr = charge > 0 ? `+${charge}` : `${charge}`
      meta.push(`**Value:** ${chargeStr}`)
    }
    if (beat.characterIds.length > 0) {
      const names = beat.characterIds
        .map((id) => charById.get(id))
        .filter(Boolean)
        .join(', ')
      if (names) meta.push(`**In scene:** ${names}`)
    }
    if (meta.length > 0) {
      lines.push('')
      lines.push(meta.join(' · '))
    }
    lines.push('')

    // Connector to next
    const edge = edgesBySource.get(beat.id)
    if (edge) {
      const next = beatById.get(edge.toId)
      if (next) {
        lines.push(`*↓ **${edge.connector}***`)
        lines.push('')
      }
    }
  })

  lines.push('---')
  lines.push(`*Generated from Story Arc on ${new Date().toLocaleString()}*`)
  return lines.join('\n')
}

export function downloadMovieMarkdown(movie: Movie) {
  const md = movieToMarkdown(movie)
  downloadBlob(`${sanitizeFilename(movie.title)}.md`, md)
}

/* ---------------- Writers room export ---------------- */

function formatMessageForExport(m: RoomMessage): string {
  if (m.role === 'user') {
    return `> **THE WRITER:** ${m.text}\n`
  }
  if (m.role === 'system' && m.kind === 'slot_divider') {
    return `\n---\n\n### ${m.text}\n`
  }
  if (m.role === 'system' && m.kind === 'slot_lock') {
    return `\n> ✓ **${m.text}**\n`
  }
  if (m.role === 'system') {
    return `*(${m.text})*\n`
  }
  if (m.kind === 'directive') {
    const target = m.targetRole
      ? PERSONAS_BY_ID[m.targetRole as PersonaId]?.name
      : 'next speaker'
    const eli = PERSONAS_BY_ID.showrunner.name
    return `*→ ${eli} to ${target}: ${m.text}*\n`
  }
  if (m.kind === 'codify' && m.role === 'showrunner') {
    return `\n**${PERSONAS_BY_ID.showrunner.name} — The Moment:**\n> ${m.text}\n`
  }
  if (m.kind === 'editor_review' && m.role === 'editor') {
    try {
      const parsed = JSON.parse(m.text) as {
        verdict?: string
        rationale?: string
        specific_issues?: string[]
      }
      const issues = (parsed.specific_issues ?? [])
        .map((i) => `  - ${i}`)
        .join('\n')
      return `\n**${PERSONAS_BY_ID.editor.name} (Story Editor) — ${parsed.verdict ?? 'note'}:**\n${parsed.rationale ?? ''}\n${issues}\n`
    } catch {
      return `\n**${PERSONAS_BY_ID.editor.name}:** ${m.text}\n`
    }
  }
  const persona = PERSONAS_BY_ID[m.role as PersonaId]
  if (!persona) return ''
  return `**${persona.name}** *(${persona.archetype})*\n${m.text}\n`
}

export function roomToMarkdown(room: WritersRoomSession): string {
  const lines: string[] = []
  lines.push(`# Writers Room`)
  lines.push('')
  lines.push('## Seed')
  lines.push(room.seed)
  lines.push('')

  if (room.tasteBench && room.tasteBench.length > 0) {
    lines.push('## Taste Bench')
    room.tasteBench.forEach((r) => {
      const star = r.starred ? '★ ' : '  '
      const dims = r.dimensions.length ? ` *[${r.dimensions.join(', ')}]*` : ''
      lines.push(`- ${star}**${r.title}** (${r.medium})${dims}`)
      if (r.relevance) lines.push(`  ${r.relevance}`)
    })
    lines.push('')
  }

  if (room.tasteNotes?.trim()) {
    lines.push('## Taste Notes')
    lines.push(room.tasteNotes.trim())
    lines.push('')
  }

  if (room.incisiveMoment) {
    lines.push('## The Incisive Moment')
    lines.push(`> ${room.incisiveMoment}`)
    lines.push('')
  }

  if (room.directions.length > 0) {
    lines.push('## Plot Directions')
    const byRound = new Map<number, typeof room.directions>()
    for (const d of room.directions) {
      const r = d.round ?? 1
      if (!byRound.has(r)) byRound.set(r, [])
      byRound.get(r)!.push(d)
    }
    const rounds = [...byRound.entries()].sort((a, b) => a[0] - b[0])
    rounds.forEach(([round, dirs]) => {
      lines.push('')
      lines.push(`### Round ${round}`)
      lines.push('')
      dirs.forEach((d) => {
        lines.push(`#### ${d.title}`)
        if (d.logline) lines.push(d.logline)
        lines.push('')
        if (d.theme) lines.push(`- **Theme:** ${d.theme}`)
        if (d.protagonistName) lines.push(`- **${d.protagonistName} wants:** ${d.protagonistWant}`)
        if (d.protagonistName) lines.push(`- **${d.protagonistName} needs:** ${d.protagonistNeed}`)
        const champion = PERSONAS_BY_ID[d.championedBy as PersonaId]
        if (champion) lines.push(`- **Championed by:** ${champion.name}`)
        if (d.angle) {
          lines.push('')
          lines.push(`> ${d.angle}`)
        }
        if (d.userReaction || d.userNote) {
          lines.push('')
          if (d.userReaction)
            lines.push(`*Writer reaction:* ${d.userReaction === 'keep' ? '👍 keep/sharpen' : '👎 discard'}`)
          if (d.userNote) lines.push(`*Writer note:* ${d.userNote}`)
        }
        lines.push('')
      })
    })
  }

  lines.push('## Transcript')
  lines.push('')
  room.messages.forEach((m) => {
    lines.push(formatMessageForExport(m))
  })

  lines.push('---')
  lines.push(`*Exported from Story Arc on ${new Date().toLocaleString()}*`)
  return lines.join('\n')
}

export function downloadRoomMarkdown(room: WritersRoomSession) {
  const md = roomToMarkdown(room)
  const filename = sanitizeFilename(room.seed.slice(0, 60)) + '_room'
  downloadBlob(`${filename}.md`, md)
}
