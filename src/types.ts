export type ConnectorType = 'Therefore' | 'But' | 'However' | 'Meanwhile' | 'And'

export const CONNECTOR_TYPES: ConnectorType[] = [
  'Therefore',
  'But',
  'However',
  'Meanwhile',
  'And',
]

export const STICKY_COLORS = [
  { name: 'yellow', bg: '#FCDD8C', border: '#E5C16A' },
  { name: 'green', bg: '#B8E5B0', border: '#94CC8A' },
  { name: 'blue', bg: '#A8D5F0', border: '#7FB8DC' },
  { name: 'pink', bg: '#F5B8C8', border: '#DC94A8' },
  { name: 'purple', bg: '#D4B8E5', border: '#B294CC' },
  { name: 'orange', bg: '#F5C58C', border: '#DCA56A' },
] as const

export type StickyColorName = (typeof STICKY_COLORS)[number]['name']

export interface Character {
  id: string
  name: string
  color: StickyColorName
}

export type ValueCharge = -2 | -1 | 0 | 1 | 2

export const VALUE_CHARGE_LABELS: Record<ValueCharge, string> = {
  [-2]: 'Bottoming out',
  [-1]: 'Setback',
  [0]: 'Neutral',
  [1]: 'Win',
  [2]: 'Triumph',
}

export const VALUE_CHARGE_COLORS: Record<ValueCharge, string> = {
  [-2]: '#b91c1c',
  [-1]: '#f87171',
  [0]: '#9ca3af',
  [1]: '#86efac',
  [2]: '#15803d',
}

export interface Beat {
  id: string
  title: string
  summary: string
  characterIds: string[]
  order: number
  want?: string
  obstacle?: string
  valueCharge?: ValueCharge
  subtext?: string
  /** Which skeleton slot this beat fills (if developed via a skeleton) */
  slotId?: string
  slotName?: string
}

export interface BeatEdge {
  id: string
  fromId: string
  toId: string
  connector: ConnectorType
}

export interface Movie {
  id: string
  title: string
  createdAt: number
  characters: Character[]
  beats: Beat[]
  edges: BeatEdge[]
  theme?: string
  protagonistName?: string
  protagonistWant?: string
  protagonistNeed?: string
  skeletonId?: string
  developmentId?: string
}

export type RoomMessageRole =
  | 'user'
  | 'structuralist'
  | 'soul'
  | 'mechanic'
  | 'theme_hawk'
  | 'provocateur'
  | 'showrunner'
  | 'editor'
  | 'system'

export type RoomMessageKind =
  | 'normal'
  | 'directive'
  | 'codify'
  | 'slot_divider'
  | 'slot_lock'
  | 'editor_review'
  | 'chapter_divider'
  | 'handoff_memo'
  | 'beat_rewrite_commit'
  | 'pressure_test_divider'
  | 'pressure_test_verdict'
  | 'overhaul_divider'
  | 'overhaul_summary'

export interface RoomMessage {
  id: string
  role: RoomMessageRole
  text: string
  createdAt: number
  kind?: RoomMessageKind
  // For directives, which speaker the Showrunner is calling on
  targetRole?: RoomMessageRole
  /** For development sessions, which slot this message belongs to */
  slotId?: string
  /** Which chapter this message belongs to. 1 = build, 2 = adjust, 3 = write. Defaults to 1 for legacy. */
  chapter?: 1 | 2 | 3
  /** For Ch 2 messages, which beat(s) the conversation is scoped to */
  beatScope?: string[]
  /** For Ch 2 closing Eli messages, the rewrite proposals attached to this message. Persists with the chat so refresh doesn't lose them. */
  proposals?: BeatRewriteProposal[]
  /** For per-issue overhaul cache messages: stable identity of the diagnosed issue, used to skip already-completed issues when resuming an interrupted overhaul. */
  overhaulIssueKey?: string
}

export type RewriteFeedbackReaction = 'keep' | 'discard'

export interface RewriteFeedback {
  reaction?: RewriteFeedbackReaction
  note?: string
}

export type DirectionReaction = 'keep' | 'discard'

export interface PlotDirection {
  id: string
  title: string
  logline: string
  theme: string
  protagonistName: string
  protagonistWant: string
  protagonistNeed: string
  angle: string
  championedBy: RoomMessageRole
  /** Which round of room debate this direction came from (1, 2, 3…). Defaults to 1. */
  round?: number
  /** Writer's reaction to the direction (keep/discard) */
  userReaction?: DirectionReaction
  /** Free-form note from the writer about this direction, used to steer the next round */
  userNote?: string
  developedMovieId?: string
  developmentId?: string
  developing?: boolean
  developError?: string
}

export interface SlotOption {
  id: string
  title: string
  beatTitle: string
  beatSummary: string
  beatSubtext: string
  want: string
  obstacle: string
  valueCharge: ValueCharge
  rationale: string
  championedBy: RoomMessageRole
}

export interface SlotDecision {
  slotId: string
  options: SlotOption[]
  selectedOptionId?: string
  userOverride?: string
}

