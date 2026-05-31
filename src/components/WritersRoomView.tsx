import { useEffect, useMemo, useRef, useState } from 'react'
import { nanoid } from 'nanoid'
import {
  useMoviesStore,
  selectCurrentRoom,
} from '../store/moviesStore'
import { runRoom, runFeedbackRound } from '../api/writersRoom'
import {
  runPhase0PickSkeleton,
  runPhase1Slot,
  runPhase2Compile,
  runSlotFeedbackRound,
} from '../api/development'
import { generateTasteBench } from '../api/tasteBench'
import { generateHandoffMemo } from '../api/chapter2'
import { runGapAudit } from '../api/editorReview'
import { downloadRoomMarkdown } from '../lib/markdown'
import {
  ChapterBeatList,
  Chapter2Input,
  RewriteCard,
  RewriteSendBackPanel,
  useChapter2Controller,
} from './Chapter2Panel'
import { RoomMessageBubble } from './RoomMessageBubble'
import { DirectionCard } from './DirectionCard'
import { PERSONAS, PERSONAS_BY_ID, type PersonaId } from '../personas'
import { SKELETONS, SKELETONS_BY_ID } from '../skeletons'
import type {
  BeatRewriteProposal,
  DevelopmentSession,
  PlotDirection,
  RoomMessage,
  SlotOption,
  TasteReference,
  ValueCharge,
  WritersRoomSession,
} from '../types'
import { VALUE_CHARGE_COLORS } from '../types'

export function WritersRoomView() {
  const room = useMoviesStore(selectCurrentRoom)
  const developments = useMoviesStore((s) => s.developments)
  const movies = useMoviesStore((s) => s.movies)
  const setRoomStatus = useMoviesStore((s) => s.setRoomStatus)
  const appendRoomMessage = useMoviesStore((s) => s.appendRoomMessage)
  const setRoomDirections = useMoviesStore((s) => s.setRoomDirections)
  const setRoomTasteBench = useMoviesStore((s) => s.setRoomTasteBench)

  const scrollRef = useRef<HTMLDivElement>(null)
  const startedRef = useRef<string | null>(null)
  const benchStartedRef = useRef<string | null>(null)

  // Chapter 2 state — only meaningful when room.currentChapter === 2
  const ch2Movie = useMemo(() => {
    if (!room || (room.currentChapter ?? 1) < 2) return null
    return movies.find((m) => m.id === room.chapter2MovieId) ?? null
  }, [room, movies])
  const ch2 = useChapter2Controller(ch2Movie ?? ({ id: '__noop', beats: [], edges: [], characters: [] } as unknown as import('../types').Movie))
  const inChapter2 = Boolean(ch2Movie)

  // Find the most recent active development for this room
  const activeDev = useMemo<DevelopmentSession | null>(() => {
    if (!room) return null
    const inRoom = developments.filter((d) => d.roomId === room.id)
    if (inRoom.length === 0) return null
    // Prefer the most recently created one
    return inRoom.sort((a, b) => b.createdAt - a.createdAt)[0]
  }, [developments, room])

  // Merge room + dev messages by createdAt for the unified chat
  const mergedMessages = useMemo<RoomMessage[]>(() => {
    if (!room) return []
    const all = [...room.messages, ...(activeDev?.messages ?? [])]
    return all.sort((a, b) => a.createdAt - b.createdAt)
  }, [room, activeDev])

  // Auto-scroll: aggressive when room is actively running, polite otherwise.
  // During a debate / feedback round you almost always want to follow the
  // stream; if you're idle, don't yank the user away from history.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const devStatus = activeDev?.status ?? ''
    const roomStatus = room?.status ?? ''
    const isRunning =
      devStatus === 'phase0_debating' ||
      devStatus === 'phase1_debating' ||
      devStatus === 'phase2_compiling' ||
      roomStatus === 'running_takes' ||
      roomStatus === 'running_provocateur' ||
      roomStatus === 'running_showrunner'

    if (isRunning) {
      el.scrollTop = el.scrollHeight
      return
    }
    const distanceFromBottom = el.scrollHeight - (el.scrollTop + el.clientHeight)
    if (distanceFromBottom < 250) {
      el.scrollTop = el.scrollHeight
    }
  }, [mergedMessages.length, activeDev?.status, room?.status])

  // Generate the taste bench when missing — for both new and existing rooms
  useEffect(() => {
    if (!room) return
    if (room.tasteBench && room.tasteBench.length > 0) return
    if (benchStartedRef.current === room.id) return
    benchStartedRef.current = room.id
    generateTasteBench(room.seed, { tasteNotes: room.tasteNotes })
      .then((bench) => setRoomTasteBench(room.id, bench))
      .catch((e) => {
        // Non-fatal — the room still works without a bench
        console.warn('Taste bench generation failed:', e)
      })
  }, [room?.id, room?.tasteBench, setRoomTasteBench])

  // Kick off phase A (writers room) on first open
  useEffect(() => {
    if (!room) return
    if (room.status !== 'idle' || room.messages.length > 0) return
    if (startedRef.current === room.id) return
    startedRef.current = room.id
    runRoom(
      room.seed,
      {
        onStatus: (status, error) => setRoomStatus(room.id, status, error),
        onMessage: (msg) => appendRoomMessage(room.id, msg),
        onDirections: (dirs, incisive) =>
          setRoomDirections(room.id, dirs, incisive),
      },
      { bench: room.tasteBench, notes: room.tasteNotes },
    )
  }, [room, setRoomStatus, appendRoomMessage, setRoomDirections])

  if (!room) return null

  // Find the most-recent message that should host the proposal cluster
  // (= where cards render + the Send-back panel attaches).
  // Priority: overhaul_summary > any non-overhaul-cache message with proposals.
  // Per-issue overhaul cache messages (overhaulIssueKey set) do NOT host the
  // cluster — their proposals are aggregated onto the summary instead.
  const latestProposalMsgId = inChapter2
    ? (() => {
        for (let i = mergedMessages.length - 1; i >= 0; i--) {
          const mm = mergedMessages[i]
          if (mm.kind === 'overhaul_summary') return mm.id
        }
        for (let i = mergedMessages.length - 1; i >= 0; i--) {
          const mm = mergedMessages[i]
          if (mm.overhaulIssueKey) continue
          if (ch2.proposalsByMsgId[mm.id]) return mm.id
        }
        return null
      })()
    : null

  const renderMessageItem = (m: RoomMessage) => {
    const isLatestCluster = m.id === latestProposalMsgId
    const isOverhaulCacheMsg = Boolean(m.overhaulIssueKey)

    // For overhaul_summary: aggregate proposals from per-issue cache messages
    // in the session (since the summary itself no longer carries them).
    let summaryProposals: BeatRewriteProposal[] | undefined
    if (inChapter2 && m.kind === 'overhaul_summary') {
      const summaryIdx = mergedMessages.findIndex((mm) => mm.id === m.id)
      let sessionStart = -1
      for (let i = summaryIdx - 1; i >= 0; i--) {
        const mm = mergedMessages[i]
        if (
          mm.kind === 'overhaul_divider' &&
          mm.text?.startsWith('Overhaul —')
        ) {
          sessionStart = i
          break
        }
      }
      if (sessionStart >= 0) {
        const session = mergedMessages.slice(sessionStart, summaryIdx)
        summaryProposals = session.flatMap((mm) => mm.proposals ?? [])
      }
    }

    // Decide which proposals (if any) render as cards under THIS message:
    //   - overhaul_summary  → all aggregated session proposals
    //   - overhaul cache msg → none (we don't want the cards scattered
    //     through the debate; they're consolidated under the summary)
    //   - everything else → its own attached proposals (regular Ch 2 flow)
    let proposalsToRender: BeatRewriteProposal[] | undefined
    if (m.kind === 'overhaul_summary') {
      proposalsToRender = summaryProposals
    } else if (!isOverhaulCacheMsg) {
      proposalsToRender = inChapter2 ? ch2.proposalsByMsgId[m.id] : undefined
    }

    const unappliedCount =
      m.kind === 'overhaul_summary' && summaryProposals
        ? summaryProposals.filter((p) => !ch2.appliedProposals.has(p.id)).length
        : undefined
    const totalProposalCount =
      m.kind === 'overhaul_summary' ? summaryProposals?.length ?? 0 : undefined
    const onApproveAll =
      m.kind === 'overhaul_summary' &&
      summaryProposals &&
      summaryProposals.length > 0
        ? () => ch2.applyManyProposals(summaryProposals!)
        : undefined
    return (
      <div key={m.id}>
        <RoomMessageBubble
          message={m}
          onRunOverhaul={inChapter2 ? ch2.overhaul : undefined}
          overhaulRunning={ch2.running}
          onApproveAllOverhaul={onApproveAll}
          unappliedCount={unappliedCount}
          totalProposalCount={totalProposalCount}
        />
        {proposalsToRender && proposalsToRender.length > 0 && ch2Movie && (
          <div className="space-y-2 mb-4 ml-10">
            {proposalsToRender.map((p) => (
              <RewriteCard
                key={p.id}
                proposal={p}
                movie={ch2Movie}
                applied={ch2.appliedProposals.has(p.id)}
                onApply={() => ch2.applyProposal(p)}
                feedback={ch2.feedbackByProposal[p.id] ?? {}}
                onFeedbackChange={(f) => ch2.setProposalFeedback(p.id, f)}
              />
            ))}
            {isLatestCluster && (
              <RewriteSendBackPanel
                proposals={proposalsToRender}
                feedbackByProposal={ch2.feedbackByProposal}
                onSend={(composed) => {
                  const beatIds = new Set<string>()
                  proposalsToRender!.forEach((p) => {
                    if (p.beatId) beatIds.add(p.beatId)
                    p.patches?.forEach((pp) => beatIds.add(pp.beatId))
                  })
                  ch2.send(composed, Array.from(beatIds))
                }}
                running={ch2.running}
              />
            )}
          </div>
        )}
      </div>
    )
  }

  // Group messages by chapter, with Ch 1 collapsible when we've moved on
  const renderMessages = () => {
    if (!inChapter2) {
      return mergedMessages.map(renderMessageItem)
    }
    const ch1Messages = mergedMessages.filter((m) => (m.chapter ?? 1) === 1)
    const ch2Messages = mergedMessages.filter((m) => (m.chapter ?? 1) === 2)
    return (
      <>
        <details className="group mb-4">
          <summary className="cursor-pointer list-none">
            <div className="flex items-center gap-2 py-2 px-3 -mx-3 rounded hover:bg-gray-50">
              <span className="text-gray-400 group-open:rotate-90 transition-transform">
                ▸
              </span>
              <span className="text-xs uppercase tracking-wide font-semibold text-gray-500">
                Chapter 1 — Build
              </span>
              <span className="text-[11px] text-gray-400">
                ({ch1Messages.length + 1} entries — click to expand)
              </span>
            </div>
          </summary>
          <div className="pl-2 border-l-2 border-gray-200 ml-1 mt-2">
            <SeedBubble seed={room.seed} />
            {ch1Messages.map(renderMessageItem)}
          </div>
        </details>
        {ch2Messages.map(renderMessageItem)}
      </>
    )
  }

  return (
    <div className="flex-1 flex min-w-0 bg-white">
      <div className="flex-1 flex flex-col min-w-0">
        <RoomHeader room={room} activeDev={activeDev} />

        <div ref={scrollRef} className="flex-1 overflow-y-auto px-6 py-4">
          <div className="max-w-2xl mx-auto">
            {/* Seed bubble lives inside the Ch 1 collapse when in Ch 2,
                otherwise at the top */}
            {!inChapter2 && <SeedBubble seed={room.seed} />}
            {renderMessages()}

            {/* Phase A: directions list, drawing-board feedback */}
            {!activeDev && room.directions.length > 0 && (
              <DirectionsByRound room={room} />
            )}
            {!activeDev && room.directions.length > 0 && room.status === 'done' && (
              <DrawingBoardPanel room={room} />
            )}

            {/* Phase A status while running */}
            {!activeDev && isPhaseARunning(room.status) && (
              <StatusLine
                label={statusLabelForRoom(room.status)}
                latestMessage={lastNonSystem(mergedMessages)}
              />
            )}

            {/* Phase B: skeleton picker / slot debate / compile */}
            {activeDev && (
              <DevelopmentInline
                dev={activeDev}
                room={room}
                latestMessage={lastNonSystem(mergedMessages)}
              />
            )}
          </div>
        </div>

        {/* Chapter 2 input — pinned at the bottom of the chat area when active */}
        {inChapter2 && ch2Movie && (
          <Chapter2Input
            movie={ch2Movie}
            scopeIds={ch2.scopeIds}
            onClearScope={ch2.clearScope}
            onSend={ch2.send}
            onAskEli={ch2.askEli}
            onPressureTest={ch2.pressureTest}
            running={ch2.running}
          />
        )}
      </div>

      {/* Right rail switches based on phase */}
      <RightRail
        room={room}
        activeDev={activeDev}
        inChapter2={inChapter2}
        ch2Movie={ch2Movie}
        ch2Scope={ch2.scopeIds}
        onCh2ToggleScope={ch2.toggleScope}
      />
    </div>
  )
}

