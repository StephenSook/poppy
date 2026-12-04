ALTER TABLE ballots ADD CONSTRAINT ballots_pair_id_fk FOREIGN KEY (pair_id) REFERENCES sealed.pairs (id) NOT VALID;
