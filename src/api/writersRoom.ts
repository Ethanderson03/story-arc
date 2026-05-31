import Anthropic from '@anthropic-ai/sdk'
import { nanoid } from 'nanoid'
import type { PlotDirection, RoomMessage, TasteReference } from '../types'
import { PERSONAS_BY_ID, type PersonaId } from '../personas'
import { formatTasteBenchForPrompt } from './tasteBench'
import { runEditorReview, type EditorReview } from './editorReview'

const MODEL = 'claude-sonnet-4-5'
const MAX_TURNS = 12 // hard cap after first takes

function getClient(): Anthropic {
  const apiKey = import.meta.env.VITE_ANTHROPIC_API_KEY
  if (!apiKey) {
    throw new Error(
      'Missing VITE_ANTHROPIC_API_KEY. Copy .env.example to .env and add your key.',
    )
  }
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 5 })
}

function extractText(content: Anthropic.Messages.ContentBlock[]): string {
  const t = content.find((b) => b.type === 'text')
  return t && t.type === 'text' ? t.text : ''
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
    let repaired = stripped.replace(/,(\s*[}\]])/g, '$1')
    try {
      return JSON.parse(repaired) as T
    } catch {
      let inString = false
      let escape = false
      const stack: string[] = []
      for (let i = 0; i < repaired.length; i++) {
        const ch = repaired[i]
        if (escape) {
          escape = false
          continue
        }
        if (ch === '\\') {
          escape = true
          continue
        }
        if (ch === '"') {
          inString = !inString
          continue
        }
        if (inString) continue
        if (ch === '{' || ch === '[') stack.push(ch)
        else if (ch === '}') {
          if (stack[stack.length - 1] === '{') stack.pop()
        } else if (ch === ']') {
          if (stack[stack.length - 1] === '[') stack.pop()
        }
      }
      if (inString) repaired += '"'
      while (stack.length) {
        const ch = stack.pop()!
        repaired += ch === '{' ? '}' : ']'
      }
      repaired = repaired.replace(/,(\s*[}\]])/g, '$1')
      return JSON.parse(repaired) as T
    }
  }
}

async function callPersona(
  personaId: PersonaId,
  userPrompt: string,
  maxTokens = 400,
): Promise<string> {
  const client = getClient()
  const persona = PERSONAS_BY_ID[personaId]
  const message = await client.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    system: persona.systemPrompt,
    messages: [{ role: 'user', content: userPrompt }],
  })
  return extractText(message.content).trim()
}

const SPEAKER_IDS: PersonaId[] = [
  'structuralist',
  'soul',
  'mechanic',
  'theme_hawk',
  'provocateur',
]

const FIRST_TAKE_ORDER: PersonaId[] = [
  'structuralist',
  'soul',
  'mechanic',
  'theme_hawk',
]

function makeMessage(
  role: PersonaId | 'system' | 'user',
  text: string,
  kind: RoomMessage['kind'] = 'normal',
  targetRole?: PersonaId,
): RoomMessage {
  return {
    id: nanoid(),
    role,
    text,
    createdAt: Date.now(),
    kind,
    targetRole,
  }
}

function makeReviewMessage(review: EditorReview): RoomMessage {
  const text = JSON.stringify({
    verdict: review.verdict,
    rationale: review.rationale,
    specific_issues: review.specific_issues,
    suggested_fix: review.suggested_fix,
  })
  return {
    id: nanoid(),
    role: 'editor',
    text,
    kind: 'editor_review',
    createdAt: Date.now(),
  }
}

function formatTranscript(messages: RoomMessage[]): string {
  return messages
    .filter((m) => m.role !== 'system')
    .map((m) => {
      if (m.role === 'user') {
        return `→ THE WRITER (the human in the room) says:\n${m.text}`
      }
      if (m.kind === 'directive') {
        const target = m.targetRole
          ? PERSONAS_BY_ID[m.targetRole as PersonaId]?.name
          : 'next speaker'
        const eli = PERSONAS_BY_ID.showrunner.name
        return `→ ${eli} (to ${target}): ${m.text}`
      }
      const persona = PERSONAS_BY_ID[m.role as PersonaId]
      return `${persona?.name ?? m.role}:\n${m.text}`
    })
    .join('\n\n')
}

