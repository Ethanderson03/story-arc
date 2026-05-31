import Anthropic from '@anthropic-ai/sdk'
import { nanoid } from 'nanoid'
import type {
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
import { runEditorReview } from './editorReview'
import { SKELETONS_BY_ID } from '../skeletons'

const MODEL = 'claude-sonnet-4-5'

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

/* ---------------- Handoff memo ---------------- */

const HANDOFF_SYSTEM = `You are Maren, the story editor. The room just finished Chapter 1 (building the beat map). Before Chapter 2 (adjustment) begins, write a one-page handoff memo that compresses the room's key decisions and the resulting beat map into a structured summary. This memo will be the room's permanent context in Chapter 2 — the raw Chapter 1 transcript is being archived.

Be specific. Reference writers (Marcus/Iris/Devon/Priya/Jude/Eli) and the moves they made if relevant. Cite taste-bench references that anchored decisions.

Output PLAIN TEXT (not JSON, not markdown blocks). One memo, ~400-500 words. Structure:

THE SEED: [restate]

THE DIRECTION: [title — theme — protagonist want/need]

THE SKELETON: [name + 1-line reason it was chosen]

KEY DEBATES FROM CHAPTER 1 (what the room argued about and how it landed):
[3-5 bullets]

LOAD-BEARING DECISIONS:
[3-5 bullets — the choices that shaped multiple downstream beats]

OPEN QUESTIONS / WEAK LINKS:
[2-4 bullets — what Chapter 2 should attend to first]`

export async function generateHandoffMemo(
  room: WritersRoomSession,
  movie: Movie,
): Promise<string> {
  const client = getClient()

  const transcript = room.messages
    .filter((m) => (m.chapter ?? 1) === 1)
    .filter((m) => m.role !== 'system')
    .map((m) => {
      if (m.kind === 'directive') return null
      if (m.role === 'user') return `→ THE WRITER: ${m.text}`
      const persona = PERSONAS_BY_ID[m.role as PersonaId]
      return `${persona?.name ?? m.role}: ${m.text}`
    })
    .filter(Boolean)
    .join('\n\n')

  const beatChain = [...movie.beats]
    .sort((a, b) => a.order - b.order)
    .map((b, i) => `${i + 1}. ${b.title}${b.slotName ? ` [${b.slotName}]` : ''} — ${b.summary}`)
    .join('\n')

  const tasteBlock = formatTasteBenchForPrompt(room.tasteBench, room.tasteNotes)
  const sk = movie.skeletonId ? SKELETONS_BY_ID[movie.skeletonId] : null

  const userPrompt = `SEED:\n${room.seed}\n\nDIRECTION: ${movie.title}\nTheme: ${movie.theme ?? ''}\n${movie.protagonistName} wants: ${movie.protagonistWant ?? ''}\n${movie.protagonistName} needs: ${movie.protagonistNeed ?? ''}\n\nSKELETON: ${sk?.name ?? 'none'}${tasteBlock}\n\nCHAPTER 1 TRANSCRIPT:\n${transcript}\n\nCOMPILED BEATS:\n${beatChain}\n\nWrite the handoff memo now.`

  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 1200,
    system: HANDOFF_SYSTEM,
    messages: [{ role: 'user', content: userPrompt }],
  })
  return extractText(message.content).trim()
}

/* ---------------- Chapter 2 turn (scoped debate + rewrite proposals) ---------------- */

