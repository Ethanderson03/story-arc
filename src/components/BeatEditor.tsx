import { useMoviesStore, selectCurrentMovie } from '../store/moviesStore'
import {
  STICKY_COLORS,
  VALUE_CHARGE_COLORS,
  VALUE_CHARGE_LABELS,
  type ValueCharge,
} from '../types'

const CHARGES: ValueCharge[] = [-2, -1, 0, 1, 2]
const CHARGE_GLYPHS: Record<ValueCharge, string> = {
  [-2]: '−−',
  [-1]: '−',
  [0]: '◯',
  [1]: '+',
  [2]: '++',
}

export function BeatEditor() {
  const movie = useMoviesStore(selectCurrentMovie)
  const selectedBeatId = useMoviesStore((s) => s.selectedBeatId)
  const updateBeat = useMoviesStore((s) => s.updateBeat)
  const deleteBeat = useMoviesStore((s) => s.deleteBeat)
  const addBeat = useMoviesStore((s) => s.addBeat)
  const addCharacter = useMoviesStore((s) => s.addCharacter)

  if (!movie) return null
  const beat = movie.beats.find((b) => b.id === selectedBeatId)

  if (!beat) {
    return (
      <div className="p-4 text-sm text-gray-500">
        Select a beat to edit, or{' '}
        <button
          className="underline hover:text-gray-900"
          onClick={() => addBeat(movie.id)}
        >
          add a new beat
        </button>
        .
      </div>
    )
  }

  const charge = (beat.valueCharge ?? 0) as ValueCharge

  const toggleCharacter = (charId: string) => {
    const has = beat.characterIds.includes(charId)
    updateBeat(movie.id, beat.id, {
      characterIds: has
        ? beat.characterIds.filter((id) => id !== charId)
        : [...beat.characterIds, charId],
    })
  }

  return (
    <div className="p-4 flex flex-col gap-4 overflow-y-auto h-full">
      <div className="flex items-center justify-between">
        <div className="text-xs uppercase tracking-wide text-gray-500">
          Beat {beat.order + 1} of {movie.beats.length}
        </div>
        <div className="flex gap-2">
          <button
            className="text-xs text-gray-600 hover:text-gray-900"
            onClick={() => addBeat(movie.id, beat.id)}
          >
            + Add after
          </button>
          <button
            className="text-xs text-red-600 hover:text-red-800"
            onClick={() => deleteBeat(movie.id, beat.id)}
          >
            Delete
          </button>
        </div>
      </div>

      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-gray-600">Title</span>
        <input
          className="border border-gray-300 rounded px-2 py-1.5 text-sm"
          value={beat.title}
          onChange={(e) =>
            updateBeat(movie.id, beat.id, { title: e.target.value })
          }
        />
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-gray-600">
          Summary
          <span className="font-normal text-gray-400 ml-1">— the outer action</span>
        </span>
        <textarea
          className="border border-gray-300 rounded px-2 py-1.5 text-sm resize-none"
          rows={3}
          value={beat.summary}
          onChange={(e) =>
            updateBeat(movie.id, beat.id, { summary: e.target.value })
          }
        />
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-gray-600">
          Subtext
          <span className="font-normal text-gray-400 ml-1">
            — what's really happening underneath
          </span>
        </span>
        <textarea
          className="border border-gray-300 rounded px-2 py-1.5 text-sm resize-none italic"
          rows={2}
          value={beat.subtext ?? ''}
          onChange={(e) =>
            updateBeat(movie.id, beat.id, { subtext: e.target.value })
          }
          placeholder="e.g. He is testing whether she will leave when she sees the real him."
        />
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-gray-600">
          Want
          <span className="font-normal text-gray-400 ml-1">
            — what does the protagonist actively pursue in this beat?
          </span>
        </span>
        <input
          className="border border-gray-300 rounded px-2 py-1.5 text-sm"
          placeholder="e.g. to convince Ilsa to leave with him"
          value={beat.want ?? ''}
          onChange={(e) =>
            updateBeat(movie.id, beat.id, { want: e.target.value })
          }
        />
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-gray-600">
          Obstacle
          <span className="font-normal text-gray-400 ml-1">
            — what stands in the way?
          </span>
        </span>
        <input
          className="border border-gray-300 rounded px-2 py-1.5 text-sm"
          placeholder="e.g. Victor still needs her; the Resistance needs him"
          value={beat.obstacle ?? ''}
          onChange={(e) =>
            updateBeat(movie.id, beat.id, { obstacle: e.target.value })
          }
        />
      </label>

      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-gray-600">
          Value at end of beat
          <span className="font-normal text-gray-400 ml-1">
            — McKee's value shift
          </span>
        </span>
        <div className="flex gap-1">
          {CHARGES.map((c) => {
            const active = c === charge
            return (
              <button
                key={c}
                onClick={() =>
                  updateBeat(movie.id, beat.id, { valueCharge: c })
                }
                className="flex-1 text-xs py-1.5 rounded border transition-all"
                style={{
                  backgroundColor: active
                    ? VALUE_CHARGE_COLORS[c]
                    : 'transparent',
                  borderColor: VALUE_CHARGE_COLORS[c],
                  color: active ? 'white' : VALUE_CHARGE_COLORS[c],
                  fontWeight: active ? 600 : 500,
                }}
                title={VALUE_CHARGE_LABELS[c]}
              >
                {CHARGE_GLYPHS[c]}
              </button>
            )
          })}
        </div>
        <div className="text-[11px] text-gray-500 italic">
          {VALUE_CHARGE_LABELS[charge]}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-gray-600">Characters</span>
          <button
            className="text-xs text-gray-600 hover:text-gray-900"
            onClick={() => {
              const name = window.prompt('Character name?')
              if (name?.trim()) {
                const id = addCharacter(movie.id, name.trim())
                updateBeat(movie.id, beat.id, {
                  characterIds: [...beat.characterIds, id],
                })
              }
            }}
          >
            + Add character
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {movie.characters.map((c) => {
            const color = STICKY_COLORS.find((cc) => cc.name === c.color)
            const active = beat.characterIds.includes(c.id)
            return (
              <button
                key={c.id}
                onClick={() => toggleCharacter(c.id)}
                className="text-xs px-2 py-1 rounded-full border transition-opacity"
                style={{
                  backgroundColor: active ? color?.bg : 'transparent',
                  borderColor: color?.border ?? '#999',
                  opacity: active ? 1 : 0.5,
                }}
              >
                {c.name}
              </button>
            )
          })}
          {movie.characters.length === 0 && (
            <span className="text-xs text-gray-400">No characters yet</span>
          )}
        </div>
      </div>
    </div>
  )
}