/* ---------------- Header ---------------- */

function RoomHeader({
  room,
  activeDev,
}: {
  room: WritersRoomSession
  activeDev: DevelopmentSession | null
}) {
  const skeleton = activeDev?.skeletonId
    ? SKELETONS_BY_ID[activeDev.skeletonId]
    : null
  return (
    <div className="px-4 py-3 border-b border-gray-200 bg-white flex items-start justify-between gap-4">
      <div className="min-w-0">
        <div className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold">
          Writers room
          {activeDev && skeleton ? ` · ${skeleton.name}` : activeDev ? ' · developing' : ''}
        </div>
        <div className="text-sm font-medium text-gray-900 truncate">
          {activeDev ? activeDev.directionSnapshot.title : truncate(room.seed, 90)}
        </div>
        {activeDev && (
          <div className="text-[11px] text-gray-500 truncate">
            From seed: "{truncate(room.seed, 90)}"
          </div>
        )}
      </div>
      <div className="flex items-center gap-2 flex-shrink-0">
        <button
          onClick={() => downloadRoomMarkdown(room)}
          className="text-[11px] text-gray-600 hover:text-gray-900 border border-gray-300 rounded px-2 py-1 hover:bg-gray-50"
          title="Download this room (seed, transcript, directions) as Markdown"
        >
          ↓ Export .md
        </button>
        <PersonaStrip />
      </div>
    </div>
  )
}

function PersonaStrip() {
  return (
    <div className="flex gap-1 flex-shrink-0">
      {PERSONAS.map((p) => (
        <div
          key={p.id}
          className="w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-semibold"
          style={{ backgroundColor: p.bg, color: p.color }}
          title={`${p.name} — ${p.tagline}`}
        >
          {p.initials}
        </div>
      ))}
    </div>
  )
}

