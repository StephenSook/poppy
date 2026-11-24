export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

export type Choice = 'left' | 'right' | 'tie';
export type EvidenceClass = 'counted' | 'judge' | 'guest';

/** Which side of a pair an output came from: the workflow or the plain model. */
export type Arm = 'workflow' | 'baseline';

export interface RoundPlan {
  workflowsPerArena: number;
  tasksPerWorkflow: number;
  countedBallotsPerTaskPerWorkflow: number;
  seats: number;
  ballotsPerSeat: number;
  tasksPerWorkflowPerSeat: number;
}

/** Voter-facing. No arm, creator, workflow, model, baseline or side field. */
export interface PairView {
  pairId: string;
  leftOutputId: string;
  rightOutputId: string;
  leftOutput: string;
  rightOutput: string;
}

/** Server-only. A separate type from PairView. */
export interface PrivateMapping {
  pairId: string;
  left: Arm;
  right: Arm;
  /** Server-only. The caller's own id of the workflow this pair belongs to. Used to build a Ballot. */
  workflowId: string;
  /** Server-only. The caller's own id of the task this pair belongs to. Used to build a Ballot. */
  taskId: string;
}

/** What the client sends. Nothing else is read from the client. */
export interface VoterBallotSubmission {
  pairId: string;
  ballotToken: string;
  choice: Choice;
}

/** The server-side record. The caller builds it; the client never sends it. */
export interface Ballot {
  readonly ballotToken: string;
  readonly pairId: string;
  readonly choice: Choice;
  readonly seatId: string;
  readonly evidenceClass: EvidenceClass;
  readonly taskId: string;
  readonly workflowId: string;
}
