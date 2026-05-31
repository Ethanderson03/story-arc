import Anthropic from '@anthropic-ai/sdk'
import { nanoid } from 'nanoid'
import type {
  Beat,
  BeatEdge,
  Character,
  ConnectorType,
  DevelopmentSession,
  Movie,
  PlotDirection,
  RoomMessage,
  SkeletonRecommendation,
  SlotOption,
  StickyColorName,
  ValueCharge,
} from '../types'
import { CONNECTOR_TYPES, STICKY_COLORS } from '../types'
import { PERSONAS_BY_ID, type PersonaId } from '../personas'
import {
  SKELETONS,
  SKELETONS_BY_ID,
  type Skeleton,
  type SkeletonSlot,
} from '../skeletons'
import { formatTasteBenchForPrompt } from './tasteBench'
import { runEditorReview, type EditorReview } from './editorReview'

const MODEL = 'claude-sonnet-4-5'
// Min/max speakers per slot (the opener counts as speaker 1)
const MIN_SPEAKERS_VERTEX = 4
const MAX_SPEAKERS_VERTEX = 6
const MIN_SPEAKERS_CONNECTIVE = 3
const MAX_SPEAKERS_CONNECTIVE = 4

function getClient(): Anthropic {
  const apiKey = import.meta.env.VITE_ANTHROPIC_API_KEY
  if (!apiKey) {
    throw new Error('Missing VITE_ANTHROPIC_API_KEY')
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

/**
 * Try to parse JSON; if it fails, attempt common repairs:
 * - strip trailing commas before ] or }
 * - close any unclosed strings (by appending ")
 * - close unclosed arrays/objects by appending ] or }
 */
function parseJsonLoose<T>(text: string): T {
  const stripped = extractJson(text)
  try {
    return JSON.parse(stripped) as T
  } catch {
    // First repair: remove trailing commas
    let repaired = stripped.replace(/,(\s*[}\]])/g, '$1')
    try {
      return JSON.parse(repaired) as T
    } catch {
      // Second repair: balance open structures by closing them
      // Count chars while respecting strings + escapes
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
      // Also strip trailing commas again after closing
      repaired = repaired.replace(/,(\s*[}\]])/g, '$1')
      return JSON.parse(repaired) as T
    }
  }
}

async function callPersona(
  personaId: PersonaId,
  systemPromptOverride: string | null,
  userPrompt: string,
  maxTokens = 500,
): Promise<string> {
  const client = getClient()
  const persona = PERSONAS_BY_ID[personaId]
  const system = systemPromptOverride ?? persona.systemPrompt
  const message = await client.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    system,
    messages: [{ role: 'user', content: userPrompt }],
  })
  return extractText(message.content).trim()
}

function makeMessage(
  role: PersonaId | 'system' | 'user',
  text: string,
  kind: RoomMessage['kind'] = 'normal',
  targetRole?: PersonaId,
  slotId?: string,
): RoomMessage {
  return {
    id: nanoid(),
    role,
    text,
    createdAt: Date.now(),
    kind,
    targetRole,
    slotId,
  }
}

