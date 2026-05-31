import { Handle, Position, type NodeProps } from '@xyflow/react'
import type { Character, ValueCharge } from '../types'
import { STICKY_COLORS, VALUE_CHARGE_COLORS } from '../types'

export interface BeatNodeData {
  title: string
  summary: string
  want: string
  subtext: string
  slotName?: string
  valueCharge: ValueCharge
  characters: Character[]
  dimmed: boolean
  selected: boolean
  [key: string]: unknown
}

export function BeatNode({ data }: NodeProps) {
  const d = data as BeatNodeData
  const primary = d.characters[0]
  const primaryColor = primary
    ? STICKY_COLORS.find((c) => c.name === primary.color) ?? STICKY_COLORS[0]
    : STICKY_COLORS[0]

  const charge = d.valueCharge ?? 0
  const chargeColor = VALUE_CHARGE_COLORS[charge]

  return (
    <div
      // Width is fixed for a consistent column; height is content-driven.
      // BeatCanvas's LayoutReflow reads each node's measured height after
      // render and reflows the y-positions so cards never overlap regardless
      // of how much summary/subtext a beat carries.
      className="relative w-[240px] rounded-md shadow-md flex transition-opacity"
      style={{
        backgroundColor: primaryColor.bg,
        border: d.selected
          ? `2px solid #1f2937`
          : `1px solid ${primaryColor.border}`,
        opacity: d.dimmed ? 0.35 : 1,
        boxShadow: d.selected
          ? '0 4px 12px rgba(0,0,0,0.2)'
          : '0 2px 4px rgba(0,0,0,0.1)',
      }}
    >
      <Handle type="target" position={Position.Top} />
      <div
        className="flex-shrink-0 w-1.5 rounded-l-md"
        style={{ backgroundColor: chargeColor }}
        title={`Value: ${charge > 0 ? '+' : ''}${charge}`}
      />
      <div className="flex-1 p-3 flex flex-col min-w-0">
        {d.slotName && (
          <div className="text-[9px] uppercase tracking-wide text-gray-500 font-semibold mb-0.5 truncate">
            {d.slotName}
          </div>
        )}
        <div className="font-medium text-sm leading-snug">{d.title}</div>
        {d.want && (
          <div className="text-[11px] italic text-gray-600 mt-0.5 leading-snug">
            wants: {d.want}
          </div>
        )}
        <div className="mt-1.5 text-xs text-gray-700 leading-snug whitespace-pre-wrap">
          {d.summary}
        </div>
        {d.subtext && (
          <div className="mt-1.5 text-[11px] italic text-gray-500 leading-snug border-l-2 border-gray-300 pl-1.5 whitespace-pre-wrap">
            {d.subtext}
          </div>
        )}
        {d.characters.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {d.characters.map((c) => {
              const color = STICKY_COLORS.find((cc) => cc.name === c.color)
              return (
                <span
                  key={c.id}
                  className="text-[10px] px-1.5 py-0.5 rounded-full border"
                  style={{
                    backgroundColor: color?.bg ?? '#fff',
                    borderColor: color?.border ?? '#999',
                  }}
                >
                  {c.name}
                </span>
              )
            })}
          </div>
        )}
      </div>
      <Handle type="source" position={Position.Bottom} />
    </div>
  )
}
