import { useMemo, useCallback } from 'react'
import {
  ReactFlow,
  Background,
  Controls,
  type Node,
  type Edge,
  type NodeMouseHandler,
} from '@xyflow/react'
import { BeatNode } from './BeatNode'
import { ConnectorEdge } from './ConnectorEdge'
import { useMoviesStore, selectCurrentMovie } from '../store/moviesStore'
import { STICKY_COLORS } from '../types'

const NODE_WIDTH = 240
const NODE_HEIGHT = 230
const VERTICAL_GAP = 100

const nodeTypes = { beat: BeatNode }
const edgeTypes = { connector: ConnectorEdge }

export function BeatCanvas() {
  const movie = useMoviesStore(selectCurrentMovie)
  const selectedBeatId = useMoviesStore((s) => s.selectedBeatId)
  const highlightedCharacterId = useMoviesStore(
    (s) => s.highlightedCharacterId,
  )
  const selectBeat = useMoviesStore((s) => s.selectBeat)

  const { nodes, edges } = useMemo(() => {
    if (!movie) return { nodes: [], edges: [] }

    const charById = new Map(movie.characters.map((c) => [c.id, c]))
    const sortedBeats = [...movie.beats].sort((a, b) => a.order - b.order)

    const nodes: Node[] = sortedBeats.map((b, i) => {
      const beatChars = b.characterIds
        .map((id) => charById.get(id))
        .filter((c): c is NonNullable<typeof c> => Boolean(c))

      const dimmed =
        highlightedCharacterId !== null &&
        !b.characterIds.includes(highlightedCharacterId)

      const highlightChar = highlightedCharacterId
        ? charById.get(highlightedCharacterId)
        : null
      const highlightColor = highlightChar
        ? STICKY_COLORS.find((c) => c.name === highlightChar.color)?.bg ?? null
        : null

      return {
        id: b.id,
        type: 'beat',
        position: { x: 0, y: i * (NODE_HEIGHT + VERTICAL_GAP) },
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
      }
    })

    const edges: Edge[] = movie.edges.map((e) => ({
      id: e.id,
      source: e.fromId,
      target: e.toId,
      type: 'connector',
      data: { connector: e.connector, edgeId: e.id },
    }))

    return { nodes, edges }
  }, [movie, selectedBeatId, highlightedCharacterId])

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
      <Background gap={16} color="#d1d5db" />
      <Controls showInteractive={false} />
    </ReactFlow>
  )
}
