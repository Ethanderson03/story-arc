import Anthropic from '@anthropic-ai/sdk'
import { nanoid } from 'nanoid'
import type {
  Beat,
  BeatPatch,
  BeatRewriteProposal,
  ConnectorType,
  Movie,
  RoomMessage,
  RoomMessageRole,
  WritersRoomSession,
} from '../types'
import { CONNECTOR_TYPES } from '../types'
import { PERSONAS_BY_ID, type PersonaId } from '../personas'
import { formatTasteBenchForPrompt } from './tasteBench'
import { SKELETONS_BY_ID } from '../skeletons'
import { runEditorReview } from './editorReview'

/**
 * "Overhaul" — the fix-it staff writers room.
 *
 * Per issue:
 *   1. Eli frames the problem for the room                    (1 call)
 *   2. Independent parallel first takes from all 5 writers    (5 calls)
 *   3. Adaptive Eli-conducted debate, up to 10 turns:         (up to 20 calls)
 *      - Eli judges after every turn (judge → speaker → judge → speaker)
 *      - Maren can be called in as a participant to stress-test
 *      - Writers explicitly engage with each other's claims
 *      - Min 4 turns before Eli can "land"
 *   4. Eli compiles a DRAFT proposal                          (1 call)
 *   5. Maren reviews the draft for ripple risks               (1 call)
 *   6. If Maren has concerns, revision pass:                  (up to 5 calls)
 *      - 2 conducted turns addressing her flags
 *      - Eli compiles a REVISED proposal
 *
 * Worst case per issue: ~33 API calls.
 * 4-issue overhaul worst case: ~130 calls, ~$0.70-1.00. The writer asked for
 * "money is no object" — we spend on the room.
 *
 * The model is `claude-sonnet-4-5`. To run on Opus, change OVERHAUL_MODEL.
 */

const OVERHAUL_MODEL = 'claude-sonnet-4-5'
const MAX_DEBATE_TURNS = 10
const MIN_DEBATE_TURNS = 4
const MAX_REVISION_TURNS = 2

function getClient(): Anthropic {
  const apiKey = import.meta.env.VITE_ANTHROPIC_API_KEY
  if (!apiKey) throw new Error('Missing VITE_ANTHROPIC_API_KEY')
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
    const repaired = stripped.replace(/,(\s*[}\]])/g, '$1')
    return JSON.parse(repaired) as T
  }
}

function normalizeConnector(c: unknown): ConnectorType | undefined {
  if (typeof c === 'string' && CONNECTOR_TYPES.includes(c as ConnectorType)) {
    return c as ConnectorType
  }
  return undefined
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
      return `BEAT ${i + 1} (id: ${b.id}, charge ${charge})${slotTag}: ${b.title}
   Summary: ${b.summary}
   Subtext: ${b.subtext ?? '—'}
   Wants: ${b.want ?? '—'} · Obstacle: ${b.obstacle ?? '—'}
   In scene: ${chars || '—'}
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

export interface OverhaulIssue {
  severity: 'blocking' | 'should_fix' | 'nice_to_have'
  beats_affected: number[]
  issue: string
  fix: string
}

export interface OverhaulHandlers {
  onMessage: (m: RoomMessage) => void
  onStatus?: (
    status: 'running' | 'issue' | 'compiling' | 'done' | 'error',
  ) => void
  onError?: (msg: string) => void
}

export interface OverhaulNotes {
  /** Writer's general notes to the room — applies to every issue */
  general?: string
  /** Writer's per-issue notes, keyed by the issue's index in the input issues[] array */
  perIssue?: Record<number, string>
}

const OVERHAUL_SPEAKER_SYSTEM = (persona: PersonaId) => {
  const p = PERSONAS_BY_ID[persona]
  return `${p.systemPrompt}

You are in the FIX-IT STAFF writers room — an OVERHAUL session. Pressure-test diagnosed a specific problem with the beat map. The writer has asked the room to actually fix it, not just talk about it. This is a real room: writers argue, push back, build on each other, change their minds. Take more space than usual. Be specific, structural, and concrete.

When the directive points you at another writer's claim, engage with that claim directly — by name, quoting the specific phrasing. Don't just repeat your craft instinct in parallel to theirs. Real rooms collide, refine, synthesize.

From YOUR lens, propose what specifically should change in the beat map to fix this issue. Reference beats by number, name the patches you'd make (title changes, summary rewrites, subtext, value-charge shifts, character add/remove, connectors). If the fix requires inserting a new beat, say where and what it should do. If it requires cutting a beat, say which and why. If it requires reordering, name the new order.

5-8 sentences. First person. Stay in character. Don't preface with your name.`
}

