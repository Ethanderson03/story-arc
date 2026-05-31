import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { nanoid } from 'nanoid'
import type {
  Beat,
  BeatEdge,
  Character,
  ConnectorType,
  DevelopmentSession,
  DevelopmentStatus,
  Movie,
  PlotDirection,
  RewriteFeedback,
  RoomMessage,
  RoomStatus,
  SkeletonRecommendation,
  SlotDecision,
  SlotOption,
  StickyColorName,
  TasteReference,
  WritersRoomSession,
} from '../types'
import { STICKY_COLORS } from '../types'

interface MoviesState {
  movies: Movie[]
  rooms: WritersRoomSession[]
  developments: DevelopmentSession[]
  selectedMovieId: string | null
  selectedRoomId: string | null
  selectedDevelopmentId: string | null
  selectedBeatId: string | null
  highlightedCharacterId: string | null

  selectMovie: (id: string | null) => void
  selectRoom: (id: string | null) => void
  selectDevelopment: (id: string | null) => void
  selectBeat: (id: string | null) => void
  highlightCharacter: (id: string | null) => void

  addDevelopment: (dev: DevelopmentSession) => void
  deleteDevelopment: (id: string) => void
  setDevelopmentStatus: (
    id: string,
    status: DevelopmentStatus,
    error?: string,
  ) => void
  appendDevelopmentMessage: (id: string, message: RoomMessage) => void
  setSkeletonRecommendations: (
    id: string,
    recs: SkeletonRecommendation[],
  ) => void
  setSelectedSkeleton: (id: string, skeletonId: string) => void
  setSlotOptions: (
    id: string,
    slotId: string,
    options: SlotOption[],
  ) => void
  setSlotDecision: (
    id: string,
    slotId: string,
    selectedOptionId?: string,
    userOverride?: string,
  ) => void
  advanceSlot: (id: string) => void
  setDevelopmentResult: (id: string, movieId: string) => void

  addRoom: (room: WritersRoomSession) => void
  deleteRoom: (id: string) => void
  setRoomStatus: (id: string, status: RoomStatus, error?: string) => void
  appendRoomMessage: (id: string, message: RoomMessage) => void
  setRoomDirections: (
    id: string,
    directions: PlotDirection[],
    incisiveMoment?: string,
  ) => void
  appendRoomDirections: (
    id: string,
    directions: PlotDirection[],
    incisiveMoment?: string,
  ) => void
  setRoomTasteBench: (id: string, bench: TasteReference[]) => void
  addRoomTasteRef: (id: string, ref: TasteReference) => void
  removeRoomTasteRef: (id: string, refId: string) => void
  updateRoomTasteRef: (
    id: string,
    refId: string,
    patch: Partial<TasteReference>,
  ) => void
  setRoomTasteNotes: (id: string, notes: string) => void
  setRoomChapter: (
    id: string,
    chapter: 1 | 2 | 3,
    chapter1Memo?: string,
    chapter2MovieId?: string,
  ) => void
  updateBeatPatch: (
    movieId: string,
    beatId: string,
    patch: Partial<Beat>,
  ) => void
  /** Update the connector going OUT of a given beat. */
  updateEdgeConnectorFrom: (
    movieId: string,
    fromBeatId: string,
    connector: ConnectorType,
  ) => void
  /** Add a new beat AFTER an existing one (or at the start if afterBeatId is null) with content. Returns the new beat's id. */
  addBeatWithContent: (
    movieId: string,
    afterBeatId: string | null,
    content: Partial<Beat>,
  ) => string
  markCh2ProposalApplied: (roomId: string, proposalId: string) => void
  setCh2ProposalFeedback: (
    roomId: string,
    proposalId: string,
    feedback: RewriteFeedback,
  ) => void
  updateRoomDirection: (
    roomId: string,
    directionId: string,
    patch: Partial<PlotDirection>,
  ) => void

  addMovie: (movie: Movie) => void
  deleteMovie: (id: string) => void
  renameMovie: (id: string, title: string) => void
  updateMovieMeta: (id: string, patch: Partial<Movie>) => void

  addBeat: (movieId: string, afterBeatId?: string) => string
  updateBeat: (movieId: string, beatId: string, patch: Partial<Beat>) => void
  deleteBeat: (movieId: string, beatId: string) => void
  reorderBeats: (movieId: string, orderedIds: string[]) => void