interface JudgeContinue {
  action: 'continue'
  next_speaker: PersonaId
  directive: string
}
interface JudgeCodify {
  action: 'codify'
  incisive_moment: string
  directions: Array<Record<string, string>>
}
type Judgment = JudgeContinue | JudgeCodify

interface JudgeOptions {
  feedbackMode?: boolean
  previousDirections?: PlotDirection[]
  minTurnsBeforeCodify?: number
  totalMaxTurns?: number
  taste?: TasteContext
}

async function judgeRoom(
  seed: string,
  transcript: string,
  turnsSoFar: number,
  lastSpeaker: PersonaId | null,
  forceCodify: boolean,
  opts: JudgeOptions = {},
): Promise<Judgment> {
  const maxTurns = opts.totalMaxTurns ?? MAX_TURNS
  const minBeforeCodify = opts.minTurnsBeforeCodify ?? 0

  const feedbackBlock = opts.feedbackMode
    ? `\n\nFEEDBACK ROUND — THIS IS NOT A FIRST PASS.
The writer (the human, addressed in the transcript as "THE WRITER") just left notes on a previous set of directions. The room must run a NEW round of debate that reacts to those notes, then codify DIFFERENT directions.

PREVIOUS DIRECTIONS THE WRITER REACTED TO:
${(opts.previousDirections ?? [])
  .map(
    (d) =>
      `- "${d.title}" — theme: ${d.theme}` +
      (d.userReaction ? ` [${d.userReaction === 'keep' ? 'KEEP/SHARPEN' : 'DISCARD'}]` : '') +
      (d.userNote?.trim() ? `\n    note: ${d.userNote.trim()}` : ''),
  )
  .join('\n')}

You MUST:
1. Run real new debate (continue calling writers) before codifying. Minimum ${minBeforeCodify} turns of new conversation.
2. The writers must address the writer's notes by name. Call writers who can speak to the writer's specific concerns.
3. When you do codify, produce 2-3 DIFFERENT directions. Do NOT reuse the previous titles or themes. KEEP/SHARPEN directions should be EVOLVED, not duplicated. DISCARD directions should be replaced entirely.`
    : ''

  const codifyGateClause =
    opts.feedbackMode && turnsSoFar < minBeforeCodify && !forceCodify
      ? `\n\nIMPORTANT: You MUST output action: "continue" for this turn. The room has not yet debated the writer's notes — codifying now would just re-emit the previous directions.`
      : ''

  const forceClause = forceCodify
    ? `\n\nIMPORTANT: This is the final turn — you MUST codify now. Output action: "codify" no matter what.`
    : codifyGateClause

  const lastClause = lastSpeaker
    ? `\nLAST SPEAKER: ${PERSONAS_BY_ID[lastSpeaker].name} (do not call them again immediately).`
    : ''

  const tasteBlock = formatTasteBenchForPrompt(opts.taste?.bench, opts.taste?.notes)
  const codifyTasteLine = `\n\nWhen you codify directions, every direction MUST cite 1-2 taste-bench references by title that anchor it (e.g. "structurally most like X; tonally like Y"). Use the bench above.`

  const userPrompt = `STORY SEED:\n${seed}${tasteBlock}\n\nTRANSCRIPT SO FAR:\n${transcript}\n\nTurns completed in THIS round: ${turnsSoFar} / ${maxTurns}.${feedbackBlock}${lastClause}${forceClause}${codifyTasteLine}\n\nMake your call. Continue or codify? Output JSON only.`

  const raw = await callPersona('showrunner', userPrompt, 1500)
  try {
    return parseJsonLoose<Judgment>(raw)
  } catch (e) {
    throw new Error(
      `Showrunner returned unparseable JSON: ${(e as Error).message}\n\n${raw.slice(0, 400)}`,
    )
  }
}

