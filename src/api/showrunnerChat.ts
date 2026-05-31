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
  // SDK retries 429/408/5xx with exponential backoff. Bump from default 2 to 5
  // so transient rate-limit hits during pressure-test or other multi-call flows
  // recover gracefully.
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 5 })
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

/**
 * For pressure-test: just the committed changes so reviewers know what's
 * been adjusted, without the full debate transcript.
 */
function ch2CommitsOnlyText(messages: RoomMessage[]): string {
  const commits = messages
    .filter((m) => (m.chapter ?? 1) === 2)
    .filter((m) => m.kind === 'beat_rewrite_commit')
    .map((m) => `- ${m.text}`)
  return commits.length > 0 ? commits.join('\n') : '(no rewrites committed yet)'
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

const REVIEW_PERSONA_BRIEF = `You are reviewing a FINISHED beat map from your specific craft lens. This is a forensic pass: tell the writer the truth about what's working AND what's not.

Real screenplays — even good ones — are never perfect. The goal here isn't to find five things wrong because that's the format; it's to be honest. If your lens is satisfied, say so plainly. If it's not, say what's broken and quote phrasing when it helps.

Structure your review:
- 1 sentence: your overall read from your lens (positive or negative — both are valid).
- AS MANY specific findings as actually exist on your lens — 0 if you're satisfied, up to 5 if there's real work to do. Don't pad to a quota.
- If you have findings, each starts with the beat number(s) it concerns.
- End with: "My verdict: ready | needs work | broken" — calibrated as follows:
  - "ready" — your lens is satisfied. There may be 1-2 nice-to-haves but nothing is broken or weak on your axis.
  - "needs work" — there's at least one real weakness on your lens that needs addressing before Phase 3.
  - "broken" — your lens detects a fundamental flaw that calls the whole map into question.

A real script that satisfies your lens should get "ready" — don't withhold it because you think the writer wants pressure. Pressure is in the truth, not in the pessimism.

150-300 words. First person. Stay in character. Do NOT preface with your name — the UI labels you. Lead with your read.`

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

VERDICT THRESHOLDS (apply these strictly — your bias should be toward letting a working map graduate, not toward perfectionism):

- "ready_for_phase_3" — 4+ writers said "ready" on their lens. No "broken" verdicts. Any remaining concerns are nice-to-haves. This is the verdict for a screenplay that's shootable, not perfect.

- "ready_with_caveats" — most writers said "ready" or have only nice-to-haves. 0-1 should_fix items. No blocking issues, no "broken" verdicts. The writer can move to Phase 3 with a short list of known caveats.

- "needs_work" — at least one blocking issue OR multiple should_fix items the room agrees on. Real fixable weakness, not perfectionism.

- "broken" — at least two writers said "broken" OR there's a fundamental structural issue (no causal spine, no theme, protagonist arc reverses).

SEVERITY CALIBRATION for top_issues:
- "blocking" — the map cannot move to Phase 3 with this issue present. Used sparingly.
- "should_fix" — meaningful weakness that should be addressed but doesn't disqualify the map.
- "nice_to_have" — polish-level. Do NOT let these aggregate into "needs work" verdict.

Be honest in both directions. If the room genuinely thinks it's working, return "ready_for_phase_3" — don't withhold it because you assume the writer wants more pressure. Real screenplays graduate to production with rough edges; your job is to call when those edges are ACCEPTABLE vs. when they're DISQUALIFYING.

When a prior pressure-test verdict + applied rewrites are present in your input, acknowledge what was FIXED. If three blocking issues from last cycle were addressed and only one new should_fix has emerged, that's progress — verdict should reflect it, not pretend nothing changed.`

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
    // Use commits-only context, not full transcript — pressure-test is a
    // forensic pass on the artifact, not a re-litigation of the room debate.
    const commits = ch2CommitsOnlyText(ch2Messages)

    // Prior-cycle context: surface the most recent pressure-test verdict (if
    // any) and the rewrites applied since, so this pass can recognize
    // progress instead of re-flagging fixed issues.
    const priorVerdictBlock = (() => {
      const allMessages = [...ch2Messages]
      // Find most recent verdict before NOW
      let priorVerdict: { verdict?: string; top_issues?: Array<{ severity: string; issue: string }>; headline?: string } | null = null
      let priorVerdictIdx = -1
      for (let i = allMessages.length - 1; i >= 0; i--) {
        const m = allMessages[i]
        if (m.kind === 'pressure_test_verdict') {
          try {
            priorVerdict = JSON.parse(m.text)
            priorVerdictIdx = i
            break
          } catch {
            /* skip malformed */
          }
        }
      }
      if (!priorVerdict || priorVerdictIdx < 0) return ''
      // Collect rewrites committed since the prior verdict
      const commitsSince = allMessages
        .slice(priorVerdictIdx + 1)
        .filter((m) => m.kind === 'beat_rewrite_commit')
        .map((m) => `- ${m.text}`)
      const issuesList = (priorVerdict.top_issues ?? [])
        .map((i) => `  [${i.severity}] ${i.issue}`)
        .join('\n')
      return `\n\nPRIOR PRESSURE-TEST VERDICT (from earlier in this Ch 2 session):\n  Verdict: ${priorVerdict.verdict}\n  Headline: ${priorVerdict.headline ?? ''}\n  Issues flagged then:\n${issuesList || '  (none)'}\n\nREWRITES APPLIED SINCE THE PRIOR VERDICT:\n${commitsSince.length > 0 ? commitsSince.join('\n') : '(none)'}\n\nIMPORTANT: Do NOT re-flag issues the rewrites above have addressed. If a prior blocking issue is now resolved, name what changed and move on. The verdict should reflect PROGRESS — if blocking issues from last cycle were fixed, the new verdict should improve unless genuinely new problems emerged.`
    })()

    const baseContext = `HANDOFF MEMO:\n${memo}${tasteBlock}\n\nBEAT MAP TO REVIEW:\n${movieContext}\n\nREWRITES APPLIED IN CHAPTER 2 SO FAR:\n${commits}${priorVerdictBlock}`

    // Divider message
    h.onMessage({
      id: nanoid(),
      role: 'system',
      kind: 'pressure_test_divider',
      text: 'Pressure-test review',
      createdAt: Date.now(),
      chapter: 2,
    })

    // Run reviews SEQUENTIALLY with progressive emission so we (a) stay under
    // tier-1 rate limits, and (b) let the writer watch each review land.
    const client = getClient()
    const reviewResults: Array<{ id: PersonaId; text: string }> = []
    for (const id of REVIEW_PERSONAS) {
      const persona = PERSONAS_BY_ID[id]
      const system = `${persona.systemPrompt}\n\n${REVIEW_PERSONA_BRIEF}`
      const user = `${baseContext}\n\nReview the beat map now from YOUR lens. 200-300 words.`
      const r = await client.messages.create({
        model: MODEL,
        max_tokens: 600,
        system,
        messages: [{ role: 'user', content: user }],
      })
      const text = extractText(r.content).trim()
      reviewResults.push({ id, text })
      // Emit each review as it completes
      h.onMessage({
        id: nanoid(),
        role: id,
        text,
        kind: 'normal',
        createdAt: Date.now(),
        chapter: 2,
      })
      // Small gap so even if we burn under the rate limit, we don't pile up
      await new Promise((res) => setTimeout(res, 200))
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
