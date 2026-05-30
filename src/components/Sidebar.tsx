import { useState } from 'react'
import { useMoviesStore } from '../store/moviesStore'
import { GenerateDialog } from './GenerateDialog'
import { OpenRoomDialog } from './WritersRoomView'

export function Sidebar() {
  const movies = useMoviesStore((s) => s.movies)
  const rooms = useMoviesStore((s) => s.rooms)
  const selectedMovieId = useMoviesStore((s) => s.selectedMovieId)
  const selectedRoomId = useMoviesStore((s) => s.selectedRoomId)
  const selectMovie = useMoviesStore((s) => s.selectMovie)
  const selectRoom = useMoviesStore((s) => s.selectRoom)
  const deleteMovie = useMoviesStore((s) => s.deleteMovie)
  const deleteRoom = useMoviesStore((s) => s.deleteRoom)
  const renameMovie = useMoviesStore((s) => s.renameMovie)

  const [generateOpen, setGenerateOpen] = useState(false)
  const [roomOpen, setRoomOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(false)

  if (collapsed) {
    return (
      <aside className="w-10 border-r border-gray-200 bg-white flex flex-col items-center py-2">
        <button
          onClick={() => setCollapsed(false)}
          className="text-gray-500 hover:text-gray-900 text-sm p-1"
          title="Expand sidebar"
        >
          ▶
        </button>
        <div
          className="mt-3 text-[9px] uppercase tracking-wider text-gray-400"
          style={{ writingMode: 'vertical-rl' }}
        >
          Story Arc · {rooms.length} rooms · {movies.length} maps
        </div>
      </aside>
    )
  }

  return (
    <aside className="w-64 border-r border-gray-200 bg-white flex flex-col">
      <div className="p-4 border-b border-gray-200">
        <div className="flex items-center justify-between mb-2">
          <div className="text-sm font-semibold">Story Arc</div>
          <button
            onClick={() => setCollapsed(true)}
            className="text-gray-400 hover:text-gray-700 text-xs"
            title="Collapse sidebar"
          >
            ◀
          </button>
        </div>
        <button
          className="w-full text-sm bg-gray-900 text-white rounded px-3 py-1.5 hover:bg-gray-700 mb-1.5"
          onClick={() => setRoomOpen(true)}
        >
          + Open writers room
        </button>
        <button
          className="w-full text-xs bg-white border border-gray-300 text-gray-700 rounded px-3 py-1.5 hover:bg-gray-50"
          onClick={() => setGenerateOpen(true)}
        >
          + New beat map (direct)
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
        {rooms.length > 0 && (
          <>
            <SectionLabel>Writers rooms</SectionLabel>
            {rooms.map((r) => (
              <ListRow
                key={r.id}
                active={r.id === selectedRoomId}
                onClick={() => selectRoom(r.id)}
                onDelete={() => {
                  if (window.confirm('Delete this room session?'))
                    deleteRoom(r.id)
                }}
                title={truncate(r.seed, 50)}
                subtitle={subtitleForRoom(r.status, r.directions.length, r.messages.length)}
              />
            ))}
          </>
        )}

        {movies.length > 0 && (
          <>
            <SectionLabel>Beat maps</SectionLabel>
            {movies.map((m) => (
              <ListRow
                key={m.id}
                active={m.id === selectedMovieId}
                onClick={() => selectMovie(m.id)}
                onDoubleClick={() => {
                  const t = window.prompt('Rename', m.title)
                  if (t?.trim()) renameMovie(m.id, t.trim())
                }}
                onDelete={() => {
                  if (window.confirm(`Delete "${m.title}"?`)) deleteMovie(m.id)
                }}
                title={m.title}
                subtitle={`${m.beats.length} beats · ${m.characters.length} characters`}
              />
            ))}
          </>
        )}

        {movies.length === 0 && rooms.length === 0 && (
          <div className="p-4 text-xs text-gray-500">
            Open a writers room to brainstorm, or create a beat map directly.
          </div>
        )}
        {rooms.length > 0 && movies.length === 0 && (
          <div className="px-4 py-2 text-[11px] text-gray-400 italic">
            Pick a direction in the room to develop it into a beat map.
          </div>
        )}
      </div>

      <GenerateDialog
        open={generateOpen}
        onClose={() => setGenerateOpen(false)}
      />
      <OpenRoomDialog open={roomOpen} onClose={() => setRoomOpen(false)} />
    </aside>
  )
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="px-4 pt-3 pb-1 text-[10px] uppercase tracking-wide text-gray-400 font-semibold">
      {children}
    </div>
  )
}

interface ListRowProps {
  active: boolean
  onClick: () => void
  onDoubleClick?: () => void
  onDelete: () => void
  title: string
  subtitle: string
}

function ListRow({
  active,
  onClick,
  onDoubleClick,
  onDelete,
  title,
  subtitle,
}: ListRowProps) {
  return (
    <div
      className={`group px-4 py-2.5 cursor-pointer border-l-2 hover:bg-gray-50 ${
        active ? 'border-gray-900 bg-gray-50' : 'border-transparent'
      }`}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="text-sm font-medium leading-snug truncate flex-1">
          {title}
        </div>
        <button
          className="text-gray-300 hover:text-red-500 text-xs opacity-0 group-hover:opacity-100"
          onClick={(e) => {
            e.stopPropagation()
            onDelete()
          }}
          title="Delete"
        >
          ×
        </button>
      </div>
      <div className="text-xs text-gray-500 mt-0.5 truncate">{subtitle}</div>
    </div>
  )
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) + '…' : s
}

function subtitleForRoom(
  status: string,
  directions: number,
  messages: number,
): string {
  if (status === 'idle' && messages === 0) return 'Waiting to start'
  if (status === 'running_takes') return 'Room is reading…'
  if (status === 'running_provocateur') return 'Jude countering…'
  if (status === 'running_showrunner') return 'Eli synthesizing…'
  if (status === 'error') return 'Error'
  return `${directions} direction${directions === 1 ? '' : 's'} · ${messages} messages`
}

