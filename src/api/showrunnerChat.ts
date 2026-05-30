import Anthropic from '@anthropic-ai/sdk'
import { nanoid } from 'nanoid'
import type {
  Movie,
  RoomMessage,
  WritersRoomSession,
} from '../types'
import { PERSONAS, PERSONAS_BY_ID, type PersonaId } from '../personas'
import { formatTasteBenchForPrompt } from './tasteBench'
import { SKELETONS_BY_ID } from '../skeletons'

const MODEL = 'claude-sonnet-4-5'

function getClient(): Anthropic {
  const apiKey = import.meta.env.VITE_ANTHROPIC_API_KEY
  if (!apiKey) throw new Error('Missing VITE_ANTHROPIC_API_KEY')
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true })
}

function extractText(content: Anthropic.Messages.ContentBlock[]): string {
  const t = content.find((b) => b.type === 'text')
  return t && t.type === 'text' ? t.text : ''
}

function formatMovieForContext(movie: Movie): string {
  const sk = movie.skeletonId ? SKELETONS_BY_ID[movie.skeletonId] : null
  const charById = new Map(movie.characters.map((c) => [c.id, c.name]))
  const sorted = [...movie.beats].sort((a, b) => a.order - b.order)
  const edgeByFrom = new Map(movie.edges.map((e) => [e.fromId, e]))

  const beats = sorted
    .map((b, i) => {
      const chars = b.characterIds
        .map((id) => charById.get(id))
        .filter(Boolean)
        .join(', ')
      const edge = edgeByFrom.get(b.id)
      const connector = edge ? `↓ ${edge.connector}` : ''
      const slotTag = b.slotName ? ` [${b.slotName}]` : ''
      const charge =
        typeof b.valueCharge === 'number'
          ? b.valueCharge > 0
            ? `+${b.valueCharge}`
            : `${b.valueCharge}`
          : '0'
      return `${i + 1}. ${b.title} (charge ${charge})${slotTag}
   ${b.summary}
   subtext: ${b.subtext ?? '—'}
   wants: ${b.want ?? '—'} · obstacle: ${b.obstacle ?? '—'}
   in scene: ${chars || '—'}
   ${connector}`
    })
    .join('\n\n')

  return `MOVIE: ${movie.title}
THEME: ${movie.theme ?? '—'}
PROTAGONIST: ${movie.protagonistName ?? '—'} (wants: ${movie.protagonistWant ?? '—'} · needs: ${movie.protagonistNeed ?? '—'})
SKELETON: ${sk?.name ?? '—'}

BEAT MAP:

${beats}`
}

function ch2TranscriptText(messages: RoomMessage[]): string {
  return messages
    .filter((m) => (m.chapter ?? 1) === 2)
    .filter((m) => m.kind !== 'directive' && m.kind !== 'chapter_divider')
    .map((m) => {
      if (m.role === 'user') return `→ THE WRITER: ${m.text}`
      if (m.kind === 'beat_rewrite_commit') return `[APPLIED]: ${m.text}`
      if (m.kind === 'editor_review' && m.role === 'editor') {
        try {
          const parsed = JSON.parse(m.text) as {
            verdict?: string
            rationale?: string
          }
          return `Maren: [${parsed.verdict ?? 'note'}] ${parsed.rationale ?? ''}`
        } catch {
          return `Maren: ${m.text}`
        }
      }
      if (m.kind === 'handoff_memo') return null // captured in memo block separately
      if (m.role === 'system') return null
      const p = PERSONAS_BY_ID[m.role as PersonaId]
      return p ? `${p.name}: ${m.text}` : null
    })
    .filter((x): x is string => x !== null)
    .join('\n\n')
}

/* ---------------- Direct Eli chat (meta questions) ---------------- */

const ELI_DIRECT_SYSTEM = `You are Eli, the showrunner. The writer is asking you a direct meta-question about the project — not a rewrite request. Answer plainly and substantively in 4-8 sentences.

You have access to: the handoff memo, the current beat map, the taste bench, and the Chapter 2 conversation. Reference specific beats by number and writers by name when relevant. Cite a taste-bench reference only when it sharpens what you're saying.

You are not orchestrating a debate here and you are not proposing rewrites. The writer wants YOUR read. Give it.

If they ask "is this ready for Phase 3?" — answer concretely. Name what would have to be true for it to be ready. If it's ready, say so. If it's not, name the top 2-3 things blocking that.

If they ask a question you can't answer from the context, say so plainly and ask what would help.`

export async function askEliDirectly(
  room: WritersRoomSession,
  movie: Movie,
  ch2Messages: RoomMessage[],
  userPrompt: string,
): Promise<RoomMessage> {
  const client = getClient()

  const memo = room.chapter1Memo ?? '(no memo)'
  const tasteBlock = formatTasteBenchForPrompt(room.tasteBench, room.tasteNotes)
  const movieContext = formatMovieForContext(movie)
  const transcript = ch2TranscriptText(ch2Messages)

  const prompt = `HANDOFF MEMO:\n${memo}${tasteBlock}\n\nCURRENT BEAT MAP:\n${movieContext}\n\nCHAPTER 2 CONVERSATION SO FAR:\n${transcript || '(empty)'}\n\nWRITER'S DIRECT QUESTION TO YOU (Eli):\n${userPrompt}\n\nAnswer plainly. 4-8 sentences.`

  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 800,
    system: ELI_DIRECT_SYSTEM,
    messages: [{ role: 'user', content: prompt }],
  })
  const text = extractText(message.content).trim()

  return {
    id: nanoid(),
    role: 'showrunner',
    text,
    kind: 'normal',
    createdAt: Date.now(),
    chapter: 2,
  }
}

/* ---------------- Pressure-test review ---------------- */

