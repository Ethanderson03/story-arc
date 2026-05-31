import { useState } from 'react'
import type { RoomMessage } from '../types'
import { PERSONAS_BY_ID, type PersonaId } from '../personas'

interface PressureTestIssue {
  severity: 'blocking' | 'should_fix' | 'nice_to_have'
  beats_affected: number[]
  issue: string
  fix: string
}

interface OverhaulNotesInput {
  general?: string
  perIssue?: Record<number, string>
}

interface Props {
  message: RoomMessage
  onRunOverhaul?: (
    issues: PressureTestIssue[],
    notes?: OverhaulNotesInput,
  ) => void
  overhaulRunning?: boolean
  /** For overhaul_summary: pass to enable the Approve-all button. */
  onApproveAllOverhaul?: () => void
  /** How many proposals are still unapplied (for the Approve-all label). */
  unappliedCount?: number
  /** For overhaul_summary: total proposals aggregated for this session (so the bubble can show "All N applied" without needing message.proposals). */
  totalProposalCount?: number
}

export function RoomMessageBubble({
  message,
  onRunOverhaul,
  overhaulRunning,
  onApproveAllOverhaul,
  unappliedCount,
  totalProposalCount,
}: Props) {
  // ────── User turn ──────
  if (message.role === 'user') {
    return (
      <div
        className="flex justify-end mb-3"
        id={message.slotId ? `slot-${message.slotId}-msg-${message.id}` : undefined}
      >
        <div className="max-w-[80%] bg-gray-900 text-white text-sm rounded-lg px-3 py-2 whitespace-pre-wrap">
          {message.text}
        </div>
      </div>
    )
  }

  // ────── Overhaul divider ──────
  if (message.kind === 'overhaul_divider') {
    return (
      <div className="my-4 flex items-center gap-3">
        <div className="flex-1 border-t border-rose-400" />
        <div className="text-[11px] uppercase tracking-widest font-bold text-rose-700 whitespace-nowrap px-2 flex items-center gap-1.5">
          <span>🛠</span>
          {message.text}
        </div>
        <div className="flex-1 border-t border-rose-400" />
      </div>
    )
  }

  // ────── Overhaul summary — cached proposals ready for review ──────
  if (message.kind === 'overhaul_summary') {
    let parsed: {
      title?: string
      summary?: string
      proposals_count?: number
      issues_total?: number
      skipped?: number
    } = {}
    try {
      parsed = JSON.parse(message.text)
    } catch {
      parsed = { summary: message.text }
    }
    // Use parent-passed counts (aggregated from per-issue cache messages),
    // falling back to legacy message.proposals for back-compat.
    const totalProposals =
      totalProposalCount ??
      message.proposals?.length ??
      parsed.proposals_count ??
      0
    const remaining = unappliedCount ?? totalProposals
    const allApplied = totalProposals > 0 && remaining === 0
    return (
      <div className="my-4 rounded-lg border-l-4 border-rose-500 bg-rose-50 p-4">
        <div className="text-[10px] uppercase tracking-wide font-semibold text-rose-700 mb-1">
          Overhaul cache
        </div>
        <div className="text-sm font-medium text-gray-900 mb-1">
          {parsed.title}
        </div>
        {parsed.summary && (
          <div className="text-xs text-gray-700 leading-snug mb-2">
            {parsed.summary}
          </div>
        )}
        {totalProposals > 0 && (
          <div className="mt-3 pt-3 border-t border-rose-200 flex items-center justify-between gap-2">
            <div className="text-[11px] text-gray-600 leading-snug flex-1">
              {allApplied
                ? `All ${totalProposals} rewrites applied. Run pressure-test again to verify.`
                : `${remaining} of ${totalProposals} rewrite${totalProposals === 1 ? '' : 's'} still pending. Review each card below — apply individually, or batch-approve.`}
            </div>
            {!allApplied && onApproveAllOverhaul && (
              <button
                onClick={onApproveAllOverhaul}
                className="text-xs bg-rose-600 text-white rounded px-3 py-1.5 hover:bg-rose-700 flex-shrink-0"
                title="Apply every unapplied rewrite in the overhaul cache, in order"
              >
                ✓ Approve all {remaining}
              </button>
            )}
          </div>
        )}
      </div>
    )
  }

  // ────── Pressure-test divider ──────
  if (message.kind === 'pressure_test_divider') {
    return (
      <div className="my-5 flex items-center gap-3">
        <div className="flex-1 border-t border-amber-400" />
        <div className="text-[11px] uppercase tracking-widest font-bold text-amber-700 whitespace-nowrap px-2 flex items-center gap-1.5">
          <span>🔍</span>
          {message.text}
        </div>
        <div className="flex-1 border-t border-amber-400" />
      </div>
    )
  }

  // ────── Pressure-test verdict (delegated for the notes/run-overhaul UI) ──
  if (message.kind === 'pressure_test_verdict') {
    return (
      <PressureTestVerdictBubble
        message={message}
        onRunOverhaul={onRunOverhaul}
        overhaulRunning={overhaulRunning}
      />
    )
  }

  // ────── Chapter divider ──────
  if (message.kind === 'chapter_divider') {
    return (
      <div className="my-6 flex items-center gap-3">
        <div className="flex-1 border-t-2 border-gray-400" />
        <div className="text-xs uppercase tracking-widest font-bold text-gray-700 whitespace-nowrap px-2">
          {message.text}
        </div>
        <div className="flex-1 border-t-2 border-gray-400" />
      </div>
    )
  }

  // ────── Handoff memo ──────
  if (message.kind === 'handoff_memo') {
    const maren = PERSONAS_BY_ID.editor
    return (
      <div className="mb-4 mt-2 rounded-lg border border-gray-300 bg-gray-50 p-4">
        <div className="flex items-center gap-2 mb-2">
          <div
            className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-semibold"
            style={{ backgroundColor: maren.bg, color: maren.color }}
          >
            {maren.initials}
          </div>
          <span className="text-xs font-semibold" style={{ color: maren.color }}>
            {maren.name} — Handoff memo (Chapter 1 → 2)
          </span>
        </div>
        <div className="text-sm text-gray-800 leading-relaxed whitespace-pre-wrap font-serif">
          {message.text}
        </div>
      </div>
    )
  }

  // ────── Beat rewrite commit ──────
  if (message.kind === 'beat_rewrite_commit') {
    return (
      <div className="mb-4 rounded-lg p-3 border-l-4 bg-emerald-50 border-emerald-500">
        <div className="text-[10px] uppercase tracking-wide font-semibold mb-1 text-emerald-700">
          Beat updated ✓
        </div>
        <div className="text-sm text-gray-800 leading-relaxed whitespace-pre-wrap">
          {message.text}
        </div>
      </div>
    )
  }

  // ────── Slot divider ──────
  if (message.kind === 'slot_divider') {
    return (
      <div
        id={message.slotId ? `slot-${message.slotId}` : undefined}
        className="mt-6 mb-4 flex items-center gap-3"
      >
        <div className="flex-1 border-t border-gray-300" />
        <div className="text-[10px] uppercase tracking-wider font-semibold text-gray-500 whitespace-nowrap">
          {message.text}
        </div>
        <div className="flex-1 border-t border-gray-300" />
      </div>
    )
  }

  // ────── Slot lock ──────
  if (message.kind === 'slot_lock') {
    return (
      <div
        id={message.slotId ? `slot-${message.slotId}-lock` : undefined}
        className="mb-4 rounded-lg p-3 border-l-4 bg-emerald-50 border-emerald-500"
      >
        <div className="text-[10px] uppercase tracking-wide font-semibold mb-1 text-emerald-700">
          Locked by writer ✓
        </div>
        <div className="text-sm text-gray-800 leading-relaxed whitespace-pre-wrap">
          {message.text}
        </div>
      </div>
    )
  }

  // ────── Editor review (Maren) ──────
  if (message.kind === 'editor_review') {
    const maren = PERSONAS_BY_ID.editor
    let parsed: {
      verdict?: 'proceed' | 'concern' | 'block'
      rationale?: string
      specific_issues?: string[]
      suggested_fix?: string
    } = {}
    try {
      parsed = JSON.parse(message.text)
    } catch {
      parsed = { rationale: message.text }
    }
    const isBlock = parsed.verdict === 'block'
    return (
      <div
        className={`mb-4 mt-2 rounded-lg p-3 border-l-4 ${isBlock ? 'bg-red-50 border-red-500' : 'bg-amber-50 border-amber-500'}`}
      >
        <div className="flex items-center gap-2 mb-1">
          <div
            className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-semibold flex-shrink-0"
            style={{ backgroundColor: maren.bg, color: maren.color }}
          >
            {maren.initials}
          </div>
          <span className="text-xs font-semibold" style={{ color: maren.color }}>
            {maren.name}
          </span>
          <span className="text-[10px] uppercase tracking-wide text-gray-400">
            {maren.tagline}
          </span>
          {parsed.verdict && (
            <span
              className={`ml-auto text-[10px] uppercase tracking-wide font-semibold px-1.5 py-0.5 rounded ${
                isBlock
                  ? 'bg-red-200 text-red-800'
                  : 'bg-amber-200 text-amber-800'
              }`}
            >
              {parsed.verdict}
            </span>
          )}
        </div>
        {parsed.rationale && (
          <div className="text-sm text-gray-800 leading-relaxed mb-1.5">
            {parsed.rationale}
          </div>
        )}
        {parsed.specific_issues && parsed.specific_issues.length > 0 && (
          <ul className="text-xs text-gray-700 leading-snug list-disc pl-4 space-y-0.5">
            {parsed.specific_issues.map((issue, i) => (
              <li key={i}>{issue}</li>
            ))}
          </ul>
        )}
        {parsed.suggested_fix && (
          <div className="text-[11px] text-gray-500 italic mt-1.5">
            Suggested fix: {parsed.suggested_fix.replace(/_/g, ' ')}
          </div>
        )}
      </div>
    )
  }

  // ────── System message (errors, generic) ──────
  if (message.role === 'system') {
    return (
      <div className="text-center text-xs text-red-600 italic mb-3">
        {message.text}
      </div>
    )
  }

  // ────── Showrunner directive — stage direction style ──────
  if (message.kind === 'directive' && message.role === 'showrunner') {
    const target = message.targetRole
      ? PERSONAS_BY_ID[message.targetRole as PersonaId]
      : null
    const showrunner = PERSONAS_BY_ID.showrunner
    return (
      <div className="flex items-start gap-2 mb-3 mt-1 ml-10">
        <div
          className="text-[10px] uppercase tracking-wide font-semibold flex-shrink-0 mt-0.5"
          style={{ color: showrunner.color }}
        >
          →
        </div>
        <div className="text-xs text-gray-500 italic leading-relaxed">
          <span className="font-medium" style={{ color: showrunner.color }}>
            {showrunner.name}
          </span>
          {target && (
            <>
              {' to '}
              <span className="font-medium" style={{ color: target.color }}>
                {target.name}
              </span>
            </>
          )}
          {': '}
          {message.text}
        </div>
      </div>
    )
  }

  // ────── Showrunner codify — "the moment" ──────
  if (message.kind === 'codify' && message.role === 'showrunner') {
    const showrunner = PERSONAS_BY_ID.showrunner
    return (
      <div
        className="mb-4 mt-4 rounded-lg p-3 border-l-4"
        style={{
          backgroundColor: showrunner.bg,
          borderColor: showrunner.color,
        }}
      >
        <div
          className="text-[10px] uppercase tracking-wide font-semibold mb-1"
          style={{ color: showrunner.color }}
        >
          {showrunner.name} — the moment
        </div>
        <div className="text-sm text-gray-800 leading-relaxed whitespace-pre-wrap">
          {message.text}
        </div>
      </div>
    )
  }

  // ────── Normal persona turn ──────
  const persona = PERSONAS_BY_ID[message.role as PersonaId]
  if (!persona) return null

  return (
    <div className="flex gap-2.5 mb-4">
      <div
        className="flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-semibold"
        style={{ backgroundColor: persona.bg, color: persona.color }}
      >
        {persona.initials}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-baseline gap-2">
          <span
            className="text-xs font-semibold"
            style={{ color: persona.color }}
          >
            {persona.name}
          </span>
          <span className="text-[10px] uppercase tracking-wide text-gray-400">
            {persona.tagline}
          </span>
        </div>
        <div className="mt-0.5 text-sm text-gray-800 leading-relaxed whitespace-pre-wrap">
          {message.text}
        </div>
      </div>
    </div>
  )
}