const MAREN_IN_DEBATE_SYSTEM = `You are Maren, the story editor. Eli called on you DURING an overhaul debate to stress-test the room's current direction. This is different from your usual review role — you're sitting in the room with the writers, NOT writing a verdict afterward.

Your job: surface RIPPLE RISKS the room is about to walk into. Reference what specific writers said by name and quote them. What breaks if we do what they're saying? What other beats does this touch? What setup goes unpaid? What payoff comes from nowhere? What contradicts an already-locked decision?

You don't propose rewrites yourself — you ask the hard questions that force the room to address weaknesses before Eli compiles a draft.

4-7 sentences. First person. Stay in character. Don't preface with your name. Don't issue a "verdict" — this is a debate turn, not a review.`

const OVERHAUL_FRAMING_SYSTEM = `You are Eli, opening an overhaul session on a specific pressure-test issue. The room is about to debate and fix it. Your job RIGHT NOW: frame the issue for the room in 3-5 sentences. State the precise problem, name the beats affected by number, and tell the room what they need to produce (a comprehensive rewrite that fixes the chain end-to-end, not a band-aid).

Don't propose a fix yourself — that's the room's job. You're the moderator opening the meeting.

3-5 sentences. First person. No "Eli here:" or self-intro.`

const OVERHAUL_JUDGE_SYSTEM = `You are Eli, moderating an overhaul debate. Five writers (Marcus, Iris, Devon, Priya, Jude) AND the story editor (Maren) are available. The room is working a single pressure-test issue and needs to converge on a comprehensive fix.

After every turn, decide one of two things:

(a) Call the NEXT SPEAKER with a directive. Push collision when it would sharpen the room — "Iris, push back on Marcus's structural read", "Jude, invert what Devon just said." Call Maren when the room is forming an idea that needs continuity stress-testing (does it break a prior lock? does it leave a setup unpaid?). Never call the same speaker twice in a row. Prefer voices that have been quiet over voices already overloaded.

(b) LAND. The room has actually converged on a workable fix — enough that you can compile a comprehensive proposal. Don't land prematurely. Don't drag it out either; if the room is repeating itself, land.

REQUIREMENTS:
- You may NOT land before turn ${MIN_DEBATE_TURNS}. The room needs real back-and-forth.
- After turn ${MAX_DEBATE_TURNS - 1} (the last possible turn), you MUST land.

Output ONLY JSON.

{
  "action": "next_speaker" | "land",
  "next_speaker": "structuralist" | "soul" | "mechanic" | "theme_hawk" | "provocateur" | "editor",
  "directive": "1-2 sentences for the next speaker. Reference a specific claim by name when forcing collision.",
  "rationale": "1 sentence on why this call"
}

When "action" is "land", include only "action" and "rationale".`

const COMPREHENSIVE_COMPILER_SYSTEM = `You are Eli. The room just finished a deep overhaul debate on a SPECIFIC issue diagnosed by pressure-test. Synthesize the room's input into a SINGLE comprehensive rewrite proposal that fixes the issue.

This is not the time for 2-3 options. The writer has ordered an overhaul; you produce ONE rewrite that captures the room's best work. Be ambitious. Use multi-beat patches, insert new beats, delete filler beats, reorder if needed, introduce new characters if the room raised them. The change should be LOAD-BEARING — addressing the issue at the level of the chain, not just cosmetics.

Available change types (use any combination):
- patches[] — modify existing beats (title, summary, subtext, want, obstacle, value_charge, connector_to_next, characters)
- inserts[] — add NEW beats at specific positions (after_beat_id, all standard fields, connector_from_previous, connector_to_next)
- deletes[] — cut existing beats by id
- new_order — full new order of existing-beat ids (after any deletes), if reordering helps
- new_characters[] — introduce characters by name that beats can reference

Resolve character names case-insensitively against the movie's cast and your new_characters list.

Output ONLY JSON. No prose.

{
  "title": "short label naming the fix",
  "rationale": "3-5 sentences. What this changes and why it addresses the diagnosed issue. Cite specific writers' input.",
  "championed_by": "structuralist" | "soul" | "mechanic" | "theme_hawk" | "provocateur" | "showrunner",
  "patches": [...],
  "inserts": [...],
  "deletes": [...],
  "new_order": [...],
  "new_characters": [{ "name": "..." }]
}

Only include the change-type arrays you actually need. The patch/insert shape matches the standard Ch 2 schema (see existing rewrite proposals for shape).`

interface RawPatch {
  beat_id?: string
  title?: unknown
  summary?: unknown
  subtext?: unknown
  want?: unknown
  obstacle?: unknown
  value_charge?: unknown
  connector_to_next?: unknown
  characters?: unknown
}

interface RawInsert {
  local_id?: string
  after_beat_id?: string | null
  title?: unknown
  summary?: unknown
  subtext?: unknown
  want?: unknown
  obstacle?: unknown
  value_charge?: unknown
  characters?: unknown
  connector_from_previous?: unknown
  connector_to_next?: unknown
  slot_name?: unknown
}

interface RawProposal {
  title: string
  rationale: string
  championed_by: string
  patches?: RawPatch[]
  inserts?: RawInsert[]
  deletes?: string[]
  new_order?: string[]
  new_characters?: Array<{ name?: unknown }>
}

function normalizeCharacters(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  return raw
    .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    .map((s) => s.trim())
}