const REVIEW_PERSONA_BRIEF = `You are reviewing a FINISHED beat map from your specific craft lens. This is a forensic pass — name specific weaknesses by beat number, quote phrasing when it helps. Don't praise; the writer wants pressure.

Structure your review:
- 1 sentence: your overall read from your lens.
- 3-5 specific findings, each starting with the beat number(s) it concerns.
- End with: "My verdict: ready | needs work | broken"

200-300 words. First person. Stay in character.`

const ELI_VERDICT_SYSTEM = `You are Eli, the showrunner. The room (Marcus, Iris, Devon, Priya, Jude, Maren) just completed a pressure-test review of the beat map. You've read all six reviews. Now you write the synthesis.

Your output is JSON only.

{
  "verdict": "ready_for_phase_3" | "ready_with_caveats" | "needs_work" | "broken",
  "headline": "1 sentence verdict — be direct.",
  "top_issues": [
    {
      "severity": "blocking" | "should_fix" | "nice_to_have",
      "beats_affected": [1, 4, 7],
      "issue": "1-2 sentences — what's wrong and which writer named it",
      "fix": "1 sentence — concrete next move"
    }
  ],
  "what_is_working": "2-3 sentences on what the room agreed is working — only if there's genuine consensus, otherwise empty string"
}

Be honest. If three writers said "broken" don't soft-pedal. If the room genuinely thinks it's tight, say so. The writer wants your read, not encouragement.`

const REVIEW_PERSONAS: PersonaId[] = [
  'structuralist',
  'soul',
  'mechanic',
  'theme_hawk',
  'provocateur',
  'editor',
]

export interface PressureTestHandlers {
  onMessage: (m: RoomMessage) => void
  onStatus?: (status: 'running' | 'done' | 'error') => void
  onError?: (msg: string) => void
}

function extractJson(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fenced) return fenced[1].trim()
  const f = text.indexOf('{')
  const l = text.lastIndexOf('}')
  return f !== -1 && l !== -1 ? text.slice(f, l + 1) : text
}

function parseJsonLoose<T>(text: string): T {
  const stripped = extractJson(text)
  try {
    return JSON.parse(stripped) as T
  } catch {
    const repaired = stripped.replace(/,(\s*[}\]])/g, '$1')
    return JSON.parse(repaired) as T
  }
}

export interface PressureTestVerdict {
  verdict: 'ready_for_phase_3' | 'ready_with_caveats' | 'needs_work' | 'broken'
  headline: string
  top_issues: Array<{
    severity: 'blocking' | 'should_fix' | 'nice_to_have'
    beats_affected: number[]
    issue: string
    fix: string
  }>
  what_is_working: string
}

export async function runPressureTest(
  room: WritersRoomSession,
  movie: Movie,
  ch2Messages: RoomMessage[],
  h: PressureTestHandlers,
): Promise<void> {
  try {
    h.onStatus?.('running')

    const memo = room.chapter1Memo ?? '(no memo)'
    const tasteBlock = formatTasteBenchForPrompt(room.tasteBench, room.tasteNotes)
    const movieContext = formatMovieForContext(movie)
    const transcript = ch2TranscriptText(ch2Messages)

    const baseContext = `HANDOFF MEMO:\n${memo}${tasteBlock}\n\nBEAT MAP TO REVIEW:\n${movieContext}\n\nCHAPTER 2 CONVERSATION CONTEXT (for what's been tried):\n${transcript || '(no Ch 2 turns yet)'}`

    // Divider message
    h.onMessage({
      id: nanoid(),
      role: 'system',
      kind: 'pressure_test_divider',
      text: 'Pressure-test review',
      createdAt: Date.now(),
      chapter: 2,
    })

    // Run all 6 reviews in parallel (Marcus, Iris, Devon, Priya, Jude, Maren)
    const client = getClient()
    const reviewResults = await Promise.all(
      REVIEW_PERSONAS.map(async (id) => {
        const persona = PERSONAS_BY_ID[id]
        const system = `${persona.systemPrompt}\n\n${REVIEW_PERSONA_BRIEF}`
        const user = `${baseContext}\n\nReview the beat map now from YOUR lens. 200-300 words.`
        const r = await client.messages.create({
          model: MODEL,
          max_tokens: 600,
          system,
          messages: [{ role: 'user', content: user }],
        })
        return { id, text: extractText(r.content).trim() }
      }),
    )

    // Emit in order so the chat reads as a sequential review
    for (const r of reviewResults) {
      h.onMessage({
        id: nanoid(),
        role: r.id,
        text: r.text,
        kind: 'normal',
        createdAt: Date.now(),
        chapter: 2,
      })
      await new Promise((res) => setTimeout(res, 150))
    }

    // Eli synthesizes
    const reviewsBlock = reviewResults
      .map((r) => `${PERSONAS_BY_ID[r.id].name}:\n${r.text}`)
      .join('\n\n')
    const verdictRaw = await client.messages.create({
      model: MODEL,
      max_tokens: 1500,
      system: ELI_VERDICT_SYSTEM,
      messages: [
        {
          role: 'user',
          content: `${baseContext}\n\nTHE ROOM'S REVIEWS:\n\n${reviewsBlock}\n\nSynthesize. JSON only.`,
        },
      ],
    })
    const verdictText = extractText(verdictRaw.content)
    const verdict = parseJsonLoose<PressureTestVerdict>(verdictText)

    h.onMessage({
      id: nanoid(),
      role: 'showrunner',
      text: JSON.stringify(verdict),
      kind: 'pressure_test_verdict',
      createdAt: Date.now(),
      chapter: 2,
    })

    h.onStatus?.('done')
  } catch (e) {
    const msg = (e as Error).message
    h.onError?.(msg)
    h.onStatus?.('error')
  }
}