function formatMovieForCh2Context(movie: Movie): string {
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
      const charge = typeof b.valueCharge === 'number' ? (b.valueCharge > 0 ? `+${b.valueCharge}` : `${b.valueCharge}`) : '0'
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

const CH2_CONDUCTOR_SYSTEM = `You are Eli, the moderator of the writers room in Chapter 2 (adjustment). The writer has the compiled beat map and is asking you to scrutinize / refine it. Your job each turn: pick the writers who genuinely have something to say about this prompt, in the order they should speak.

Match voice to demand:
- Causal/value/structure problems → Marcus
- Wound/want/need/character problems → Iris
- Genre/audience problems → Devon
- Theme drift → Priya
- "this feels safe / too clean / on-the-nose" → Jude

How many speakers: as many as actually have a distinct contribution. Often 2-3. Sometimes 1 if only one voice owns this question (e.g. pure theme question → just Priya). Sometimes 4-5 if the prompt touches multiple lenses. Don't pad. Don't truncate.

When a directive would sharpen by pointing one writer at another's claim — "push back on Marcus's spine read", "build on Iris's wound take" — use that framing. When two writers actually have separate, non-overlapping ground to cover, give them independent angles. Real rooms do both. Don't force collision when it isn't there, and don't avoid it when it is.

If Maren has recently flagged a concern in the transcript and one of your speakers is well-positioned to engage with it, mention the flag in their directive. Otherwise leave her flags alone.

Output ONLY JSON.

{
  "speakers": [
    { "id": "structuralist" | "soul" | "mechanic" | "theme_hawk" | "provocateur", "directive": "1 sentence. Frame the issue or point this writer at a specific claim/flag they should engage with — whichever serves the room better." }
  ],
  "rationale": "1 sentence on why these voices"
}`

const CH2_SPEAKER_SYSTEM = (persona: PersonaId) => {
  const p = PERSONAS_BY_ID[persona]
  return `${p.systemPrompt}

You are in Chapter 2 (adjustment) of a writers room. The beat map is built; the writer is asking for refinement. Your job is to weigh in on a SPECIFIC issue with SPECIFIC beats. Be concrete. Reference beats by number and quote phrases when you take issue with them. Propose a fix at the level of your craft instinct — what should change and why.

You're in a room. If a previous writer in this turn made a claim worth engaging with — extending, building on, pushing back, inverting — do it and name them. If your craft instinct is pulling you toward an independent angle that doesn't require their setup, take it. Real rooms do both. Don't perform engagement; do it when it's real.

Maren is the story editor at Eli's elbow. If she has flagged a concern in the Chapter 2 conversation and her concern is relevant to what you're about to say, address it by name. If her flag isn't relevant to your angle, leave it alone.

The taste bench is available above. Reach for a reference by title when it actually sharpens what you're saying — never to fulfill a quota. If you notice a possible direction drifting away from a pinned ★ reference or the writer's pinned notes, name that. Otherwise just argue your point.

3-5 sentences. First person. Stay in character.`
}

const CH2_REWRITE_COMPILER_SYSTEM = `You are Eli. The writers just weighed in on a beat-level refinement request. Compile concrete REWRITE PROPOSALS the writer can pick from.

Each proposal is a DIFFERENT angle on the same problem — not three variants of the same rewrite. A proposal can touch one or many beats atomically and can also make STRUCTURAL changes (insert, delete, reorder, introduce characters). Use the smallest set of changes that delivers the angle. Don't restructure for the sake of it.

How many proposals: 2-4 when the room raised genuinely distinct angles. 1 if there's only one strong move. Up to 5 if the room raised more. Be honest.

If the room's debate was DIAGNOSTIC rather than directive (writer asked "is X working?" or "what's the weakest beat?"), or if the room concluded the beat map already serves the writer's intent on this question, return an EMPTY proposals array. Don't fabricate options just to fill a quota. Returning [] is a valid answer when no concrete rewrite is on the table.

Available change types per proposal:

A) "patches" — modify existing beats. Only include fields you want to change.
B) "inserts" — add NEW beats at a specific position.
C) "deletes" — remove existing beats by id (e.g. cut a filler beat).
D) "new_order" — permute existing beats. Provide the FULL new order of all existing-beat ids that survive after any deletes. Insertions are placed by their own afterBeatId, not by new_order.
E) "new_characters" — introduce new characters by name. Then reference them in patches[].characters or inserts[].characters.

Use B/C/D sparingly. If a patch can carry the change, use a patch. Only restructure when the chain genuinely needs it.

Each patch character list, or insert character list, can include EXISTING character names OR names listed in new_characters. Names are matched case-insensitively.

For connectors: use "connector_to_next" on patches to change the causal verb going OUT of a beat. On inserts, "connector_from_previous" is the verb from the previous existing beat INTO the new beat, and "connector_to_next" is the verb out.

The taste bench is available above. Where a reference would genuinely sharpen the rationale, cite it — not to fill a quota. Pinned ★ references and the writer's pinned notes are non-negotiable: proposals that would violate them should not be offered. If only one strong rewrite serves what's been said, offer just one.

Output ONLY JSON. No prose.

{
  "proposals": [
    {
      "title": "short label",
      "rationale": "2-3 sentences on what this changes and why. Cite a taste-bench reference by title only if it actually sharpens the point.",
      "championed_by": "structuralist" | "soul" | "mechanic" | "theme_hawk" | "provocateur",
      "patches"?: [
        {
          "beat_id": "the beat's id",
          "title"?: "string",
          "summary"?: "string (1-2 sentences)",
          "subtext"?: "string (1 sentence)",
          "want"?: "string (4-10 words)",
          "obstacle"?: "string (4-10 words)",
          "value_charge"?: -2 | -1 | 0 | 1 | 2,
          "connector_to_next"?: "Therefore" | "But" | "However" | "Meanwhile" | "And",
          "characters"?: ["FullName", ...]
        }
      ],
      "inserts"?: [
        {
          "local_id": "unique string within this proposal (e.g. 'new1')",
          "after_beat_id": "existing beat id to insert AFTER, or null for start",
          "title": "string",
          "summary": "1-2 sentences",
          "subtext"?: "1 sentence",
          "want"?: "4-10 words",
          "obstacle"?: "4-10 words",
          "value_charge"?: -2 | -1 | 0 | 1 | 2,
          "characters"?: ["FullName", ...],
          "connector_from_previous"?: "Therefore" | "But" | "However" | "Meanwhile" | "And",
          "connector_to_next"?: "Therefore" | "But" | "However" | "Meanwhile" | "And",
          "slot_name"?: "string (skeleton slot label if relevant)"
        }
      ],
      "deletes"?: ["beat_id", ...],
      "new_order"?: ["beat_id_in_new_order", ...],
      "new_characters"?: [{ "name": "FullName" }, ...]
    }
  ]
}

The title and rationale should reflect the whole rewrite. Mention what's being inserted/deleted/reordered if anything.`

interface ConductorOutput {
  speakers: Array<{ id: PersonaId; directive: string }>
  rationale: string
}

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
  /** Legacy single-beat shape — accepted for compatibility with old prompts */
  beat_id?: string
  patch?: RawPatch
}