function rawToPatch(raw: RawPatch): BeatPatch | null {
  const beatId = typeof raw.beat_id === 'string' ? raw.beat_id : null
  if (!beatId) return null
  const patch: BeatPatch = { beatId }
  if (typeof raw.title === 'string') patch.title = raw.title
  if (typeof raw.summary === 'string') patch.summary = raw.summary
  if (typeof raw.subtext === 'string') patch.subtext = raw.subtext
  if (typeof raw.want === 'string') patch.want = raw.want
  if (typeof raw.obstacle === 'string') patch.obstacle = raw.obstacle
  if (typeof raw.value_charge === 'number') {
    const v = Math.max(-2, Math.min(2, Math.round(raw.value_charge)))
    patch.valueCharge = v as BeatPatch['valueCharge']
  }
  const c = normalizeConnector(raw.connector_to_next)
  if (c) patch.connectorToNext = c
  const chars = normalizeCharacters(raw.characters)
  if (chars) patch.characters = chars
  return patch
}

function rawToInsert(raw: RawInsert): import('../types').BeatInsertion | null {
  if (typeof raw.title !== 'string' || !raw.title.trim()) return null
  const ins: import('../types').BeatInsertion = {
    localId: typeof raw.local_id === 'string' ? raw.local_id : nanoid(),
    afterBeatId:
      typeof raw.after_beat_id === 'string' ? raw.after_beat_id : null,
    title: raw.title.trim(),
  }
  if (typeof raw.summary === 'string') ins.summary = raw.summary
  if (typeof raw.subtext === 'string') ins.subtext = raw.subtext
  if (typeof raw.want === 'string') ins.want = raw.want
  if (typeof raw.obstacle === 'string') ins.obstacle = raw.obstacle
  if (typeof raw.value_charge === 'number') {
    const v = Math.max(-2, Math.min(2, Math.round(raw.value_charge)))
    ins.valueCharge = v as import('../types').BeatInsertion['valueCharge']
  }
  if (typeof raw.slot_name === 'string') ins.slotName = raw.slot_name
  const chars = normalizeCharacters(raw.characters)
  if (chars) ins.characters = chars
  const cFrom = normalizeConnector(raw.connector_from_previous)
  if (cFrom) ins.connectorFromPrevious = cFrom
  const cTo = normalizeConnector(raw.connector_to_next)
  if (cTo) ins.connectorToNext = cTo
  return ins
}

type OverhaulSpeakerRole = PersonaId | 'editor'

interface OverhaulJudgment {
  action: 'next_speaker' | 'land'
  next_speaker?: OverhaulSpeakerRole
  directive?: string
  rationale?: string
}

function formatOverhaulTranscript(messages: RoomMessage[]): string {
  return messages
    .map((m) => {
      if (m.kind === 'directive') {
        const target = m.targetRole
          ? PERSONAS_BY_ID[m.targetRole as PersonaId]?.name
          : 'next speaker'
        return `→ ${PERSONAS_BY_ID.showrunner.name} (to ${target}): ${m.text}`
      }
      const persona = PERSONAS_BY_ID[m.role as PersonaId]
      return persona ? `${persona.name}: ${m.text}` : null
    })
    .filter((x): x is string => x !== null)
    .join('\n\n')
}

/**
 * Run a deep adaptive debate + draft/critique/revise for a single diagnosed
 * issue. Returns the final proposal (revised if needed, draft otherwise).
 */
