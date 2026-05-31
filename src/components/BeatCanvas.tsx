import { useMemo, useCallback, useEffect } from 'react'
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  useNodesState,
  useReactFlow,
  useStore,
  type Node,
  type Edge,
  type NodeMouseHandler,
} from '@xyflow/react'
import { BeatNode } from './BeatNode'
import { ConnectorEdge } from './ConnectorEdge'
import { useMoviesStore, selectCurrentMovie } from '../store/moviesStore'
import { STICKY_COLORS } from '../types'

const NODE_WIDTH = 240
// Used only as a first-render estimate before React Flow has measured each
// card. The real heights replace it on the next layout pass.
const ESTIMATED_HEIGHT = 280
// Vertical breathing room between cards. Tuned so the Therefore / But /
// However / Meanwhile edge label sits cleanly between two cards.
const VERTICAL_GAP = 90

const nodeTypes = { beat: BeatNode }
const edgeTypes = { connector: ConnectorEdge }

/**
 * Reads each node's measured height from the React Flow store and rewrites
 * the y-positions so cards stack with VERTICAL_GAP between them regardless of
 * content length. Runs as a child of <ReactFlow> so the store hooks are in
 * context.
 */
function LayoutReflow({ beatOrder }: { beatOrder: string[] }) {
  const { setNodes } = useReactFlow()

  // Build a signature of (id, measuredHeight) in beat order. This recomputes
  // on every store update; the effect below only fires when the signature
  // actually changes value (React's referential equality on the string).
  const heightsSig = useStore((s) => {
    return beatOrder
      .map((id) => {
        const n = s.nodeLookup.get(id)
        const h = n?.measured?.height ?? 0
        return `${id}:${h}`
      })
      .join('|')
  })

  useEffect(() => {
    if (beatOrder.length === 0 || heightsSig === '') return

    const heightById = new Map<string, number>()
    for (const part of heightsSig.split('|')) {
      const idx = part.lastIndexOf(':')
      if (idx < 0) continue
      const id = part.slice(0, idx)
      const h = parseInt(part.slice(idx + 1), 10) || ESTIMATED_HEIGHT
      heightById.set(id, h)
    }

    let y = 0
    const yById = new Map<string, number>()
    for (const id of beatOrder) {
      yById.set(id, y)
      y += (heightById.get(id) ?? ESTIMATED_HEIGHT) + VERTICAL_GAP
    }

    setNodes((curr) =>
      curr.map((n) => {
        const newY = yById.get(n.id)
        if (newY === undefined || n.position.y === newY) return n
        return { ...n, position: { x: n.position.x, y: newY } }
      }),
    )
  }, [heightsSig, beatOrder, setNodes])

  return null
}

function BeatCanvasInner() {
  const movie = useMoviesStore(selectCurrentMovie)
  const selectedBeatId = useMoviesStore((s) => s.selectedBeatId)
  const highlightedCharacterId = useMoviesStore(
    (s) => s.highlightedCharacterId,
  )
  const selectBeat = useMoviesStore((s) => s.selectBeat)

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([])

  const sortedBeats = useMemo(() => {
    if (!movie) return []
    return [...movie.beats].sort((a, b) => a.order - b.order)
  }, [movie])

  const beatOrder = useMemo(() => sortedBeats.map((b) => b.id), [sortedBeats])

  // Sync node data when beats / selection / highlight change. Preserves any
  // y-position LayoutReflow has already computed for an existing beat so a
  // selection toggle doesn't trigger a layout flicker.
  useEffect(() => {
    if (!movie) {
      setNodes([])
      return
    }
    const charById = new Map(movie.characters.map((c) => [c.id, c]))
    const highlightChar = highlightedCharacterId
      ? charById.get(highlightedCharacterId)
      : null
    const highlightColor = highlightChar
      ? STICKY_COLORS.find((c) => c.name === highlightChar.color)?.bg ?? null
      : null

    setNodes((curr) => {
      const posById = new Map(curr.map((n) => [n.id, n.position]))
      let estY = 0
      return sortedBeats.map((b) => {
        const beatChars = b.characterIds
          .map((id) => charById.get(id))
          .filter((c): c is NonNullable<typeof c> => Boolean(c))

        const dimmed =
          highlightedCharacterId !== null &&
          !b.characterIds.includes(highlightedCharacterId)

        const existingPos = posById.get(b.id)
        const position = existingPos ?? { x: 0, y: estY }
        estY += ESTIMATED_HEIGHT + VERTICAL_GAP

        return {
          id: b.id,
          type: 'beat',
          position,
          width: NODE_WIDTH,
          data: {
            title: b.title,
            summary: b.summary,
            want: b.want ?? '',
            subtext: b.subtext ?? '',
            slotName: b.slotName,
            valueCharge: b.valueCharge ?? 0,
            characters: beatChars,
            dimmed,
            selected: b.id === selectedBeatId,
            highlightColor,
          },
        } as Node
      })
    })
  }, [movie, sortedBeats, selectedBeatId, highlightedCharacterId, setNodes])

  const edges = useMemo<Edge[]>(() => {
    if (!movie) return []
    return movie.edges.map((e) => ({
      id: e.id,
      source: e.fromId,
      target: e.toId,
      type: 'connector',
      data: { connector: e.connector, edgeId: e.id },
    }))
  }, [movie])

  const onNodeClick = useCallback<NodeMouseHandler>(
    (_, node) => {
      selectBeat(node.id)
    },
    [selectBeat],
  )

  const onPaneClick = useCallback(() => {
    selectBeat(null)
  }, [selectBeat])

  if (!movie) {
    return (
      <div className="h-full flex items-center justify-center text-gray-500">
        <div className="text-center">
          <div className="text-lg font-medium mb-2">No movie selected</div>
          <div className="text-sm">
            Create a new beat map from the sidebar to get started.
          </div>
        </div>
      </div>
    )
  }

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      onNodesChange={onNodesChange}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodeClick={onNodeClick}
      onPaneClick={onPaneClick}
      fitView
      fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
      nodesDraggable={false}
      nodesConnectable={false}
      edgesFocusable={false}
      proOptions={{ hideAttribution: true }}
    >
      <LayoutReflow beatOrder={beatOrder} />
      <Background gap={16} color="#d1d5db" />
      <Controls showInteractive={false} />
    </ReactFlow>
  )
}

export function BeatCanvas() {
  return (
    <ReactFlowProvider>
      <BeatCanvasInner />
    </ReactFlowProvider>
  )
}