async function callSpeaker(
  speaker: PersonaId,
  seed: string,
  transcript: string,
  directive: string | null,
  taste?: TasteContext,
): Promise<string> {
  const directiveLine = directive
    ? `\n\nSHOWRUNNER DIRECTIVE TO YOU:\n${directive}\n\nRespond to this directly. Reference the writer and claim you're engaging with by name. Where useful, cite a taste-bench reference by title to anchor your point. 3-5 sentences.`
    : `\n\nGive your read on this seed. Where useful, cite a taste-bench reference by title to anchor your point. 3-5 sentences. Stay in character.`
  const transcriptBlock = transcript
    ? `\n\nROOM TRANSCRIPT SO FAR:\n${transcript}`
    : ''
  const tasteBlock = formatTasteBenchForPrompt(taste?.bench, taste?.notes)
  const prompt = `STORY SEED:\n${seed}${tasteBlock}${transcriptBlock}${directiveLine}`
  return callPersona(speaker, prompt, 450)
}

export interface RunRoomHandlers {
  onStatus: (
    status:
      | 'running_takes'
      | 'running_provocateur'
      | 'running_showrunner'
      | 'done'
      | 'error',
    error?: string,
  ) => void
  onMessage: (message: RoomMessage) => void
  onDirections: (directions: PlotDirection[], incisiveMoment?: string) => void
}

export interface TasteContext {
  bench?: TasteReference[]
  notes?: string
}

/**
 * Re-run the room with writer feedback. Takes the previous transcript and
 * directions, appends a user message with per-direction notes + general
 * feedback, and lets Eli conduct a new round that codifies fresh directions.
 *
 * `currentDirections` are the directions to react to. Their userReaction and
 * userNote fields drive the feedback the room hears.
 *
 * Returns through the same handlers (onMessage/onStatus/onDirections). The
 * caller should APPEND the new directions to the existing list with an
 * incremented round number.
 */
