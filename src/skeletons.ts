export interface SkeletonSlot {
  id: string
  name: string
  /** What this slot does structurally — shown to writers and to the user */
  function: string
  /** Rough page or % anchor in a 110-page screenplay */
  pageAnchor?: string
  /** Vertex = load-bearing, gets full room debate + 2-3 user options.
   *  Non-vertex = connective tissue, room proposes a default that user can override. */
  isVertex: boolean
}

export interface Skeleton {
  id: string
  name: string
  source: string
  description: string
  /** When to recommend this skeleton — used by phase 0 to argue for it */
  bestFor: string
  slots: SkeletonSlot[]
}

const THREE_ACT: Skeleton = {
  id: 'three_act',
  name: 'Three-Act',
  source: 'Syd Field (1979)',
  description:
    'The minimalist structural backbone. Setup, confrontation, resolution — held together by two plot points and a midpoint.',
  bestFor:
    'Stories that resist heavy beating; intimate dramas; first drafts where you want to feel the shape without a 15-slot scaffold.',
  slots: [
    {
      id: 'setup',
      name: 'Setup',
      function:
        'Introduce protagonist in their world. Establish status quo, want, and the flaw that will become the need.',
      pageAnchor: 'pp. 1-15',
      isVertex: false,
    },
    {
      id: 'plot_point_1',
      name: 'Plot Point 1',
      function:
        'An irreversible event that locks the protagonist into the central problem. End of Act 1. The point of no return.',
      pageAnchor: 'p. 25-30',
      isVertex: true,
    },
    {
      id: 'midpoint',
      name: 'Midpoint',
      function:
        'A reversal at the center that reframes the stakes — false victory or false defeat. Protagonist commits more deeply or the goal changes shape.',
      pageAnchor: 'p. 55-60',
      isVertex: true,
    },
    {
      id: 'plot_point_2',
      name: 'Plot Point 2',
      function:
        'The crisis / All Is Lost. Protagonist hits their lowest point — usually because their old way (their want) has failed them.',
      pageAnchor: 'p. 85-90',
      isVertex: true,
    },
    {
      id: 'climax_resolution',
      name: 'Climax + Resolution',
      function:
        'Protagonist acts on what they have learned (their need). The want/need tension resolves. New equilibrium.',
      pageAnchor: 'p. 100-110',
      isVertex: true,
    },
  ],
}

const STORY_CIRCLE: Skeleton = {
  id: 'story_circle',
  name: 'Story Circle',
  source: 'Dan Harmon (after Joseph Campbell)',
  description:
    'Eight stations of internal transformation. Best when the story is fundamentally about a character changing.',
  bestFor:
    'Character-driven stories; coming-of-age; transformation arcs; films where the journey is more interior than external.',
  slots: [
    {
      id: 'you',
      name: 'You',
      function:
        'Establish the protagonist in their zone of comfort. The audience meets them in their everyday state.',
      pageAnchor: 'p. 1-5',
      isVertex: false,
    },
    {
      id: 'need',
      name: 'Need',
      function:
        'Something is missing or wrong. The protagonist feels a lack (often unconsciously). This seeds the want and points at the need.',
      pageAnchor: 'p. 5-15',
      isVertex: false,
    },
    {
      id: 'go',
      name: 'Go',
      function:
        'The protagonist crosses a threshold into an unfamiliar situation. The journey begins. The point of no return.',
      pageAnchor: 'p. 20-30',
      isVertex: true,
    },
    {
      id: 'search',
      name: 'Search',
      function:
        'The protagonist adapts to the new world. They try, fail, learn. New tools, allies, and obstacles appear.',
      pageAnchor: 'p. 30-50',
      isVertex: false,
    },
    {
      id: 'find',
      name: 'Find',
      function:
        'The protagonist gets what they wanted — or its appearance. A false victory or pyrrhic moment at the center.',
      pageAnchor: 'p. 50-60',
      isVertex: true,
    },
    {
      id: 'take',
      name: 'Take',
      function:
        'Pay the price. The cost of getting what they wanted is revealed. Often the want fails them — exposing the need.',
      pageAnchor: 'p. 65-90',
      isVertex: true,
    },
    {
      id: 'return',
      name: 'Return',
      function:
        'The protagonist comes back to their world, changed. They re-cross the threshold carrying what they learned.',
      pageAnchor: 'p. 90-100',
      isVertex: false,
    },
    {
      id: 'change',
      name: 'Change',
      function:
        'The new equilibrium. The protagonist applies what they have become. The world is the same; they are not.',
      pageAnchor: 'p. 100-110',
      isVertex: true,
    },
  ],
}

