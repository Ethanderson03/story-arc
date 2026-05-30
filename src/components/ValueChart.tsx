import { useMemo } from 'react'
import { useMoviesStore, selectCurrentMovie } from '../store/moviesStore'
import { VALUE_CHARGE_COLORS, type ValueCharge } from '../types'

const HEIGHT = 100
const PAD_X = 16
const PAD_Y = 14

export function ValueChart() {
  const movie = useMoviesStore(selectCurrentMovie)
  const selectedBeatId = useMoviesStore((s) => s.selectedBeatId)
  const selectBeat = useMoviesStore((s) => s.selectBeat)

  const sortedBeats = useMemo(() => {
    if (!movie) return []
    return [...movie.beats].sort((a, b) => a.order - b.order)
  }, [movie])

  if (!movie || sortedBeats.length === 0) return null

  const n = sortedBeats.length
  const width = Math.max(400, n * 60 + PAD_X * 2)
  const innerH = HEIGHT - PAD_Y * 2
  const yFor = (v: number) => PAD_Y + ((2 - v) / 4) * innerH
  const xFor = (i: number) =>
    n === 1 ? width / 2 : PAD_X + (i / (n - 1)) * (width - PAD_X * 2)

  const points = sortedBeats.map((b, i) => ({
    x: xFor(i),
    y: yFor((b.valueCharge ?? 0) as ValueCharge),
    beat: b,
    i,
  }))

  const linePath = points
    .map((p, i) => (i === 0 ? `M ${p.x},${p.y}` : `L ${p.x},${p.y}`))
    .join(' ')

  const areaPath =
    points.length > 0
      ? `${linePath} L ${points[points.length - 1].x},${yFor(0)} L ${points[0].x},${yFor(0)} Z`
      : ''

  return (
    <div className="border-t border-gray-200 bg-white">
      <div className="flex items-center justify-between px-4 py-1.5 border-b border-gray-100">
        <span className="text-xs uppercase tracking-wide text-gray-500">
          Value journey
        </span>
        <span className="text-[11px] text-gray-400 italic">
          McKee: every beat is a value shift. Flat = flat drama.
        </span>
      </div>
      <div className="overflow-x-auto">
        <svg
          width={width}
          height={HEIGHT}
          style={{ display: 'block' }}
          className="select-none"
        >
          {[-2, -1, 0, 1, 2].map((v) => (
            <g key={v}>
              <line
                x1={PAD_X}
                x2={width - PAD_X}
                y1={yFor(v)}
                y2={yFor(v)}
                stroke={v === 0 ? '#d1d5db' : '#f3f4f6'}
                strokeWidth={v === 0 ? 1 : 1}
                strokeDasharray={v === 0 ? '0' : '2 3'}
              />
              <text
                x={4}
                y={yFor(v) + 3}
                fontSize={9}
                fill="#9ca3af"
                fontFamily="ui-sans-serif, system-ui"
              >
                {v > 0 ? `+${v}` : v}
              </text>
            </g>
          ))}
          <path d={areaPath} fill="#3b82f6" fillOpacity={0.08} />
          <path
            d={linePath}
            fill="none"
            stroke="#3b82f6"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {points.map((p) => {
            const charge = (p.beat.valueCharge ?? 0) as ValueCharge
            const selected = p.beat.id === selectedBeatId
            return (
              <g
                key={p.beat.id}
                className="cursor-pointer"
                onClick={() => selectBeat(p.beat.id)}
              >
                <title>
                  {`${p.i + 1}. ${p.beat.title} (${charge > 0 ? '+' : ''}${charge})`}
                </title>
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={selected ? 7 : 5}
                  fill={VALUE_CHARGE_COLORS[charge]}
                  stroke={selected ? '#1f2937' : 'white'}
                  strokeWidth={selected ? 2 : 1.5}
                />
                <text
                  x={p.x}
                  y={HEIGHT - 2}
                  fontSize={9}
                  fill="#6b7280"
                  textAnchor="middle"
                  fontFamily="ui-sans-serif, system-ui"
                >
                  {p.i + 1}
                </text>
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}
