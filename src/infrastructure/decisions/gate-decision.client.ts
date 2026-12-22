export const GATE_DECISION_CLIENT = Symbol('GATE_DECISION_CLIENT');

/** A Jev Noul question: a yes/no judgement with descriptive criteria. */
export interface GateNoulQuestion {
  type: 'noul';
  instructions: string;
  criteria: { true: string; false: string };
}

/**
 * Jev-shaped gate request: one state to evaluate and one Noul question.
 * The adapter returns the probability that the answer is yes.
 */
export interface GateDecisionRequest {
  state: string;
  questions: { good_seed: GateNoulQuestion };
}

export interface GateDecisionClient {
  /** Returns Jev's Noul probability (0..1) for the good_seed question. */
  decide(request: GateDecisionRequest): Promise<number>;
}
