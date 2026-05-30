import { nanoid } from 'nanoid'
import type { DirectionReaction, PlotDirection, WritersRoomSession } from '../types'
import { PERSONAS_BY_ID, type PersonaId } from '../personas'
import { useMoviesStore } from '../store/moviesStore'

interface Props {
  room: WritersRoomSession
  direction: PlotDirection
}

export function DirectionCard({ room, direction }: Props) {
  const updateRoomDirection = useMoviesStore((s) => s.updateRoomDirection)
  const addDevelopment = useMoviesStore((s) => s.addDevelopment)
  const appendRoomMessage = useMoviesStore((s) => s.appendRoomMessage)
  const selectMovie = useMoviesStore((s) => s.selectMovie)

  const setReaction = (reaction: DirectionReaction | undefined) => {
    updateRoomDirection(room.id, direction.id, {
      userReaction: direction.userReaction === reaction ? undefined : reaction,
    })
  }

  const setNote = (note: string) => {
    updateRoomDirection(room.id, direction.id, { userNote: note })
  }

  const championPersona =
    PERSONAS_BY_ID[direction.championedBy as PersonaId] ??
    PERSONAS_BY_ID['showrunner']

  const developed = Boolean(direction.developedMovieId)
  const inDevelopment = Boolean(
    direction.developmentId && !direction.developedMovieId,
  )

  const transcript = room.messages
    .filter((m) => m.role !== 'system' && m.role !== 'user')
    .map((m) => {
      const p =
        m.role === 'showrunner'
          ? PERSONAS_BY_ID.showrunner
          : PERSONAS_BY_ID[m.role as PersonaId]
      return `${p?.name ?? m.role}:\n${m.text}`
    })
    .join('\n\n')

  const handleDevelop = () => {
    if (direction.developmentId) return // already developing inline
    const devId = nanoid()
    addDevelopment({
      id: devId,
      roomId: room.id,
      directionId: direction.id,
      directionSnapshot: { ...direction },
      seed: room.seed,
      roomTranscript: transcript,
      tasteBench: room.tasteBench,
      tasteNotes: room.tasteNotes,
      status: 'phase0_debating',
      messages: [],
      skeletonRecommendations: [],
      currentSlotIndex: 0,
      slotDecisions: {},
      createdAt: Date.now(),
    })
    updateRoomDirection(room.id, direction.id, {
      developmentId: devId,
      developing: true,
    })
    // Surface the handoff in the room chat
    appendRoomMessage(room.id, {
      id: nanoid(),
      role: 'system',
      kind: 'slot_divider',
      text: `Direction locked: ${direction.title} — moving to development`,
      createdAt: Date.now(),
    })
  }

  const handleOpenMovie = () => {
    if (direction.developedMovieId) {
      selectMovie(direction.developedMovieId)
    }
  }

  return (
    <div className="border border-gray-200 rounded-lg bg-white p-4 flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1 min-w-0">
          <div className="text-base font-semibold leading-tight">
            {direction.title}
          </div>
          <div className="text-sm text-gray-600 mt-1 leading-snug">
            {direction.logline}
          </div>
        </div>
        <div
          className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded flex-shrink-0"
          style={{
            backgroundColor: championPersona.bg,
            color: championPersona.color,
          }}
          title={`Championed by ${championPersona.name}`}
        >
          {championPersona.initials}
        </div>
      </div>

      <div className="text-xs space-y-1.5">
        <Row label="Theme" value={direction.theme} />
        <Row
          label={`${direction.protagonistName || 'Protagonist'} wants`}
          value={direction.protagonistWant}
        />
        <Row
          label={`${direction.protagonistName || 'Protagonist'} needs`}
          value={direction.protagonistNeed}
        />
      </div>

      {direction.angle && (
        <div className="text-xs text-gray-600 italic leading-snug border-l-2 border-gray-200 pl-2">
          {direction.angle}
        </div>
      )}

      {/* Per-direction feedback */}
      <div className="flex flex-col gap-1.5 pt-1 border-t border-gray-100">
        <div className="flex items-center justify-between">
          <span className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold">
            Notes to the room
          </span>
          <div className="flex gap-1">
            <button
              onClick={() => setReaction('keep')}
              className={`text-[11px] px-1.5 py-0.5 rounded border transition-colors ${
                direction.userReaction === 'keep'
                  ? 'bg-emerald-100 border-emerald-400 text-emerald-800'
                  : 'border-gray-300 text-gray-500 hover:bg-gray-100'
              }`}
              title="Keep / sharpen this in the next round"
            >
              👍 Keep
            </button>
            <button
              onClick={() => setReaction('discard')}
              className={`text-[11px] px-1.5 py-0.5 rounded border transition-colors ${
                direction.userReaction === 'discard'
                  ? 'bg-red-100 border-red-400 text-red-800'
                  : 'border-gray-300 text-gray-500 hover:bg-gray-100'
              }`}
              title="Discard this in the next round"
            >
              👎 Discard
            </button>
          </div>
        </div>
        <textarea
          className="w-full border border-gray-200 rounded px-2 py-1 text-xs resize-none focus:outline-none focus:border-gray-400"
          rows={2}
          placeholder="e.g. The protagonist should be the sister, not the woman. Lean harder into the lie she's telling herself."
          value={direction.userNote ?? ''}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>

      {direction.developError && (
        <div className="text-xs text-red-600 bg-red-50 border border-red-200 rounded p-2">
          {direction.developError}
        </div>
      )}

      <div className="flex items-center justify-between">
        {developed ? (
          <span className="text-xs text-green-700">
            ✓ Beat map created
          </span>
        ) : inDevelopment ? (
          <span className="text-xs text-amber-700 italic">
            In development
          </span>
        ) : (
          <span />
        )}
        {developed ? (
          <button
            onClick={handleOpenMovie}
            className="text-xs bg-gray-900 text-white rounded px-3 py-1.5 hover:bg-gray-700"
          >
            Open beat map
          </button>
        ) : (
          <button
            onClick={handleDevelop}
            className="text-xs bg-gray-900 text-white rounded px-3 py-1.5 hover:bg-gray-700"
          >
            {inDevelopment ? 'Continue in room' : 'Develop in room'}
          </button>
        )}
      </div>
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-2">
      <span className="text-gray-500 font-medium flex-shrink-0 min-w-[80px]">
        {label}:
      </span>
      <span className="text-gray-800">{value || '—'}</span>
    </div>
  )
}
