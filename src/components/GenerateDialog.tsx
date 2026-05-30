import { useState } from 'react'
import { generateMovieBeats } from '../api/generateBeats'
import { useMoviesStore } from '../store/moviesStore'

interface Props {
  open: boolean
  onClose: () => void
}

export function GenerateDialog({ open, onClose }: Props) {
  const [title, setTitle] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const addMovie = useMoviesStore((s) => s.addMovie)

  if (!open) return null

  const handleGenerate = async () => {
    if (!title.trim()) return
    setLoading(true)
    setError(null)
    try {
      const movie = await generateMovieBeats(title.trim())
      addMovie(movie)
      setTitle('')
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div
      className="fixed inset-0 bg-black/40 flex items-center justify-center z-50"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-lg shadow-xl p-6 w-[420px]"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-lg font-semibold mb-1">New beat map</h2>
        <p className="text-sm text-gray-500 mb-4">
          Enter a movie title. Claude will generate a Therefore/But beat map you can edit.
        </p>
        <input
          className="w-full border border-gray-300 rounded px-3 py-2 text-sm"
          placeholder="e.g. The Dark Knight"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !loading) handleGenerate()
            if (e.key === 'Escape') onClose()
          }}
          autoFocus
          disabled={loading}
        />
        {error && (
          <div className="mt-3 text-xs text-red-600 bg-red-50 border border-red-200 rounded p-2">
            {error}
          </div>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button
            className="text-sm px-3 py-1.5 text-gray-600 hover:text-gray-900"
            onClick={onClose}
            disabled={loading}
          >
            Cancel
          </button>
          <button
            className="text-sm px-3 py-1.5 bg-gray-900 text-white rounded hover:bg-gray-700 disabled:bg-gray-400"
            onClick={handleGenerate}
            disabled={loading || !title.trim()}
          >
            {loading ? 'Generating…' : 'Generate'}
          </button>
        </div>
      </div>
    </div>
  )
}