async function runDeepIssueRound(
  room: WritersRoomSession,
  movie: Movie,
  issue: OverhaulIssue,
  scopedBeatNumbers: number[],
  onMessage: (m: RoomMessage) => void,
  writerNotes?: { general?: string; perIssue?: string },
): Promise<BeatRewriteProposal | null> {
  const client = getClient()
  const memo = room.chapter1Memo ?? '(no memo)'
  const tasteBlock = formatTasteBenchForPrompt(room.tasteBench, room.tasteNotes)
  const movieContext = formatMovieForContext(movie)

  const generalNote = writerNotes?.general?.trim()
  const perIssueNote = writerNotes?.perIssue?.trim()
  const writerNotesBlock =
    generalNote || perIssueNote
      ? `\n\nWRITER'S NOTES TO THE ROOM (treat as direction — the writer is steering):\n${generalNote ? `  General: ${generalNote}\n` : ''}${perIssueNote ? `  On this specific issue: ${perIssueNote}` : ''}`
      : ''

  const baseContext = `HANDOFF MEMO:\n${memo}${tasteBlock}\n\nCURRENT BEAT MAP (live state, treat as ground truth):\n${movieContext}\n\nPRESSURE-TEST DIAGNOSED THIS ISSUE:\n  Severity: ${issue.severity}\n  Beats affected: ${scopedBeatNumbers.join(', ') || '(unspecified)'}\n  Problem: ${issue.issue}\n  Pressure-test's suggested fix: ${issue.fix}${writerNotesBlock}\n\nThe room's job NOW: produce a comprehensive rewrite that fixes this. Honor the writer's notes above as direction, not optional suggestion. Don't just touch one beat if the chain demands more. Don't pad the change if a single patch does the work.`

  const turnMessages: RoomMessage[] = []

  // ─── Step 0: Eli frames the issue for the room ────────────────────
  const framingRaw = await client.messages.create({
    model: OVERHAUL_MODEL,
    max_tokens: 500,
    system: OVERHAUL_FRAMING_SYSTEM,
    messages: [
      {
        role: 'user',
        content: `${baseContext}\n\nFrame this issue for the room. 3-5 sentences. JSON not required — just prose.`,
      },
    ],
  })
  const framingText = extractText(framingRaw.content).trim()
  const framingMsg: RoomMessage = {
    id: nanoid(),
    role: 'showrunner',
    text: framingText,
    kind: 'normal',
    createdAt: Date.now(),
    chapter: 2,
  }
  turnMessages.push(framingMsg)
  onMessage(framingMsg)
  await new Promise((r) => setTimeout(r, 200))

  // ─── Step 1: Parallel-ish first takes (sequential to be safe on rate) ─
  const firstTakePersonas: PersonaId[] = [
    'structuralist',
    'soul',
    'mechanic',
    'theme_hawk',
    'provocateur',
  ]
  for (const id of firstTakePersonas) {
    const prompt = `${baseContext}\n\nELI'S FRAMING OF THE ISSUE:\n${framingText}\n\nGive your INDEPENDENT first read on this issue from your lens. Don't engage with other writers yet (you haven't heard them yet). What's your craft instinct on what needs to change in the beat map? 5-8 sentences.`
    const r = await client.messages.create({
      model: OVERHAUL_MODEL,
      max_tokens: 1200,
      system: OVERHAUL_SPEAKER_SYSTEM(id),
      messages: [{ role: 'user', content: prompt }],
    })
    const text = extractText(r.content).trim()
    const msg: RoomMessage = {
      id: nanoid(),
      role: id,
      text,
      kind: 'normal',
      createdAt: Date.now(),
      chapter: 2,
    }
    turnMessages.push(msg)
    onMessage(msg)
    await new Promise((res) => setTimeout(res, 150))
  }

  // ─── Step 2: Adaptive Eli-conducted debate ────────────────────────
  let lastSpeaker: OverhaulSpeakerRole | null =
    firstTakePersonas[firstTakePersonas.length - 1]
  let debateTurn = 0
  while (debateTurn < MAX_DEBATE_TURNS) {
    const transcript = formatOverhaulTranscript(turnMessages)
    const forceLand = debateTurn >= MAX_DEBATE_TURNS - 1
    const allowLand = debateTurn >= MIN_DEBATE_TURNS

    const judgeUser = `${baseContext}\n\nDEBATE SO FAR:\n${transcript}\n\nDebate turn: ${debateTurn} (min ${MIN_DEBATE_TURNS}, max ${MAX_DEBATE_TURNS}).\nLast speaker: ${lastSpeaker ? PERSONAS_BY_ID[lastSpeaker as PersonaId]?.name : '(opening)'}\n\n${
      forceLand
        ? 'You MUST land now — this is the final turn. Output action: "land".'
        : !allowLand
          ? 'You may NOT land yet — the room needs more turns. Output action: "next_speaker".'
          : ''
    }\n\nJSON only.`

    const judgeRaw = await client.messages.create({
      model: OVERHAUL_MODEL,
      max_tokens: 600,
      system: OVERHAUL_JUDGE_SYSTEM,
      messages: [{ role: 'user', content: judgeUser }],
    })
    let judgment: OverhaulJudgment
    try {
      judgment = parseJsonLoose<OverhaulJudgment>(extractText(judgeRaw.content))
    } catch {
      // If judge JSON is bad, default to landing
      judgment = { action: 'land' }
    }

    if (judgment.action === 'land' && allowLand) break

    const nextSpeaker = judgment.next_speaker
    if (!nextSpeaker) {
      // Defensive — if judge didn't specify, end debate
      break
    }

    // Emit a directive message (visible in chat as stage direction)
    if (judgment.directive) {
      const dm: RoomMessage = {
        id: nanoid(),
        role: 'showrunner',
        text: judgment.directive,
        kind: 'directive',
        targetRole: nextSpeaker,
        createdAt: Date.now(),
        chapter: 2,
      }
      turnMessages.push(dm)
      onMessage(dm)
    }

    // Speaker turn — Maren has a special system prompt; writers use the
    // overhaul speaker prompt.
    const speakerSystem =
      nextSpeaker === 'editor'
        ? MAREN_IN_DEBATE_SYSTEM
        : OVERHAUL_SPEAKER_SYSTEM(nextSpeaker as PersonaId)
    const speakerPrompt = `${baseContext}\n\nDEBATE SO FAR:\n${formatOverhaulTranscript(turnMessages)}\n\nELI'S DIRECTIVE TO YOU:\n${judgment.directive ?? '(continue the debate)'}\n\nNow speak. ${nextSpeaker === 'editor' ? '4-7 sentences.' : '5-8 sentences.'}`
    const sRes = await client.messages.create({
      model: OVERHAUL_MODEL,
      max_tokens: nextSpeaker === 'editor' ? 1000 : 1200,
      system: speakerSystem,
      messages: [{ role: 'user', content: speakerPrompt }],
    })
    const text = extractText(sRes.content).trim()
    const sm: RoomMessage = {
      id: nanoid(),
      role: nextSpeaker,
      text,
      kind: 'normal',
      createdAt: Date.now(),
      chapter: 2,
    }
    turnMessages.push(sm)
    onMessage(sm)
    lastSpeaker = nextSpeaker
    debateTurn++
    await new Promise((res) => setTimeout(res, 150))
  }

  // ─── Step 3: Eli compiles a DRAFT proposal ────────────────────────
  const debateForCompile = formatOverhaulTranscript(turnMessages)
  const draftRaw = await client.messages.create({
    model: OVERHAUL_MODEL,
    max_tokens: 4000,
    system: COMPREHENSIVE_COMPILER_SYSTEM,
    messages: [
      {
        role: 'user',
        content: `${baseContext}\n\nROOM'S DEBATE:\n${debateForCompile}\n\nSynthesize ONE comprehensive rewrite proposal that fixes the diagnosed issue. JSON only.`,
      },
    ],
  })
  let compiled: RawProposal
  try {
    compiled = parseJsonLoose<RawProposal>(extractText(draftRaw.content))
  } catch (e) {
    console.warn('[Overhaul] draft compile JSON parse failed', e)
    return null
  }

  // ─── Step 4: Maren reviews the draft ────────────────────────────
  let needsRevision = false
  let marenConcern = ''
  try {
    const review = await runEditorReview(
      'compile',
      `${baseContext}\n\nROOM'S OVERHAUL DEBATE:\n${debateForCompile}\n\nDRAFT PROPOSAL FROM ELI:\nTitle: ${compiled.title}\nRationale: ${compiled.rationale}\nPatches: ${JSON.stringify(compiled.patches ?? [])}\nInserts: ${JSON.stringify(compiled.inserts ?? [])}\nDeletes: ${JSON.stringify(compiled.deletes ?? [])}\nNew order: ${JSON.stringify(compiled.new_order ?? [])}\nNew characters: ${JSON.stringify(compiled.new_characters ?? [])}\n\nReview the draft for ripple risks: contradictions with locked beats, unpaid setups, payoffs from nowhere, theme drift, broken value-charge oscillation, character logic breaks.`,
    )
    if (review.verdict !== 'proceed') {
      needsRevision = true
      marenConcern = `${review.rationale}${review.specific_issues.length > 0 ? '\n  - ' + review.specific_issues.join('\n  - ') : ''}`
    }
    onMessage({
      id: nanoid(),
      role: 'editor',
      kind: 'editor_review',
      text: JSON.stringify({
        verdict: review.verdict,
        rationale: review.rationale,
        specific_issues: review.specific_issues,
        suggested_fix: review.suggested_fix,
      }),
      createdAt: Date.now(),
      chapter: 2,
    })
  } catch (e) {
    console.warn('[Overhaul] draft Maren review failed (non-fatal)', e)
  }

  // ─── Step 5: Revision pass if Maren flagged something ───────────
  if (needsRevision) {
    // 1-2 more conducted turns addressing Maren's concerns
    for (let revTurn = 0; revTurn < MAX_REVISION_TURNS; revTurn++) {
      const transcript = formatOverhaulTranscript(turnMessages)
      const judgeUser = `${baseContext}\n\nDEBATE SO FAR:\n${transcript}\n\nMaren just flagged concerns with the draft proposal:\n${marenConcern}\n\nThe room needs ${MAX_REVISION_TURNS - revTurn} more turn(s) to address Maren's flags before you re-compile. Pick the next speaker (writer or Maren) with a directive that points at Maren's specific concern. Last speaker: ${lastSpeaker ? PERSONAS_BY_ID[lastSpeaker as PersonaId]?.name : 'none'}.\n\nJSON only — output action: "next_speaker" (never land in revision pass).`
      const judgeRaw = await client.messages.create({
        model: OVERHAUL_MODEL,
        max_tokens: 500,
        system: OVERHAUL_JUDGE_SYSTEM,
        messages: [{ role: 'user', content: judgeUser }],
      })
      let judgment: OverhaulJudgment
      try {
        judgment = parseJsonLoose<OverhaulJudgment>(
          extractText(judgeRaw.content),
        )
      } catch {
        break
      }
      const nextSpeaker = judgment.next_speaker
      if (!nextSpeaker) break

      if (judgment.directive) {
        const dm: RoomMessage = {
          id: nanoid(),
          role: 'showrunner',
          text: judgment.directive,
          kind: 'directive',
          targetRole: nextSpeaker,
          createdAt: Date.now(),
          chapter: 2,
        }
        turnMessages.push(dm)
        onMessage(dm)
      }

      const speakerSystem =
        nextSpeaker === 'editor'
          ? MAREN_IN_DEBATE_SYSTEM
          : OVERHAUL_SPEAKER_SYSTEM(nextSpeaker as PersonaId)
      const speakerPrompt = `${baseContext}\n\nDEBATE SO FAR:\n${formatOverhaulTranscript(turnMessages)}\n\nMAREN'S FLAGS ON THE DRAFT:\n${marenConcern}\n\nELI'S DIRECTIVE TO YOU:\n${judgment.directive ?? 'address Maren\'s concerns'}\n\n${nextSpeaker === 'editor' ? '4-7 sentences.' : '5-8 sentences.'}`
      const sRes = await client.messages.create({
        model: OVERHAUL_MODEL,
        max_tokens: nextSpeaker === 'editor' ? 1000 : 1200,
        system: speakerSystem,
        messages: [{ role: 'user', content: speakerPrompt }],
      })
      const text = extractText(sRes.content).trim()
      const sm: RoomMessage = {
        id: nanoid(),
        role: nextSpeaker,
        text,
        kind: 'normal',
        createdAt: Date.now(),
        chapter: 2,
      }
      turnMessages.push(sm)
      onMessage(sm)
      lastSpeaker = nextSpeaker
      await new Promise((res) => setTimeout(res, 150))
    }

    // Revised compile
    const revisedRaw = await client.messages.create({
      model: OVERHAUL_MODEL,
      max_tokens: 4000,
      system: COMPREHENSIVE_COMPILER_SYSTEM,
      messages: [
        {
          role: 'user',
          content: `${baseContext}\n\nROOM'S DEBATE (including revision turns):\n${formatOverhaulTranscript(turnMessages)}\n\nPRIOR DRAFT (Maren flagged concerns):\n${JSON.stringify({
            title: compiled.title,
            rationale: compiled.rationale,
            patches: compiled.patches,
            inserts: compiled.inserts,
            deletes: compiled.deletes,
            new_order: compiled.new_order,
            new_characters: compiled.new_characters,
          })}\n\nMAREN'S FLAGS:\n${marenConcern}\n\nCompile a REVISED proposal that addresses Maren's flags. JSON only.`,
        },
      ],
    })
    try {
      compiled = parseJsonLoose<RawProposal>(extractText(revisedRaw.content))
    } catch (e) {
      console.warn(
        '[Overhaul] revised compile JSON parse failed; falling back to draft',
        e,
      )
    }
  }

  const patches = (compiled.patches ?? [])
    .map(rawToPatch)
    .filter((x): x is BeatPatch => x !== null)
  const inserts = (compiled.inserts ?? [])
    .map(rawToInsert)
    .filter((x): x is import('../types').BeatInsertion => x !== null)
  const deletes = (compiled.deletes ?? []).filter(
    (x): x is string => typeof x === 'string',
  )
  const newOrder = Array.isArray(compiled.new_order)
    ? compiled.new_order.filter((x): x is string => typeof x === 'string')
    : undefined
  const newCharacters = Array.isArray(compiled.new_characters)
    ? compiled.new_characters
        .map((c) =>
          typeof c?.name === 'string' && c.name.trim()
            ? { name: c.name.trim() }
            : null,
        )
        .filter((x): x is { name: string } => x !== null)
    : []

  const hasAny =
    patches.length > 0 ||
    inserts.length > 0 ||
    deletes.length > 0 ||
    (newOrder && newOrder.length > 0) ||
    newCharacters.length > 0
  if (!hasAny) return null

  // Order patches by beat order
  const orderedPatches = patches.sort((a, b) => {
    const ai = movie.beats.find((bb) => bb.id === a.beatId)?.order ?? 0
    const bi = movie.beats.find((bb) => bb.id === b.beatId)?.order ?? 0
    return ai - bi
  })

  return {
    id: nanoid(),
    title: compiled.title || 'Overhaul rewrite',
    rationale: compiled.rationale || '',
    championedBy: (compiled.championed_by as RoomMessageRole) ?? 'showrunner',
    patches: orderedPatches,
    ...(inserts.length > 0 && { inserts }),
    ...(deletes.length > 0 && { deletes }),
    ...(newOrder && newOrder.length > 0 && { newOrder }),
    ...(newCharacters.length > 0 && { newCharacters }),
  }
}

