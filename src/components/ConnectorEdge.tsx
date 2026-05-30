import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  type EdgeProps,
} from '@xyflow/react'
import type { ConnectorType } from '../types'
import { CONNECTOR_TYPES } from '../types'
import { useMoviesStore, selectCurrentMovie } from '../store/moviesStore'

interface ConnectorEdgeData {
  connector: ConnectorType
  edgeId: string
  [key: string]: unknown
}

export function ConnectorEdge(props: EdgeProps) {
  const {
    id,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    data,
  } = props
  const d = (data ?? {}) as ConnectorEdgeData
  const [edgePath, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: 8,
  })

  const movie = useMoviesStore(selectCurrentMovie)
  const updateEdge = useMoviesStore((s) => s.updateEdge)

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd="url(#xy-edge__arrow)"
        style={{ stroke: '#6b7280', strokeWidth: 1.5 }}
      />
      <EdgeLabelRenderer>
        <div
          className="nodrag nopan"
          style={{
            position: 'absolute',
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            pointerEvents: 'all',
          }}
        >
          <select
            value={d.connector}
            onChange={(e) => {
              if (movie && d.edgeId) {
                updateEdge(movie.id, d.edgeId, e.target.value as ConnectorType)
              }
            }}
            className="text-xs bg-[#f0f0f0] border border-gray-300 rounded px-1.5 py-0.5 cursor-pointer hover:bg-white"
          >
            {CONNECTOR_TYPES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </EdgeLabelRenderer>
    </>
  )
}