export async function runFeedbackRound(
  seed: string,
  priorMessages: RoomMessage[],
  currentDirections: PlotDirection[],
  generalFeedback: string,
  nextRound: number,
  h: RunRoomHandlers,
  taste?: TasteContext,
): Promise<void> {
  try {
    h.onStatus('running_takes')

    // Build a user message that captures the writer's reactions + notes
    const reactionLines = currentDirections
      .map((d) => {
        const tag = d.userReaction
          ? d.userReaction === 'keep'
            ? '[KEEP / SHARPEN]'
            : '[DISCARD]'
          : '[no strong reaction]'
        const note = d.userNote?.trim()
          ? `\n  Notes: ${d.userNote.trim()}`
          : ''
        return `- "${d.title}" ${tag}${note}`
      })
      .join('\n')

    const generalLine = generalFeedback.trim()
      ? `\n\nGeneral notes for the next round:\n${generalFeedback.trim()}`
      : ''

    const userText = `Notes on the current directions:\n${reactionLines}${generalLine}\n\nGo back to the drawing board. Take the keep/sharpen directions and push them deeper or pivot. Drop the discarded ones. Address my notes directly.`

    const userMsg: RoomMessage = {
      id: nanoid(),
      role: 'user',
      text: userText,
      createdAt: Date.now(),
      kind: 'normal',
    }
    const messages = [...priorMessages, userMsg]
    h.onMessage(userMsg)

    // Show Eli framing the next round
    const eliFraming = makeMessage(
      'showrunner',
      `New round. Reading the writer's notes — let's reopen on this.`,
      'normal',
    )
    messages.push(eliFraming)
    h.onMessage(eliFraming)

    // Conducted loop: Eli judges who speaks, runs until codify or max turns
    let lastSpeaker: PersonaId | null = null
    let turn = 0
    const MAX_FEEDBACK_TURNS = 8
    const MIN_FEEDBACK_TURNS = 4

    while (turn < MAX_FEEDBACK_TURNS) {
      h.onStatus('running_showrunner')
      const transcript = formatTranscript(messages)
      const forceCodify = turn >= MAX_FEEDBACK_TURNS - 1

      const judgment = await judgeRoom(
        seed,
        transcript,
        turn,
        lastSpeaker,
        forceCodify,
        {
          feedbackMode: true,
          previousDirections: currentDirections,
          minTurnsBeforeCodify: MIN_FEEDBACK_TURNS,
          totalMaxTurns: MAX_FEEDBACK_TURNS,
          taste,
        },
      )

      if (judgment.action === 'codify') {
        const incisive = judgment.incisive_moment ?? ''
        if (incisive) {
          const m = makeMessage('showrunner', incisive, 'codify')
          messages.push(m)
          h.onMessage(m)
        }
        const directions: PlotDirection[] = (judgment.directions ?? []).map(
          (d) => ({
            id: nanoid(),
            title: d.title ?? 'Untitled direction',
            logline: d.logline ?? '',
            theme: d.theme ?? '',
            protagonistName: d.protagonist_name ?? '',
            protagonistWant: d.protagonist_want ?? '',
            protagonistNeed: d.protagonist_need ?? '',
            angle: d.angle ?? '',
            championedBy: (d.championed_by as PersonaId) ?? 'showrunner',
            round: nextRound,
          }),
        )

        // Maren reviews the feedback-round directions too
        try {
          const reviewContext = `SEED:\n${seed}\n\nFEEDBACK ROUND ${nextRound}.\n\nINCISIVE MOMENT:\n${incisive}\n\nNEW CODIFIED DIRECTIONS:\n${directions
            .map(
              (d) =>
                `"${d.title}" — theme: ${d.theme} · ${d.protagonistName} wants: ${d.protagonistWant} · needs: ${d.protagonistNeed} · angle: ${d.angle}`,
            )
            .join('\n')}\n\nPREVIOUS DIRECTIONS THE WRITER REACTED TO:\n${currentDirections
            .map((d) => `"${d.title}" — ${d.theme}${d.userReaction ? ` [${d.userReaction}]` : ''}${d.userNote ? ` (note: ${d.userNote})` : ''}`)
            .join('\n')}`
          const review = await runEditorReview('codify', reviewContext)
          if (review.verdict !== 'proceed') {
            h.onMessage(makeReviewMessage(review))
          }
        } catch (e) {
          console.warn('Maren codify review failed', e)
        }

        h.onDirections(directions, incisive)
        h.onStatus('done')
        return
      }

      const nextSpeaker = judgment.next_speaker
      const directive = judgment.directive ?? ''
      if (directive) {
        const dm = makeMessage(
          'showrunner',
          directive,
          'directive',
          nextSpeaker,
        )
        messages.push(dm)
        h.onMessage(dm)
      }

      h.onStatus(
        nextSpeaker === 'provocateur'
          ? 'running_provocateur'
          : 'running_takes',
      )

      const transcriptForSpeaker = formatTranscript(messages)
      const speakerText = await callSpeaker(
        nextSpeaker,
        seed,
        transcriptForSpeaker,
        directive,
        taste,
      )
      const speakerMsg = makeMessage(nextSpeaker, speakerText)
      messages.push(speakerMsg)
      h.onMessage(speakerMsg)

      lastSpeaker = nextSpeaker
      turn++
      await new Promise((r) => setTimeout(r, 200))
    }

    h.onStatus('error', 'Feedback round exceeded max turns without codifying.')
  } catch (e) {
    const msg = (e as Error).message
    h.onMessage(makeMessage('system', `Error: ${msg}`))
    h.onStatus('error', msg)
  }
}