/**
 * Stable identifier for an issue — used to detect if an interrupted overhaul
 * has already cached a proposal for this exact diagnosed issue, so re-running
 * picks up where it left off instead of re-doing the deep work.
 */
function issueKey(i: OverhaulIssue): string {
  return `${i.severity}|${i.issue}`
}

/**
 * Look back through chat for the most recent overhaul session and return the
 * set of issue keys that have a cached proposal in it. If the session is
 * already complete (has a summary), returns null — caller treats as fresh.
 */
function findCompletedIssuesInLatestSession(
  messages: RoomMessage[],
): Set<string> | null {
  // Walk backward from the end. Look for the most recent overhaul_summary OR
  // opening divider. If we find a summary first, the prior session is closed —
  // no resume. If we find an opening divider first, the prior session is
  // unfinished — collect its cached issue keys.
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.kind === 'overhaul_summary') return null // last session ended cleanly
    if (
      m.kind === 'overhaul_divider' &&
      m.text?.startsWith('Overhaul —') // the OPENING divider (not per-issue)
    ) {
      const completed = new Set<string>()
      for (let j = i; j < messages.length; j++) {
        const mm = messages[j]
        if (mm.overhaulIssueKey) completed.add(mm.overhaulIssueKey)
      }
      return completed
    }
  }
  return null
}

