import Anthropic from '@anthropic-ai/sdk'
import { nanoid } from 'nanoid'
import type { TasteMedium, TasteReference } from '../types'

const MODEL = 'claude-sonnet-4-5'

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

const CURATOR_SYSTEM = `You are Eli wearing the curator's hat. A writers room has a seed; before the room debates, you assemble a TASTE BENCH — 7 to 10 named comparables (films, TV, plays, novels) that share DNA with this seed. The bench is the room's anchor: writers will cite "more like A, less like B" instead of arguing in the abstract.

A good bench is DIMENSIONAL, not categorical:
- Each reference carries a specific dimension (structure, tone, character_arc, theme, voice, world, protagonist_archetype, director_style).
- Different references cover different dimensions. Don't pick 7 films from the same genre.
- Mix canonical with lesser-known. Mix mediums (one or two TV shows or novels among the films).
- Each reference must have a SPECIFIC reason — name what it does that this story should do (or actively avoid).

Do NOT pick:
- Films whose only similarity is genre or surface premise.
- Pure crowd-pleasers unless their craft is the carry-over.
- More than one film from the same director unless each carries a different dimension.

Output ONLY JSON. No prose, no fences.

{
  "references": [
    {
      "title": "Title (Year)",
      "medium": "film" | "tv" | "play" | "novel" | "other",
      "relevance": "1-2 sentences: WHAT this reference does that anchors the room. Be specific. Reference a scene, structural move, or craft choice if you can.",
      "dimensions": ["structure" | "tone" | "character_arc" | "theme" | "voice" | "world" | "protagonist_archetype" | "director_style"]
    }
  ]
}

7-10 references.`

export async function generateTasteBench(
  seed: string,
  context?: {
    directionTitle?: string
    directionTheme?: string
    tasteNotes?: string
  },
): Promise<TasteReference[]> {
  const client = getClient()

  const contextLines: string[] = []
  if (context?.directionTitle) {
    contextLines.push(`The room has converged on this direction: "${context.directionTitle}"`)
  }
  if (context?.directionTheme) {
    contextLines.push(`Theme (controlling idea): ${context.directionTheme}`)
  }
  if (context?.tasteNotes?.trim()) {
    contextLines.push(
      `The writer has pinned these taste notes (treat as required): ${context.tasteNotes.trim()}`,
    )
  }
  const contextBlock = contextLines.length
    ? `\n\nADDITIONAL CONTEXT:\n${contextLines.join('\n')}`
    : ''

  const userPrompt = `STORY SEED:\n${seed}${contextBlock}\n\nAssemble the taste bench. JSON only.`

  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 2000,
    system: CURATOR_SYSTEM,
    messages: [{ role: 'user', content: userPrompt }],
  })

  const text = extractText(message.content)
  let parsed: { references: Array<Record<string, unknown>> }
  try {
    parsed = parseJsonLoose<{ references: Array<Record<string, unknown>> }>(text)
  } catch (e) {
    throw new Error(
      `Taste curator returned unparseable JSON: ${(e as Error).message}\n\n${text.slice(0, 300)}`,
    )
  }

  const allowedMediums: TasteMedium[] = ['film', 'tv', 'play', 'novel', 'other']

  return (parsed.references ?? []).map((r) => ({
    id: nanoid(),
    title: String(r.title ?? 'Untitled'),
    medium: allowedMediums.includes(r.medium as TasteMedium)
      ? (r.medium as TasteMedium)
      : 'film',
    relevance: String(r.relevance ?? ''),
    dimensions: Array.isArray(r.dimensions)
      ? (r.dimensions as string[]).map(String)
      : [],
    source: 'eli',
  }))
}

/**
 * Format the taste bench into a context block for injection into other prompts.
 * Starred references are listed first and prefixed with ★.
 */
export function formatTasteBenchForPrompt(
  bench: TasteReference[] | undefined,
  tasteNotes?: string,
): string {
  if (!bench || bench.length === 0) {
    if (tasteNotes?.trim()) {
      return `\n\nTHE WRITER'S PINNED TASTE NOTES (required anchors):\n${tasteNotes.trim()}`
    }
    return ''
  }
  const sorted = [...bench].sort((a, b) => {
    if (a.starred && !b.starred) return -1
    if (!a.starred && b.starred) return 1
    return 0
  })
  const lines = sorted.map((r) => {
    const star = r.starred ? '★ ' : '  '
    const dims = r.dimensions.length ? ` [${r.dimensions.join(', ')}]` : ''
    return `${star}${r.title} (${r.medium})${dims}\n    ${r.relevance}`
  })
  const notesBlock = tasteNotes?.trim()
    ? `\n\nThe writer has also pinned these notes (treat as required anchors): ${tasteNotes.trim()}`
    : ''
  return `\n\nTASTE BENCH (the room's anchors — cite these by name when you argue):\n${lines.join('\n')}${notesBlock}`
}
