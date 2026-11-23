import type { DepartmentId, PipelineStageKey } from '@mao/shared';

export interface WorkerPersona {
  id: string;
  name: string;
  title: string;
  departmentId: DepartmentId | 'overseer';
  isOverseer?: boolean;
  isLead: boolean;
  stageKeys: PipelineStageKey[];
  shirtColor: string;
  hairColor: string;
  hasGlasses: boolean;
  homeDesk: { gx: number; gy: number };
  bio: string;
  favoriteSpot: string;
  traits: string[];
  chatLines: string[];
  workLines: string[];
  overseerCheckLines?: string[];
}

export const WORKER_PERSONAS: WorkerPersona[] = [
  {
    id: 'worker-ciel',
    name: 'Ciel',
    title: 'Studio Overseer & Office Manager',
    departmentId: 'overseer',
    isOverseer: true,
    isLead: true,
    stageKeys: [],
    shirtColor: '#1f8ea8',
    hairColor: '#2a3759',
    hasGlasses: false,
    homeDesk: { gx: 2.5, gy: 8.8 },
    bio: 'Overseer of the entire studio. Patrols every room, welcomes new missions at Reception, keeps morale high, and escorts final diffs to the Approval Gate.',
    favoriteSpot: 'Patrolling every room & checking the War Room Corkboard',
    traits: ['Warm Leader', 'Organized', 'Always Checking In'],
    chatLines: [
      'How is everyone feeling today?',
      'Fresh espresso just brewed in Rec!',
      'Looking super crisp in here!',
      'Don’t forget to stretch!',
      'Mochi seems extra cozy today.',
    ],
    workLines: [
      'Coordinating the 5-stage handoff!',
      'Checking on the pipeline board…',
      'Keeping every room in sync!',
    ],
    overseerCheckLines: [
      'Great momentum, team!',
      'Strategy looks rock solid!',
      'Research notes are crystal clear!',
      'Clean architecture, Engineering!',
      'Ready for human sign-off soon!',
    ],
  },
  {
    id: 'worker-mina',
    name: 'Mina',
    title: 'Lead Strategist',
    departmentId: 'dept-strategy',
    isLead: true,
    stageKeys: ['reasoning'],
    shirtColor: '#3c78d8',
    hairColor: '#3a2a4d',
    hasGlasses: true,
    homeDesk: { gx: 2.2, gy: 2.7 },
    bio: 'Calm systems thinker who loves untangling tricky requirements over an afternoon oat latte and sketching clean edge-case checklists.',
    favoriteSpot: 'Espresso Counter & Strategy Corkboard',
    traits: ['Analytical', 'Espresso Fan', 'Big-Picture'],
    chatLines: [
      'Wait—what if we simplify Step 2?',
      'Oat latte o’clock?',
      'Let’s keep the scope super clean!',
      'Have you seen the new notes on the board?',
    ],
    workLines: [
      'Mapping constraints & edge cases…',
      'Breaking down the mission brief!',
      'Drafting Stage 1 reasoning notes…',
    ],
  },
  {
    id: 'worker-leo',
    name: 'Leo',
    title: 'Systems Planner',
    departmentId: 'dept-strategy',
    isLead: false,
    stageKeys: ['planning'],
    shirtColor: '#5694eb',
    hairColor: '#8f5228',
    hasGlasses: false,
    homeDesk: { gx: 4.1, gy: 3.4 },
    bio: 'Optimistic blueprint crafter who turns raw research into tidy file-by-file specs—and constantly challenges coworkers to ping-pong.',
    favoriteSpot: 'Rec Room Ping-Pong Table',
    traits: ['Structured', 'Upbeat', 'Ping-Pong Rival'],
    chatLines: [
      'Quick ping-pong rally?',
      'I’ve got a clean blueprint idea!',
      'Love when a spec clicks together.',
      'Who stole the good whiteboard marker?',
    ],
    workLines: [
      'Writing file-by-file implementation spec…',
      'Connecting Stage 1 & Stage 2 findings!',
      'Finalizing Stage 3 plan…',
    ],
  },
  {
    id: 'worker-sora',
    name: 'Sora',
    title: 'Lead Researcher',
    departmentId: 'dept-research',
    isLead: true,
    stageKeys: ['research'],
    shirtColor: '#2f9e66',
    hairColor: '#7c4322',
    hasGlasses: true,
    homeDesk: { gx: 7.2, gy: 2.7 },
    bio: 'Bookworm detective who knows where every doc and reference lives. Enjoys quiet chats by the water cooler and watering studio ferns.',
    favoriteSpot: 'Research Library & Water Cooler',
    traits: ['Thorough', 'Curious', 'Bookworm'],
    chatLines: [
      'Found an awesome doc reference!',
      'Water cooler gossip time?',
      'Always double-check the source!',
      'The ferns are thriving today.',
    ],
    workLines: [
      'Scanning workspace files read-only…',
      'Cross-checking docs & patterns!',
      'Compiling verified research brief…',
    ],
  },
  {
    id: 'worker-toby',
    name: 'Toby',
    title: 'Web Scout',
    departmentId: 'dept-research',
    isLead: false,
    stageKeys: ['research'],
    shirtColor: '#4bbd81',
    hairColor: '#4e3524',
    hasGlasses: false,
    homeDesk: { gx: 9.2, gy: 3.4 },
    bio: 'Fast-moving web scout and retro arcade high-score champion who races back from the Server Room with fresh findings.',
    favoriteSpot: 'Retro 16-Bit Arcade Cabinet',
    traits: ['Speedy', 'Arcade Champ', 'Trivia Buff'],
    chatLines: [
      'Almost beat my arcade high score!',
      'Server rack lights are looking spicy!',
      'Did you know Node 26 has built-in SQLite?',
      'Grabbing a donut—want one?',
    ],
    workLines: [
      'Querying live web docs!',
      'Pulling fresh references from Server Room!',
      'Synthesizing scout report…',
    ],
  },
  {
    id: 'worker-kai',
    name: 'Kai',
    title: 'Lead Engineer',
    departmentId: 'dept-engineering',
    isLead: true,
    stageKeys: ['code_draft'],
    shirtColor: '#d98423',
    hairColor: '#23283b',
    hasGlasses: false,
    homeDesk: { gx: 8.5, gy: 8.4 },
    bio: 'Headphone-wearing TypeScript artisan who writes crisp modular diffs in Staging Mode and plays fiercely competitive ping-pong.',
    favoriteSpot: 'Engineering Bay & Ping-Pong Table',
    traits: ['Focused', 'Clean Coder', 'Competitive'],
    chatLines: [
      'Zero TypeScript errors—pure bliss.',
      'Rematch at ping-pong, Leo?',
      'Staged diffs keep everything safe!',
      'Vinyl track in the lounge slaps.',
    ],
    workLines: [
      'Drafting clean staged diffs…',
      'Wiring modules in read-only staging!',
      'Polishing Stage 4 code draft…',
    ],
  },
  {
    id: 'worker-nora',
    name: 'Nora',
    title: 'Code & QA Crafter',
    departmentId: 'dept-engineering',
    isLead: false,
    stageKeys: ['code_draft'],
    shirtColor: '#e8a23a',
    hairColor: '#a13d2d',
    hasGlasses: true,
    homeDesk: { gx: 11.6, gy: 8.4 },
    bio: 'Detail-loving QA craftsperson who catches edge cases before Stage 5 approval and regularly visits Mochi the office cat for inspiration.',
    favoriteSpot: 'Mochi the Cat’s Cushion & Lounge Sofa',
    traits: ['Detail-Oriented', 'Cat Lover', 'Calm'],
    chatLines: [
      'Mochi is purring so loudly!',
      'Edge cases checked and verified.',
      'Always nice having Undo backups!',
      'Coffee break on the lounge couch?',
    ],
    workLines: [
      'Checking edge cases & diff cleanliness…',
      'Validating staged TypeScript output…',
      'Preparing Stage 5 approval bundle!',
    ],
  },
];

export function getPersonaById(id: string): WorkerPersona | undefined {
  return WORKER_PERSONAS.find((w) => w.id === id);
}