  updateEdge: (movieId: string, edgeId: string, connector: ConnectorType) => void

  addCharacter: (movieId: string, name: string) => string
  updateCharacter: (movieId: string, charId: string, patch: Partial<Character>) => void
  deleteCharacter: (movieId: string, charId: string) => void
}

function nextColor(existing: Character[]): StickyColorName {
  const used = new Set(existing.map((c) => c.color))
  const fresh = STICKY_COLORS.find((c) => !used.has(c.name))
  return (fresh ?? STICKY_COLORS[existing.length % STICKY_COLORS.length]).name
}

function recomputeEdges(beats: Beat[], existing: BeatEdge[]): BeatEdge[] {
  const sorted = [...beats].sort((a, b) => a.order - b.order)
  const edges: BeatEdge[] = []
  for (let i = 0; i < sorted.length - 1; i++) {
    const from = sorted[i]
    const to = sorted[i + 1]
    const prev = existing.find((e) => e.fromId === from.id && e.toId === to.id)
    edges.push({
      id: prev?.id ?? nanoid(),
      fromId: from.id,
      toId: to.id,
      connector: prev?.connector ?? 'Therefore',
    })
  }
  return edges
}

function withMovie(
  movies: Movie[],
  id: string,
  fn: (m: Movie) => Movie,
): Movie[] {
  return movies.map((m) => (m.id === id ? fn(m) : m))
}

function withRoom(
  rooms: WritersRoomSession[],
  id: string,
  fn: (r: WritersRoomSession) => WritersRoomSession,
): WritersRoomSession[] {
  return rooms.map((r) => (r.id === id ? fn(r) : r))
}

function withDevelopment(
  devs: DevelopmentSession[],
  id: string,
  fn: (d: DevelopmentSession) => DevelopmentSession,
): DevelopmentSession[] {
  return devs.map((d) => (d.id === id ? fn(d) : d))
}

