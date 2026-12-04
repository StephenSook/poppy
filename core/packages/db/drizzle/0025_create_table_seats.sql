CREATE TABLE seats (
  id uuid NOT NULL,
  round_id uuid NOT NULL REFERENCES rounds (id),
  engine_seat_id text NOT NULL,
  seq integer NOT NULL,
  participant_id uuid REFERENCES participants (id),
  schedule jsonb NOT NULL,
  status text NOT NULL,
  assigned_at timestamptz,
  seat_deadline timestamptz,
  replaces_seat_id uuid,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT seats_status_check CHECK (status IN ('open', 'filled', 'excluded', 'released')),
  CONSTRAINT seats_deadline_nn_when_participant_nn CHECK ((participant_id IS NULL) OR (seat_deadline IS NOT NULL))
);
