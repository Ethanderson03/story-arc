import { useMemo, useState } from 'react'
import { nanoid } from 'nanoid'
import {
  useMoviesStore,
  selectCurrentRoom,
} from '../store/moviesStore'
import { runChapter2Turn } from '../api/chapter2'
import { askEliDirectly, runPressureTest } from '../api/showrunnerChat'
import {
  runOverhaul,
  type OverhaulIssue,
  type OverhaulNotes,
} from '../api/overhaul'
import { PERSONAS_BY_ID, type PersonaId } from '../personas'
import type {
  Beat,
  BeatPatch,
  BeatRewriteProposal,
  Movie,
  RewriteFeedback as RewriteFeedbackType,
  RoomMessage,
} from '../types'
import { VALUE_CHARGE_COLORS } from '../types'

/**
 * Migrate a (possibly legacy) BeatRewriteProposal so consumers can always
 * read .patches[]. Old stored proposals used .beatId + .patch.
 */
function ensurePatches(p: BeatRewriteProposal): BeatPatch[] {
  if (p.patches && p.patches.length > 0) return p.patches
  if (p.beatId && p.patch) {
    return [{ ...p.patch, beatId: p.beatId }]
  }
  return []
}

/**
 * Right-rail beat list for Chapter 2. Click a beat to attach it to the scope chip.
 */