export async function runOverhaul(
  room: WritersRoomSession,
  movie: Movie,
  issues: OverhaulIssue[],
  h: OverhaulHandlers,
  notes?: OverhaulNotes,
): Promise<void> {
  try {
    h.onStatus?.('running')

    const targeted = issues.filter(
      (i) => i.severity === 'blocking' || i.severity === 'should_fix',
    )

    if (targeted.length === 0) {
      h.onMessage({
        id: nanoid(),
        role: 'system',
        kind: 'overhaul_summary',
        text: JSON.stringify({
          title: 'Nothing to overhaul',
          summary:
            "Pressure-test didn't flag any blocking or should-fix issues. The room has no marching orders.",
          fixes_applied: 0,
        }),
        createdAt: Date.now(),
        chapter: 2,
      })
      h.onStatus?.('done')
      return
    }

    // ─── Resume detection ──────────────────────────────────────────
    // If there's an unfinished overhaul session in chat history, skip the
    // issues that already have cached proposals. Picks up where it left off
    // after a stall, reload, or sleep.
    const completedKeys =
      findCompletedIssuesInLatestSession(room.messages) ?? new Set<string>()
    const isResume = completedKeys.size > 0
    const remainingTargeted = targeted.filter(
      (i) => !completedKeys.has(issueKey(i)),
    )

    if (isResume && remainingTargeted.length === 0) {
      // Everything from the prior session is already cached — just close it
      // off so the writer can review.
      h.onMessage({
        id: nanoid(),
        role: 'system',
        text: `All ${targeted.length} issue${targeted.length === 1 ? '' : 's'} were already cached in a prior overhaul session. Review the cards above or run a new pressure-test to refresh the diagnosis.`,
        createdAt: Date.now(),
        kind: 'normal',
        chapter: 2,
      })
      // Close the open session with a summary
      h.onMessage({
        id: nanoid(),
        role: 'system',
        kind: 'overhaul_summary',
        text: JSON.stringify({
          title: `Overhaul cache — ${completedKeys.size} rewrite${completedKeys.size === 1 ? '' : 's'} ready for review`,
          summary: `Resumed and found all issues already cached. Review the cards above.`,
          proposals_count: completedKeys.size,
          issues_total: targeted.length,
        }),
        createdAt: Date.now(),
        chapter: 2,
      })
      h.onStatus?.('done')
      return
    }

    if (isResume) {
      // Resuming — emit a status note instead of opening a fresh session
      h.onMessage({
        id: nanoid(),
        role: 'system',
        text: `Resuming overhaul — ${completedKeys.size} of ${targeted.length} issue${targeted.length === 1 ? '' : 's'} already cached. Picking up where we left off with ${remainingTargeted.length} remaining.`,
        createdAt: Date.now(),
        kind: 'normal',
        chapter: 2,
      })
    } else {
      // Fresh session — opening divider
      h.onMessage({
        id: nanoid(),
        role: 'system',
        kind: 'overhaul_divider',
        text: `Overhaul — ${targeted.length} issue${targeted.length === 1 ? '' : 's'} to address`,
        createdAt: Date.now(),
        chapter: 2,
      })
    }

    // If the writer left notes, emit them as a user message so the room
    // visibly sees their direction (and so the persisted chat shows what
    // the writer asked for). Skip on resume — they're already in the chat
    // from the original run.
    const generalNote = notes?.general?.trim()
    const perIssueNoteSummary = Object.entries(notes?.perIssue ?? {})
      .filter(([, v]) => v && v.trim().length > 0)
      .map(([k, v]) => `  Issue ${Number(k) + 1}: ${v.trim()}`)
      .join('\n')
    if (!isResume && (generalNote || perIssueNoteSummary)) {
      const text = [
        'My notes for the overhaul:',
        generalNote ? `\n${generalNote}` : '',
        perIssueNoteSummary ? `\n\nPer issue:\n${perIssueNoteSummary}` : '',
      ]
        .filter(Boolean)
        .join('')
      h.onMessage({
        id: nanoid(),
        role: 'user',
        text,
        createdAt: Date.now(),
        kind: 'normal',
        chapter: 2,
      })
    }

    // Process each remaining issue with per-issue persistence + try/catch.
    // Each successful proposal is emitted IMMEDIATELY as its own message with
    // proposals attached + overhaulIssueKey — so a crash mid-loop keeps every
    // proposal we already produced.
    let newlyCached = 0
    let skippedCount = 0

    for (let r = 0; r < remainingTargeted.length; r++) {
      const issue = remainingTargeted[r]
      // Position in the FULL targeted list (for stable per-issue numbering
      // across resume rounds)
      const fullIdx = targeted.findIndex(
        (t) =>
          t.issue === issue.issue &&
          t.severity === issue.severity &&
          t.fix === issue.fix,
      )
      const displayNum = fullIdx >= 0 ? fullIdx + 1 : r + 1

      h.onStatus?.('issue')

      // Per-issue divider
      h.onMessage({
        id: nanoid(),
        role: 'system',
        kind: 'overhaul_divider',
        text: `Issue ${displayNum} of ${targeted.length} · ${issue.severity.replace('_', ' ')} · ${issue.issue.slice(0, 100)}`,
        createdAt: Date.now(),
        chapter: 2,
      })

      const sorted = [...movie.beats].sort((a, b) => a.order - b.order)
      const scopedBeatNumbers = issue.beats_affected.filter((n) => {
        return n >= 1 && n <= sorted.length
      })

      h.onStatus?.('compiling')
      // Find the original index of this issue in the INPUT array so per-issue
      // notes still line up (after we filtered by severity)
      const originalIdx = issues.findIndex(
        (x) =>
          x.issue === issue.issue &&
          x.severity === issue.severity &&
          x.fix === issue.fix,
      )
      const perIssueNote =
        originalIdx >= 0
          ? notes?.perIssue?.[originalIdx]?.trim() || undefined
          : undefined

      let proposal: BeatRewriteProposal | null = null
      try {
        proposal = await runDeepIssueRound(
          room,
          movie,
          issue,
          scopedBeatNumbers,
          h.onMessage,
          { general: notes?.general, perIssue: perIssueNote },
        )
      } catch (e) {
        // Per-issue failure: log and continue with the next issue.
        // The work for prior issues is already persisted via per-issue caches.
        const msg = (e as Error).message
        console.warn(`[Overhaul] Issue ${displayNum} threw:`, msg)
        h.onMessage({
          id: nanoid(),
          role: 'system',
          text: `Issue ${displayNum} hit an error and was skipped: ${msg}\n\nClick "Start overhaul" again to retry just this issue — prior fixes are cached.`,
          createdAt: Date.now(),
          kind: 'normal',
          chapter: 2,
        })
        skippedCount++
        continue
      }

      if (!proposal) {
        skippedCount++
        h.onMessage({
          id: nanoid(),
          role: 'system',
          text: `The room debated issue ${displayNum} but couldn't land a concrete rewrite. Moving on.`,
          createdAt: Date.now(),
          kind: 'normal',
          chapter: 2,
        })
        continue
      }

      // PERSIST IMMEDIATELY: emit a cache-bearing message with the proposal
      // attached AND the issue key, so re-running picks up here cleanly.
      h.onMessage({
        id: nanoid(),
        role: 'showrunner',
        text: `Fix cached for issue ${displayNum}: "${proposal.title}" — review the card below or wait for the batch.`,
        kind: 'normal',
        createdAt: Date.now(),
        chapter: 2,
        overhaulIssueKey: issueKey(issue),
        proposals: [proposal],
      })
      newlyCached++
    }

    // Total cached in this overhaul session (resumed + newly cached)
    const totalCached = completedKeys.size + newlyCached

    // Final summary — no proposals attached; the UI aggregates from
    // per-issue cache messages in this session for the Approve-all button.
    h.onMessage({
      id: nanoid(),
      role: 'system',
      kind: 'overhaul_summary',
      text: JSON.stringify({
        title:
          totalCached > 0
            ? `Overhaul cache — ${totalCached} rewrite${totalCached === 1 ? '' : 's'} ready for review`
            : 'Overhaul cache — no rewrites landed',
        summary:
          totalCached > 0
            ? `The room produced comprehensive rewrites for ${totalCached} of ${targeted.length} issue${targeted.length === 1 ? '' : 's'}. Review each above — approve individually, batch-approve all, or send back to the room with notes.${skippedCount > 0 ? ` (${skippedCount} issue${skippedCount === 1 ? '' : 's'} skipped; re-run to retry.)` : ''}`
            : `The room debated all ${targeted.length} issue${targeted.length === 1 ? '' : 's'} but couldn't land concrete rewrites. Try rephrasing the pressure-test issues, or send notes to the room directly.`,
        proposals_count: totalCached,
        issues_total: targeted.length,
        skipped: skippedCount,
      }),
      createdAt: Date.now(),
      chapter: 2,
    })

    h.onStatus?.('done')
  } catch (e) {
    const msg = (e as Error).message
    h.onError?.(msg)
    h.onMessage({
      id: nanoid(),
      role: 'system',
      text: `Overhaul error: ${msg}`,
      createdAt: Date.now(),
      chapter: 2,
    })
    h.onStatus?.('error')
  }
}
