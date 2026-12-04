CREATE TABLE ballots (
  ballot_token text NOT NULL,
  export_id uuid NOT NULL,
  round_id uuid NOT NULL REFERENCES rounds (id),
  pair_id text NOT NULL,
  choice text NOT NULL,
  evidence_class text NOT NULL,
  seat_id uuid REFERENCES seats (id),
  entry_index integer,
  guest_session_id uuid REFERENCES guest_sessions (id),
  judge_session_id uuid REFERENCES judge_sessions (id),
  task_id text NOT NULL,
  workflow_id text NOT NULL,
  seq bigint NOT NULL,
  recorded_at timestamptz NOT NULL,
  PRIMARY KEY (ballot_token),
  CONSTRAINT ballots_choice_check CHECK (choice IN ('left', 'right', 'tie')),
  CONSTRAINT ballots_evidence_class_check CHECK (evidence_class IN ('counted', 'judge', 'guest')),
  CONSTRAINT ballots_evidence_consistency_check CHECK (
    (evidence_class = 'counted' AND seat_id IS NOT NULL AND entry_index IS NOT NULL
      AND guest_session_id IS NULL AND judge_session_id IS NULL)
    OR (evidence_class = 'guest' AND seat_id IS NULL AND entry_index IS NULL
      AND guest_session_id IS NOT NULL AND judge_session_id IS NULL)
    OR (evidence_class = 'judge' AND seat_id IS NULL AND entry_index IS NULL
      AND judge_session_id IS NOT NULL AND guest_session_id IS NULL)
  )
);
