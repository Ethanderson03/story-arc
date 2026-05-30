import { useState } from 'react'
import type { AuditReport } from '../api/editorReview'
import { runGapAudit } from '../api/editorReview'
import type { Movie } from '../types'
import { PERSONAS_BY_ID } from '../personas'

interface Props {
  movie: Movie
}

export function GapAuditButton({ movie }: Props) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [report, setReport] = useState<AuditReport | null>(null)
  const [error, setError] = useState<string | null>(null)

  const runAudit = async () => {
    setLoading(true)
    setError(null)
    setOpen(true)
    try {
      const sorted = [...movie.beats].sort((a, b) => a.order - b.order)
      const edgeByFrom = new Map(movie.edges.map((e) => [e.fromId, e]))
      const chain = sorted
        .map((b, i) => {
          const edge = edgeByFrom.get(b.id)
          const connector = edge?.connector ?? '(end)'
          const next = sorted[i + 1]
          return `${i}. "${b.title}" (charge ${b.valueCharge ?? 0})\n   ${b.summary}\n   subtext: ${b.subtext ?? ''}\n   ↓ ${connector}${next ? '' : ''}`
        })
        .join('\n\n')
      const context = `MOVIE: ${movie.title}\nTHEME: ${movie.theme ?? ''}\nPROTAGONIST: ${movie.protagonistName ?? ''} — wants: ${movie.protagonistWant ?? ''} · needs: ${movie.protagonistNeed ?? ''}\n\nBEAT CHAIN:\n\n${chain}\n\nScore every edge.`
      const r = await runGapAudit(context)
      setReport(r)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <button
        onClick={runAudit}
        disabled={loading}
        className="text-[11px] text-amber-700 hover:text-amber-900 border border-amber-300 rounded px-2 py-1 hover:bg-amber-50 flex-shrink-0 disabled:opacity-50"
        title="Maren audits each beat-to-beat transition for causal strength"
      >
        {loading ? 'Auditing…' : '⚠ Gap audit'}
      </button>
      {open && (
        <AuditPanel
          report={report}
          loading={loading}
          error={error}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}

function AuditPanel({
  report,
  loading,
  error,
  onClose,
}: {
  report: AuditReport | null
  loading: boolean
  error: string | null
  onClose: () => void
}) {
  const maren = PERSONAS_BY_ID.editor
  return (
    <div
      className="fixed inset-0 bg-black/40 flex items-center justify-center z-50"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-lg shadow-xl w-[600px] max-h-[80vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3 border-b border-gray-200 flex items-center gap-2">
          <div
            className="w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-semibold flex-shrink-0"
            style={{ backgroundColor: maren.bg, color: maren.color }}
          >
            {maren.initials}
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold">{maren.name}'s gap audit</div>
            <div className="text-[11px] text-gray-500">
              Every Therefore/But/etc. transition, scored
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-700 text-lg leading-none"
          >
            ×
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          {loading && (
            <div className="text-sm text-gray-500 italic flex items-center gap-2">
              <span className="inline-block w-3 h-3 border-2 border-gray-300 border-t-gray-600 rounded-full animate-spin" />
              {maren.name} is walking the chain…
            </div>
          )}
          {error && (
            <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded p-3">
              {error}
            </div>
          )}
          {report && (
            <>
              <div className="mb-4 flex items-center gap-2">
                <span className="text-xs uppercase tracking-wide text-gray-500 font-semibold">
                  Overall:
                </span>
                <span
                  className={`text-xs font-semibold uppercase tracking-wide px-2 py-0.5 rounded ${overallColor(report.overall)}`}
                >
                  {report.overall.replace('_', ' ')}
                </span>
              </div>
              <div className="space-y-3">
                {report.edges.map((edge, i) => (
                  <EdgeCard key={i} edge={edge} />
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function EdgeCard({
  edge,
}: {
  edge: AuditReport['edges'][number]
}) {
  const color = scoreColor(edge.score)
  return (
    <div className="border border-gray-200 rounded-lg p-3 bg-white">
      <div className="flex items-start justify-between gap-2 mb-1.5">
        <div className="text-sm text-gray-800 leading-snug min-w-0">
          <span className="font-semibold">{edge.from_index + 1}.</span> {edge.from_title}{' '}
          <span className="text-gray-400 mx-1">→</span>{' '}
          <span className="font-semibold">{edge.to_index + 1}.</span> {edge.to_title}
        </div>
        <span
          className={`text-[10px] uppercase tracking-wide font-semibold px-1.5 py-0.5 rounded flex-shrink-0 ${color}`}
        >
          {edge.score.replace('_', ' ')}
        </span>
      </div>
      <div className="text-[11px] text-gray-500 mb-1">
        connector: <span className="font-medium text-gray-700">{edge.connector}</span>
      </div>
      <div className="text-xs text-gray-700 italic leading-snug border-l-2 border-gray-200 pl-2">
        {edge.diagnosis}
      </div>
    </div>
  )
}

function scoreColor(score: string): string {
  if (score === 'strong') return 'bg-green-100 text-green-800'
  if (score === 'weak') return 'bg-amber-100 text-amber-800'
  return 'bg-red-100 text-red-800'
}

function overallColor(overall: string): string {
  if (overall === 'tight') return 'bg-green-100 text-green-800'
  if (overall === 'mostly_tight') return 'bg-amber-100 text-amber-800'
  return 'bg-red-100 text-red-800'
}
