ALTER TABLE sealed.task_bodies ADD CONSTRAINT task_bodies_task_id_fk FOREIGN KEY (task_id) REFERENCES tasks (id) NOT VALID;