export async function runRoom(
  seed: string,
  h: RunRoomHandlers,
  taste?: TasteContext,
): Promise<void> {
  try {
    // Round 1: parallel first takes from 4 voices (no Provocateur yet — they need
    // something to counter).
    h.onStatus('running_takes')
    const tasteBlock = formatTasteBenchForPrompt(taste?.bench, taste?.notes)
    const firstPrompt = `STORY SEED:\n${seed}${tasteBlock}\n\nGive your first read on this seed. Where useful, cite a taste-bench reference by title to anchor your instinct. 3-5 sentences. Stay in character.`
    const takes = await Promise.all(
      FIRST_TAKE_ORDER.map((id) => callPersona(id, firstPrompt, 350)),
    )
    const messages: RoomMessage[] = []
    for (let i = 0; i < FIRST_TAKE_ORDER.length; i++) {
      const msg = makeMessage(FIRST_TAKE_ORDER[i], takes[i])
      messages.push(msg)
      h.onMessage(msg)
      await new Promise((r) => setTimeout(r, 200))
    }

    let lastSpeaker: PersonaId = FIRST_TAKE_ORDER[FIRST_TAKE_ORDER.length - 1]
    let turn = 0

    while (turn < MAX_TURNS) {
      h.onStatus('running_showrunner')

      const transcript = formatTranscript(messages)
      const forceCodify = turn >= MAX_TURNS - 1

      const judgment = await judgeRoom(
        seed,
        transcript,
        turn,
        lastSpeaker,
        forceCodify,
        { taste },
      )

      if (judgment.action === 'codify') {
        const incisive = judgment.incisive_moment ?? ''
        if (incisive) {
          const m = makeMessage('showrunner', incisive, 'codify')
          messages.push(m)
          h.onMessage(m)
        }
        const directions: PlotDirection[] = (judgment.directions ?? []).map(
          (d) => ({
            id: nanoid(),
            title: d.title ?? 'Untitled direction',
            logline: d.logline ?? '',
            theme: d.theme ?? '',
            protagonistName: d.protagonist_name ?? '',
            protagonistWant: d.protagonist_want ?? '',
            protagonistNeed: d.protagonist_need ?? '',
            angle: d.angle ?? '',
            championedBy: (d.championed_by as PersonaId) ?? 'showrunner',
          }),
        )

        // Maren reviews before directions reach the writer
        try {
          const reviewContext = `SEED:\n${seed}\n\nINCISIVE MOMENT:\n${incisive}\n\nCODIFIED DIRECTIONS:\n${directions
            .map(
              (d) =>
                `"${d.title}" — theme: ${d.theme} · ${d.protagonistName} wants: ${d.protagonistWant} · needs: ${d.protagonistNeed} · angle: ${d.angle}`,
            )
            .join('\n')}`
          const review = await runEditorReview('codify', reviewContext)
          if (review.verdict !== 'proceed') {
            h.onMessage(makeReviewMessage(review))
          }
        } catch (e) {
          console.warn('Maren codify review failed', e)
        }

        h.onDirections(directions, incisive)
        h.onStatus('done')
        return
      }

      // CONTINUE: emit directive, then the speaker responds
      const nextSpeaker = judgment.next_speaker
      const directive = judgment.directive ?? ''
      if (directive) {
        const dm = makeMessage(
          'showrunner',
          directive,
          'directive',
          nextSpeaker,
        )
        messages.push(dm)
        h.onMessage(dm)
      }

      // Use the Provocateur status label when they're up; otherwise general
      h.onStatus(
        nextSpeaker === 'provocateur'
          ? 'running_provocateur'
          : 'running_takes',
      )

      const transcriptForSpeaker = formatTranscript(messages)
      const speakerText = await callSpeaker(
        nextSpeaker,
        seed,
        transcriptForSpeaker,
        directive,
        taste,
      )
      const speakerMsg = makeMessage(nextSpeaker, speakerText)
      messages.push(speakerMsg)
      h.onMessage(speakerMsg)

      lastSpeaker = nextSpeaker
      turn++
      await new Promise((r) => setTimeout(r, 200))
    }

    // Safety: shouldn't reach here because forceCodify will trigger
    h.onStatus('error', 'Room exceeded max turns without codifying.')
  } catch (e) {
    const msg = (e as Error).message
    h.onMessage(makeMessage('system', `Error: ${msg}`))
    h.onStatus('error', msg)
  }
}

/* ---------- Develop a chosen direction into a full beat map ---------- */

import type {
  Beat,
  BeatEdge,
  Character,
  ConnectorType,
  Movie,
  StickyColorName,
  ValueCharge,
} from '../types'
import { CONNECTOR_TYPES, STICKY_COLORS } from '../types'

interface GenBeat {
  title: string
  summary: string
  subtext?: string
  characters: string[]
  connector_from_previous: ConnectorType | null
  want?: string
  obstacle?: string
  value_charge?: number
}

interface GenMovie {
  title: string
  characters: string[]
  beats: GenBeat[]
}