export interface SkeletonRecommendation {
  skeletonId: string
  rationale: string
  championedBy: RoomMessageRole
}

export type DevelopmentStatus =
  | 'phase0_debating' // room debating which skeleton
  | 'phase0_awaiting' // user picking skeleton
  | 'phase1_debating' // room debating current slot
  | 'phase1_awaiting' // user picking option for current slot
  | 'phase2_compiling' // generating final beat map
  | 'done'
  | 'error'

export interface DevelopmentSession {
  id: string
  roomId: string
  directionId: string
  /** Snapshot of the direction at the time the development started */
  directionSnapshot: PlotDirection
  /** Snapshot of the room seed and transcript for context */
  seed: string
  roomTranscript: string
  /** Snapshot of the room's taste bench at dev start */
  tasteBench?: TasteReference[]
  tasteNotes?: string
  status: DevelopmentStatus
  error?: string
  messages: RoomMessage[]
  skeletonRecommendations: SkeletonRecommendation[]
  skeletonId?: string
  currentSlotIndex: number
  slotDecisions: Record<string, SlotDecision>
  resultMovieId?: string
  createdAt: number
}

export type RoomStatus =
  | 'idle'
  | 'running_takes'
  | 'running_provocateur'
  | 'running_showrunner'
  | 'done'
  | 'error'

export type TasteMedium = 'film' | 'tv' | 'play' | 'novel' | 'other'

export interface TasteReference {
  id: string
  /** "Marriage Story (2019)" — title + year if applicable */
  title: string
  medium: TasteMedium
  /** 1-2 sentences on WHY this is relevant to the room's seed */
  relevance: string
  /** Which dimensions carry over: ['structure', 'tone', 'character_arc', 'theme'] etc. */
  dimensions: string[]
  /** Was this picked by Eli or added by the writer (the human)? */
  source: 'eli' | 'user'
  /** Starred references are boosted in prompt context */
  starred?: boolean
}

export interface WritersRoomSession {
  id: string
  seed: string
  status: RoomStatus
  error?: string
  messages: RoomMessage[]
  directions: PlotDirection[]
  incisiveMoment?: string
  /** Eli's curated bench of comparable films/TV/plays/novels that anchor the room's taste */
  tasteBench?: TasteReference[]
  /** Free-form taste notes the writer pinned (e.g. "I want it to feel like Mike Leigh") */
  tasteNotes?: string
  /** Which chapter the room is currently in (1=Build, 2=Adjust, 3=Write). Defaults to 1. */
  currentChapter?: 1 | 2 | 3
  /** Structured handoff memo created when transitioning Chapter 1 → Chapter 2 */
  chapter1Memo?: string
  /** Beat map being refined in Chapter 2 (movie id) */
  chapter2MovieId?: string
  /** Proposal IDs the writer has applied via Ch 2. Persists so refresh doesn't reset the "Applied ✓" state. */
  ch2AppliedProposalIds?: string[]
  /** Per-proposal feedback (keep/discard + notes) for the latest proposal cluster. Keyed by proposal id. */
  ch2ProposalFeedback?: Record<string, RewriteFeedback>
  createdAt: number
}

export interface BeatPatch {
  beatId: string
  title?: string
  summary?: string
  subtext?: string
  want?: string
  obstacle?: string
  valueCharge?: ValueCharge
  /** Change the connector pointing OUT of this beat (to the next beat) */
  connectorToNext?: ConnectorType
  /**
   * Full replacement of the character set on this beat. Names — resolved at
   * apply time against the movie's existing cast plus any newCharacters in
   * the same proposal.
   */
  characters?: string[]
}

export interface BeatInsertion {
  /** Local id used to reference this insertion in newOrder (apply-time only). */
  localId: string
  /** Insert AFTER this existing beat id. null = insert at the start of the movie. */
  afterBeatId: string | null
  title: string
  summary?: string
  subtext?: string
  want?: string
  obstacle?: string
  valueCharge?: ValueCharge
  slotName?: string
  /** Character names (resolved at apply) */
  characters?: string[]
  /** Connector going FROM the previous beat INTO this new beat */
  connectorFromPrevious?: ConnectorType
  /** Connector going OUT of this new beat to whatever follows */
  connectorToNext?: ConnectorType
}

export interface BeatRewriteProposal {
  id: string
  /** Short label for the rewrite (e.g. "Make the lie explicit and ripple to midpoint") */
  title: string
  rationale: string
  championedBy: RoomMessageRole
  /** Modify existing beats */
  patches: BeatPatch[]
  /** Insert new beats */
  inserts?: BeatInsertion[]
  /** Delete existing beats (by id) */
  deletes?: string[]
  /** Full new order of EXISTING beat ids (no insertions/deletions implied here — apply sequence is delete → insert → patch → reorder) */
  newOrder?: string[]
  /** Characters to introduce alongside this proposal (so patches/inserts can reference them by name) */
  newCharacters?: Array<{ name: string }>
  /** @deprecated use patches[]. Kept for backwards compatibility with old stored proposals. */
  beatId?: string
  /** @deprecated use patches[]. Kept for backwards compatibility. */
  patch?: BeatPatch
}
