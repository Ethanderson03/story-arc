import Anthropic from '@anthropic-ai/sdk'
import { PERSONAS_BY_ID } from '../personas'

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

export type EditorVerdict = 'proceed' | 'concern' | 'block'

export interface EditorReview {
  verdict: EditorVerdict
  rationale: string
  specific_issues: string[]
  suggested_fix: 'send_back' | 'regenerate' | 'user_judgment'
}

export type EditorReviewStage =
  | 'codify'
  | 'skeleton'
  | 'slot_options'
  | 'compile'
  | 'audit'
  | 'taste_check'

const STAGE_BRIEFS: Record<EditorReviewStage, string> = {
  codify: `STAGE: The room just codified 2-3 plot directions from a seed. Before they reach the writer, review them.
Check:
- Does each direction have REAL want/need tension, or are they restating each other?
- Does the controlling idea actually emerge from the seed, or is it pasted on?
- Are the 2-3 directions GENUINELY DIFFERENT movies, or three drafts of the same?
- Does each protagonist feel inevitable for their direction's theme?`,

  skeleton: `STAGE: The room just produced 2-3 skeleton recommendations for a chosen direction. Before they reach the writer, review them.
Check:
- Does each recommended skeleton actually fit this direction's theme + want/need, or is it generic structural advice?
- Is there a recommendation that genuinely BAD-FITS and should be removed?
- Is the room missing an obvious better-fit skeleton?`,

  slot_options: `STAGE: The room just produced options for a single skeleton slot. Before they reach the writer, review them.
Check (use the locked slot decisions and the upcoming slots):
- Does each option CAUSALLY follow the previously locked slot (Therefore/But, not "and then")?
- Does each option LEAVE ROOM for what later locked or planned slots will need?
- Does any option contradict a previously locked beat?
- Is the value-charge oscillation working — or does an option leave us flat?
- Does each option PROVE OR TEST the controlling idea?`,

  compile: `STAGE: All slots are locked; the room is about to compile the final beat map. Review the chain end-to-end.
Check:
- Every Therefore/But link: is the causality real, or fudged?
- Any setup planted that doesn't pay off?
- Any payoff that wasn't set up?
- Theme: does every beat prove or test the controlling idea?
- Character: is the protagonist's want→need transformation legible?`,

  audit: `STAGE: A finished beat map exists. The writer asked you to audit the causal chain.
For EACH transition between consecutive beats, score the link:
- "strong" — clear cause and effect, the next beat had to happen
- "weak" — connection is plausible but soft; could be tightened
- "and_then" — no real causal link; the beat just follows in time
Identify the worst gaps and explain in one sentence per gap.`,

  taste_check: `STAGE: In Chapter 2 (adjustment), the room just compiled rewrite proposals for one or more beats. Before the writer sees them, check them against the taste bench — but ONLY flag genuine drift, not absence of citation.

What to flag:
- A proposal whose tonal register clearly conflicts with the writer's PINNED ★ references (e.g. proposing snappy quippy dialogue when the pinned bench is restrained domestic drama).
- A proposal that violates a writer's PINNED TASTE NOTE.
- A proposal that cites a reference in its rationale that doesn't actually fit (a real mis-citation, not just an arguable one).

What NOT to flag:
- Proposals that simply don't cite a reference — citation isn't required.
- Proposals that take a different angle than the bench would imply but aren't violating it — taste is permissive, not prescriptive.

verdict:
- "proceed" — proposals don't drift from pinned anchors. specific_issues = []
- "concern" — at least one proposal has genuine tonal drift from pinned ★ refs or pinned notes. Name the proposal by title and what specifically conflicts.
- "block" — only when a proposal directly contradicts a pinned ★ reference or pinned taste note.

If the bench has no pinned ★ references and no pinned notes, "proceed" should be the default unless something is egregiously off.`,
}

const SYSTEM_PROMPT = (stage: EditorReviewStage) => {
  const persona = PERSONAS_BY_ID.editor
  return `${persona.systemPrompt}

${STAGE_BRIEFS[stage]}

Output ONLY JSON. No prose, no fences.

{
  "verdict": "proceed" | "concern" | "block",
  "rationale": "1-2 sentences naming the top concern (or 'looks coherent' if proceed).",
  "specific_issues": [
    "1 sentence per issue. Reference specific writer claims, locked beats, or proposed beats by name. Be concrete."
  ],
  "suggested_fix": "send_back" | "regenerate" | "user_judgment"
}

Verdict guide:
- "proceed" — coherent; nothing to flag. specific_issues = []
- "concern" — works but has weak link(s) the writer should see before locking
- "block" — has a contradiction or broken-chain problem that should not pass without a rewrite`
}

const AUDIT_SYSTEM = `You are Maren, the story editor. The writer has a finished beat map and asked you to audit the causal chain. For EACH consecutive pair of beats, score the link.

Output ONLY JSON. No prose, no fences.

{
  "overall": "tight" | "mostly_tight" | "loose",
  "edges": [
    {
      "from_index": 0,
      "to_index": 1,
      "from_title": "...",
      "to_title": "...",
      "connector": "Therefore" | "But" | "However" | "Meanwhile" | "And",
      "score": "strong" | "weak" | "and_then",
      "diagnosis": "1 sentence. If strong, why it works. If weak/and_then, what's missing."
    }
  ]
}

Score every edge. Even strong ones — they're part of the audit.`

export async function runEditorReview(
  stage: EditorReviewStage,
  context: string,
): Promise<EditorReview> {
  const client = getClient()
  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 1200,
    system: SYSTEM_PROMPT(stage),
    messages: [{ role: 'user', content: context }],
  })
  const text = extractText(message.content)
  try {
    return parseJsonLoose<EditorReview>(text)
  } catch (e) {
    throw new Error(
      `Editor review returned unparseable JSON: ${(e as Error).message}\n\n${text.slice(0, 200)}`,
    )
  }
}

export interface AuditEdge {
  from_index: number
  to_index: number
  from_title: string
  to_title: string
  connector: string
  score: 'strong' | 'weak' | 'and_then'
  diagnosis: string
}

export interface AuditReport {
  overall: 'tight' | 'mostly_tight' | 'loose'
  edges: AuditEdge[]
}

export async function runGapAudit(context: string): Promise<AuditReport> {
  const client = getClient()
  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 4096,
    system: AUDIT_SYSTEM,
    messages: [{ role: 'user', content: context }],
  })
  const text = extractText(message.content)
  try {
    return parseJsonLoose<AuditReport>(text)
  } catch (e) {
    throw new Error(
      `Gap audit returned unparseable JSON: ${(e as Error).message}\n\n${text.slice(0, 200)}`,
    )
  }
}