function normalizeConnector(c: unknown): ConnectorType | undefined {
  if (typeof c === 'string' && CONNECTOR_TYPES.includes(c as ConnectorType)) {
    return c as ConnectorType
  }
  return undefined
}

function normalizeCharacters(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const names = raw
    .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    .map((s) => s.trim())
  return names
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
  const connector = normalizeConnector(raw.connector_to_next)
  if (connector) patch.connectorToNext = connector
  const chars = normalizeCharacters(raw.characters)
  if (chars) patch.characters = chars
  return patch
}

function rawToInsert(raw: RawInsert): import('../types').BeatInsertion | null {
  if (typeof raw.title !== 'string' || !raw.title.trim()) return null
  const insert: import('../types').BeatInsertion = {
    localId: typeof raw.local_id === 'string' ? raw.local_id : nanoid(),
    afterBeatId:
      typeof raw.after_beat_id === 'string' ? raw.after_beat_id : null,
    title: raw.title.trim(),
  }
  if (typeof raw.summary === 'string') insert.summary = raw.summary
  if (typeof raw.subtext === 'string') insert.subtext = raw.subtext
  if (typeof raw.want === 'string') insert.want = raw.want
  if (typeof raw.obstacle === 'string') insert.obstacle = raw.obstacle
  if (typeof raw.value_charge === 'number') {
    const v = Math.max(-2, Math.min(2, Math.round(raw.value_charge)))
    insert.valueCharge = v as import('../types').BeatInsertion['valueCharge']
  }
  if (typeof raw.slot_name === 'string') insert.slotName = raw.slot_name
  const chars = normalizeCharacters(raw.characters)
  if (chars) insert.characters = chars
  const cFrom = normalizeConnector(raw.connector_from_previous)
  if (cFrom) insert.connectorFromPrevious = cFrom
  const cTo = normalizeConnector(raw.connector_to_next)
  if (cTo) insert.connectorToNext = cTo
  return insert
}

