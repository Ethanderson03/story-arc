import { useEffect } from 'react'
import { ReactFlowProvider } from '@xyflow/react'
import { Sidebar } from './components/Sidebar'
import { BeatCanvas } from './components/BeatCanvas'
import { BeatEditor } from './components/BeatEditor'
import { CharacterChips } from './components/CharacterChips'
import { MovieHeader } from './components/MovieHeader'
import { ValueChart } from './components/ValueChart'
import { WritersRoomView } from './components/WritersRoomView'
import {
  useMoviesStore,
  selectCurrentMovie,
  selectCurrentRoom,
} from './store/moviesStore'

function App() {
  const movie = useMoviesStore(selectCurrentMovie)
  const room = useMoviesStore(selectCurrentRoom)
  const developments = useMoviesStore((s) => s.developments)
  const selectedDevelopmentId = useMoviesStore((s) => s.selectedDevelopmentId)
  const selectRoom = useMoviesStore((s) => s.selectRoom)

  // Legacy: if a development is selected (e.g. from old data), route to its
  // parent room. Developments live inside the room view now.
  useEffect(() => {
    if (selectedDevelopmentId) {
      const dev = developments.find((d) => d.id === selectedDevelopmentId)
      if (dev) selectRoom(dev.roomId)
    }
  }, [selectedDevelopmentId, developments, selectRoom])

  return (
    <div className="h-full flex">
      <Sidebar />
      {room ? (
        <WritersRoomView />
      ) : (
        <main className="flex-1 flex flex-col min-w-0">
          {movie && <MovieHeader />}
          <CharacterChips />
          <div className="flex-1 flex min-h-0">
            <div className="flex-1 flex flex-col min-w-0">
              <div className="flex-1 min-h-0">
                <ReactFlowProvider>
                  <BeatCanvas />
                </ReactFlowProvider>
              </div>
              {movie && <ValueChart />}
            </div>
            {movie && (
              <div className="w-80 border-l border-gray-200 bg-white flex-shrink-0">
                <BeatEditor />
              </div>
            )}
          </div>
        </main>
      )}
    </div>
  )
}

export default App
