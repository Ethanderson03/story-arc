import Anthropic from '@anthropic-ai/sdk'
import { nanoid } from 'nanoid'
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

interface GeneratedBeat {
  title: string
  summary: string
  characters: string[]
  connector_from_previous: ConnectorType | null
  want?: string
  obstacle?: string
  value_charge?: number
  subtext?: string
}

interface GeneratedMovie {
  title: string
  characters: string[]
  beats: GeneratedBeat[]
  theme?: string
  protagonist?: string
  protagonist_want?: string
  protagonist_need?: string
}

const SYSTEM_PROMPT = `You are a story analyst working in the tradition of Aristotle, Robert McKee, and John Truby. Given a movie title, return a beat map that reveals the CAUSAL JOURNEY and the THEMATIC ARGUMENT underneath, not just a plot summary.

Before you write any beats, identify:
- "theme": the movie's controlling idea — a single declarative sentence the story is arguing and proving (McKee's "controlling idea"). Examples: "A wounded person becomes whole only by risking being known by someone wounded the same way." (Good Will Hunting) / "Doing the right thing requires accepting a personal loss." (Casablanca) / "Identity is not where you are from but who you choose to love." (Lady Bird). Avoid platitudes; name the specific moral argument.
- "protagonist": the main character's name.
- "protagonist_want": their conscious external goal (what they THINK they're pursuing). 5-12 words.
- "protagonist_need": the unconscious internal lesson the story forces on them (what they actually need to learn). 5-12 words. Want and Need should be in tension — the gap between them is the engine of the story.

Then return 8-14 beats covering the full arc (setup, inciting incident, midpoint, low point, climax, resolution).

For each beat:
- "title": 2-6 words
- "summary": 1-2 sentences describing the OUTER action — what visibly happens
- "subtext": 1 sentence naming what is REALLY happening underneath the surface — the emotional truth, what is being avoided, said without being said, hidden in plain sight. This is the layer between text and theme. (e.g., for "Will lies about his brothers": "He is testing whether Skylar will leave if she sees the real him.") If a beat is purely plot mechanics, mark it null.
- "want": what the protagonist is actively pursuing IN THIS BEAT, 4-10 words. Should ladder up to protagonist_want OR show a shift toward protagonist_need.
- "obstacle": what stands against them in this beat, 4-10 words. External force, antagonist, or — best — the protagonist's own flaw revealing itself.
- "value_charge": integer from -2 to +2 at the END of this beat. -2 = bottoming out, -1 = setback, 0 = neutral, +1 = win, +2 = triumph. Great stories oscillate.
- "connector_from_previous": "Therefore" (causal next step), "But"/"However" (reversal — value charge usually flips), "Meanwhile" (parallel thread), "And" (continuation; use sparingly). First beat: null. Per Trey Parker: between any two beats use "But" or "Therefore", never "and then."
- "characters": 1-4 main characters present or driving the beat, by name.

Output ONLY a JSON object matching the schema. No prose, no markdown, no code fences.

Schema:
{
  "title": string,
  "theme": string,
  "protagonist": string,
  "protagonist_want": string,
  "protagonist_need": string,
  "characters": string[],
  "beats": [
    {
      "title": string,
      "summary": string,
      "subtext": string | null,
      "characters": string[],
      "connector_from_previous": "Therefore" | "But" | "However" | "Meanwhile" | "And" | null,
      "want": string,
      "obstacle": string,
      "value_charge": -2 | -1 | 0 | 1 | 2
    }
  ]
}`

function getClient(): Anthropic {
  const apiKey = import.meta.env.VITE_ANTHROPIC_API_KEY
  if (!apiKey) {
    throw new Error(
      'Missing VITE_ANTHROPIC_API_KEY. Copy .env.example to .env and add your key.',
    )
  }
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 5 })
}

function extractJson(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fenced) return fenced[1].trim()
  const firstBrace = text.indexOf('{')
  const lastBrace = text.lastIndexOf('}')
  if (firstBrace !== -1 && lastBrace !== -1) {
    return text.slice(firstBrace, lastBrace + 1)
  }
  return text
}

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

export async function generateMovieBeats(titleInput: string): Promise<Movie> {
  const client = getClient()
  const message = await client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 4096,
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: 'user',
        content: `Movie: ${titleInput}\n\nReturn the JSON beat map now.`,
      },
    ],
  })

  const textBlock = message.content.find((b) => b.type === 'text')
  if (!textBlock || textBlock.type !== 'text') {
    throw new Error('No text response from Claude')
  }

  let parsed: GeneratedMovie
  try {
    parsed = JSON.parse(extractJson(textBlock.text))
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
    characterIds: (b.characters ?? [])
      .map((n) => charByName.get(n.toLowerCase()))
      .filter((id): id is string => Boolean(id)),
    order: i,
    want: b.want ?? '',
    obstacle: b.obstacle ?? '',
    valueCharge: clampCharge(b.value_charge),
    subtext: b.subtext ?? '',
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
    title: parsed.title || titleInput,
    createdAt: Date.now(),
    characters,
    beats,
    edges,
    theme: parsed.theme ?? '',
    protagonistName: parsed.protagonist ?? '',
    protagonistWant: parsed.protagonist_want ?? '',
    protagonistNeed: parsed.protagonist_need ?? '',
  }
}