const HEROS_JOURNEY: Skeleton = {
  id: 'heros_journey',
  name: "Hero's Journey",
  source: 'Christopher Vogler (after Joseph Campbell)',
  description:
    'Twelve stages of mythic transformation. The protagonist crosses from the ordinary world into a special one and returns changed.',
  bestFor:
    'Mythic or transformational stories; coming-of-age; quests; films where archetypes (mentor, threshold guardian, shadow) work in your favor.',
  slots: [
    {
      id: 'ordinary_world',
      name: 'Ordinary World',
      function:
        'Establish the protagonist in their familiar world. We meet them as they are — with their flaw on display.',
      pageAnchor: 'p. 1-5',
      isVertex: false,
    },
    {
      id: 'call_to_adventure',
      name: 'Call to Adventure',
      function:
        'A summons disrupts the ordinary world. A problem, opportunity, or challenge appears that demands a response.',
      pageAnchor: 'p. 5-10',
      isVertex: false,
    },
    {
      id: 'refusal',
      name: 'Refusal of the Call',
      function:
        'The protagonist resists. Fear, doubt, attachment to the ordinary world — they say no, or hesitate. We feel the cost of going.',
      pageAnchor: 'p. 10-15',
      isVertex: false,
    },
    {
      id: 'mentor',
      name: 'Meeting the Mentor',
      function:
        'A guide appears, offering wisdom, tools, or a kick in the pants. The mentor makes the journey possible — but cannot take it for them.',
      pageAnchor: 'p. 15-20',
      isVertex: false,
    },
    {
      id: 'threshold',
      name: 'Crossing the First Threshold',
      function:
        'The protagonist commits and enters the special world. This is the point of no return — Act 1 ends.',
      pageAnchor: 'p. 25-30',
      isVertex: true,
    },
    {
      id: 'tests_allies_enemies',
      name: 'Tests, Allies, Enemies',
      function:
        'The protagonist learns the rules of the new world. Builds relationships. Encounters the antagonist directly or by proxy.',
      pageAnchor: 'p. 30-50',
      isVertex: false,
    },
    {
      id: 'approach',
      name: 'Approach the Inmost Cave',
      function:
        'The protagonist and allies prepare for the central trial. The midpoint commitment. The stakes lock in.',
      pageAnchor: 'p. 50-60',
      isVertex: false,
    },
    {
      id: 'ordeal',
      name: 'The Ordeal',
      function:
        'The central crisis. A symbolic death — the protagonist faces their greatest fear and is changed. Death and rebirth.',
      pageAnchor: 'p. 60-70',
      isVertex: true,
    },
    {
      id: 'reward',
      name: 'Reward (Seizing the Sword)',
      function:
        'The protagonist takes what they sought — knowledge, power, the elixir. But the journey is not over; the reward has consequences.',
      pageAnchor: 'p. 70-80',
      isVertex: false,
    },
    {
      id: 'road_back',
      name: 'The Road Back',
      function:
        'The protagonist starts the return journey. Often a chase or final complication — the past pursues them.',
      pageAnchor: 'p. 80-90',
      isVertex: false,
    },
    {
      id: 'resurrection',
      name: 'Resurrection',
      function:
        'Final climax. The protagonist faces death one last time and is reborn — applying the lesson at the highest stakes.',
      pageAnchor: 'p. 90-105',
      isVertex: true,
    },
    {
      id: 'return_with_elixir',
      name: 'Return with the Elixir',
      function:
        'The protagonist returns to the ordinary world transformed, bringing back something that benefits their community.',
      pageAnchor: 'p. 105-110',
      isVertex: true,
    },
  ],
}

