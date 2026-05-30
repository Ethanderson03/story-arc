import { useMoviesStore, selectCurrentMovie } from '../store/moviesStore'
import { downloadMovieMarkdown } from '../lib/markdown'
import { GapAuditButton } from './GapAuditButton'

export function MovieHeader() {
  const movie = useMoviesStore(selectCurrentMovie)
  const updateMovieMeta = useMoviesStore((s) => s.updateMovieMeta)
  const renameMovie = useMoviesStore((s) => s.renameMovie)

  if (!movie) return null

  const protagonist = movie.protagonistName?.trim() || 'Protagonist'

  return (
    <div className="bg-white border-b border-gray-200">
      <div className="px-4 pt-3 pb-2 flex items-center gap-2">
        <input
          className="flex-1 text-base font-semibold bg-transparent focus:outline-none focus:ring-1 focus:ring-gray-300 rounded px-1 -mx-1"
          value={movie.title}
          onChange={(e) => renameMovie(movie.id, e.target.value)}
          placeholder="Untitled"
        />
        <GapAuditButton movie={movie} />
        <button
          onClick={() => downloadMovieMarkdown(movie)}
          className="text-[11px] text-gray-600 hover:text-gray-900 border border-gray-300 rounded px-2 py-1 hover:bg-gray-50 flex-shrink-0"
          title="Download this beat map as Markdown"
        >
          ↓ Export .md
        </button>
      </div>
      <div className="grid grid-cols-3 gap-3 px-4 pb-3">
        <Field
          label="Theme"
          hint="McKee's controlling idea — what the story argues"
          value={movie.theme ?? ''}
          onChange={(v) => updateMovieMeta(movie.id, { theme: v })}
          placeholder="e.g. To be whole, you must let yourself be known."
        />
        <Field
          label={`${protagonist} wants`}
          hint="Conscious external goal"
          value={movie.protagonistWant ?? ''}
          onChange={(v) => updateMovieMeta(movie.id, { protagonistWant: v })}
          placeholder="e.g. to win on his own terms"
        />
        <Field
          label={`${protagonist} needs`}
          hint="Unconscious internal lesson"
          value={movie.protagonistNeed ?? ''}
          onChange={(v) => updateMovieMeta(movie.id, { protagonistNeed: v })}
          placeholder="e.g. to let someone past the wall"
        />
      </div>
    </div>
  )
}

interface FieldProps {
  label: string
  hint: string
  value: string
  onChange: (v: string) => void
  placeholder: string
}

function Field({ label, hint, value, onChange, placeholder }: FieldProps) {
  return (
    <label className="flex flex-col gap-0.5 min-w-0">
      <span className="text-[10px] uppercase tracking-wide text-gray-500 font-medium truncate">
        {label}
        <span className="font-normal normal-case tracking-normal text-gray-400 ml-1">
          — {hint}
        </span>
      </span>
      <input
        className="text-xs bg-gray-50 border border-gray-200 rounded px-2 py-1 focus:outline-none focus:bg-white focus:border-gray-400"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
    </label>
  )
}