export function ChapterBeatList({
  movie,
  scopeIds,
  onToggleScope,
}: {
  movie: Movie
  scopeIds: string[]
  onToggleScope: (id: string) => void
}) {
  const sorted = useMemo(
    () => [...movie.beats].sort((a, b) => a.order - b.order),
    [movie.beats],
  )
  return (
    <div className="p-3 flex flex-col h-full overflow-hidden">
      <div className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold mb-2 flex items-center justify-between">
        <span>Beats</span>
        <span className="text-gray-400 normal-case font-normal">
          {sorted.length}
        </span>
      </div>
      <div className="flex-1 overflow-y-auto space-y-1">
        {sorted.map((b, i) => {
          const charge = b.valueCharge ?? 0
          const chargeColor = VALUE_CHARGE_COLORS[charge as -2 | -1 | 0 | 1 | 2]
          const inScope = scopeIds.includes(b.id)
          return (
            <button
              key={b.id}
              onClick={() => onToggleScope(b.id)}
              className={`w-full text-left text-xs rounded px-2 py-1.5 leading-snug border transition-colors flex gap-2 ${
                inScope
                  ? 'border-gray-900 bg-white shadow-sm'
                  : 'border-gray-200 bg-white hover:bg-gray-100'
              }`}
            >
              <div
                className="w-1 rounded flex-shrink-0"
                style={{ backgroundColor: chargeColor }}
              />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] text-gray-400 font-medium">
                    {i + 1}.
                  </span>
                  <span className="font-medium text-gray-900 truncate">
                    {b.title}
                  </span>
                </div>
                {b.slotName && (
                  <div className="text-[10px] text-gray-500 truncate mt-0.5">
                    {b.slotName}
                  </div>
                )}
              </div>
              {inScope && (
                <span className="text-[10px] text-gray-900 font-semibold flex-shrink-0">
                  in scope
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/**
 * The bottom-of-chat input for Chapter 2 turns. Scope chips show pinned beats.
 */
export type Ch2InputMode = 'room' | 'eli'

export function Chapter2Input({
  movie,
  scopeIds,
  onClearScope,
  onSend,
  onAskEli,
  onPressureTest,
  running,
}: {
  movie: Movie
  scopeIds: string[]
  onClearScope: (id: string) => void
  onSend: (text: string, scopeIds: string[]) => void
  onAskEli: (text: string) => void
  onPressureTest: () => void
  running: boolean
}) {
  const [text, setText] = useState('')
  const [mode, setMode] = useState<Ch2InputMode>('room')
  const scopedBeats = scopeIds
    .map((id) => movie.beats.find((b) => b.id === id))
    .filter((b): b is Beat => Boolean(b))

  const handleSend = () => {
    if (!text.trim() || running) return
    if (mode === 'eli') {
      onAskEli(text.trim())
    } else {
      onSend(text.trim(), scopeIds)
    }
    setText('')
  }

  const isEli = mode === 'eli'

  return (
    <div className="border-t border-gray-200 bg-white px-4 py-3">
      {/* Mode toggle + pressure-test action */}
      <div className="flex items-center justify-between mb-2 gap-2">
        <div className="inline-flex rounded border border-gray-200 overflow-hidden text-[11px]">
          <button
            onClick={() => setMode('room')}
            className={`px-2.5 py-1 ${
              mode === 'room'
                ? 'bg-gray-900 text-white'
                : 'bg-white text-gray-600 hover:bg-gray-50'
            }`}
            disabled={running}
            title="Send to the writers room (debate + rewrite proposals)"
          >
            👥 Ask the room
          </button>
          <button
            onClick={() => setMode('eli')}
            className={`px-2.5 py-1 ${
              mode === 'eli'
                ? 'bg-gray-900 text-white'
                : 'bg-white text-gray-600 hover:bg-gray-50'
            }`}
            disabled={running}
            title="Ask Eli (showrunner) directly — no debate, just a meta answer"
          >
            💬 Ask Eli
          </button>
        </div>
        <button
          onClick={onPressureTest}
          disabled={running}
          className="text-[11px] text-amber-700 hover:text-amber-900 border border-amber-300 rounded px-2.5 py-1 hover:bg-amber-50 disabled:opacity-50"
          title="Run a full panel review of the beat map — every persona weighs in, Eli gives a verdict"
        >
          🔍 Pressure-test review
        </button>
      </div>

      {scopedBeats.length > 0 && !isEli && (
        <div className="mb-2 flex flex-wrap gap-1">
          {scopedBeats.map((b) => (
            <button
              key={b.id}
              onClick={() => onClearScope(b.id)}
              className="text-[11px] bg-gray-900 text-white rounded-full px-2 py-0.5 hover:bg-gray-700 flex items-center gap-1"
              title="Click to remove from scope"
            >
              <span>
                Beat {(b.order + 1)}: {truncate(b.title, 30)}
              </span>
              <span className="text-gray-400">×</span>
            </button>
          ))}
        </div>
      )}
      <div className="flex gap-2 items-end">
        <textarea
          className="flex-1 border border-gray-300 rounded px-3 py-2 text-sm resize-none focus:outline-none focus:border-gray-500"
          rows={2}
          placeholder={
            isEli
              ? 'Ask Eli directly. e.g. "Is this ready for Phase 3?" or "What is the weakest beat in act 2?"'
              : scopedBeats.length > 0
                ? 'Tell the room what to do with the scoped beat(s)…'
                : 'Pin a beat (right rail) or ask about the whole map. e.g. "tighten beat 7".'
          }
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              handleSend()
            }
          }}
          disabled={running}
        />
        <button
          onClick={handleSend}
          disabled={!text.trim() || running}
          className="text-sm bg-gray-900 text-white rounded px-4 py-2 hover:bg-gray-700 disabled:bg-gray-300 flex-shrink-0"
        >
          {running ? 'Running…' : isEli ? 'Ask Eli' : 'Send to room'}
        </button>
      </div>
      <div className="text-[10px] text-gray-400 mt-1">⌘+Enter to send</div>
    </div>
  )
}

/** Re-exported here so existing imports keep working. */
export type RewriteFeedback = RewriteFeedbackType

export function RewriteCard({
  proposal,
  movie,
  onApply,
  applied,
  feedback,
  onFeedbackChange,
}: {
  proposal: BeatRewriteProposal
  movie: Movie
  onApply: () => void
  applied: boolean
  feedback: RewriteFeedback
  onFeedbackChange: (f: RewriteFeedback) => void
}) {
  const patches = ensurePatches(proposal)
  const targetBeats = patches
    .map((pp) => movie.beats.find((b) => b.id === pp.beatId))
    .filter((b): b is Beat => Boolean(b))
  const edgeByFrom = new Map(movie.edges.map((e) => [e.fromId, e]))

  const champion =
    PERSONAS_BY_ID[proposal.championedBy as PersonaId] ??
    PERSONAS_BY_ID.showrunner

  const setReaction = (r: 'keep' | 'discard' | undefined) =>
    onFeedbackChange({
      ...feedback,
      reaction: feedback.reaction === r ? undefined : r,
    })

  const setNote = (note: string) => onFeedbackChange({ ...feedback, note })

  const renderField = (
    label: string,
    next?: string | number,
    current?: string | number,
  ) => {
    if (next === undefined) return null
    return (
      <div className="text-xs">
        <div className="text-gray-500 uppercase tracking-wide text-[10px] font-semibold mb-0.5">
          {label}
        </div>
        {current !== undefined && current !== next && (
          <div className="text-gray-400 line-through text-[11px] leading-snug">
            {String(current)}
          </div>
        )}
        <div className="text-gray-800 leading-snug">{String(next)}</div>
      </div>
    )
  }

  const insertCount = proposal.inserts?.length ?? 0
  const deleteCount = proposal.deletes?.length ?? 0
  const hasReorder = Boolean(proposal.newOrder && proposal.newOrder.length > 0)
  const newCharCount = proposal.newCharacters?.length ?? 0

  const targetLabelParts: string[] = []
  if (patches.length === 1 && targetBeats[0]) {
    targetLabelParts.push(
      `Beat ${targetBeats[0].order + 1} "${targetBeats[0].title}"`,
    )
  } else if (patches.length > 1) {
    targetLabelParts.push(
      `${patches.length} beats: ${targetBeats.map((b) => `${b.order + 1}`).join(', ')}`,
    )
  }
  if (insertCount > 0)
    targetLabelParts.push(
      `+ ${insertCount} new beat${insertCount === 1 ? '' : 's'}`,
    )
  if (deleteCount > 0)
    targetLabelParts.push(
      `✖ ${deleteCount} delet${deleteCount === 1 ? 'ion' : 'ions'}`,
    )
  if (hasReorder) targetLabelParts.push('↕ reorder')
  if (newCharCount > 0)
    targetLabelParts.push(
      `+ ${newCharCount} new character${newCharCount === 1 ? '' : 's'}`,
    )
  const targetsLabel = targetLabelParts.join(' · ') || 'no changes'

  // Helper to render a list of character names by id (for diff display)
  const renderCharacters = (
    label: string,
    nextNames?: string[],
    currentIds?: string[],
  ) => {
    if (nextNames === undefined) return null
    const currentNames = (currentIds ?? [])
      .map((id) => movie.characters.find((c) => c.id === id)?.name)
      .filter(Boolean) as string[]
    const sameSet =
      currentNames.length === nextNames.length &&
      currentNames.every((n) => nextNames.includes(n))
    if (sameSet) return null
    return (
      <div className="text-xs">
        <div className="text-gray-500 uppercase tracking-wide text-[10px] font-semibold mb-0.5">
          {label}
        </div>
        {currentNames.length > 0 && (
          <div className="text-gray-400 line-through text-[11px] leading-snug">
            {currentNames.join(', ')}
          </div>
        )}
        <div className="text-gray-800 leading-snug">{nextNames.join(', ')}</div>
      </div>
    )
  }

  return (
    <div className="border border-gray-200 rounded-lg bg-white p-3 flex flex-col gap-2">
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold leading-snug">
            {proposal.title}
          </div>
          <div className="text-[11px] text-gray-500 mt-0.5">
            Targets: <span className="font-medium">{targetsLabel}</span>
          </div>
        </div>
        <div
          className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded flex-shrink-0"
          style={{ backgroundColor: champion.bg, color: champion.color }}
          title={`Championed by ${champion.name}`}
        >
          {champion.initials}
        </div>
      </div>

      {proposal.rationale && (
        <div className="text-xs italic text-gray-600 leading-snug border-l-2 border-gray-200 pl-2">
          {proposal.rationale}
        </div>
      )}

      {/* New characters introduced (if any) */}
      {newCharCount > 0 && (
        <div className="text-xs border-l-2 border-emerald-400 pl-2 bg-emerald-50 py-1 rounded-sm">
          <div className="text-[10px] uppercase tracking-wide text-emerald-700 font-semibold mb-0.5">
            + New characters
          </div>
          <div className="text-gray-800">
            {proposal.newCharacters!.map((c) => c.name).join(', ')}
          </div>
        </div>
      )}

      {/* Patches — modify existing beats */}
      {patches.length > 0 && (
        <div className="space-y-3 mt-1">
          {patches.map((patch) => {
            const beat = movie.beats.find((b) => b.id === patch.beatId)
            const edge = edgeByFrom.get(patch.beatId)
            return (
              <div
                key={patch.beatId}
                className={
                  patches.length > 1 || insertCount + deleteCount > 0
                    ? 'border border-gray-100 rounded p-2 bg-gray-50'
                    : ''
                }
              >
                {(patches.length > 1 || insertCount + deleteCount > 0) &&
                  beat && (
                    <div className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold mb-1">
                      Beat {beat.order + 1} — {beat.title}
                    </div>
                  )}
                <div className="space-y-1.5">
                  {renderField('Title', patch.title, beat?.title)}
                  {renderField('Summary', patch.summary, beat?.summary)}
                  {renderField('Subtext', patch.subtext, beat?.subtext)}
                  {renderField('Wants', patch.want, beat?.want)}
                  {renderField('Obstacle', patch.obstacle, beat?.obstacle)}
                  {renderField('Value', patch.valueCharge, beat?.valueCharge)}
                  {renderField(
                    'Connector → next',
                    patch.connectorToNext,
                    edge?.connector,
                  )}
                  {renderCharacters(
                    'Characters',
                    patch.characters,
                    beat?.characterIds,
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Inserts — new beats to add */}
      {insertCount > 0 && (
        <div className="space-y-2 mt-1">
          {proposal.inserts!.map((ins) => {
            const afterBeat = ins.afterBeatId
              ? movie.beats.find((b) => b.id === ins.afterBeatId)
              : null
            const positionLabel = afterBeat
              ? `Insert AFTER Beat ${afterBeat.order + 1}`
              : 'Insert at start'
            return (
              <div
                key={ins.localId}
                className="border border-emerald-200 rounded p-2 bg-emerald-50"
              >
                <div className="text-[10px] uppercase tracking-wide text-emerald-700 font-semibold mb-1">
                  + {positionLabel}
                </div>
                <div className="text-sm font-medium text-gray-900 leading-snug">
                  {ins.title}
                </div>
                {ins.summary && (
                  <div className="text-xs text-gray-700 leading-snug mt-1">
                    {ins.summary}
                  </div>
                )}
                {ins.subtext && (
                  <div className="text-[11px] italic text-gray-500 leading-snug mt-1 border-l-2 border-gray-300 pl-1.5">
                    {ins.subtext}
                  </div>
                )}
                <div className="text-[11px] text-gray-600 mt-1">
                  {ins.want && (
                    <>
                      <span className="text-gray-400">wants:</span> {ins.want}{' '}
                    </>
                  )}
                  {ins.obstacle && (
                    <>
                      · <span className="text-gray-400">obstacle:</span>{' '}
                      {ins.obstacle}
                    </>
                  )}
                  {typeof ins.valueCharge === 'number' && (
                    <>
                      {' '}· <span className="text-gray-400">value:</span>{' '}
                      {ins.valueCharge > 0
                        ? `+${ins.valueCharge}`
                        : `${ins.valueCharge}`}
                    </>
                  )}
                </div>
                {ins.characters && ins.characters.length > 0 && (
                  <div className="text-[11px] text-gray-500 mt-1">
                    in scene: {ins.characters.join(', ')}
                  </div>
                )}
                {(ins.connectorFromPrevious || ins.connectorToNext) && (
                  <div className="text-[10px] text-gray-500 mt-1 italic">
                    {ins.connectorFromPrevious && (
                      <>
                        prev →{' '}
                        <span className="font-medium">
                          {ins.connectorFromPrevious}
                        </span>{' '}
                        → here
                      </>
                    )}
                    {ins.connectorFromPrevious && ins.connectorToNext && (
                      <>{' · '}</>
                    )}
                    {ins.connectorToNext && (
                      <>
                        here →{' '}
                        <span className="font-medium">
                          {ins.connectorToNext}
                        </span>{' '}
                        → next
                      </>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Deletes — beats to cut */}
      {deleteCount > 0 && (
        <div className="space-y-1.5 mt-1">
          {proposal.deletes!.map((beatId) => {
            const beat = movie.beats.find((b) => b.id === beatId)
            if (!beat) return null
            return (
              <div
                key={beatId}
                className="border border-red-200 rounded p-2 bg-red-50 flex items-start gap-2"
              >
                <div className="text-red-700 text-xs font-semibold flex-shrink-0">
                  ✖ CUT
                </div>
                <div className="text-xs text-gray-800 line-through leading-snug">
                  <span className="font-medium">Beat {beat.order + 1}:</span>{' '}
                  {beat.title}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Reorder */}
      {hasReorder && (
        <div className="border border-amber-200 rounded p-2 bg-amber-50 text-xs">
          <div className="text-[10px] uppercase tracking-wide text-amber-700 font-semibold mb-1">
            ↕ Reorder
          </div>
          <div className="text-gray-700 leading-snug">
            {proposal.newOrder!.map((bid, i) => {
              const b = movie.beats.find((bb) => bb.id === bid)
              if (!b) return null
              const oldPos = b.order + 1
              const newPos = i + 1
              const moved = oldPos !== newPos
              return (
                <span key={bid}>
                  {i > 0 && ' → '}
                  <span
                    className={moved ? 'font-semibold text-amber-800' : ''}
                  >
                    {newPos}.{' '}
                    {b.title}
                    {moved && (
                      <span className="text-gray-500 text-[10px]">
                        {' '}
                        (was {oldPos})
                      </span>
                    )}
                  </span>
                </span>
              )
            })}
          </div>
        </div>
      )}

      {/* Per-rewrite feedback */}
      {!applied && (
        <div className="flex flex-col gap-1.5 pt-1 border-t border-gray-100">
          <div className="flex items-center justify-between">
            <span className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold">
              Notes for the room
            </span>
            <div className="flex gap-1">
              <button
                onClick={() => setReaction('keep')}
                className={`text-[11px] px-1.5 py-0.5 rounded border transition-colors ${
                  feedback.reaction === 'keep'
                    ? 'bg-emerald-100 border-emerald-400 text-emerald-800'
                    : 'border-gray-300 text-gray-500 hover:bg-gray-100'
                }`}
                title="Keep / sharpen this direction next round"
              >
                👍 Keep
              </button>
              <button
                onClick={() => setReaction('discard')}
                className={`text-[11px] px-1.5 py-0.5 rounded border transition-colors ${
                  feedback.reaction === 'discard'
                    ? 'bg-red-100 border-red-400 text-red-800'
                    : 'border-gray-300 text-gray-500 hover:bg-gray-100'
                }`}
                title="Discard this direction next round"
              >
                👎 Discard
              </button>
            </div>
          </div>
          <textarea
            className="w-full border border-gray-200 rounded px-2 py-1 text-xs resize-none focus:outline-none focus:border-gray-400"
            rows={2}
            placeholder="e.g. closer, but Claire shouldn't realize it yet — push it into subtext"
            value={feedback.note ?? ''}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      )}

      <div className="mt-1 flex justify-end gap-2">
        {applied ? (
          <span className="text-xs text-green-700">✓ Applied</span>
        ) : (
          <button
            onClick={onApply}
            className="text-xs bg-gray-900 text-white rounded px-3 py-1.5 hover:bg-gray-700"
          >
            Apply to beat
          </button>
        )}
      </div>
    </div>
  )
}

export function RewriteSendBackPanel({
  proposals,
  feedbackByProposal,
  onSend,
  running,
}: {
  proposals: BeatRewriteProposal[]
  feedbackByProposal: Record<string, RewriteFeedback>
  onSend: (feedback: string) => void
  running: boolean
}) {
  const [generalNote, setGeneralNote] = useState('')

  const hasReactions = proposals.some((p) => {
    const f = feedbackByProposal[p.id]
    return f && (f.reaction || (f.note && f.note.trim().length > 0))
  })
  const canSend = !running && (generalNote.trim().length > 0 || hasReactions)

  const handleSend = () => {
    const lines: string[] = []
    proposals.forEach((p) => {
      const f = feedbackByProposal[p.id] ?? {}
      const tag = f.reaction
        ? f.reaction === 'keep'
          ? '[KEEP / SHARPEN]'
          : '[DISCARD]'
        : '[no strong reaction]'
      const note = f.note?.trim() ? `\n  note: ${f.note.trim()}` : ''
      lines.push(`- "${p.title}" ${tag}${note}`)
    })
    const reactionsBlock = lines.join('\n')
    const generalBlock = generalNote.trim()
      ? `\n\nGeneral notes:\n${generalNote.trim()}`
      : ''
    const composed = `Notes on your last rewrite proposals:\n${reactionsBlock}${generalBlock}\n\nGo again. Honor the KEEP/SHARPEN directions (don't repeat them, evolve them). Drop the DISCARDed ones entirely. Address the notes directly.`
    onSend(composed)
    setGeneralNote('')
  }

  return (
    <div className="border border-gray-200 rounded-lg bg-gray-50 p-3 mt-1">
      <div className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold mb-1.5">
        Send rewrites back to the room
      </div>
      <div className="text-[11px] text-gray-600 mb-2 leading-snug">
        Use the 👍/👎 and notes on each rewrite above, and/or add a general note
        here. The room will react and propose fresh rewrites.
      </div>
      <textarea
        className="w-full border border-gray-300 rounded px-2 py-1.5 text-xs resize-none bg-white focus:outline-none focus:border-gray-400"
        rows={2}
        placeholder="e.g. None of these land. The value charge needs to flip negative — the room is overcorrecting."
        value={generalNote}
        onChange={(e) => setGeneralNote(e.target.value)}
        disabled={running}
      />
      <div className="mt-2 flex items-center justify-between">
        <span className="text-[11px] text-gray-500 italic">
          {running ? 'Room is reading your feedback…' : ' '}
        </span>
        <button
          onClick={handleSend}
          disabled={!canSend}
          className="text-xs bg-gray-900 text-white rounded px-3 py-1.5 hover:bg-gray-700 disabled:bg-gray-300"
        >
          {running ? 'Sending…' : 'Send back to room'}
        </button>
      </div>
    </div>
  )
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) + '…' : s
}

/* ---------------- Hook with state machine ---------------- */

export function useChapter2Controller(movie: Movie) {
  const room = useMoviesStore(selectCurrentRoom)
  const appendMessage = useMoviesStore((s) => s.appendRoomMessage)
  const updateBeat = useMoviesStore((s) => s.updateBeatPatch)
  const updateEdgeConnectorFrom = useMoviesStore(
    (s) => s.updateEdgeConnectorFrom,
  )
  const deleteBeatAction = useMoviesStore((s) => s.deleteBeat)
  const addBeatWithContent = useMoviesStore((s) => s.addBeatWithContent)
  const reorderBeats = useMoviesStore((s) => s.reorderBeats)
  const addCharacter = useMoviesStore((s) => s.addCharacter)
  const markCh2ProposalApplied = useMoviesStore(
    (s) => s.markCh2ProposalApplied,
  )
  const setCh2ProposalFeedback = useMoviesStore(
    (s) => s.setCh2ProposalFeedback,
  )
  const [scopeIds, setScopeIds] = useState<string[]>([])
  const [running, setRunning] = useState(false)

  // Derive these from the persisted room state — survives refresh
  const proposalsByMsgId = useMemo<Record<string, BeatRewriteProposal[]>>(() => {
    if (!room) return {}
    const map: Record<string, BeatRewriteProposal[]> = {}
    for (const m of room.messages) {
      if (m.proposals && m.proposals.length > 0) {
        map[m.id] = m.proposals
      }
    }
    return map
  }, [room?.messages])

  const appliedProposals = useMemo<Set<string>>(() => {
    return new Set(room?.ch2AppliedProposalIds ?? [])
  }, [room?.ch2AppliedProposalIds])

  const feedbackByProposal = room?.ch2ProposalFeedback ?? {}

  const setProposalFeedback = (proposalId: string, f: RewriteFeedback) => {
    if (!room) return
    setCh2ProposalFeedback(room.id, proposalId, f)
  }

  const ch2Messages = (room?.messages ?? []).filter(
    (m) => (m.chapter ?? 1) === 2,
  )

  const toggleScope = (id: string) =>
    setScopeIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    )

  const clearScope = (id: string) =>
    setScopeIds((prev) => prev.filter((x) => x !== id))

  const send = async (text: string, scope: string[]) => {
    if (!room) return
    setRunning(true)
    const userMsg: RoomMessage = {
      id: nanoid(),
      role: 'user',
      text,
      createdAt: Date.now(),
      kind: 'normal',
      chapter: 2,
      beatScope: scope.length > 0 ? [...scope] : undefined,
    }
    appendMessage(room.id, userMsg)

    await runChapter2Turn(
      room,
      movie,
      text,
      scope.length > 0 ? scope : undefined,
      [...ch2Messages, userMsg],
      {
        onMessage: (m) => {
          // Proposals now ride along with the closing showrunner message
          // (m.proposals), so they get persisted with the chat automatically.
          appendMessage(room.id, m)
        },
        onProposals: () => {
          // No-op now — proposals are attached to the message itself.
        },
        onError: (err) => {
          appendMessage(room.id, {
            id: nanoid(),
            role: 'system',
            text: `Error: ${err}`,
            createdAt: Date.now(),
            kind: 'normal',
            chapter: 2,
          })
        },
      },
    )
    setRunning(false)
  }

  const applyProposal = (proposal: BeatRewriteProposal) => {
    if (!room) return
    if (appliedProposals.has(proposal.id)) return

    const patches = ensurePatches(proposal)
    const summaryParts: string[] = []

    // 1. Introduce new characters first so patches/inserts can reference them by name
    const characterNameToId = new Map<string, string>()
    // Seed with existing
    movie.characters.forEach((c) =>
      characterNameToId.set(c.name.toLowerCase(), c.id),
    )
    ;(proposal.newCharacters ?? []).forEach((nc) => {
      const lower = nc.name.toLowerCase()
      if (!characterNameToId.has(lower)) {
        const id = addCharacter(movie.id, nc.name)
        characterNameToId.set(lower, id)
        summaryParts.push(`+ character "${nc.name}"`)
      }
    })

    const resolveCharacters = (names?: string[]): string[] | undefined => {
      if (!names) return undefined
      return names
        .map((n) => characterNameToId.get(n.toLowerCase()))
        .filter((id): id is string => Boolean(id))
    }

    // 2. Deletes
    ;(proposal.deletes ?? []).forEach((beatId) => {
      const beat = movie.beats.find((b) => b.id === beatId)
      if (beat) summaryParts.push(`✖ deleted Beat ${beat.order + 1}`)
      deleteBeatAction(movie.id, beatId)
    })

    // 3. Inserts
    const insertedIds: string[] = []
    ;(proposal.inserts ?? []).forEach((ins) => {
      const characterIds = resolveCharacters(ins.characters) ?? []
      const newId = addBeatWithContent(movie.id, ins.afterBeatId, {
        title: ins.title,
        summary: ins.summary ?? '',
        subtext: ins.subtext,
        want: ins.want,
        obstacle: ins.obstacle,
        valueCharge: ins.valueCharge,
        slotName: ins.slotName,
        characterIds,
      })
      insertedIds.push(newId)
      // Connector adjustments
      if (ins.connectorFromPrevious && ins.afterBeatId) {
        updateEdgeConnectorFrom(
          movie.id,
          ins.afterBeatId,
          ins.connectorFromPrevious,
        )
      }
      if (ins.connectorToNext) {
        updateEdgeConnectorFrom(movie.id, newId, ins.connectorToNext)
      }
      summaryParts.push(`+ inserted "${ins.title}"`)
    })

    // 4. Patches
    const touchedBeatNums: number[] = []
    patches.forEach((p) => {
      const beatPatch: Partial<Beat> = {}
      if (p.title !== undefined) beatPatch.title = p.title
      if (p.summary !== undefined) beatPatch.summary = p.summary
      if (p.subtext !== undefined) beatPatch.subtext = p.subtext
      if (p.want !== undefined) beatPatch.want = p.want
      if (p.obstacle !== undefined) beatPatch.obstacle = p.obstacle
      if (p.valueCharge !== undefined) beatPatch.valueCharge = p.valueCharge
      const resolvedChars = resolveCharacters(p.characters)
      if (resolvedChars) beatPatch.characterIds = resolvedChars
      if (Object.keys(beatPatch).length > 0) {
        updateBeat(movie.id, p.beatId, beatPatch)
      }
      if (p.connectorToNext) {
        updateEdgeConnectorFrom(movie.id, p.beatId, p.connectorToNext)
      }
      const beat = movie.beats.find((b) => b.id === p.beatId)
      if (beat) touchedBeatNums.push(beat.order + 1)
    })

    // 5. Reorder (only if new_order specified — applies to remaining beats after delete/insert)
    if (proposal.newOrder && proposal.newOrder.length > 0) {
      reorderBeats(movie.id, proposal.newOrder)
      summaryParts.push('↕ reordered existing beats')
    }

    if (touchedBeatNums.length > 0) {
      summaryParts.unshift(
        touchedBeatNums.length > 1
          ? `Beats ${touchedBeatNums.join(', ')} patched`
          : `Beat ${touchedBeatNums[0]} patched`,
      )
    }

    markCh2ProposalApplied(room.id, proposal.id)

    appendMessage(room.id, {
      id: nanoid(),
      role: 'system',
      text: `${proposal.title} — ${summaryParts.join(' · ') || 'applied'}.`,
      kind: 'beat_rewrite_commit',
      createdAt: Date.now(),
      chapter: 2,
      beatScope: [...patches.map((p) => p.beatId), ...insertedIds],
    })
  }

  const askEli = async (text: string) => {
    if (!room) return
    setRunning(true)
    const userMsg: RoomMessage = {
      id: nanoid(),
      role: 'user',
      text,
      createdAt: Date.now(),
      kind: 'normal',
      chapter: 2,
    }
    appendMessage(room.id, userMsg)
    try {
      const reply = await askEliDirectly(room, movie, [...ch2Messages, userMsg], text)
      appendMessage(room.id, reply)
    } catch (e) {
      appendMessage(room.id, {
        id: nanoid(),
        role: 'system',
        text: `Error asking Eli: ${(e as Error).message}`,
        createdAt: Date.now(),
        kind: 'normal',
        chapter: 2,
      })
    }
    setRunning(false)
  }

  const pressureTest = async () => {
    if (!room) return
    setRunning(true)
    await runPressureTest(room, movie, ch2Messages, {
      onMessage: (m) => appendMessage(room.id, m),
      onError: (err) => {
        appendMessage(room.id, {
          id: nanoid(),
          role: 'system',
          text: `Pressure-test error: ${err}`,
          createdAt: Date.now(),
          kind: 'normal',
          chapter: 2,
        })
      },
    })
    setRunning(false)
  }

  const overhaul = async (
    issues: OverhaulIssue[],
    notes?: OverhaulNotes,
  ) => {
    if (!room) return
    setRunning(true)
    await runOverhaul(
      room,
      movie,
      issues,
      {
        onMessage: (m) => appendMessage(room.id, m),
        onError: (err) => {
          appendMessage(room.id, {
            id: nanoid(),
            role: 'system',
            text: `Overhaul error: ${err}`,
            createdAt: Date.now(),
            kind: 'normal',
            chapter: 2,
          })
        },
      },
      notes,
    )
    setRunning(false)
  }

  /**
   * Batch-approve every unapplied proposal in a given list (in order).
   * Used by the overhaul summary's "Approve all" button.
   */
  const applyManyProposals = (proposals: BeatRewriteProposal[]) => {
    for (const p of proposals) {
      if (appliedProposals.has(p.id)) continue
      applyProposal(p)
    }
  }

  return {
    scopeIds,
    toggleScope,
    clearScope,
    send,
    askEli,
    pressureTest,
    overhaul,
    running,
    proposalsByMsgId,
    appliedProposals,
    applyProposal,
    applyManyProposals,
    feedbackByProposal,
    setProposalFeedback,
  }
}