/* ──────────────────────────────────────────────────────────────────────
   Pressure-test verdict card with writer's-notes UI before overhaul.
   ────────────────────────────────────────────────────────────────────── */

function PressureTestVerdictBubble({
  message,
  onRunOverhaul,
  overhaulRunning,
}: {
  message: RoomMessage
  onRunOverhaul?: (issues: PressureTestIssue[], notes?: OverhaulNotesInput) => void
  overhaulRunning?: boolean
}) {
  let parsed: {
    verdict?: string
    headline?: string
    top_issues?: PressureTestIssue[]
    what_is_working?: string
  } = {}
  try {
    parsed = JSON.parse(message.text)
  } catch {
    parsed = { headline: message.text }
  }
  const verdictColors: Record<string, string> = {
    ready_for_phase_3: 'bg-emerald-100 text-emerald-800 border-emerald-500',
    ready_with_caveats: 'bg-amber-100 text-amber-800 border-amber-500',
    needs_work: 'bg-orange-100 text-orange-800 border-orange-500',
    broken: 'bg-red-100 text-red-800 border-red-500',
  }
  const verdictLabels: Record<string, string> = {
    ready_for_phase_3: 'Ready for Phase 3',
    ready_with_caveats: 'Ready with caveats',
    needs_work: 'Needs work',
    broken: 'Broken',
  }
  const verdictKey = parsed.verdict ?? ''
  const verdictColor =
    verdictColors[verdictKey] ?? 'bg-gray-100 text-gray-800 border-gray-400'
  const eli = PERSONAS_BY_ID.showrunner
  const severityColors: Record<string, string> = {
    blocking: 'bg-red-100 text-red-800',
    should_fix: 'bg-amber-100 text-amber-800',
    nice_to_have: 'bg-gray-100 text-gray-700',
  }

  const topIssues = parsed.top_issues ?? []
  const hasActionable = topIssues.some(
    (i) => i.severity === 'blocking' || i.severity === 'should_fix',
  )
  const showOverhaulPanel =
    Boolean(onRunOverhaul) && hasActionable && verdictKey !== 'ready_for_phase_3'

  const [generalNote, setGeneralNote] = useState('')
  const [perIssueNotes, setPerIssueNotes] = useState<Record<number, string>>({})

  const setNoteFor = (idx: number, v: string) =>
    setPerIssueNotes((prev) => ({ ...prev, [idx]: v }))

  const startOverhaul = () => {
    if (!onRunOverhaul) return
    const cleanedPerIssue: Record<number, string> = {}
    Object.entries(perIssueNotes).forEach(([k, v]) => {
      if (v && v.trim().length > 0) cleanedPerIssue[Number(k)] = v.trim()
    })
    const notes: OverhaulNotesInput = {
      general: generalNote.trim() || undefined,
      perIssue:
        Object.keys(cleanedPerIssue).length > 0 ? cleanedPerIssue : undefined,
    }
    onRunOverhaul(topIssues, notes)
  }

  return (
    <div className="my-4 rounded-lg border-l-4 border-emerald-500 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-2 mb-2">
        <div
          className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-semibold"
          style={{ backgroundColor: eli.bg, color: eli.color }}
        >
          {eli.initials}
        </div>
        <span className="text-xs font-semibold" style={{ color: eli.color }}>
          {eli.name}'s synthesis
        </span>
        {parsed.verdict && (
          <span
            className={`ml-auto text-[10px] uppercase tracking-wide font-semibold px-2 py-0.5 rounded border ${verdictColor}`}
          >
            {verdictLabels[verdictKey] ?? parsed.verdict}
          </span>
        )}
      </div>
      {parsed.headline && (
        <div className="text-sm font-medium text-gray-900 mb-3 leading-snug">
          {parsed.headline}
        </div>
      )}
      {topIssues.length > 0 && (
        <div className="space-y-2 mb-3">
          <div className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold">
            Top issues
          </div>
          {topIssues.map((iss, i) => {
            const isActionable =
              iss.severity === 'blocking' || iss.severity === 'should_fix'
            return (
              <div
                key={i}
                className="border border-gray-200 rounded p-2 bg-gray-50"
              >
                <div className="flex items-start gap-2 mb-1">
                  <span
                    className={`text-[10px] uppercase tracking-wide font-semibold px-1.5 py-0.5 rounded ${severityColors[iss.severity] ?? 'bg-gray-100 text-gray-700'}`}
                  >
                    {iss.severity?.replace('_', ' ')}
                  </span>
                  {iss.beats_affected?.length > 0 && (
                    <span className="text-[10px] text-gray-500">
                      Beat{iss.beats_affected.length > 1 ? 's' : ''}{' '}
                      {iss.beats_affected.join(', ')}
                    </span>
                  )}
                </div>
                <div className="text-xs text-gray-800 leading-snug mb-1">
                  {iss.issue}
                </div>
                <div className="text-[11px] text-gray-600 italic mb-1">
                  Fix: {iss.fix}
                </div>
                {/* Per-issue writer note (only meaningful if overhaul is available) */}
                {showOverhaulPanel && isActionable && (
                  <input
                    type="text"
                    placeholder="Your notes for the room on this issue (optional)"
                    value={perIssueNotes[i] ?? ''}
                    onChange={(e) => setNoteFor(i, e.target.value)}
                    disabled={overhaulRunning}
                    className="mt-1 w-full text-[11px] border border-gray-200 rounded px-2 py-1 bg-white focus:outline-none focus:border-rose-400 focus:bg-white"
                  />
                )}
              </div>
            )
          })}
        </div>
      )}
      {parsed.what_is_working && parsed.what_is_working.trim() && (
        <div className="text-[11px] text-emerald-700 italic border-l-2 border-emerald-300 pl-2 leading-snug mb-3">
          What's working: {parsed.what_is_working}
        </div>
      )}
      {/* Overhaul prep panel — writer's notes + run button */}
      {showOverhaulPanel && (
        <div className="mt-3 pt-3 border-t border-gray-200 flex flex-col gap-2">
          <div className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold">
            Writer's notes before the room starts
          </div>
          <textarea
            placeholder="Optional: anything the room should pay attention to or avoid before they roll up sleeves. E.g. 'Lean harder into the wound being the father, not the divorce. Don't restructure act 1.'"
            rows={3}
            value={generalNote}
            onChange={(e) => setGeneralNote(e.target.value)}
            disabled={overhaulRunning}
            className="text-xs border border-gray-300 rounded px-2 py-1.5 resize-none bg-white focus:outline-none focus:border-rose-400"
          />
          <div className="flex items-center justify-between gap-2 mt-1">
            <div className="text-[11px] text-gray-600 leading-snug flex-1">
              The fix-it staff room: each issue gets a deep adaptive debate
              (Eli-conducted, Maren participates, draft → review → revise).
              Proposals cache for your batch approval. ~$1 in API spend; ~6-10
              min wall-clock.
            </div>
            <button
              onClick={startOverhaul}
              disabled={overhaulRunning}
              className="text-xs bg-rose-600 text-white rounded px-3 py-1.5 hover:bg-rose-700 disabled:bg-gray-300 flex-shrink-0"
              title="Start the overhaul with your notes"
            >
              {overhaulRunning ? 'Overhaul running…' : '🛠 Start overhaul'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