const SAVE_THE_CAT: Skeleton = {
  id: 'save_the_cat',
  name: 'Save the Cat',
  source: 'Blake Snyder (2005)',
  description:
    'Fifteen beats tied to specific page numbers. Plot-forward, audience-aware, designed for commercial cinema.',
  bestFor:
    'Genre films, thrillers, comedies, anything with strong audience contract. When the audience is paying attention to the clock.',
  slots: [
    {
      id: 'opening_image',
      name: 'Opening Image',
      function:
        'A single visual that establishes tone, mood, and the protagonist before the story begins. The "before" snapshot.',
      pageAnchor: 'p. 1',
      isVertex: false,
    },
    {
      id: 'theme_stated',
      name: 'Theme Stated',
      function:
        'A line of dialogue — often from a secondary character — states the controlling idea the protagonist will have to learn.',
      pageAnchor: 'p. 5',
      isVertex: false,
    },
    {
      id: 'setup',
      name: 'Setup',
      function:
        'Establish protagonist, world, and the things that need fixing in their life. Plant what will be paid off.',
      pageAnchor: 'p. 1-10',
      isVertex: false,
    },
    {
      id: 'catalyst',
      name: 'Catalyst',
      function:
        'The inciting incident. Something happens TO the protagonist that disrupts the status quo. They have not yet decided to act.',
      pageAnchor: 'p. 12',
      isVertex: true,
    },
    {
      id: 'debate',
      name: 'Debate',
      function:
        'Protagonist resists or wrestles with the call. We feel the cost of acting. Establishes the stakes of leaving the comfort zone.',
      pageAnchor: 'p. 12-25',
      isVertex: false,
    },
    {
      id: 'break_into_2',
      name: 'Break Into 2',
      function:
        'The protagonist actively chooses to enter the new world / pursue the goal. End of Act 1. They are now committed.',
      pageAnchor: 'p. 25',
      isVertex: true,
    },
    {
      id: 'b_story',
      name: 'B Story',
      function:
        'A secondary storyline begins — usually a relationship — that will carry the theme. The B story is where the protagonist learns the lesson.',
      pageAnchor: 'p. 30',
      isVertex: false,
    },
    {
      id: 'fun_and_games',
      name: 'Fun and Games',
      function:
        'The "promise of the premise." The audience sees the trailer beats — the protagonist in the new world, doing what the story advertised.',
      pageAnchor: 'p. 30-55',
      isVertex: false,
    },
    {
      id: 'midpoint',
      name: 'Midpoint',
      function:
        'A false victory or false defeat. The stakes raise. The clock starts ticking faster. Often the want and need begin to diverge here.',
      pageAnchor: 'p. 55',
      isVertex: true,
    },
    {
      id: 'bad_guys_close_in',
      name: 'Bad Guys Close In',
      function:
        'External and internal pressure mounts. Allies fail, antagonists gain. The protagonist\'s old methods stop working.',
      pageAnchor: 'p. 55-75',
      isVertex: false,
    },
    {
      id: 'all_is_lost',
      name: 'All Is Lost',
      function:
        'The worst moment. The protagonist loses everything — often including a literal or symbolic death. The whiff of death.',
      pageAnchor: 'p. 75',
      isVertex: true,
    },
    {
      id: 'dark_night',
      name: 'Dark Night of the Soul',
      function:
        'The protagonist sits with the loss. Internal turning point — they realize their old self has failed them and must change.',
      pageAnchor: 'p. 75-85',
      isVertex: false,
    },
    {
      id: 'break_into_3',
      name: 'Break Into 3',
      function:
        'The protagonist, now changed (need has been integrated), commits to a new course of action. The plan that will work.',
      pageAnchor: 'p. 85',
      isVertex: true,
    },
    {
      id: 'finale',
      name: 'Finale',
      function:
        'Climax. Protagonist executes the new plan, defeats the antagonist (external) and their old self (internal). Want and need resolve.',
      pageAnchor: 'p. 85-110',
      isVertex: true,
    },
    {
      id: 'final_image',
      name: 'Final Image',
      function:
        'The mirror of the opening image — the "after" snapshot. Shows visually how the protagonist (and their world) has changed.',
      pageAnchor: 'p. 110',
      isVertex: false,
    },
  ],
}

export const SKELETONS: Skeleton[] = [
  THREE_ACT,
  STORY_CIRCLE,
  HEROS_JOURNEY,
  SAVE_THE_CAT,
]

export const SKELETONS_BY_ID: Record<string, Skeleton> = Object.fromEntries(
  SKELETONS.map((s) => [s.id, s]),
)

export function getSlot(
  skeletonId: string,
  slotId: string,
): SkeletonSlot | undefined {
  return SKELETONS_BY_ID[skeletonId]?.slots.find((s) => s.id === slotId)
}