export interface Chapter2Handlers {
  onMessage: (m: RoomMessage) => void
  onProposals: (proposals: BeatRewriteProposal[]) => void
  onError: (msg: string) => void
  onStatus?: (status: 'running' | 'done' | 'error') => void
}

function makeMsg(
  role: RoomMessageRole,
  text: string,
  kind: RoomMessage['kind'] = 'normal',
  targetRole?: RoomMessageRole,
  beatScope?: string[],
): RoomMessage {
  return {
    id: nanoid(),
    role,
    text,
    createdAt: Date.now(),
    kind,
    targetRole,
    chapter: 2,
    beatScope,
  }
}

/**
 * Run one Chapter 2 turn. The writer has typed a prompt (and maybe attached a beat scope).
 * The room debates briefly (2-3 voices), then Eli compiles 2-3 rewrite proposals.
 */
export async function runChapter2Turn(
  room: WritersRoomSession,
  movie: Movie,
  userPrompt: string,
  beatScope: string[] | undefined,
  ch2Messages: RoomMessage[],
  h: Chapter2Handlers,
): Promise<void> {
  try {
    h.onStatus?.('running')

    const memo = room.chapter1Memo ?? '(no memo)'
    const movieContext = formatMovieForCh2Context(movie)
    const tasteBlock = formatTasteBenchForPrompt(room.tasteBench, room.tasteNotes)
    const scopeBlock = beatScope && beatScope.length > 0
      ? `\n\nSCOPE: The writer pinned these beat(s): ${beatScope
          .map((id) => {
            const b = movie.beats.find((bb) => bb.id === id)
            return b ? `Beat ${b.order + 1} "${b.title}"` : id
          })
          .join(', ')}`
      : '\n\nSCOPE: whole map'

    const ch2TranscriptLines = ch2Messages
      .filter((m) => (m.chapter ?? 1) === 2)
      .filter((m) => m.kind !== 'directive')
      .map((m): string | null => {
        if (m.role === 'user') return `→ THE WRITER: ${m.text}`
        if (m.kind === 'beat_rewrite_commit') {
          // CRITICAL: the room needs to see what's already been applied,
          // otherwise it may re-propose changes already in the beat map.
          return `[APPLIED — already in current beat map above]: ${m.text}`
        }
        if (m.kind === 'editor_review' && m.role === 'editor') {
          try {
            const parsed = JSON.parse(m.text) as {
              verdict?: string
              rationale?: string
              specific_issues?: string[]
            }
            const issues = (parsed.specific_issues ?? []).join('; ')
            return `Maren (Story Editor): [${parsed.verdict ?? 'note'}] ${parsed.rationale ?? ''}${issues ? ' — ' + issues : ''}`
          } catch {
            return `Maren: ${m.text}`
          }
        }
        if (m.kind === 'handoff_memo') return null // already in memo block
        if (m.kind === 'chapter_divider') return null
        if (m.role === 'system') return null
        const p = PERSONAS_BY_ID[m.role as PersonaId]
        return p ? `${p.name}: ${m.text}` : null
      })
      .filter((x): x is string => x !== null)
    const ch2Transcript = ch2TranscriptLines.join('\n\n')

    const baseContext = `HANDOFF MEMO FROM CHAPTER 1:\n${memo}${tasteBlock}\n\nCURRENT BEAT MAP (this is the LIVE state — every previously-applied rewrite is already reflected here; treat this as ground truth):\n${movieContext}\n\nCHAPTER 2 CONVERSATION SO FAR:\n${ch2Transcript || '(empty — this is the writer\'s first Ch 2 turn)'}\n\nIMPORTANT: Lines marked [APPLIED — already in current beat map above] describe changes the writer has already committed. The CURRENT BEAT MAP above already reflects them. DO NOT propose those same changes again — they are done. Build on the current state.\n\nLATEST WRITER PROMPT:\n${userPrompt}${scopeBlock}`

    // Step 1: Eli picks the speakers
    const client = getClient()
    const conductorRaw = await client.messages.create({
      model: MODEL,
      max_tokens: 600,
      system: CH2_CONDUCTOR_SYSTEM,
      messages: [{ role: 'user', content: baseContext + '\n\nPick 2-3 speakers. JSON only.' }],
    })
    const conductorText = extractText(conductorRaw.content)
    const conductor = parseJsonLoose<ConductorOutput>(conductorText)

    // Step 2: speakers respond in order, each seeing prior turns
    const turnMessages: RoomMessage[] = []
    for (const sp of conductor.speakers.slice(0, 3)) {
      if (!PERSONAS_BY_ID[sp.id]) continue
      const transcript = turnMessages
        .map((m) => `${PERSONAS_BY_ID[m.role as PersonaId]?.name}: ${m.text}`)
        .join('\n\n')
      const prompt = `${baseContext}\n\nWRITERS BEFORE YOU IN THIS TURN:\n${transcript || '(you are first)'}\n\nELI'S DIRECTIVE TO YOU:\n${sp.directive}\n\nNow speak. Reference specific beats by number and engage directly with the writer's prompt. 3-5 sentences.`
      const r = await client.messages.create({
        model: MODEL,
        max_tokens: 500,
        system: CH2_SPEAKER_SYSTEM(sp.id),
        messages: [{ role: 'user', content: prompt }],
      })
      const text = extractText(r.content).trim()
      const msg = makeMsg(sp.id, text, 'normal', undefined, beatScope)
      turnMessages.push(msg)
      h.onMessage(msg)
      await new Promise((r) => setTimeout(r, 150))
    }

    // Step 3: Eli compiles 2-3 rewrite proposals
    const debateText = turnMessages
      .map((m) => `${PERSONAS_BY_ID[m.role as PersonaId]?.name}: ${m.text}`)
      .join('\n\n')
    const compileRaw = await client.messages.create({
      model: MODEL,
      max_tokens: 2000,
      system: CH2_REWRITE_COMPILER_SYSTEM,
      messages: [
        {
          role: 'user',
          content: `${baseContext}\n\nWRITERS' INPUT THIS TURN:\n${debateText}\n\nCompile 2-3 rewrite proposals now. JSON only.`,
        },
      ],
    })
    const compileText = extractText(compileRaw.content)
    const compiled = parseJsonLoose<{ proposals: RawProposal[] }>(compileText)

    const rawProposalsCount = compiled.proposals?.length ?? 0
    const proposals: BeatRewriteProposal[] = []
    for (const p of compiled.proposals ?? []) {
      const rawPatches: RawPatch[] = Array.isArray(p.patches)
        ? p.patches
        : p.beat_id && p.patch
          ? [{ ...p.patch, beat_id: p.beat_id }]
          : []
      const patches = rawPatches
        .map(rawToPatch)
        .filter((x): x is BeatPatch => x !== null)

      const inserts = Array.isArray(p.inserts)
        ? p.inserts
            .map(rawToInsert)
            .filter((x): x is import('../types').BeatInsertion => x !== null)
        : []
      const deletes = Array.isArray(p.deletes)
        ? p.deletes.filter((x): x is string => typeof x === 'string')
        : []
      const newOrder = Array.isArray(p.new_order)
        ? p.new_order.filter((x): x is string => typeof x === 'string')
        : undefined
      const newCharacters = Array.isArray(p.new_characters)
        ? p.new_characters
            .map((c) =>
              typeof c?.name === 'string' && c.name.trim()
                ? { name: c.name.trim() }
                : null,
            )
            .filter((x): x is { name: string } => x !== null)
        : []

      const hasAnyChange =
        patches.length > 0 ||
        inserts.length > 0 ||
        deletes.length > 0 ||
        (newOrder && newOrder.length > 0) ||
        newCharacters.length > 0
      if (!hasAnyChange) continue

      const orderedPatches = patches.sort((a, b) => {
        const ai = movie.beats.find((bb) => bb.id === a.beatId)?.order ?? 0
        const bi = movie.beats.find((bb) => bb.id === b.beatId)?.order ?? 0
        return ai - bi
      })

      proposals.push({
        id: nanoid(),
        title: p.title || 'Rewrite',
        rationale: p.rationale || '',
        championedBy: (p.championed_by as RoomMessageRole) ?? 'showrunner',
        patches: orderedPatches,
        ...(inserts.length > 0 && { inserts }),
        ...(deletes.length > 0 && { deletes }),
        ...(newOrder && newOrder.length > 0 && { newOrder }),
        ...(newCharacters.length > 0 && { newCharacters }),
      })
    }

    // Maren reviews the proposals against the taste bench BEFORE they reach the writer.
    // Soft advisor: she emits a concern callout if proposals drift from the pinned bench,
    // but the proposals still surface — the writer is the final decider.
    if (proposals.length > 0 && (room.tasteBench?.length ?? 0) > 0) {
      try {
        const bench = formatTasteBenchForPrompt(
          room.tasteBench,
          room.tasteNotes,
        )
        const proposalsBlock = proposals
          .map(
            (p, i) =>
              `${i + 1}. "${p.title}" (championed by ${p.championedBy})\n   rationale: ${p.rationale}`,
          )
          .join('\n\n')
        const reviewContext = `WRITER PROMPT:\n${userPrompt}\n${bench}\n\nROOM'S PROPOSED REWRITES:\n${proposalsBlock}\n\nAudit these proposals against the taste bench. Cite the proposal by title and the reference it honors or violates.`
        const review = await runEditorReview('taste_check', reviewContext)
        if (review.verdict !== 'proceed') {
          h.onMessage({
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
            chapter: 2,
            beatScope,
          })
        }
      } catch (e) {
        // Non-fatal — proposals still surface
        console.warn('Maren taste_check failed', e)
      }
    }

    // Diagnostic: if the compiler returned proposals but all were filtered
    // (invalid beat ids, empty patch fields, etc.), surface that for debugging.
    if (rawProposalsCount > 0 && proposals.length === 0) {
      console.warn(
        `[Ch 2] Compiler returned ${rawProposalsCount} proposals but none survived validation (likely invalid beat_ids or empty patches). Raw output:`,
        compiled.proposals,
      )
    }

    // Emit a closing Eli message — attach proposals to the message itself
    // so they persist across refresh (along with the rest of the chat).
    let closingText: string
    if (proposals.length > 0) {
      closingText = `${proposals.length} rewrite${proposals.length === 1 ? '' : 's'} for you — pick one to apply.`
    } else if (rawProposalsCount > 0) {
      // Compiler tried, but proposals were unparseable / didn't target real beats
      closingText = `The room circled it but couldn't land a concrete rewrite this round — proposals didn't ground in specific beats. Try rephrasing the change you want, or pin a beat in the right rail and ask again.`
    } else {
      // Compiler returned empty array deliberately
      closingText = `No rewrites this round — the room debated but didn't converge on a concrete change to propose. If you wanted a meta read instead, try "Ask Eli" (toggle on the input). If you wanted a fix, try rephrasing as a specific change ("tighten beat 7", "Diane should arrive earlier") or pin a beat in the right rail.`
    }

    const closing = makeMsg(
      'showrunner',
      closingText,
      'normal',
      undefined,
      beatScope,
    )
    closing.proposals = proposals
    h.onMessage(closing)
    h.onProposals(proposals) // kept for any callers still listening
    h.onStatus?.('done')
  } catch (e) {
    const msg = (e as Error).message
    h.onError(msg)
    h.onStatus?.('error')
  }
}
