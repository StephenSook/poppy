ALTER TABLE seats ADD CONSTRAINT seats_replaces_seat_id_fk FOREIGN KEY (replaces_seat_id) REFERENCES seats (id) NOT VALID;