/* ---------------- Right rail ---------------- */

function RightRail({
  room,
  activeDev,
  inChapter2,
  ch2Movie,
  ch2Scope,
  onCh2ToggleScope,
}: {
  room: WritersRoomSession
  activeDev: DevelopmentSession | null
  inChapter2: boolean
  ch2Movie: import('../types').Movie | null
  ch2Scope: string[]
  onCh2ToggleScope: (id: string) => void
}) {
  const [collapsed, setCollapsed] = useState(false)
  const [tasteOpen, setTasteOpen] = useState(true)
  const [primaryOpen, setPrimaryOpen] = useState(true)

  if (collapsed) {
    return (
      <div className="w-10 border-l border-gray-200 bg-gray-50 flex flex-col items-center py-2">
        <button
          onClick={() => setCollapsed(false)}
          className="text-gray-500 hover:text-gray-900 text-sm p-1"
          title="Expand right rail"
        >
          ◀
        </button>
        <div className="mt-3 text-[9px] uppercase tracking-wider text-gray-400 vertical-text" style={{ writingMode: 'vertical-rl' }}>
          {inChapter2 ? 'Beats · Taste' : 'Cast · Taste'}
        </div>
      </div>
    )
  }

  const primaryLabel = inChapter2 && ch2Movie
    ? 'Beats'
    : activeDev?.skeletonId
      ? 'Slots'
      : 'The room'

  return (
    <div className="w-72 border-l border-gray-200 bg-gray-50 flex flex-col flex-shrink-0 min-h-0">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-gray-200">
        <div className="text-[10px] uppercase tracking-wide text-gray-400 font-semibold">
          Side panel
        </div>
        <button
          onClick={() => setCollapsed(true)}
          className="text-gray-400 hover:text-gray-700 text-xs"
          title="Collapse right rail"
        >
          ▶
        </button>
      </div>
      <TasteBenchPanel room={room} open={tasteOpen} onToggle={() => setTasteOpen((o) => !o)} />
      <div className="flex-1 min-h-0 border-t border-gray-200 flex flex-col">
        <button
          onClick={() => setPrimaryOpen((o) => !o)}
          className="px-3 py-2 text-[10px] uppercase tracking-wide text-gray-500 font-semibold flex items-center justify-between hover:bg-gray-100 flex-shrink-0"
        >
          <span>{primaryLabel}</span>
          <span className="text-gray-400 normal-case">{primaryOpen ? '▾' : '▸'}</span>
        </button>
        {primaryOpen && (
          <div className="flex-1 min-h-0">
            {inChapter2 && ch2Movie ? (
              <ChapterBeatList
                movie={ch2Movie}
                scopeIds={ch2Scope}
                onToggleScope={onCh2ToggleScope}
              />
            ) : activeDev?.skeletonId ? (
              <SlotTracker dev={activeDev} />
            ) : (
              <RoomCastRail />
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function TasteBenchPanel({
  room,
  open,
  onToggle,
}: {
  room: WritersRoomSession
  open: boolean
  onToggle: () => void
}) {
  const setTasteBench = useMoviesStore((s) => s.setRoomTasteBench)
  const addRef = useMoviesStore((s) => s.addRoomTasteRef)
  const removeRef = useMoviesStore((s) => s.removeRoomTasteRef)
  const updateRef = useMoviesStore((s) => s.updateRoomTasteRef)
  const setNotes = useMoviesStore((s) => s.setRoomTasteNotes)

  const collapsed = !open
  const [newTitle, setNewTitle] = useState('')
  const [regenerating, setRegenerating] = useState(false)
  const bench = room.tasteBench ?? []

  const handleAdd = () => {
    if (!newTitle.trim()) return
    addRef(room.id, {
      id: nanoid(),
      title: newTitle.trim(),
      medium: 'film',
      relevance: '',
      dimensions: [],
      source: 'user',
      starred: true,
    })
    setNewTitle('')
  }

  const handleRegenerate = async () => {
    setRegenerating(true)
    try {
      const fresh = await generateTasteBench(room.seed, {
        tasteNotes: room.tasteNotes,
      })
      // Keep user-added references; replace eli-sourced ones
      const userKept = bench.filter((r) => r.source === 'user')
      setTasteBench(room.id, [...userKept, ...fresh])
    } catch (e) {
      console.warn('Regenerate failed', e)
    } finally {
      setRegenerating(false)
    }
  }

  const sorted = [...bench].sort((a, b) => {
    if (a.starred && !b.starred) return -1
    if (!a.starred && b.starred) return 1
    return 0
  })

  return (
    <div className="border-b border-gray-200 flex flex-col flex-shrink-0">
      <button
        onClick={onToggle}
        className="px-3 py-2 text-[10px] uppercase tracking-wide text-gray-500 font-semibold flex items-center justify-between hover:bg-gray-100"
      >
        <span>Taste bench ({bench.length})</span>
        <span className="text-gray-400 normal-case">{collapsed ? '▸' : '▾'}</span>
      </button>
      {!collapsed && (
        <div className="px-3 pb-3 max-h-[60vh] overflow-y-auto">
          {bench.length === 0 && (
            <div className="text-[11px] text-gray-400 italic py-1">
              Eli is curating comparables…
            </div>
          )}
          <div className="space-y-1.5">
            {sorted.map((r) => (
              <TasteRefRow
                key={r.id}
                refItem={r}
                onToggleStar={() =>
                  updateRef(room.id, r.id, { starred: !r.starred })
                }
                onRemove={() => removeRef(room.id, r.id)}
              />
            ))}
          </div>

          <div className="mt-3 flex gap-1">
            <input
              className="flex-1 text-[11px] border border-gray-300 rounded px-2 py-1 bg-white focus:outline-none focus:border-gray-500"
              placeholder="Add a reference (e.g. Mike Leigh, Another Year)"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAdd()
              }}
            />
            <button
              onClick={handleAdd}
              disabled={!newTitle.trim()}
              className="text-[11px] bg-gray-900 text-white rounded px-2 py-1 hover:bg-gray-700 disabled:bg-gray-300"
            >
              Add
            </button>
          </div>

          <div className="mt-2">
            <textarea
              className="w-full text-[11px] border border-gray-200 rounded px-2 py-1 bg-white resize-none focus:outline-none focus:border-gray-400"
              rows={2}
              placeholder="Pin a taste note (e.g. 'feel like Mike Leigh, never like Cameron Crowe')"
              value={room.tasteNotes ?? ''}
              onChange={(e) => setNotes(room.id, e.target.value)}
            />
          </div>

          <button
            onClick={handleRegenerate}
            disabled={regenerating}
            className="mt-2 w-full text-[11px] text-gray-600 hover:text-gray-900 underline disabled:text-gray-300"
          >
            {regenerating
              ? 'Regenerating…'
              : 'Regenerate Eli’s picks (keep your additions)'}
          </button>
        </div>
      )}
    </div>
  )
}

function TasteRefRow({
  refItem,
  onToggleStar,
  onRemove,
}: {
  refItem: TasteReference
  onToggleStar: () => void
  onRemove: () => void
}) {
  return (
    <div className="group text-[11px] border border-gray-200 rounded p-1.5 bg-white">
      <div className="flex items-start gap-1.5">
        <button
          onClick={onToggleStar}
          className={`flex-shrink-0 leading-none ${refItem.starred ? 'text-amber-500' : 'text-gray-300 hover:text-gray-500'}`}
          title={refItem.starred ? 'Pinned reference' : 'Pin this reference'}
        >
          {refItem.starred ? '★' : '☆'}
        </button>
        <div className="flex-1 min-w-0">
          <div className="font-medium text-gray-800 leading-snug">
            {refItem.title}
          </div>
          {refItem.relevance && (
            <div className="text-gray-500 leading-snug mt-0.5">
              {refItem.relevance}
            </div>
          )}
          {refItem.dimensions.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1">
              {refItem.dimensions.map((d) => (
                <span
                  key={d}
                  className="text-[9px] bg-gray-100 text-gray-600 px-1 py-0.5 rounded"
                >
                  {d}
                </span>
              ))}
            </div>
          )}
        </div>
        <button
          onClick={onRemove}
          className="flex-shrink-0 text-gray-300 hover:text-red-500 opacity-0 group-hover:opacity-100"
          title="Remove"
        >
          ×
        </button>
      </div>
      {refItem.source === 'user' && (
        <div className="text-[9px] text-gray-400 italic mt-0.5">
          Added by you
        </div>
      )}
    </div>
  )
}

function RoomCastRail() {
  return (
    <div className="p-3 flex flex-col gap-2 overflow-y-auto">
      <div className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold mb-1">
        The room
      </div>
      {PERSONAS.map((p) => (
        <div
          key={p.id}
          className="border border-gray-200 rounded bg-white p-2 flex items-start gap-2"
        >
          <div
            className="w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-semibold flex-shrink-0"
            style={{ backgroundColor: p.bg, color: p.color }}
          >
            {p.initials}
          </div>
          <div className="min-w-0">
            <div
              className="text-xs font-semibold"
              style={{ color: p.color }}
            >
              {p.name}
            </div>
            <div className="text-[10px] uppercase tracking-wide text-gray-400">
              {p.archetype}
            </div>
            <div className="text-[11px] text-gray-600 leading-snug mt-0.5">
              {p.tagline}
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}

/* ---------------- Phase A helpers ---------------- */

function SeedBubble({ seed }: { seed: string }) {
  return (
    <div className="mb-6">
      <div className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold mb-1.5">
        The writer drops a seed
      </div>
      <div className="bg-gray-900 text-white text-sm rounded-lg px-4 py-3 whitespace-pre-wrap leading-relaxed">
        {seed}
      </div>
    </div>
  )
}

function DirectionsByRound({ room }: { room: WritersRoomSession }) {
  const grouped = useMemo(() => {
    const byRound = new Map<number, PlotDirection[]>()
    for (const d of room.directions) {
      const r = d.round ?? 1
      if (!byRound.has(r)) byRound.set(r, [])
      byRound.get(r)!.push(d)
    }
    return [...byRound.entries()].sort((a, b) => b[0] - a[0])
  }, [room.directions])

  const latestRound = grouped[0]?.[0] ?? 1

  return (
    <div className="mt-6 space-y-6">
      {grouped.map(([round, dirs]) => {
        const isLatest = round === latestRound
        const content = (
          <div className="space-y-3 mt-2">
            {dirs.map((d) => (
              <DirectionCard key={d.id} room={room} direction={d} />
            ))}
          </div>
        )
        if (isLatest) {
          return (
            <div key={round}>
              <div className="text-xs uppercase tracking-wide text-gray-500 font-semibold">
                {grouped.length > 1
                  ? `Round ${round} directions`
                  : 'Plot directions'}{' '}
                ({dirs.length})
              </div>
              {content}
            </div>
          )
        }
        return (
          <details key={round} className="group">
            <summary className="cursor-pointer text-xs uppercase tracking-wide text-gray-400 font-semibold hover:text-gray-600">
              Round {round} directions ({dirs.length}) — earlier
            </summary>
            {content}
          </details>
        )
      })}
    </div>
  )
}

function DrawingBoardPanel({ room }: { room: WritersRoomSession }) {
  const [feedback, setFeedback] = useState('')
  const [running, setRunning] = useState(false)
  const setRoomStatus = useMoviesStore((s) => s.setRoomStatus)
  const appendRoomMessage = useMoviesStore((s) => s.appendRoomMessage)
  const appendRoomDirections = useMoviesStore((s) => s.appendRoomDirections)

  const latestRound = useMemo(() => {
    if (room.directions.length === 0) return 1
    return Math.max(...room.directions.map((d) => d.round ?? 1))
  }, [room.directions])

  const latestDirections = room.directions.filter(
    (d) => (d.round ?? 1) === latestRound,
  )
  const hasReactions = latestDirections.some(
    (d) => d.userReaction || (d.userNote && d.userNote.trim().length > 0),
  )
  const canSend = !running && (feedback.trim().length > 0 || hasReactions)

  const handleSend = async () => {
    setRunning(true)
    setRoomStatus(room.id, 'running_takes')
    await runFeedbackRound(
      room.seed,
      room.messages,
      latestDirections,
      feedback,
      latestRound + 1,
      {
        onStatus: (status, error) => setRoomStatus(room.id, status, error),
        onMessage: (m) => appendRoomMessage(room.id, m),
        onDirections: (dirs, incisive) =>
          appendRoomDirections(room.id, dirs, incisive),
      },
      { bench: room.tasteBench, notes: room.tasteNotes },
    )
    setFeedback('')
    setRunning(false)
  }

  return (
    <div className="mt-6 border border-gray-200 rounded-lg bg-gray-50 p-3">
      <div className="text-xs uppercase tracking-wide text-gray-500 font-semibold mb-1.5">
        Drawing-board feedback
      </div>
      <div className="text-xs text-gray-600 mb-2 leading-snug">
        Add notes on individual directions above (👍 keep / 👎 discard / free text), or write a
        general note here. The room will read it and run another round.
      </div>
      <textarea
        className="w-full border border-gray-300 rounded px-2 py-1.5 text-xs resize-none bg-white focus:outline-none focus:border-gray-400"
        rows={3}
        placeholder="e.g. None of these land. Push harder on Jude's reframe — the protagonist should be more complicit in her own captivity."
        value={feedback}
        onChange={(e) => setFeedback(e.target.value)}
        disabled={running}
      />
      <div className="mt-2 flex items-center justify-between">
        <span className="text-[11px] text-gray-500 italic">
          {running ? 'The room is debating your feedback…' : ' '}
        </span>
        <button
          onClick={handleSend}
          disabled={!canSend}
          className="text-xs bg-gray-900 text-white rounded px-3 py-1.5 hover:bg-gray-700 disabled:bg-gray-300"
        >
          {running ? 'Sending…' : 'Send back to the room'}
        </button>
      </div>
    </div>
  )
}

/* ---------------- Development (Phase B-D) inline ---------------- */

function DevelopmentInline({
  dev,
  room,
  latestMessage,
}: {
  dev: DevelopmentSession
  room: WritersRoomSession
  latestMessage: RoomMessage | null
}) {
  const setStatus = useMoviesStore((s) => s.setDevelopmentStatus)
  const append = useMoviesStore((s) => s.appendDevelopmentMessage)
  const setSkRecs = useMoviesStore((s) => s.setSkeletonRecommendations)
  const setSlotOptions = useMoviesStore((s) => s.setSlotOptions)
  const addMovie = useMoviesStore((s) => s.addMovie)
  const setResult = useMoviesStore((s) => s.setDevelopmentResult)
  const updateRoomDirection = useMoviesStore((s) => s.updateRoomDirection)
  const selectMovie = useMoviesStore((s) => s.selectMovie)

  const startedPhase0Ref = useRef<string | null>(null)
  const startedSlotsRef = useRef<Set<string>>(new Set())
  const compiledRef = useRef<string | null>(null)

  // Auto-kick phase 0
  useEffect(() => {
    if (dev.status !== 'phase0_debating') return
    if (dev.messages.length > 0) return
    if (startedPhase0Ref.current === dev.id) return
    if (dev.skeletonId) return
    startedPhase0Ref.current = dev.id
    runPhase0PickSkeleton(
      dev.directionSnapshot,
      dev.seed,
      dev.roomTranscript,
      {
        onStatus: (status, error) => setStatus(dev.id, status, error),
        onMessage: (m) => append(dev.id, m),
        onSkeletonRecommendations: (recs) => setSkRecs(dev.id, recs),
        onSlotOptions: () => {},
        onDevelopmentComplete: () => {},
      },
      { bench: dev.tasteBench, notes: dev.tasteNotes },
    )
  }, [dev, setStatus, append, setSkRecs])

  // Auto-kick current slot debate
  useEffect(() => {
    if (!dev.skeletonId) return
    const skeleton = SKELETONS_BY_ID[dev.skeletonId]
    if (!skeleton) return
    const slot = skeleton.slots[dev.currentSlotIndex]
    if (!slot) return
    if (dev.status !== 'phase1_debating') return
    if (dev.slotDecisions[slot.id]?.options.length) return
    const slotKey = `${dev.id}:${slot.id}`
    if (startedSlotsRef.current.has(slotKey)) return
    startedSlotsRef.current.add(slotKey)
    runPhase1Slot(dev, {
      onStatus: (status, error) => setStatus(dev.id, status, error),
      onMessage: (m) => append(dev.id, m),
      onSkeletonRecommendations: () => {},
      onSlotOptions: (slotId, options) => setSlotOptions(dev.id, slotId, options),
      onDevelopmentComplete: () => {},
    })
  }, [
    dev,
    setStatus,
    append,
    setSlotOptions,
  ])

  // Auto-kick compile
  useEffect(() => {
    if (dev.status !== 'phase2_compiling') return
    if (compiledRef.current === dev.id) return
    compiledRef.current = dev.id
    runPhase2Compile(dev, {
      onStatus: (status, error) => setStatus(dev.id, status, error),
      onMessage: (m) => append(dev.id, m),
      onSkeletonRecommendations: () => {},
      onSlotOptions: () => {},
      onDevelopmentComplete: (movie) => {
        addMovie(movie)
        setResult(dev.id, movie.id)
        updateRoomDirection(room.id, dev.directionId, {
          developedMovieId: movie.id,
          developing: false,
        })
      },
    })
  }, [dev, setStatus, append, addMovie, setResult, updateRoomDirection, room.id])

  return (
    <div className="mt-4">
      {dev.status === 'phase0_awaiting' && dev.skeletonRecommendations.length > 0 && (
        <SkeletonPicker dev={dev} />
      )}
      {dev.status === 'phase1_awaiting' && <SlotPickerInline dev={dev} />}
      {dev.status === 'phase0_debating' && (
        <StatusLine
          label="The room is debating which skeleton to ride…"
          latestMessage={latestMessage}
        />
      )}
      {dev.status === 'phase1_debating' && (
        <StatusLine
          label="The room is debating the current slot…"
          latestMessage={latestMessage}
        />
      )}
      {dev.status === 'phase2_compiling' && (
        <StatusLine
          label="Compiling the full beat map…"
          latestMessage={latestMessage}
        />
      )}
      {dev.status === 'error' && <DevRetry dev={dev} />}
      {dev.status === 'done' &&
        dev.resultMovieId &&
        (room.currentChapter ?? 1) === 1 && (
          <Chapter1Done dev={dev} room={room} />
        )}
    </div>
  )
}

function SkeletonPicker({ dev }: { dev: DevelopmentSession }) {
  const setSelectedSkeleton = useMoviesStore((s) => s.setSelectedSkeleton)
  const setStatus = useMoviesStore((s) => s.setDevelopmentStatus)

  const pickSkeleton = (id: string) => {
    setSelectedSkeleton(dev.id, id)
    setStatus(dev.id, 'phase1_debating')
  }

  const recommendedIds = new Set(
    dev.skeletonRecommendations.map((r) => r.skeletonId),
  )
  const otherSkeletons = SKELETONS.filter((s) => !recommendedIds.has(s.id))

  return (
    <div className="mb-4 space-y-2">
      <div className="text-xs uppercase tracking-wide text-gray-500 font-semibold mt-2">
        Pick the skeleton
      </div>
      {dev.skeletonRecommendations.map((rec) => {
        const sk = SKELETONS_BY_ID[rec.skeletonId]
        if (!sk) return null
        const champion =
          PERSONAS_BY_ID[rec.championedBy as PersonaId] ?? PERSONAS_BY_ID.showrunner
        return (
          <div
            key={rec.skeletonId}
            className="border border-gray-200 rounded-lg bg-white p-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold">{sk.name}</div>
                <div className="text-[11px] text-gray-500">
                  {sk.source} · {sk.slots.length} slots
                </div>
              </div>
              <div
                className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded flex-shrink-0"
                style={{
                  backgroundColor: champion.bg,
                  color: champion.color,
                }}
                title={`Championed by ${champion.name}`}
              >
                {champion.initials}
              </div>
            </div>
            <div className="text-xs text-gray-700 mt-2 italic leading-snug border-l-2 border-gray-200 pl-2">
              {rec.rationale}
            </div>
            <div className="mt-3 flex justify-end">
              <button
                className="text-xs bg-gray-900 text-white rounded px-3 py-1.5 hover:bg-gray-700"
                onClick={() => pickSkeleton(rec.skeletonId)}
              >
                Use {sk.name}
              </button>
            </div>
          </div>
        )
      })}
      {otherSkeletons.length > 0 && (
        <details className="text-xs text-gray-600 mt-2">
          <summary className="cursor-pointer hover:text-gray-900">
            Or pick a different skeleton ({otherSkeletons.length} more)
          </summary>
          <div className="mt-2 space-y-2">
            {otherSkeletons.map((sk) => (
              <div
                key={sk.id}
                className="border border-gray-200 rounded p-2 bg-white"
              >
                <div className="text-sm font-medium">{sk.name}</div>
                <div className="text-[11px] text-gray-500">
                  {sk.source} · {sk.slots.length} slots
                </div>
                <div className="text-xs text-gray-600 mt-1">
                  {sk.description}
                </div>
                <div className="mt-2 flex justify-end">
                  <button
                    className="text-xs text-gray-700 underline hover:text-gray-900"
                    onClick={() => pickSkeleton(sk.id)}
                  >
                    Use this
                  </button>
                </div>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  )
}

function SlotPickerInline({ dev }: { dev: DevelopmentSession }) {
  const setSlotDecision = useMoviesStore((s) => s.setSlotDecision)
  const setSlotOptions = useMoviesStore((s) => s.setSlotOptions)
  const advanceSlot = useMoviesStore((s) => s.advanceSlot)
  const setStatus = useMoviesStore((s) => s.setDevelopmentStatus)
  const appendMessage = useMoviesStore((s) => s.appendDevelopmentMessage)
  const [override, setOverride] = useState('')
  const [feedbackRunning, setFeedbackRunning] = useState(false)

  const skeleton = dev.skeletonId ? SKELETONS_BY_ID[dev.skeletonId] : null
  if (!skeleton) return null
  const slot = skeleton.slots[dev.currentSlotIndex]
  if (!slot) return null
  const decision = dev.slotDecisions[slot.id]
  if (!decision) return null

  const emitLockMessage = (lockText: string) => {
    appendMessage(dev.id, {
      id: crypto.randomUUID(),
      role: 'system',
      kind: 'slot_lock',
      text: lockText,
      createdAt: Date.now(),
      slotId: slot.id,
    })
  }

  const lockOption = (optionId: string) => {
    const opt = decision.options.find((o) => o.id === optionId)
    setSlotDecision(dev.id, slot.id, optionId, undefined)
    if (opt) {
      emitLockMessage(
        `${slot.name} locked: "${opt.beatTitle}" — ${opt.beatSummary}`,
      )
    }
    advance()
  }
  const lockOverride = () => {
    if (!override.trim()) return
    const text = override.trim()
    setSlotDecision(dev.id, slot.id, undefined, text)
    emitLockMessage(`${slot.name} locked (writer override): ${text}`)
    setOverride('')
    advance()
  }
  const sendToWriters = async () => {
    if (!override.trim() || feedbackRunning) return
    const text = override.trim()
    setFeedbackRunning(true)
    setOverride('')
    await runSlotFeedbackRound(dev, text, {
      onStatus: (status, error) => setStatus(dev.id, status, error),
      onMessage: (m) => appendMessage(dev.id, m),
      onSkeletonRecommendations: () => {},
      onSlotOptions: (slotId, options) => setSlotOptions(dev.id, slotId, options),
      onDevelopmentComplete: () => {},
    })
    setFeedbackRunning(false)
  }
  const advance = () => {
    const next = dev.currentSlotIndex + 1
    if (next >= skeleton.slots.length) {
      setStatus(dev.id, 'phase2_compiling')
    } else {
      advanceSlot(dev.id)
      setStatus(dev.id, 'phase1_debating')
    }
  }

  return (
    <div className="mb-4 space-y-2">
      <div className="text-xs uppercase tracking-wide text-gray-500 font-semibold mt-2 flex items-center justify-between">
        <span>
          Lock the {slot.name}{' '}
          <span className="font-normal text-gray-400 normal-case">
            — slot {dev.currentSlotIndex + 1} of {skeleton.slots.length}
          </span>
        </span>
        {slot.isVertex && (
          <span className="text-[10px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">
            VERTEX
          </span>
        )}
      </div>
      <div className="text-xs text-gray-600 italic mb-2">{slot.function}</div>
      {decision.options.map((opt) => (
        <OptionCard key={opt.id} option={opt} onPick={() => lockOption(opt.id)} />
      ))}
      <div className="mt-2 border border-gray-200 rounded-lg bg-gray-50 p-2">
        <div className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold mb-1">
          Notes / override
        </div>
        <textarea
          className="w-full border border-gray-300 rounded px-2 py-1.5 text-xs resize-none bg-white focus:outline-none focus:border-gray-400"
          rows={2}
          placeholder="Type a note for the writers and 'Send to writers' to get new options, or 'Lock my version' to commit your text as the beat."
          value={override}
          onChange={(e) => setOverride(e.target.value)}
          disabled={feedbackRunning}
        />
        <div className="flex items-center justify-end gap-3 mt-1">
          <span className="text-[11px] text-gray-500 italic flex-1">
            {feedbackRunning ? 'Writers are reacting to your note…' : ''}
          </span>
          <button
            className="text-xs text-gray-700 underline hover:text-gray-900 disabled:text-gray-300"
            onClick={sendToWriters}
            disabled={!override.trim() || feedbackRunning}
            title="Run another debate round with your feedback, replace the options"
          >
            Send to writers
          </button>
          <button
            className="text-xs bg-gray-900 text-white rounded px-3 py-1 hover:bg-gray-700 disabled:bg-gray-300"
            onClick={lockOverride}
            disabled={!override.trim() || feedbackRunning}
            title="Commit my text as the beat for this slot"
          >
            Lock my version
          </button>
        </div>
      </div>
    </div>
  )
}

function OptionCard({
  option,
  onPick,
}: {
  option: SlotOption
  onPick: () => void
}) {
  const champion =
    PERSONAS_BY_ID[option.championedBy as PersonaId] ?? PERSONAS_BY_ID.showrunner
  const chargeColor = VALUE_CHARGE_COLORS[option.valueCharge as ValueCharge]
  return (
    <div className="border border-gray-200 rounded-lg bg-white p-3 flex gap-3">
      <div
        className="w-1 flex-shrink-0 rounded"
        style={{ backgroundColor: chargeColor }}
      />
      <div className="flex-1 min-w-0">
        <div className="flex items-start justify-between gap-2">
          <div className="text-sm font-semibold leading-snug">
            {option.beatTitle}
          </div>
          <div
            className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded flex-shrink-0"
            style={{ backgroundColor: champion.bg, color: champion.color }}
            title={`Championed by ${champion.name}`}
          >
            {champion.initials}
          </div>
        </div>
        <div className="text-xs text-gray-700 mt-1 leading-snug">
          {option.beatSummary}
        </div>
        {option.beatSubtext && (
          <div className="text-[11px] italic text-gray-500 mt-1 leading-snug border-l-2 border-gray-200 pl-1.5">
            {option.beatSubtext}
          </div>
        )}
        <div className="text-[11px] text-gray-600 mt-1.5">
          <span className="text-gray-400">wants:</span> {option.want} ·{' '}
          <span className="text-gray-400">obstacle:</span> {option.obstacle}
        </div>
        {option.rationale && (
          <div className="text-[11px] text-gray-500 mt-1 italic leading-snug">
            {option.rationale}
          </div>
        )}
        <div className="mt-2 flex justify-end">
          <button
            className="text-xs bg-gray-900 text-white rounded px-3 py-1.5 hover:bg-gray-700"
            onClick={onPick}
          >
            Lock this
          </button>
        </div>
      </div>
    </div>
  )
}

/* ---------------- Right rail: slot tracker ---------------- */

function SlotTracker({ dev }: { dev: DevelopmentSession }) {
  const [expandedId, setExpandedId] = useState<string | null>(null)

  if (!dev.skeletonId) return null
  const skeleton = SKELETONS_BY_ID[dev.skeletonId]
  if (!skeleton) return null

  const lockedCount = Object.keys(dev.slotDecisions).filter((id) =>
    isSlotLocked(dev.slotDecisions[id]),
  ).length

  const scrollToSlot = (slotId: string) => {
    const el = document.getElementById(`slot-${slotId}`)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div className="p-3 flex flex-col h-full overflow-hidden">
      <div className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold mb-2 flex items-center justify-between">
        <span>{skeleton.name} slots</span>
        <span className="text-gray-400 normal-case font-normal">
          {lockedCount}/{skeleton.slots.length}
        </span>
      </div>
      <div className="flex-1 overflow-y-auto space-y-1">
        {skeleton.slots.map((slot, i) => {
          const decision = dev.slotDecisions[slot.id]
          const locked = decision && isSlotLocked(decision)
          const current = i === dev.currentSlotIndex
          const hasMessages = dev.messages.some((m) => m.slotId === slot.id)
          const expanded = expandedId === slot.id

          const lockedOpt = locked
            ? decision.options.find((o) => o.id === decision.selectedOptionId)
            : null
          const lockedText =
            decision?.userOverride || lockedOpt?.beatTitle || ''

          return (
            <div
              key={slot.id}
              className={`text-xs rounded border transition-colors ${
                current
                  ? 'border-gray-900 bg-white'
                  : locked
                    ? 'border-gray-200 bg-white text-gray-700'
                    : 'border-transparent text-gray-500'
              }`}
            >
              <button
                onClick={() => {
                  // Toggle expanded; also scroll if we have messages
                  setExpandedId(expanded ? null : slot.id)
                  if (hasMessages) scrollToSlot(slot.id)
                }}
                className={`w-full text-left px-2 py-1.5 leading-snug ${
                  hasMessages || locked ? 'hover:bg-gray-100' : ''
                }`}
              >
                <div className="flex items-start gap-1.5">
                  <span className="text-[10px] text-gray-400 font-medium mt-0.5">
                    {i + 1}.
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`font-medium truncate ${
                          locked ? 'text-gray-900' : ''
                        }`}
                      >
                        {slot.name}
                      </span>
                      {slot.isVertex && (
                        <span className="text-[9px] text-amber-700 bg-amber-50 px-1 rounded">
                          VTX
                        </span>
                      )}
                    </div>
                    {locked && (
                      <div className="text-[10px] text-gray-500 italic truncate">
                        {lockedText}
                      </div>
                    )}
                  </div>
                  {locked && (
                    <span className="text-[10px] text-green-600">✓</span>
                  )}
                </div>
              </button>
              {expanded && (
                <div className="border-t border-gray-200 px-2 py-2 bg-gray-50 text-[11px] leading-snug">
                  <div className="text-gray-700">{slot.function}</div>
                  {slot.pageAnchor && (
                    <div className="text-gray-400 mt-1">{slot.pageAnchor}</div>
                  )}
                  {locked && lockedOpt && (
                    <div className="mt-2">
                      <div className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold">
                        Locked beat
                      </div>
                      <div className="text-gray-800 mt-0.5 font-medium">
                        {lockedOpt.beatTitle}
                      </div>
                      <div className="text-gray-600 mt-0.5">
                        {lockedOpt.beatSummary}
                      </div>
                      {lockedOpt.beatSubtext && (
                        <div className="text-gray-500 italic mt-1">
                          {lockedOpt.beatSubtext}
                        </div>
                      )}
                    </div>
                  )}
                  {locked && decision.userOverride && (
                    <div className="mt-2">
                      <div className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold">
                        Writer override
                      </div>
                      <div className="text-gray-700 italic mt-0.5">
                        {decision.userOverride}
                      </div>
                    </div>
                  )}
                  {current && !locked && (
                    <div className="mt-2 text-gray-500 italic">
                      Currently being debated…
                    </div>
                  )}
                  {!current && !locked && (
                    <div className="mt-2 text-gray-400 italic">
                      Not yet debated.
                    </div>
                  )}
                  {hasMessages && (
                    <button
                      className="text-[11px] underline text-gray-700 hover:text-gray-900 mt-2"
                      onClick={() => scrollToSlot(slot.id)}
                    >
                      Scroll to debate →
                    </button>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/* ---------------- Status + helpers ---------------- */

function Chapter1Done({
  dev,
  room,
}: {
  dev: DevelopmentSession
  room: WritersRoomSession
}) {
  const selectMovie = useMoviesStore((s) => s.selectMovie)
  const setChapter = useMoviesStore((s) => s.setRoomChapter)
  const appendMessage = useMoviesStore((s) => s.appendRoomMessage)
  const [transitioning, setTransitioning] = useState(false)

  const inCh2 = (room.currentChapter ?? 1) >= 2

  const moveToChapter2 = async () => {
    if (!dev.resultMovieId) return
    setTransitioning(true)
    // Get the movie from the store
    const movie = useMoviesStore
      .getState()
      .movies.find((m) => m.id === dev.resultMovieId)
    if (!movie) {
      setTransitioning(false)
      return
    }
    // Emit chapter divider
    appendMessage(room.id, {
      id: nanoid(),
      role: 'system',
      kind: 'chapter_divider',
      text: 'Chapter 2 — Adjustment',
      createdAt: Date.now(),
      chapter: 2,
    })
    // Generate handoff memo
    try {
      const memo = await generateHandoffMemo(room, movie)
      appendMessage(room.id, {
        id: nanoid(),
        role: 'editor',
        kind: 'handoff_memo',
        text: memo,
        createdAt: Date.now(),
        chapter: 2,
      })
      setChapter(room.id, 2, memo, dev.resultMovieId)
    } catch (e) {
      appendMessage(room.id, {
        id: nanoid(),
        role: 'system',
        text: `Maren couldn't write the memo: ${(e as Error).message}`,
        createdAt: Date.now(),
        chapter: 2,
      })
      // Still move to ch 2 even if memo fails
      setChapter(room.id, 2, undefined, dev.resultMovieId)
    }

    // Kick off a gap audit in the background — Maren surfaces top issues
    try {
      const sorted = [...movie.beats].sort((a, b) => a.order - b.order)
      const edgeByFrom = new Map(movie.edges.map((e) => [e.fromId, e]))
      const chain = sorted
        .map((b, i) => {
          const edge = edgeByFrom.get(b.id)
          const connector = edge?.connector ?? '(end)'
          return `${i}. "${b.title}" (charge ${b.valueCharge ?? 0})\n   ${b.summary}\n   subtext: ${b.subtext ?? ''}\n   ↓ ${connector}`
        })
        .join('\n\n')
      const context = `MOVIE: ${movie.title}\nTHEME: ${movie.theme ?? ''}\nPROTAGONIST: ${movie.protagonistName ?? ''} — wants: ${movie.protagonistWant ?? ''} · needs: ${movie.protagonistNeed ?? ''}\n\nBEAT CHAIN:\n\n${chain}\n\nScore every edge.`
      const report = await runGapAudit(context)
      // Distill into an editor review surface
      const weakEdges = report.edges.filter(
        (e) => e.score === 'weak' || e.score === 'and_then',
      )
      const issues = weakEdges
        .slice(0, 5)
        .map(
          (e) =>
            `Beat ${e.from_index + 1}→${e.to_index + 1} (${e.connector}, ${e.score.replace('_', ' ')}): ${e.diagnosis}`,
        )
      appendMessage(room.id, {
        id: nanoid(),
        role: 'editor',
        kind: 'editor_review',
        text: JSON.stringify({
          verdict: report.overall === 'tight' ? 'proceed' : 'concern',
          rationale:
            report.overall === 'tight'
              ? 'The chain is tight. Nothing structural to flag — Chapter 2 is open for fine-tuning.'
              : report.overall === 'mostly_tight'
                ? `${weakEdges.length} weak link(s) worth tightening before we move on.`
                : `The chain is loose in several places. Start with the worst gaps.`,
          specific_issues: issues,
          suggested_fix: 'user_judgment',
        }),
        createdAt: Date.now(),
        chapter: 2,
      })
    } catch (e) {
      console.warn('Gap audit on Ch 2 open failed', e)
    }
    setTransitioning(false)
  }

  return (
    <div className="mt-4 border border-emerald-300 rounded-lg p-3 bg-emerald-50">
      <div className="text-[10px] uppercase tracking-wide font-semibold text-emerald-700 mb-1">
        Chapter 1 wrapped — beat map compiled
      </div>
      <div className="text-sm text-gray-800 mb-2">
        "{dev.directionSnapshot.title}" is now a full beat map.
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          className="text-xs bg-white border border-gray-300 text-gray-700 rounded px-3 py-1.5 hover:bg-gray-50"
          onClick={() => selectMovie(dev.resultMovieId!)}
        >
          Open the beat map →
        </button>
        {!inCh2 ? (
          <button
            className="text-xs bg-gray-900 text-white rounded px-3 py-1.5 hover:bg-gray-700 disabled:bg-gray-400"
            onClick={moveToChapter2}
            disabled={transitioning}
          >
            {transitioning
              ? 'Maren is writing the memo…'
              : 'Move to Chapter 2 — Adjustment →'}
          </button>
        ) : (
          <span className="text-xs text-gray-600 italic">
            You're in Chapter 2 below
          </span>
        )}
      </div>
    </div>
  )
}

function DevRetry({ dev }: { dev: DevelopmentSession }) {
  const setStatus = useMoviesStore((s) => s.setDevelopmentStatus)
  const append = useMoviesStore((s) => s.appendDevelopmentMessage)
  const setSkRecs = useMoviesStore((s) => s.setSkeletonRecommendations)
  const setSlotOptions = useMoviesStore((s) => s.setSlotOptions)
  const addMovie = useMoviesStore((s) => s.addMovie)
  const setResult = useMoviesStore((s) => s.setDevelopmentResult)
  const updateRoomDirection = useMoviesStore((s) => s.updateRoomDirection)

  const [retrying, setRetrying] = useState(false)

  const retry = async () => {
    setRetrying(true)
    setStatus(dev.id, dev.skeletonId ? 'phase1_debating' : 'phase0_debating')
    const handlers = {
      onStatus: (status: DevelopmentSession['status'], error?: string) =>
        setStatus(dev.id, status, error),
      onMessage: (m: RoomMessage) => append(dev.id, m),
      onSkeletonRecommendations: (recs: import('../types').SkeletonRecommendation[]) =>
        setSkRecs(dev.id, recs),
      onSlotOptions: (slotId: string, options: SlotOption[]) =>
        setSlotOptions(dev.id, slotId, options),
      onDevelopmentComplete: (movie: import('../types').Movie) => {
        addMovie(movie)
        setResult(dev.id, movie.id)
        updateRoomDirection(dev.roomId, dev.directionId, {
          developedMovieId: movie.id,
          developing: false,
        })
      },
    }
    const taste = { bench: dev.tasteBench, notes: dev.tasteNotes }
    try {
      if (!dev.skeletonId) {
        await runPhase0PickSkeleton(
          dev.directionSnapshot,
          dev.seed,
          dev.roomTranscript,
          handlers,
          taste,
        )
      } else {
        await runPhase1Slot(dev, handlers)
      }
    } finally {
      setRetrying(false)
    }
  }

  return (
    <div className="mb-4 rounded-lg p-3 border-l-4 bg-red-50 border-red-400">
      <div className="text-[10px] uppercase tracking-wide font-semibold mb-1 text-red-700">
        Error — the room got stuck
      </div>
      <div className="text-xs text-gray-700 mb-2 whitespace-pre-wrap leading-snug">
        {dev.error ?? 'Unknown error'}
      </div>
      <button
        onClick={retry}
        disabled={retrying}
        className="text-xs bg-gray-900 text-white rounded px-3 py-1.5 hover:bg-gray-700 disabled:bg-gray-400"
      >
        {retrying
          ? 'Retrying…'
          : `Retry from ${dev.skeletonId ? 'current slot' : 'skeleton choice'}`}
      </button>
    </div>
  )
}

function StatusLine({
  label,
  latestMessage,
}: {
  label: string
  latestMessage?: RoomMessage | null
}) {
  let preview: { name: string; color: string; text: string } | null = null
  if (latestMessage) {
    if (latestMessage.role === 'user') {
      preview = {
        name: 'You',
        color: '#1f2937',
        text: latestMessage.text,
      }
    } else if (latestMessage.role !== 'system') {
      const persona = PERSONAS_BY_ID[latestMessage.role as PersonaId]
      if (persona) {
        preview = {
          name: persona.name,
          color: persona.color,
          text: latestMessage.text,
        }
      }
    }
  }
  return (
    <div className="ml-10 mb-3 flex flex-col gap-1">
      <div className="flex items-center gap-2 text-xs text-gray-500 italic">
        <span className="inline-block w-3 h-3 border-2 border-gray-300 border-t-gray-600 rounded-full animate-spin" />
        {label}
      </div>
      {preview && (
        <div className="text-[11px] text-gray-500 leading-snug border-l-2 border-gray-200 pl-2 line-clamp-3">
          <span className="font-medium" style={{ color: preview.color }}>
            {preview.name}
          </span>
          <span className="text-gray-400"> just said:</span>{' '}
          {truncate(preview.text, 220)}
        </div>
      )}
    </div>
  )
}

function isPhaseARunning(status: WritersRoomSession['status']): boolean {
  return (
    status === 'running_takes' ||
    status === 'running_provocateur' ||
    status === 'running_showrunner'
  )
}

function statusLabelForRoom(status: WritersRoomSession['status']): string {
  if (status === 'running_takes') return 'A writer is forming their take…'
  if (status === 'running_provocateur') return 'Jude is sharpening their counter…'
  if (status === 'running_showrunner') return 'Eli is reading the room…'
  return ''
}

function isSlotLocked(d: {
  selectedOptionId?: string
  userOverride?: string
}): boolean {
  return Boolean(d.selectedOptionId || (d.userOverride && d.userOverride.length))
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) + '…' : s
}

function lastNonSystem(messages: RoomMessage[]): RoomMessage | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role === 'system') continue
    if (m.kind === 'directive') continue // directives are about the next speaker, not content
    return m
  }
  return null
}

/* ---------------- Open Room Dialog (used by Sidebar) ---------------- */

interface SeedDialogProps {
  open: boolean
  onClose: () => void
}

export function OpenRoomDialog({ open, onClose }: SeedDialogProps) {
  const [seed, setSeed] = useState('')
  const addRoom = useMoviesStore((s) => s.addRoom)

  if (!open) return null

  const handleStart = () => {
    const trimmed = seed.trim()
    if (!trimmed) return
    addRoom({
      id: crypto.randomUUID(),
      seed: trimmed,
      status: 'idle',
      messages: [],
      directions: [],
      createdAt: Date.now(),
    })
    setSeed('')
    onClose()
  }

  return (
    <div
      className="fixed inset-0 bg-black/40 flex items-center justify-center z-50"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-lg shadow-xl p-6 w-[520px]"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-lg font-semibold mb-1">Open a writers room</h2>
        <p className="text-sm text-gray-500 mb-3">
          Drop a seed — a logline, a character, a situation, a vibe. The room
          will debate it, give you directions, then walk you through a skeleton
          to develop a full beat map.
        </p>
        <textarea
          className="w-full border border-gray-300 rounded px-3 py-2 text-sm resize-none"
          rows={5}
          placeholder={`e.g. A widowed astrophysicist in her 60s is contacted by what claims to be her dead husband — from a signal originating 12 light-years away. She has to decide whether to believe it. The story is really about grief.`}
          value={seed}
          onChange={(e) => setSeed(e.target.value)}
          autoFocus
        />
        <div className="mt-4 flex justify-end gap-2">
          <button
            className="text-sm px-3 py-1.5 text-gray-600 hover:text-gray-900"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            className="text-sm px-3 py-1.5 bg-gray-900 text-white rounded hover:bg-gray-700 disabled:bg-gray-400"
            onClick={handleStart}
            disabled={!seed.trim()}
          >
            Start the room
          </button>
        </div>
      </div>
    </div>
  )
}