function makeReviewMessage(review: EditorReview, slotId?: string): RoomMessage {
  return {
    id: nanoid(),
    role: 'editor',
    text: JSON.stringify({
      verdict: review.verdict,
      rationale: review.rationale,
      specific_issues: review.specific_issues,
      suggested_fix: review.suggested_fix,
    }),
    kind: 'editor_review',
    createdAt: Date.now(),
    slotId,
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

function directionBrief(direction: PlotDirection): string {
  return `DIRECTION:
Title: ${direction.title}
Logline: ${direction.logline}
Theme (controlling idea): ${direction.theme}
Protagonist: ${direction.protagonistName}
Want: ${direction.protagonistWant}
Need: ${direction.protagonistNeed}
Angle: ${direction.angle}`
}

/* ---------------- PHASE 0: pick the skeleton ---------------- */

const SKELETON_RECOMMENDER_SYSTEM = `You are Eli, the moderator of the room. You have just heard your writers (Marcus, Iris, Devon, Priya, Jude) argue briefly about which structural skeleton best serves a specific plot direction. Your job: rank the skeletons that genuinely fit this story.

How many: typically 2-3. Sometimes 1 if only one skeleton really serves this story and the others would distort it. Sometimes 4 if the room surfaced multiple real options. Be honest, not formulaic.

The available skeletons are:
- three_act: Three-Act (Syd Field). Minimalist, intimate, lets the story breathe.
- story_circle: Story Circle (Dan Harmon). Character interiority, transformation arc.
- heros_journey: Hero's Journey (Vogler). Mythic, archetypal, transformation through ordeal.
- save_the_cat: Save the Cat (Snyder). Plot-forward, audience-aware, genre-friendly.

Output ONLY JSON, no prose, no fences:
{
  "recommendations": [
    {
      "skeleton_id": "three_act" | "story_circle" | "heros_journey" | "save_the_cat",
      "rationale": "2-3 sentences naming why THIS skeleton serves THIS direction's theme/want/need. Reference a writer by name (Marcus, Iris, Devon, Priya, Jude) when relevant.",
      "championed_by": "structuralist" | "soul" | "mechanic" | "theme_hawk" | "provocateur" | "showrunner"
    }
  ]
}

Best fit first. Be ruthless about distinction — if two skeletons would produce essentially the same movie, only include one.`

export interface DevelopmentHandlers {
  onStatus: (
    status: DevelopmentSession['status'],
    error?: string,
  ) => void
  onMessage: (message: RoomMessage) => void
  onSkeletonRecommendations: (recs: SkeletonRecommendation[]) => void
  onSlotOptions: (slotId: string, options: SlotOption[]) => void
  onDevelopmentComplete: (movie: Movie) => void
}

const SKELETON_TAKE_PERSONAS: PersonaId[] = [
  'mechanic',
  'soul',
  'theme_hawk',
  'provocateur',
]

export async function runPhase0PickSkeleton(
  direction: PlotDirection,
  seed: string,
  roomTranscript: string,
  h: DevelopmentHandlers,
  taste?: { bench?: import('../types').TasteReference[]; notes?: string },
): Promise<void> {
  try {
    h.onStatus('phase0_debating')

    const tasteBlock = formatTasteBenchForPrompt(taste?.bench, taste?.notes)
    const context = `STORY SEED:\n${seed}${tasteBlock}\n\nWRITERS ROOM TRANSCRIPT (background):\n${roomTranscript || '(none)'}\n\n${directionBrief(direction)}`

    const skeletonPrompt = `${context}\n\nThe room is deciding which structural skeleton to ride for this direction. The options are: Three-Act (Field), Story Circle (Harmon), Hero's Journey (Vogler), Save the Cat (Snyder).\n\nGive your read on which skeleton best serves THIS direction. Name the skeleton by name. 2-3 sentences. Stay in character.`

    const takes = await Promise.all(
      SKELETON_TAKE_PERSONAS.map((id) =>
        callPersona(id, null, skeletonPrompt, 300),
      ),
    )

    const messages: RoomMessage[] = []
    for (let i = 0; i < SKELETON_TAKE_PERSONAS.length; i++) {
      const msg = makeMessage(SKELETON_TAKE_PERSONAS[i], takes[i])
      messages.push(msg)
      h.onMessage(msg)
      await new Promise((r) => setTimeout(r, 200))
    }

    const transcriptForShowrunner = formatTranscript(messages)
    const showrunnerPrompt = `${context}\n\nWHAT THE ROOM JUST SAID:\n${transcriptForShowrunner}\n\nRank 2-3 skeletons for this direction. Output JSON only.`

    const raw = await callPersona(
      'showrunner',
      SKELETON_RECOMMENDER_SYSTEM,
      showrunnerPrompt,
      2000,
    )

    let parsed: { recommendations: Array<Record<string, string>> }
    try {
      parsed = parseJsonLoose<{
        recommendations: Array<Record<string, string>>
      }>(raw)
    } catch (e) {
      throw new Error(
        `Skeleton recommender returned unparseable JSON: ${(e as Error).message}\n\nRaw start: ${raw.slice(0, 200)}`,
      )
    }

    const recs: SkeletonRecommendation[] = (parsed.recommendations ?? [])
      .filter((r) => SKELETONS_BY_ID[r.skeleton_id])
      .map((r) => ({
        skeletonId: r.skeleton_id,
        rationale: r.rationale ?? '',
        championedBy: (r.champion ?? r.championed_by ?? 'showrunner') as PersonaId,
      }))

    // Maren reviews skeleton picks before surfacing
    try {
      const reviewContext = `${context}\n\nSKELETON RECOMMENDATIONS:\n${recs
        .map((r) => `- ${r.skeletonId} (championed by ${r.championedBy}): ${r.rationale}`)
        .join('\n')}`
      const review = await runEditorReview('skeleton', reviewContext)
      if (review.verdict !== 'proceed') {
        h.onMessage(makeReviewMessage(review))
      }
    } catch (e) {
      console.warn('Maren skeleton review failed', e)
    }

    h.onSkeletonRecommendations(recs)
    h.onMessage(
      makeMessage(
        'showrunner',
        `Three takes here — see the skeleton picker. Once you lock one, we'll walk it slot by slot.`,
        'normal',
      ),
    )
    h.onStatus('phase0_awaiting')
  } catch (e) {
    const msg = (e as Error).message
    h.onMessage(makeMessage('system', `Error: ${msg}`))
    h.onStatus('error', msg)
  }
}

/* ---------------- PHASE 1: debate + options per slot ---------------- */

const SLOT_OPTIONS_SYSTEM = `You are Eli, the moderator. The room (Marcus, Iris, Devon, Priya, Jude) has just debated how to fill a specific structural slot in a chosen skeleton for a chosen story direction. Your job: produce concrete options for filling this slot — each one a real possibility that the room raised or implied.

How many options: as many as the room actually raised distinct directions for. Typically 2-4. Sometimes 1 if there's only one strong move and the writer should know that. Sometimes 5 if the room genuinely surfaced that many. Don't pad with variants of the same idea; don't truncate to a number.

If the user has provided previous options and notes, your new options must be DIFFERENT from the previous ones — directly responsive to the writer's feedback, not minor variations. Title and beat content should distinctly evolve based on the notes.

Each option is a single BEAT that goes in this slot. Each option must include:
- A short title for the beat (2-6 words)
- A summary: 1-2 sentences of the OUTER action (what happens visibly)
- A subtext: 1 sentence of what is REALLY happening underneath
- Want and obstacle for this beat (4-10 words each)
- A value charge for the end of this beat (-2..+2)
- A rationale (2-3 sentences) on what this option foregrounds and which writer's argument it carries

Options must be DISTINCT — different choices that would produce different downstream beats.

Output ONLY JSON. No prose. No fences.

{
  "options": [
    {
      "title": "short label for the choice (5-10 words)",
      "beat_title": "2-6 words",
      "beat_summary": "1-2 sentences, the outer action",
      "beat_subtext": "1 sentence, the real underneath",
      "want": "4-10 words",
      "obstacle": "4-10 words",
      "value_charge": -2 | -1 | 0 | 1 | 2,
      "rationale": "2-3 sentences on what this option foregrounds and the writer-argument it carries. Reference the writer by name (Marcus, Iris, Devon, Priya, Jude).",
      "championed_by": "structuralist" | "soul" | "mechanic" | "theme_hawk" | "provocateur"
    }
  ]
}`

interface ContinueJudgment {
  action: 'continue'
  next_speaker: PersonaId
  directive: string
}
interface ProposeJudgment {
  action: 'propose'
  rationale?: string
}
type SlotJudgment = ContinueJudgment | ProposeJudgment

const SLOT_CONDUCTOR_SYSTEM = `You are Eli, the moderator of a writers room developing ONE slot of a story skeleton. Five writers are in the room (each with a first name and a craft instinct):
- Marcus (causal spine, value shifts)
- Iris (wound, want, need)
- Devon (genre contract, audience)
- Priya (controlling idea, theme)
- Jude (the dissenter — counters consensus)

After each turn (or to open the debate), decide ONE of two things:

(a) CONTINUE — call the next speaker by name with a specific directive.
(b) PROPOSE — end the debate; we will compile options next.

REQUIREMENTS:
- Every slot must hear from at least 3 DISTINCT writers (4 for vertex slots) before you may propose. Do not propose with fewer voices — the room hasn't happened yet.
- Never call the same speaker twice in a row.
- Prefer calling a writer who has NOT yet spoken in this slot over one who has.
- For subsequent turns, force collisions — call a writer who would push back on what was just said.

HOW TO PICK THE OPENER (when no one has spoken yet on this slot):
Match the opener to the slot's craft demand:
- Visual / image / setup slots (Opening Image, Final Image, Setup, Fun and Games, Ordinary World) → Devon or Marcus
- Theme / argument slots (Theme Stated, Break Into 3, Climax) → Priya
- Emotional / wound / interior slots (Debate, B Story, All Is Lost, Dark Night, Take, Ordeal) → Iris
- Inciting / reversal / inversion slots (Catalyst, Midpoint, Resurrection) → Jude for the unexpected, or Marcus for the conventional
- Lock-in / commitment slots (Break Into 2, Threshold, Go) → Marcus

Output ONLY JSON, no prose, no fences. Use the persona_id (structuralist/soul/mechanic/theme_hawk/provocateur) for next_speaker, but address them BY FIRST NAME in the directive.

If CONTINUE:
{ "action": "continue", "next_speaker": "structuralist" | "soul" | "mechanic" | "theme_hawk" | "provocateur", "directive": "1-2 sentences addressing them by first name. If opening, frame the slot and the question. If responding, reference a specific claim by name (e.g. 'Iris — push back on Devon's image; the room isn't feeling the wound yet.')" }

If PROPOSE:
{ "action": "propose", "rationale": "1 sentence on what is ready to be compiled into options." }`

async function judgeSlotDebate(
  context: string,
  transcript: string,
  speakersSoFar: number,
  isVertex: boolean,
  lastSpeaker: PersonaId | null,
  spokenSet: Set<PersonaId>,
  allowProposal: boolean,
  forceProposal: boolean,
): Promise<SlotJudgment> {
  const minSpeakers = isVertex ? MIN_SPEAKERS_VERTEX : MIN_SPEAKERS_CONNECTIVE
  const maxSpeakers = isVertex ? MAX_SPEAKERS_VERTEX : MAX_SPEAKERS_CONNECTIVE

  const forceClause = forceProposal
    ? `\n\nIMPORTANT: This is the last allowed turn — output action: "propose" now.`
    : !allowProposal
      ? `\n\nIMPORTANT: At least ${minSpeakers} distinct voices required before you may propose. We have heard from ${spokenSet.size} so far. You MUST output action: "continue" and call the next speaker.`
      : ''

  const slotTypeLine = isVertex
    ? `\n\nThis is a VERTEX slot (load-bearing). Min ${minSpeakers}, max ${maxSpeakers} speakers. Press for a real collision.`
    : `\n\nThis is a CONNECTIVE slot. Min ${minSpeakers}, max ${maxSpeakers} speakers.`

  const lastClause = lastSpeaker
    ? `\nLAST SPEAKER: ${PERSONAS_BY_ID[lastSpeaker].name} — do not call them again next.`
    : `\nNO ONE has spoken yet on this slot. Pick the OPENER based on the slot's nature.`

  const spokenLine =
    spokenSet.size > 0
      ? `\nWRITERS WHO HAVE SPOKEN: ${[...spokenSet].map((p) => PERSONAS_BY_ID[p].name).join(', ')}.`
      : ''
  const yetToSpeakLine = (() => {
    const all: PersonaId[] = ['structuralist', 'soul', 'mechanic', 'theme_hawk', 'provocateur']
    const remaining = all.filter((p) => !spokenSet.has(p))
    return remaining.length > 0
      ? `\nWRITERS YET TO SPEAK: ${remaining.map((p) => PERSONAS_BY_ID[p].name).join(', ')}. Prefer one of them.`
      : ''
  })()

  const userPrompt = `${context}\n\nDEBATE SO FAR:\n${transcript || '(empty)'}\n\nSpeakers so far: ${speakersSoFar} (min ${minSpeakers}, max ${maxSpeakers}).${slotTypeLine}${lastClause}${spokenLine}${yetToSpeakLine}${forceClause}\n\nContinue or propose? JSON only.`

  const raw = await callPersona(
    'showrunner',
    SLOT_CONDUCTOR_SYSTEM,
    userPrompt,
    500,
  )

  try {
    return parseJsonLoose<SlotJudgment>(raw)
  } catch (e) {
    throw new Error(
      `Slot conductor returned unparseable JSON: ${(e as Error).message}\n\nRaw start: ${raw.slice(0, 200)}`,
    )
  }
}

async function callSpeakerForSlot(
  speaker: PersonaId,
  context: string,
  transcript: string,
  directive: string,
  isOpener: boolean,
): Promise<string> {
  if (isOpener) {
    const prompt = `${context}\n\nSHOWRUNNER FRAME:\n${directive || '(open the discussion on this slot)'}\n\nYou are opening the room's discussion on this slot. Give your first read — what this slot needs to do, and your instinct for how to fill it. 2-4 sentences. Stay in character.`
    return callPersona(speaker, null, prompt, 400)
  }
  const prompt = `${context}\n\nROOM TRANSCRIPT SO FAR:\n${transcript}\n\nPRIVATE NUDGE (do not quote, do not address the Showrunner): ${directive || '(continue the debate)'}\n\nNow you speak. Engage DIRECTLY with what a previous writer just said — name them and address their claim. Do not summarize the room. Push back, build on, or invert their point. 2-4 sentences. Stay in character.`
  return callPersona(speaker, null, prompt, 400)
}

export async function runPhase1Slot(
  dev: DevelopmentSession,
  h: DevelopmentHandlers,
): Promise<void> {
  if (!dev.skeletonId) {
    h.onStatus('error', 'No skeleton selected')
    return
  }
  const skeleton = SKELETONS_BY_ID[dev.skeletonId]
  if (!skeleton) {
    h.onStatus('error', 'Unknown skeleton')
    return
  }
  const slot = skeleton.slots[dev.currentSlotIndex]
  if (!slot) {
    h.onStatus('error', 'Slot index out of range')
    return
  }

  try {
    h.onStatus('phase1_debating')

    // Slot divider so the chat is navigable
    h.onMessage(
      makeMessage(
        'system',
        `Slot ${dev.currentSlotIndex + 1} of ${skeleton.slots.length}: ${slot.name}`,
        'slot_divider',
        undefined,
        slot.id,
      ),
    )

    const decisionsSoFar = Object.values(dev.slotDecisions)
      .map((d) => {
        const sk = SKELETONS_BY_ID[dev.skeletonId!]
        const decidedSlot = sk?.slots.find((s) => s.id === d.slotId)
        if (!decidedSlot) return ''
        const opt = d.options.find((o) => o.id === d.selectedOptionId)
        const text = d.userOverride
          ? `Override: ${d.userOverride}`
          : opt
            ? `${opt.beatTitle} — ${opt.beatSummary}`
            : '(skipped)'
        return `${decidedSlot.name}: ${text}`
      })
      .filter(Boolean)
      .join('\n')

    const tasteBlock = formatTasteBenchForPrompt(dev.tasteBench, dev.tasteNotes)
    const context = `STORY SEED:\n${dev.seed}${tasteBlock}\n\nWRITERS ROOM TRANSCRIPT (background):\n${dev.roomTranscript || '(none)'}\n\n${directionBrief(dev.directionSnapshot)}\n\nSKELETON: ${skeleton.name} (${skeleton.source}). ${skeleton.description}\n\nSLOTS DECIDED SO FAR:\n${decisionsSoFar || '(none)'}\n\nCURRENT SLOT: ${slot.name} — ${slot.function} (~ ${slot.pageAnchor ?? '—'})\n\nThe room is debating how to fill THIS slot for THIS direction.`

    const minSpeakers = slot.isVertex ? MIN_SPEAKERS_VERTEX : MIN_SPEAKERS_CONNECTIVE
    const maxSpeakers = slot.isVertex ? MAX_SPEAKERS_VERTEX : MAX_SPEAKERS_CONNECTIVE

    const messages: RoomMessage[] = []
    const spokenSet = new Set<PersonaId>()
    let lastSpeaker: PersonaId | null = null
    let speakers = 0
    let firstDirectiveRendered = false

    while (speakers < maxSpeakers) {
      h.onStatus('phase1_debating')
      const transcript = formatTranscript(messages)
      const allowProposal = speakers >= minSpeakers
      const forceProposal = speakers >= maxSpeakers - 1

      const judgment = await judgeSlotDebate(
        context,
        transcript,
        speakers,
        slot.isVertex,
        lastSpeaker,
        spokenSet,
        allowProposal,
        forceProposal,
      )

      if (judgment.action === 'propose') {
        if (!allowProposal) {
          // Showrunner tried to propose too early — force continue with a fresh judgement next loop
          continue
        }
        break
      }

      const nextSpeaker = judgment.next_speaker
      const directive = judgment.directive ?? ''
      const isOpener = speakers === 0

      // Render only the FIRST directive as a framing message from the Showrunner.
      // Subsequent directives become private nudges — invisible — so the chat reads
      // as writers responding to each other, not as the Showrunner chaining them.
      if (isOpener && directive && !firstDirectiveRendered) {
        const dm = makeMessage(
          'showrunner',
          directive,
          'directive',
          nextSpeaker,
          slot.id,
        )
        messages.push(dm)
        h.onMessage(dm)
        firstDirectiveRendered = true
      }

      const speakerText = await callSpeakerForSlot(
        nextSpeaker,
        context,
        formatTranscript(messages),
        directive,
        isOpener,
      )
      const sm = makeMessage(nextSpeaker, speakerText, 'normal', undefined, slot.id)
      messages.push(sm)
      h.onMessage(sm)

      lastSpeaker = nextSpeaker
      spokenSet.add(nextSpeaker)
      speakers++
      await new Promise((r) => setTimeout(r, 200))
    }

    // Compile options
    const finalTranscript = formatTranscript(messages)
    const optionsPrompt = `${context}\n\nROOM DEBATE FOR THIS SLOT:\n${finalTranscript}\n\nProduce 2-3 distinct concrete options for filling the ${slot.name} slot. Each option = one beat that could go here. JSON only.`

    const raw = await callPersona(
      'showrunner',
      SLOT_OPTIONS_SYSTEM,
      optionsPrompt,
      2000,
    )

    let parsed: { options: Array<Record<string, string | number>> }
    try {
      parsed = parseJsonLoose<{
        options: Array<Record<string, string | number>>
      }>(raw)
    } catch (e) {
      throw new Error(
        `Slot options returned unparseable JSON: ${(e as Error).message}\n\nRaw start: ${raw.slice(0, 200)}`,
      )
    }

    const options: SlotOption[] = (parsed.options ?? []).map((o) => ({
      id: nanoid(),
      title: String(o.title ?? 'Option'),
      beatTitle: String(o.beat_title ?? ''),
      beatSummary: String(o.beat_summary ?? ''),
      beatSubtext: String(o.beat_subtext ?? ''),
      want: String(o.want ?? ''),
      obstacle: String(o.obstacle ?? ''),
      valueCharge: clampCharge(o.value_charge),
      rationale: String(o.rationale ?? ''),
      championedBy: (o.championed_by as PersonaId) ?? 'showrunner',
    }))

    // Maren reviews slot options before surfacing — look behind and ahead
    try {
      const upcomingSlots = skeleton.slots
        .slice(dev.currentSlotIndex + 1, dev.currentSlotIndex + 4)
        .map((s) => `- ${s.name}: ${s.function}`)
        .join('\n')
      const reviewContext = `${context}\n\nPROPOSED OPTIONS FOR ${slot.name}:\n${options
        .map(
          (o) =>
            `- "${o.beatTitle}" (charge ${o.valueCharge}, championed by ${o.championedBy}): ${o.beatSummary}\n  subtext: ${o.beatSubtext}\n  wants: ${o.want} · obstacle: ${o.obstacle}`,
        )
        .join('\n')}\n\nUPCOMING SLOTS THIS BEAT MUST LEAVE ROOM FOR:\n${upcomingSlots || '(none — this is near the end)'}\n\nCheck causal continuity from the previously locked slot to each option, and whether each option leaves room for the upcoming slots.`
      const review = await runEditorReview('slot_options', reviewContext)
      if (review.verdict !== 'proceed') {
        h.onMessage(makeReviewMessage(review, slot.id))
      }
    } catch (e) {
      console.warn('Maren slot review failed', e)
    }

    h.onSlotOptions(slot.id, options)

    h.onMessage(
      makeMessage(
        'showrunner',
        `${options.length} options for ${slot.name} — pick one or override below.`,
        'normal',
        undefined,
        slot.id,
      ),
    )

    h.onStatus('phase1_awaiting')
  } catch (e) {
    const msg = (e as Error).message
    h.onMessage(makeMessage('system', `Error: ${msg}`))
    h.onStatus('error', msg)
  }
}

/* ---------------- PHASE 1.5: slot-level feedback round ---------------- */

/**
 * Re-runs the slot debate with the user's note in context. Writers react to
 * the feedback, then Eli produces a NEW set of options (replacing the prior).
 *
 * The slot's existing options are replaced via h.onSlotOptions when complete.
 */
export async function runSlotFeedbackRound(
  dev: DevelopmentSession,
  feedback: string,
  h: DevelopmentHandlers,
): Promise<void> {
  if (!dev.skeletonId) {
    h.onStatus('error', 'No skeleton selected')
    return
  }
  const skeleton = SKELETONS_BY_ID[dev.skeletonId]
  if (!skeleton) {
    h.onStatus('error', 'Unknown skeleton')
    return
  }
  const slot = skeleton.slots[dev.currentSlotIndex]
  if (!slot) {
    h.onStatus('error', 'Slot index out of range')
    return
  }

  try {
    h.onStatus('phase1_debating')

    // Append the user's note as a message
    const userMsg: RoomMessage = {
      id: nanoid(),
      role: 'user',
      text: feedback,
      createdAt: Date.now(),
      kind: 'normal',
      slotId: slot.id,
    }
    h.onMessage(userMsg)

    const decisionsSoFar = Object.values(dev.slotDecisions)
      .map((d) => {
        const sk = SKELETONS_BY_ID[dev.skeletonId!]
        const decidedSlot = sk?.slots.find((s) => s.id === d.slotId)
        if (!decidedSlot || decidedSlot.id === slot.id) return ''
        const opt = d.options.find((o) => o.id === d.selectedOptionId)
        const text = d.userOverride
          ? `Override: ${d.userOverride}`
          : opt
            ? `${opt.beatTitle} — ${opt.beatSummary}`
            : '(skipped)'
        return `${decidedSlot.name}: ${text}`
      })
      .filter(Boolean)
      .join('\n')

    const prevOptions = dev.slotDecisions[slot.id]?.options ?? []
    const prevOptionsBlock =
      prevOptions.length > 0
        ? `\n\nOPTIONS THE WRITER WAS RESPONDING TO (do NOT repeat these — the writer wants something different):\n${prevOptions
            .map(
              (o) =>
                `- "${o.beatTitle}" — ${o.beatSummary} (subtext: ${o.beatSubtext || '—'})`,
            )
            .join('\n')}`
        : ''

    const context = `STORY SEED:\n${dev.seed}\n\nWRITERS ROOM TRANSCRIPT (background):\n${dev.roomTranscript || '(none)'}\n\n${directionBrief(dev.directionSnapshot)}\n\nSKELETON: ${skeleton.name} (${skeleton.source}). ${skeleton.description}\n\nSLOTS DECIDED SO FAR:\n${decisionsSoFar || '(none)'}\n\nCURRENT SLOT: ${slot.name} — ${slot.function} (~ ${slot.pageAnchor ?? '—'})${prevOptionsBlock}\n\nFEEDBACK ROUND: the writer just dropped a note. Writers should address it directly. New options must be different from the previous set, shaped by what the writer said.`

    // Pull in prior messages for this slot so writers see the full thread
    const messages: RoomMessage[] = [
      ...dev.messages.filter((m) => m.slotId === slot.id),
      userMsg,
    ]

    const spokenSet = new Set<PersonaId>()
    let lastSpeaker: PersonaId | null = null
    let speakers = 0
    const MIN_SPEAKERS = 2
    const MAX_SPEAKERS = 4

    while (speakers < MAX_SPEAKERS) {
      h.onStatus('phase1_debating')
      const transcript = formatTranscript(messages)
      const allowProposal = speakers >= MIN_SPEAKERS
      const forceProposal = speakers >= MAX_SPEAKERS - 1

      const judgment = await judgeSlotDebate(
        context,
        transcript,
        speakers,
        slot.isVertex,
        lastSpeaker,
        spokenSet,
        allowProposal,
        forceProposal,
      )

      if (judgment.action === 'propose') {
        if (!allowProposal) continue
        break
      }

      const nextSpeaker = judgment.next_speaker
      const directive = judgment.directive ?? ''
      // First directive is rendered (so the user sees Eli pick up the note)
      if (speakers === 0 && directive) {
        const dm = makeMessage(
          'showrunner',
          directive,
          'directive',
          nextSpeaker,
          slot.id,
        )
        messages.push(dm)
        h.onMessage(dm)
      }

      const speakerText = await callSpeakerForSlot(
        nextSpeaker,
        context,
        formatTranscript(messages),
        directive,
        false, // not an opener — they're responding to the writer
      )
      const sm = makeMessage(nextSpeaker, speakerText, 'normal', undefined, slot.id)
      messages.push(sm)
      h.onMessage(sm)

      lastSpeaker = nextSpeaker
      spokenSet.add(nextSpeaker)
      speakers++
      await new Promise((r) => setTimeout(r, 200))
    }

    // Compile NEW options
    const finalTranscript = formatTranscript(messages)
    const optionsPrompt = `${context}\n\nROOM DEBATE (including writer note and writers' responses):\n${finalTranscript}\n\nProduce 2-3 NEW distinct options for the ${slot.name} slot. Each option = one beat. Do NOT repeat the previous options listed above; the writer wants something different. JSON only.`

    const raw = await callPersona(
      'showrunner',
      SLOT_OPTIONS_SYSTEM,
      optionsPrompt,
      1500,
    )

    let parsed: { options: Array<Record<string, string | number>> }
    try {
      parsed = JSON.parse(extractJson(raw))
    } catch (e) {
      throw new Error(
        `Slot options returned unparseable JSON: ${(e as Error).message}`,
      )
    }

    const options: SlotOption[] = (parsed.options ?? []).map((o) => ({
      id: nanoid(),
      title: String(o.title ?? 'Option'),
      beatTitle: String(o.beat_title ?? ''),
      beatSummary: String(o.beat_summary ?? ''),
      beatSubtext: String(o.beat_subtext ?? ''),
      want: String(o.want ?? ''),
      obstacle: String(o.obstacle ?? ''),
      valueCharge: clampCharge(o.value_charge),
      rationale: String(o.rationale ?? ''),
      championedBy: (o.championed_by as PersonaId) ?? 'showrunner',
    }))

    h.onSlotOptions(slot.id, options)

    h.onMessage(
      makeMessage(
        'showrunner',
        `New options for ${slot.name} — these replace the previous set.`,
        'normal',
        undefined,
        slot.id,
      ),
    )

    h.onStatus('phase1_awaiting')
  } catch (e) {
    const msg = (e as Error).message
    h.onMessage(makeMessage('system', `Error: ${msg}`))
    h.onStatus('error', msg)
  }
}

/* ---------------- PHASE 2: compile final beat map ---------------- */

const COMPILE_SYSTEM = `You are a story architect compiling a finished beat map from a set of locked structural slot decisions. Each slot already has a chosen beat. Your job is to compile them into a polished, internally-consistent screenplay beat map.

Rules:
- Output ONLY a JSON object matching the schema. No prose, no markdown, no fences.
- Use exactly the locked slot decisions as the bones — do not invent new structural beats outside the skeleton.
- For each slot, refine the beat ONLY for consistency (titles, character names, value charge curve), keeping the spirit of the user-chosen option. If the user provided an override, respect it.
- Apply the controlling idea (theme) and protagonist's want/need to every beat. Each beat must either prove the controlling idea OR test it.
- Use Therefore/But/However/Meanwhile/And connectors between beats. Never "and then." First beat: connector null.
- Use a small consistent cast (3-6 characters). Each beat lists 1-4 characters by name.
- value_charge oscillates — don't return a flat curve. Honor the charges the user picked at vertex slots; refine the others to oscillate naturally between them.

Schema:
{
  "title": string,
  "characters": string[],
  "beats": [
    {
      "slot_id": string,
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

interface CompiledBeat {
  slot_id?: string
  title: string
  summary: string
  subtext?: string
  characters: string[]
  connector_from_previous: ConnectorType | null
  want?: string
  obstacle?: string
  value_charge?: number
}
interface CompiledMovie {
  title: string
  characters: string[]
  beats: CompiledBeat[]
}

export async function runPhase2Compile(
  dev: DevelopmentSession,
  h: DevelopmentHandlers,
): Promise<void> {
  try {
    h.onStatus('phase2_compiling')
    h.onMessage(
      makeMessage(
        'showrunner',
        `All slots are locked. Compiling the full beat map now…`,
        'normal',
      ),
    )

    if (!dev.skeletonId) throw new Error('No skeleton')

    // Maren reviews the locked chain before compile
    try {
      const skForReview = SKELETONS_BY_ID[dev.skeletonId]
      const chain = skForReview?.slots
        .map((slot) => {
          const decision = dev.slotDecisions[slot.id]
          if (!decision) return `${slot.name}: (not decided)`
          if (decision.userOverride) return `${slot.name}: OVERRIDE — ${decision.userOverride}`
          const opt = decision.options.find((o) => o.id === decision.selectedOptionId)
          if (!opt) return `${slot.name}: (skipped)`
          return `${slot.name} (charge ${opt.valueCharge}): "${opt.beatTitle}" — ${opt.beatSummary}\n  subtext: ${opt.beatSubtext}`
        })
        .join('\n\n')
      const reviewContext = `${directionBrief(dev.directionSnapshot)}\n\nSKELETON: ${skForReview?.name}\n\nLOCKED CHAIN (in order):\n\n${chain}\n\nReview the chain end-to-end before compile.`
      const review = await runEditorReview('compile', reviewContext)
      if (review.verdict !== 'proceed') {
        h.onMessage(makeReviewMessage(review))
      }
    } catch (e) {
      console.warn('Maren compile review failed', e)
    }

    const skeleton = SKELETONS_BY_ID[dev.skeletonId]
    if (!skeleton) throw new Error('Unknown skeleton')

    const lockedSlots = skeleton.slots.map((slot) => {
      const decision = dev.slotDecisions[slot.id]
      if (!decision) {
        return `${slot.name} (${slot.id}): [no decision — please fill in based on slot function: ${slot.function}]`
      }
      if (decision.userOverride) {
        return `${slot.name} (${slot.id}): OVERRIDE — ${decision.userOverride}`
      }
      const opt = decision.options.find((o) => o.id === decision.selectedOptionId)
      if (!opt) {
        return `${slot.name} (${slot.id}): [skipped — please fill in]`
      }
      return `${slot.name} (${slot.id}):
  Title: ${opt.beatTitle}
  Summary: ${opt.beatSummary}
  Subtext: ${opt.beatSubtext}
  Want: ${opt.want}
  Obstacle: ${opt.obstacle}
  Value charge: ${opt.valueCharge}`
    })

    const tasteBlock2 = formatTasteBenchForPrompt(dev.tasteBench, dev.tasteNotes)
    const context = `STORY SEED:\n${dev.seed}${tasteBlock2}\n\n${directionBrief(dev.directionSnapshot)}\n\nSKELETON: ${skeleton.name} (${skeleton.source}).\n\nLOCKED SLOT DECISIONS (in order):\n\n${lockedSlots.join('\n\n')}\n\nCompile the final beat map. Honor every locked decision. Refine for consistency. Reference the taste bench when it sharpens a beat. Return JSON only.`

    const client = getClient()
    const message = await client.messages.create({
      model: MODEL,
      max_tokens: 4096,
      system: COMPILE_SYSTEM,
      messages: [{ role: 'user', content: context }],
    })
    const text = extractText(message.content)
    let parsed: CompiledMovie
    try {
      parsed = parseJsonLoose<CompiledMovie>(text)
    } catch (e) {
      throw new Error(
        `Compile failed: ${(e as Error).message}\n\nRaw start: ${text.slice(0, 200)}`,
      )
    }

    const characters: Character[] = (parsed.characters ?? []).map((name, i) => ({
      id: nanoid(),
      name,
      color: pickColor(i),
    }))
    const charByName = new Map(characters.map((c) => [c.name.toLowerCase(), c.id]))

    const beats: Beat[] = (parsed.beats ?? []).map((b, i) => {
      const slot = b.slot_id ? skeleton.slots.find((s) => s.id === b.slot_id) : undefined
      return {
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
        slotId: b.slot_id ?? slot?.id,
        slotName: slot?.name,
      }
    })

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

    const movie: Movie = {
      id: nanoid(),
      title: parsed.title || dev.directionSnapshot.title,
      createdAt: Date.now(),
      characters,
      beats,
      edges,
      theme: dev.directionSnapshot.theme,
      protagonistName: dev.directionSnapshot.protagonistName,
      protagonistWant: dev.directionSnapshot.protagonistWant,
      protagonistNeed: dev.directionSnapshot.protagonistNeed,
      skeletonId: dev.skeletonId,
      developmentId: dev.id,
    }

    h.onMessage(
      makeMessage(
        'showrunner',
        `Compiled. The beat map "${movie.title}" is now in your sidebar.`,
        'normal',
      ),
    )
    h.onDevelopmentComplete(movie)
    h.onStatus('done')
  } catch (e) {
    const msg = (e as Error).message
    h.onMessage(makeMessage('system', `Error: ${msg}`))
    h.onStatus('error', msg)
  }
}

export { SKELETONS, SKELETONS_BY_ID }
export type { Skeleton, SkeletonSlot }