export const useMoviesStore = create<MoviesState>()(
  persist(
    (set, get) => ({
      movies: [],
      rooms: [],
      developments: [],
      selectedMovieId: null,
      selectedRoomId: null,
      selectedDevelopmentId: null,
      selectedBeatId: null,
      highlightedCharacterId: null,

      selectMovie: (id) =>
        set((s) => ({
          selectedMovieId: id,
          selectedRoomId: id ? null : s.selectedRoomId,
          selectedDevelopmentId: id ? null : s.selectedDevelopmentId,
          selectedBeatId: null,
        })),
      selectRoom: (id) =>
        set((s) => ({
          selectedRoomId: id,
          selectedMovieId: id ? null : s.selectedMovieId,
          selectedDevelopmentId: id ? null : s.selectedDevelopmentId,
          selectedBeatId: null,
        })),
      selectDevelopment: (id) =>
        set((s) => ({
          selectedDevelopmentId: id,
          selectedMovieId: id ? null : s.selectedMovieId,
          selectedRoomId: id ? null : s.selectedRoomId,
          selectedBeatId: null,
        })),
      selectBeat: (id) => set({ selectedBeatId: id }),
      highlightCharacter: (id) =>
        set({
          highlightedCharacterId:
            get().highlightedCharacterId === id ? null : id,
        }),

      addMovie: (movie) =>
        set((s) => ({
          movies: [movie, ...s.movies],
          selectedMovieId: movie.id,
          selectedBeatId: null,
        })),

      deleteMovie: (id) =>
        set((s) => {
          const movies = s.movies.filter((m) => m.id !== id)
          return {
            movies,
            selectedMovieId:
              s.selectedMovieId === id ? movies[0]?.id ?? null : s.selectedMovieId,
          }
        }),

      renameMovie: (id, title) =>
        set((s) => ({
          movies: withMovie(s.movies, id, (m) => ({ ...m, title })),
        })),

      updateMovieMeta: (id, patch) =>
        set((s) => ({
          movies: withMovie(s.movies, id, (m) => ({ ...m, ...patch })),
        })),

      addBeat: (movieId, afterBeatId) => {
        const newBeatId = nanoid()
        set((s) => ({
          movies: withMovie(s.movies, movieId, (m) => {
            const sorted = [...m.beats].sort((a, b) => a.order - b.order)
            const afterIdx = afterBeatId
              ? sorted.findIndex((b) => b.id === afterBeatId)
              : sorted.length - 1
            const newBeat: Beat = {
              id: newBeatId,
              title: 'New beat',
              summary: '',
              characterIds: [],
              order: 0,
            }
            const inserted = [
              ...sorted.slice(0, afterIdx + 1),
              newBeat,
              ...sorted.slice(afterIdx + 1),
            ]
            const renumbered = inserted.map((b, i) => ({ ...b, order: i }))
            return {
              ...m,
              beats: renumbered,
              edges: recomputeEdges(renumbered, m.edges),
            }
          }),
          selectedBeatId: newBeatId,
        }))
        return newBeatId
      },

      updateBeat: (movieId, beatId, patch) =>
        set((s) => ({
          movies: withMovie(s.movies, movieId, (m) => ({
            ...m,
            beats: m.beats.map((b) => (b.id === beatId ? { ...b, ...patch } : b)),
          })),
        })),

      deleteBeat: (movieId, beatId) =>
        set((s) => ({
          movies: withMovie(s.movies, movieId, (m) => {
            const filtered = m.beats
              .filter((b) => b.id !== beatId)
              .sort((a, b) => a.order - b.order)
              .map((b, i) => ({ ...b, order: i }))
            return {
              ...m,
              beats: filtered,
              edges: recomputeEdges(filtered, m.edges),
            }
          }),
          selectedBeatId:
            s.selectedBeatId === beatId ? null : s.selectedBeatId,
        })),

      reorderBeats: (movieId, orderedIds) =>
        set((s) => ({
          movies: withMovie(s.movies, movieId, (m) => {
            const byId = new Map(m.beats.map((b) => [b.id, b]))
            const renumbered: Beat[] = orderedIds.flatMap((id, i) => {
              const b = byId.get(id)
              return b ? [{ ...b, order: i }] : []
            })
            return {
              ...m,
              beats: renumbered,
              edges: recomputeEdges(renumbered, m.edges),
            }
          }),
        })),

      updateEdge: (movieId, edgeId, connector) =>
        set((s) => ({
          movies: withMovie(s.movies, movieId, (m) => ({
            ...m,
            edges: m.edges.map((e) =>
              e.id === edgeId ? { ...e, connector } : e,
            ),
          })),
        })),

      addCharacter: (movieId, name) => {
        const id = nanoid()
        set((s) => ({
          movies: withMovie(s.movies, movieId, (m) => ({
            ...m,
            characters: [
              ...m.characters,
              { id, name, color: nextColor(m.characters) },
            ],
          })),
        }))
        return id
      },

      updateCharacter: (movieId, charId, patch) =>
        set((s) => ({
          movies: withMovie(s.movies, movieId, (m) => ({
            ...m,
            characters: m.characters.map((c) =>
              c.id === charId ? { ...c, ...patch } : c,
            ),
          })),
        })),

      deleteCharacter: (movieId, charId) =>
        set((s) => ({
          movies: withMovie(s.movies, movieId, (m) => ({
            ...m,
            characters: m.characters.filter((c) => c.id !== charId),
            beats: m.beats.map((b) => ({
              ...b,
              characterIds: b.characterIds.filter((id) => id !== charId),
            })),
          })),
          highlightedCharacterId:
            s.highlightedCharacterId === charId
              ? null
              : s.highlightedCharacterId,
        })),

      addRoom: (room) =>
        set((s) => ({
          rooms: [room, ...s.rooms],
          selectedRoomId: room.id,
          selectedMovieId: null,
          selectedBeatId: null,
        })),

      deleteRoom: (id) =>
        set((s) => {
          const rooms = s.rooms.filter((r) => r.id !== id)
          return {
            rooms,
            selectedRoomId:
              s.selectedRoomId === id ? rooms[0]?.id ?? null : s.selectedRoomId,
          }
        }),

      setRoomStatus: (id, status, error) =>
        set((s) => ({
          rooms: withRoom(s.rooms, id, (r) => ({
            ...r,
            status,
            error: error ?? (status === 'error' ? r.error : undefined),
          })),
        })),

      appendRoomMessage: (id, message) =>
        set((s) => ({
          rooms: withRoom(s.rooms, id, (r) => ({
            ...r,
            messages: [...r.messages, message],
          })),
        })),

      setRoomDirections: (id, directions, incisiveMoment) =>
        set((s) => ({
          rooms: withRoom(s.rooms, id, (r) => ({
            ...r,
            directions,
            incisiveMoment:
              incisiveMoment !== undefined ? incisiveMoment : r.incisiveMoment,
          })),
        })),

      appendRoomDirections: (id, directions, incisiveMoment) =>
        set((s) => ({
          rooms: withRoom(s.rooms, id, (r) => ({
            ...r,
            directions: [...r.directions, ...directions],
            incisiveMoment:
              incisiveMoment !== undefined ? incisiveMoment : r.incisiveMoment,
          })),
        })),

      setRoomTasteBench: (id, bench) =>
        set((s) => ({
          rooms: withRoom(s.rooms, id, (r) => ({ ...r, tasteBench: bench })),
        })),

      addRoomTasteRef: (id, ref) =>
        set((s) => ({
          rooms: withRoom(s.rooms, id, (r) => ({
            ...r,
            tasteBench: [...(r.tasteBench ?? []), ref],
          })),
        })),

      removeRoomTasteRef: (id, refId) =>
        set((s) => ({
          rooms: withRoom(s.rooms, id, (r) => ({
            ...r,
            tasteBench: (r.tasteBench ?? []).filter((t) => t.id !== refId),
          })),
        })),

      updateRoomTasteRef: (id, refId, patch) =>
        set((s) => ({
          rooms: withRoom(s.rooms, id, (r) => ({
            ...r,
            tasteBench: (r.tasteBench ?? []).map((t) =>
              t.id === refId ? { ...t, ...patch } : t,
            ),
          })),
        })),

      setRoomTasteNotes: (id, notes) =>
        set((s) => ({
          rooms: withRoom(s.rooms, id, (r) => ({ ...r, tasteNotes: notes })),
        })),

      setRoomChapter: (id, chapter, chapter1Memo, chapter2MovieId) =>
        set((s) => ({
          rooms: withRoom(s.rooms, id, (r) => ({
            ...r,
            currentChapter: chapter,
            chapter1Memo: chapter1Memo ?? r.chapter1Memo,
            chapter2MovieId: chapter2MovieId ?? r.chapter2MovieId,
          })),
        })),

      updateBeatPatch: (movieId, beatId, patch) =>
        set((s) => ({
          movies: withMovie(s.movies, movieId, (m) => ({
            ...m,
            beats: m.beats.map((b) => (b.id === beatId ? { ...b, ...patch } : b)),
          })),
        })),

      updateEdgeConnectorFrom: (movieId, fromBeatId, connector) =>
        set((s) => ({
          movies: withMovie(s.movies, movieId, (m) => ({
            ...m,
            edges: m.edges.map((e) =>
              e.fromId === fromBeatId ? { ...e, connector } : e,
            ),
          })),
        })),

      markCh2ProposalApplied: (roomId, proposalId) =>
        set((s) => ({
          rooms: withRoom(s.rooms, roomId, (r) => {
            const existing = r.ch2AppliedProposalIds ?? []
            if (existing.includes(proposalId)) return r
            return { ...r, ch2AppliedProposalIds: [...existing, proposalId] }
          }),
        })),

      setCh2ProposalFeedback: (roomId, proposalId, feedback) =>
        set((s) => ({
          rooms: withRoom(s.rooms, roomId, (r) => ({
            ...r,
            ch2ProposalFeedback: {
              ...(r.ch2ProposalFeedback ?? {}),
              [proposalId]: feedback,
            },
          })),
        })),

      addBeatWithContent: (movieId, afterBeatId, content) => {
        const newBeatId = nanoid()
        set((s) => ({
          movies: withMovie(s.movies, movieId, (m) => {
            const sorted = [...m.beats].sort((a, b) => a.order - b.order)
            const afterIdx = afterBeatId
              ? sorted.findIndex((b) => b.id === afterBeatId)
              : -1
            const newBeat: Beat = {
              id: newBeatId,
              title: content.title ?? 'New beat',
              summary: content.summary ?? '',
              subtext: content.subtext,
              characterIds: content.characterIds ?? [],
              order: 0,
              want: content.want,
              obstacle: content.obstacle,
              valueCharge: content.valueCharge,
              slotName: content.slotName,
              slotId: content.slotId,
            }
            const inserted = [
              ...sorted.slice(0, afterIdx + 1),
              newBeat,
              ...sorted.slice(afterIdx + 1),
            ]
            const renumbered = inserted.map((b, i) => ({ ...b, order: i }))
            return {
              ...m,
              beats: renumbered,
              edges: recomputeEdges(renumbered, m.edges),
            }
          }),
        }))
        return newBeatId
      },

      updateRoomDirection: (roomId, directionId, patch) =>
        set((s) => ({
          rooms: withRoom(s.rooms, roomId, (r) => ({
            ...r,
            directions: r.directions.map((d) =>
              d.id === directionId ? { ...d, ...patch } : d,
            ),
          })),
        })),

      addDevelopment: (dev) =>
        set((s) => ({
          developments: [dev, ...s.developments],
          selectedDevelopmentId: dev.id,
          selectedMovieId: null,
          selectedRoomId: null,
          selectedBeatId: null,
        })),

      deleteDevelopment: (id) =>
        set((s) => ({
          developments: s.developments.filter((d) => d.id !== id),
          selectedDevelopmentId:
            s.selectedDevelopmentId === id ? null : s.selectedDevelopmentId,
        })),

      setDevelopmentStatus: (id, status, error) =>
        set((s) => ({
          developments: withDevelopment(s.developments, id, (d) => ({
            ...d,
            status,
            error,
          })),
        })),

      appendDevelopmentMessage: (id, message) =>
        set((s) => ({
          developments: withDevelopment(s.developments, id, (d) => ({
            ...d,
            messages: [...d.messages, message],
          })),
        })),

      setSkeletonRecommendations: (id, recs) =>
        set((s) => ({
          developments: withDevelopment(s.developments, id, (d) => ({
            ...d,
            skeletonRecommendations: recs,
          })),
        })),

      setSelectedSkeleton: (id, skeletonId) =>
        set((s) => ({
          developments: withDevelopment(s.developments, id, (d) => ({
            ...d,
            skeletonId,
            currentSlotIndex: 0,
          })),
        })),

      setSlotOptions: (id, slotId, options) =>
        set((s) => ({
          developments: withDevelopment(s.developments, id, (d) => ({
            ...d,
            slotDecisions: {
              ...d.slotDecisions,
              [slotId]: {
                ...(d.slotDecisions[slotId] ?? { slotId, options: [] }),
                slotId,
                options,
              },
            },
          })),
        })),

      setSlotDecision: (id, slotId, selectedOptionId, userOverride) =>
        set((s) => ({
          developments: withDevelopment(s.developments, id, (d) => ({
            ...d,
            slotDecisions: {
              ...d.slotDecisions,
              [slotId]: {
                ...(d.slotDecisions[slotId] ?? { slotId, options: [] }),
                slotId,
                selectedOptionId,
                userOverride,
              },
            },
          })),
        })),

      advanceSlot: (id) =>
        set((s) => ({
          developments: withDevelopment(s.developments, id, (d) => ({
            ...d,
            currentSlotIndex: d.currentSlotIndex + 1,
          })),
        })),

      setDevelopmentResult: (id, movieId) =>
        set((s) => ({
          developments: withDevelopment(s.developments, id, (d) => ({
            ...d,
            resultMovieId: movieId,
            status: 'done' as DevelopmentStatus,
          })),
        })),
    }),
    { name: 'story-arc:v1' },
  ),
)

export function selectCurrentMovie(s: MoviesState): Movie | null {
  return s.movies.find((m) => m.id === s.selectedMovieId) ?? null
}

export function selectCurrentRoom(s: MoviesState): WritersRoomSession | null {
  return s.rooms.find((r) => r.id === s.selectedRoomId) ?? null
}

export function selectCurrentDevelopment(
  s: MoviesState,
): DevelopmentSession | null {
  return (
    s.developments.find((d) => d.id === s.selectedDevelopmentId) ?? null
  )
}
