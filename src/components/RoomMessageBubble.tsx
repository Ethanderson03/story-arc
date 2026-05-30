import type { RoomMessage } from '../types'
import { PERSONAS_BY_ID, type PersonaId } from '../personas'

interface Props {
  message: RoomMessage
}

export function RoomMessageBubble({ message }: Props) {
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

  // Pressure-test divider — strong visual break marking a review session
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

  // Pressure-test verdict — Eli's synthesis at the end of a review pass
  if (message.kind === 'pressure_test_verdict') {
    let parsed: {
      verdict?: string
      headline?: string
      top_issues?: Array<{
        severity: string
        beats_affected: number[]
        issue: string
        fix: string
      }>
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
        {parsed.top_issues && parsed.top_issues.length > 0 && (
          <div className="space-y-2 mb-3">
            <div className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold">
              Top issues
            </div>
            {parsed.top_issues.map((iss, i) => (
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
                <div className="text-[11px] text-gray-600 italic">
                  Fix: {iss.fix}
                </div>
              </div>
            ))}
          </div>
        )}
        {parsed.what_is_working && parsed.what_is_working.trim() && (
          <div className="text-[11px] text-emerald-700 italic border-l-2 border-emerald-300 pl-2 leading-snug">
            What's working: {parsed.what_is_working}
          </div>
        )}
      </div>
    )
  }

  // Chapter divider — strong visual break between Ch 1 / Ch 2 / Ch 3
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

  // Handoff memo — a structured summary from Maren bridging Ch 1 → Ch 2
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

  // Beat rewrite commit — green callout showing what changed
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

  // Slot divider — anchor for navigation, plus a clear visual break in the chat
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

  // Maren's editor review — amber callout with verdict, rationale, issues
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

  // Slot lock — green callout showing what the writer picked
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

  if (message.role === 'system') {
    return (
      <div className="text-center text-xs text-red-600 italic mb-3">
        {message.text}
      </div>
    )
  }

  // Showrunner directive — render as stage direction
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

  // Showrunner codify — the moment that landed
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

  // Normal persona turn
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
