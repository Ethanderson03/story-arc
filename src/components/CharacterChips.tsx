import { useMoviesStore, selectCurrentMovie } from '../store/moviesStore'
import { STICKY_COLORS } from '../types'

export function CharacterChips() {
  const movie = useMoviesStore(selectCurrentMovie)
  const highlightedCharacterId = useMoviesStore(
    (s) => s.highlightedCharacterId,
  )
  const highlightCharacter = useMoviesStore((s) => s.highlightCharacter)
  const deleteCharacter = useMoviesStore((s) => s.deleteCharacter)
  const updateCharacter = useMoviesStore((s) => s.updateCharacter)

  if (!movie || movie.characters.length === 0) return null

  return (
    <div className="px-4 py-2 border-b border-gray-200 bg-white flex items-center gap-2 flex-wrap">
      <span className="text-xs uppercase tracking-wide text-gray-500 mr-1">
        Characters:
      </span>
      {movie.characters.map((c) => {
        const color = STICKY_COLORS.find((cc) => cc.name === c.color)
        const active = highlightedCharacterId === c.id
        return (
          <div key={c.id} className="flex items-center group">
            <button
              onClick={() => highlightCharacter(c.id)}
              onDoubleClick={() => {
                const name = window.prompt('Rename character', c.name)
                if (name?.trim()) {
                  updateCharacter(movie.id, c.id, { name: name.trim() })
                }
              }}
              className="text-xs px-2.5 py-1 rounded-full border transition-all"
              style={{
                backgroundColor: active ? color?.bg : 'transparent',
                borderColor: color?.border ?? '#999',
                fontWeight: active ? 600 : 400,
              }}
              title="Click to highlight beats with this character. Double-click to rename."
            >
              {c.name}
            </button>
            <button
              onClick={() => {
                if (window.confirm(`Delete character "${c.name}"?`)) {
                  deleteCharacter(movie.id, c.id)
                }
              }}
              className="ml-0.5 text-gray-300 hover:text-red-500 text-xs opacity-0 group-hover:opacity-100 transition-opacity"
              title="Delete character"
            >
              ×
            </button>
          </div>
        )
      })}
      {highlightedCharacterId && (
        <button
          onClick={() => highlightCharacter(null)}
          className="text-xs text-gray-500 hover:text-gray-900 ml-2"
        >
          Clear filter
        </button>
      )}
    </div>
  )
}
