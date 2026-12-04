CREATE UNIQUE INDEX ASYNC idempotency_keys_scope_uidx ON idempotency_keys (actor_id, key);
