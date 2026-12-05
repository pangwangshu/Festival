BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS orgs.scheduling_capacity_revisions (
    organization_id TEXT NOT NULL,
    festival_id TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision > 0),
    config JSONB NOT NULL CHECK (jsonb_typeof(config) = 'object'),
    actor_uid TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (organization_id, festival_id, revision),
    FOREIGN KEY (festival_id, organization_id) REFERENCES orgs.festivals (id, organization_id) ON DELETE CASCADE
);

COMMIT;