const DEVELOP_SYSTEM = `You are a story architect in the tradition of Aristotle, McKee, and Truby. You are given a story seed, a writers-room transcript, and a chosen plot direction (theme, protagonist, want, need, angle). Build a full beat map for THIS direction. Stay anchored to its theme and the want/need tension — do not drift into a generic version of the seed.

Rules:
- Output ONLY a JSON object matching the schema. No prose, no markdown, no fences.
- Number of beats: enough to cover the arc with no filler. Usually 9-14. Fewer if the story is intimate and tight; more only if it genuinely needs them.
- Each beat: 2-6 word title; 1-2 sentence summary (outer action); 1 sentence subtext (what is REALLY happening underneath); want (4-10 words); obstacle (4-10 words); value_charge (-2..+2 at end of beat); connector_from_previous ("Therefore" | "But" | "However" | "Meanwhile" | "And" | null).
- Great stories oscillate — alternate gains and losses on the value charge. Do not return a flat curve.
- Per Trey Parker: never "and then" between beats. Use Therefore or But.
- characters: 1-4 main characters per beat, by name. Top-level "characters" is the canonical 3-6 person cast.

Schema:
{
  "title": string,
  "characters": string[],
  "beats": [
    {
      "title": string,
      "summary": string,
      "subtext": string,
      "characters": string[],
      "connector_from_previous": "Therefore" | "But" | "However" | "Meanwhile" | "And" | null,
      "want": string,
      "obstacle": string,
      "value_charge": -2 | -1 | 0 | 1 | 2
    }
  ]
}`

function pickColor(index: number): StickyColorName {
  return STICKY_COLORS[index % STICKY_COLORS.length].name
}

function normalizeConnector(c: unknown): ConnectorType {
  if (typeof c === 'string' && CONNECTOR_TYPES.includes(c as ConnectorType)) {
    return c as ConnectorType
  }
  return 'Therefore'
}

function clampCharge(n: unknown): ValueCharge {
  const v = typeof n === 'number' ? Math.round(n) : 0
  if (v <= -2) return -2
  if (v >= 2) return 2
  return v as ValueCharge
}

export async function developDirection(
  seed: string,
  transcript: string,
  direction: PlotDirection,
): Promise<Movie> {
  const client = getClient()
  const userPrompt = `STORY SEED:\n${seed}\n\nWRITERS ROOM TRANSCRIPT:\n${transcript}\n\nCHOSEN DIRECTION:\nTitle: ${direction.title}\nLogline: ${direction.logline}\nTheme (controlling idea): ${direction.theme}\nProtagonist: ${direction.protagonistName}\nWant (conscious goal): ${direction.protagonistWant}\nNeed (unconscious lesson): ${direction.protagonistNeed}\nAngle: ${direction.angle}\n\nReturn the full beat map JSON now, anchored to this direction.`

  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 4096,
    system: DEVELOP_SYSTEM,
    messages: [{ role: 'user', content: userPrompt }],
  })

  const text = extractText(message.content)
  let parsed: GenMovie
  try {
    parsed = JSON.parse(extractJson(text))
  } catch (e) {
    throw new Error(`Could not parse beat map: ${(e as Error).message}`)
  }

  const characters: Character[] = (parsed.characters ?? []).map((name, i) => ({
    id: nanoid(),
    name,
    color: pickColor(i),
  }))
  const charByName = new Map(characters.map((c) => [c.name.toLowerCase(), c.id]))

  const beats: Beat[] = (parsed.beats ?? []).map((b, i) => ({
    id: nanoid(),
    title: b.title || `Beat ${i + 1}`,
    summary: b.summary || '',
    subtext: b.subtext ?? '',
    characterIds: (b.characters ?? [])
      .map((n) => charByName.get(n.toLowerCase()))
      .filter((id): id is string => Boolean(id)),
    order: i,
    want: b.want ?? '',
    obstacle: b.obstacle ?? '',
    valueCharge: clampCharge(b.value_charge),
  }))

  const edges: BeatEdge[] = []
  for (let i = 0; i < beats.length - 1; i++) {
    const next = parsed.beats[i + 1]
    edges.push({
      id: nanoid(),
      fromId: beats[i].id,
      toId: beats[i + 1].id,
      connector: normalizeConnector(next?.connector_from_previous),
    })
  }

  return {
    id: nanoid(),
    title: parsed.title || direction.title,
    createdAt: Date.now(),
    characters,
    beats,
    edges,
    theme: direction.theme,
    protagonistName: direction.protagonistName,
    protagonistWant: direction.protagonistWant,
    protagonistNeed: direction.protagonistNeed,
  }
}
