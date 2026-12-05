/**
 * The complete PostgreSQL target shape for a new Festival database.
 *
 * This intentionally creates an empty, final schema only. It contains no
 * compatibility migration, data conversion, or reset operation.
 */
import { sql } from "bun";

export function postgresSchemaName(schema: string): string {
	if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(schema)) {
		throw new Error("Database schema is invalid.");
	}
	return schema;
}

export function buildCanonicalPostgresSchemaSql(schema: string): string {
	const safeSchema = postgresSchemaName(schema);

	return `
		CREATE SCHEMA IF NOT EXISTS ${safeSchema};
		CREATE EXTENSION IF NOT EXISTS pgcrypto;
		CREATE EXTENSION IF NOT EXISTS btree_gist;
		CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

		CREATE TABLE IF NOT EXISTS ${safeSchema}.schema_migrations (
			version TEXT PRIMARY KEY,
			filename TEXT NOT NULL,
			checksum TEXT NOT NULL,
			applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.organizations (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL UNIQUE,
			slug TEXT NOT NULL UNIQUE,
			timezone TEXT NOT NULL DEFAULT 'UTC',
			default_currency_code TEXT NOT NULL DEFAULT 'USD',
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.organization_divisions (
			id TEXT PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE RESTRICT,
			display_name TEXT NOT NULL,
			normalized_name TEXT NOT NULL,
			is_active BOOLEAN NOT NULL DEFAULT TRUE,
			display_order INTEGER NOT NULL CHECK (display_order >= 0),
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			UNIQUE (id, organization_id)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.users (
			id TEXT PRIMARY KEY,
			firebase_uid TEXT NOT NULL UNIQUE,
			email TEXT NOT NULL UNIQUE,
			display_name TEXT NOT NULL,
			disassociated BOOLEAN NOT NULL DEFAULT FALSE,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.memberships (
			id TEXT PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			user_id TEXT NOT NULL REFERENCES ${safeSchema}.users (id) ON DELETE CASCADE,
			role TEXT NOT NULL,
			origin TEXT NOT NULL,
			joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			welcome_dismissed_at TIMESTAMPTZ NULL
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.invites (
			id TEXT PRIMARY KEY,
			token TEXT NOT NULL UNIQUE,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			email TEXT NOT NULL,
			role TEXT NOT NULL,
			invited_by_user_id TEXT NOT NULL REFERENCES ${safeSchema}.users (id) ON DELETE CASCADE,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			accepted_at TIMESTAMPTZ NULL
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.festivals (
			id TEXT PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			code TEXT NOT NULL,
			short_name TEXT NOT NULL,
			is_primary BOOLEAN NOT NULL DEFAULT FALSE,
			name TEXT NOT NULL,
			start_date DATE NOT NULL,
			end_date DATE NOT NULL,
			registration_opens_at TIMESTAMPTZ NULL,
			registration_closes_at TIMESTAMPTZ NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			UNIQUE (id, organization_id)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.shopify_integrations (
			organization_id TEXT PRIMARY KEY REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			store_domain TEXT NOT NULL,
			client_id TEXT NOT NULL,
			encrypted_client_secret TEXT NOT NULL,
			encrypted_storefront_private_token TEXT NULL,
			verification_status TEXT NOT NULL DEFAULT 'unknown' CHECK (verification_status IN ('unknown', 'ok', 'failed')),
			verified_shop_gid TEXT NULL,
			verified_shop_domain TEXT NULL,
			granted_scopes TEXT[] NOT NULL DEFAULT '{}',
			can_read_products BOOLEAN NOT NULL DEFAULT FALSE,
			can_write_products BOOLEAN NOT NULL DEFAULT FALSE,
			can_write_inventory BOOLEAN NOT NULL DEFAULT FALSE,
			can_read_orders BOOLEAN NOT NULL DEFAULT FALSE,
			integration_version BIGINT NOT NULL DEFAULT 1 CHECK (integration_version > 0),
			verified_at TIMESTAMPTZ NULL,
			last_tested_at TIMESTAMPTZ NULL,
			last_error TEXT NULL,
			last_failure_category TEXT NULL CHECK (last_failure_category IS NULL OR last_failure_category IN ('credentials', 'identity_mismatch', 'shop_ownership_conflict', 'missing_scope', 'transport', 'upstream')),
			webhook_readiness_status TEXT NOT NULL DEFAULT 'unknown' CHECK (webhook_readiness_status IN ('unknown', 'checking', 'ready', 'failed')),
			webhook_checked_at TIMESTAMPTZ NULL,
			webhook_error TEXT NULL,
			webhook_failure_category TEXT NULL CHECK (webhook_failure_category IS NULL OR webhook_failure_category IN ('configuration', 'missing_scope', 'permission', 'protected_data', 'callback', 'transport', 'upstream')),
			webhook_request_id TEXT NULL CHECK (webhook_request_id IS NULL OR webhook_request_id ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			CONSTRAINT shopify_integrations_webhook_result_check CHECK (
				(webhook_readiness_status = 'unknown' AND webhook_checked_at IS NULL AND webhook_error IS NULL AND webhook_failure_category IS NULL AND webhook_request_id IS NULL)
				OR (webhook_readiness_status IN ('checking', 'ready') AND webhook_checked_at IS NOT NULL AND webhook_error IS NULL AND webhook_failure_category IS NULL AND webhook_request_id IS NULL)
				OR (webhook_readiness_status = 'failed' AND webhook_checked_at IS NOT NULL AND webhook_error IS NOT NULL AND webhook_failure_category IS NOT NULL)
			)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.products (
			id TEXT PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			product_category TEXT NOT NULL CHECK (product_category IN ('membership')),
			entitlement_class TEXT NOT NULL CHECK (entitlement_class IN ('teacher_membership', 'accompanist_membership')),
			duration_days INTEGER NOT NULL CHECK (duration_days > 0 AND duration_days <= 36500),
			is_active BOOLEAN NOT NULL DEFAULT TRUE,
			shopify_product_gid TEXT NOT NULL,
			shopify_variant_gid TEXT NOT NULL,
			product_name_snapshot TEXT NOT NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.membership_division_policies (
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			entitlement_class TEXT NOT NULL CHECK (entitlement_class IN ('teacher_membership', 'accompanist_membership')),
			policy TEXT NOT NULL CHECK (policy IN ('exactly_one', 'one_to_two', 'one_to_all')),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			PRIMARY KEY (organization_id, entitlement_class)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.membership_division_policy_history (
			id TEXT PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			entitlement_class TEXT NOT NULL CHECK (entitlement_class IN ('teacher_membership', 'accompanist_membership')),
			policy TEXT NOT NULL CHECK (policy IN ('exactly_one', 'one_to_two', 'one_to_all')),
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.registration_age_configurations (
			organization_id TEXT PRIMARY KEY REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			registration_age_date DATE NOT NULL,
			updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.registration_catalog_values (
			id TEXT PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			kind TEXT NOT NULL CHECK (kind IN ('class_subtype', 'instrument')),
			display_name TEXT NOT NULL, normalized_name TEXT NOT NULL,
			is_active BOOLEAN NOT NULL DEFAULT TRUE,
			display_order INTEGER NOT NULL CHECK (display_order >= 0),
			required_subtype_id TEXT NULL,
			collaborative BOOLEAN NOT NULL DEFAULT FALSE,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			UNIQUE (organization_id, kind, normalized_name), UNIQUE (organization_id, kind, display_order),
			UNIQUE (id, organization_id),
			FOREIGN KEY (required_subtype_id, organization_id) REFERENCES ${safeSchema}.registration_catalog_values (id, organization_id) ON DELETE SET NULL (required_subtype_id),
			CHECK (required_subtype_id IS NULL OR required_subtype_id <> id),
			CONSTRAINT registration_catalog_values_collaborative_subtype_check CHECK (kind = 'class_subtype' OR collaborative = FALSE)
		);
		CREATE UNIQUE INDEX IF NOT EXISTS registration_catalog_values_id_organization_key ON ${safeSchema}.registration_catalog_values (id, organization_id);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.festival_class_configurations (
			id TEXT PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			festival_id TEXT NOT NULL REFERENCES ${safeSchema}.festivals (id) ON DELETE RESTRICT,
			display_name TEXT NOT NULL,
			class_subtype_id TEXT NOT NULL REFERENCES ${safeSchema}.registration_catalog_values (id),
			division_id TEXT NOT NULL REFERENCES ${safeSchema}.organization_divisions (id),
			minimum_age INTEGER NOT NULL, maximum_age INTEGER NOT NULL,
			price TEXT NOT NULL, maximum_performance_pieces INTEGER NOT NULL,
			performance_minutes INTEGER NOT NULL, capacity INTEGER NOT NULL,
			is_active BOOLEAN NOT NULL DEFAULT TRUE,
			shopify_product_gid TEXT NOT NULL UNIQUE, shopify_variant_gid TEXT NOT NULL UNIQUE,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			CHECK (minimum_age >= 0 AND maximum_age >= minimum_age AND maximum_performance_pieces IN (1, 2, 3) AND performance_minutes > 0 AND capacity > 0),
			UNIQUE (id, organization_id), UNIQUE (id, organization_id, festival_id),
			FOREIGN KEY (festival_id, organization_id) REFERENCES ${safeSchema}.festivals (id, organization_id) ON DELETE RESTRICT,
			FOREIGN KEY (class_subtype_id, organization_id) REFERENCES ${safeSchema}.registration_catalog_values (id, organization_id) ON DELETE RESTRICT,
			FOREIGN KEY (division_id, organization_id) REFERENCES ${safeSchema}.organization_divisions (id, organization_id) ON DELETE RESTRICT
		);
		CREATE UNIQUE INDEX IF NOT EXISTS festival_class_configurations_id_organization_key ON ${safeSchema}.festival_class_configurations (id, organization_id);
		CREATE UNIQUE INDEX IF NOT EXISTS festival_class_configurations_id_organization_festival_key ON ${safeSchema}.festival_class_configurations (id, organization_id, festival_id);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.festival_class_capacity_audit_logs (
			id TEXT PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			festival_id TEXT NOT NULL REFERENCES ${safeSchema}.festivals (id) ON DELETE CASCADE,
			festival_class_id TEXT NOT NULL REFERENCES ${safeSchema}.festival_class_configurations (id) ON DELETE CASCADE,
			actor_uid TEXT NULL,
			action TEXT NOT NULL CHECK (action IN ('class_created', 'capacity_updated')),
			previous_capacity INTEGER NULL CHECK (previous_capacity IS NULL OR previous_capacity > 0),
			new_capacity INTEGER NOT NULL CHECK (new_capacity > 0),
			placed_count_at_change INTEGER NOT NULL CHECK (placed_count_at_change >= 0),
			availability_after_change TEXT NOT NULL CHECK (availability_after_change IN ('open', 'waitlist')),
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			FOREIGN KEY (festival_class_id, organization_id, festival_id) REFERENCES ${safeSchema}.festival_class_configurations (id, organization_id, festival_id) ON DELETE CASCADE
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.festival_class_subtypes (
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			festival_id TEXT NOT NULL REFERENCES ${safeSchema}.festivals (id) ON DELETE CASCADE,
			class_subtype_id TEXT NOT NULL REFERENCES ${safeSchema}.registration_catalog_values (id) ON DELETE RESTRICT,
			PRIMARY KEY (festival_id, class_subtype_id),
			FOREIGN KEY (festival_id, organization_id) REFERENCES ${safeSchema}.festivals (id, organization_id) ON DELETE CASCADE,
			FOREIGN KEY (class_subtype_id, organization_id) REFERENCES ${safeSchema}.registration_catalog_values (id, organization_id) ON DELETE RESTRICT
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.festival_customers (
			id TEXT PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations(id) ON DELETE CASCADE,
			shopify_customer_gid TEXT NOT NULL,
			name TEXT NULL, name_source TEXT NULL CHECK (name_source IN ('shopify','festival')), name_updated_at TIMESTAMPTZ NULL,
			email TEXT NULL, email_source TEXT NULL CHECK (email_source IN ('shopify','festival')), email_updated_at TIMESTAMPTZ NULL,
			mailing_address JSONB NULL, mailing_address_source TEXT NULL CHECK (mailing_address_source IN ('shopify','festival')), mailing_address_updated_at TIMESTAMPTZ NULL,
			phone TEXT NULL, phone_source TEXT NULL CHECK (phone_source IN ('shopify','festival')), phone_updated_at TIMESTAMPTZ NULL,
			created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL,
			UNIQUE (organization_id, shopify_customer_gid), UNIQUE (id, organization_id), UNIQUE (id, organization_id, shopify_customer_gid)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.shopify_customer_account_integrations (
			organization_id TEXT PRIMARY KEY REFERENCES ${safeSchema}.organizations(id) ON DELETE CASCADE,
			storefront_domain TEXT NOT NULL, client_id TEXT NOT NULL, encrypted_client_secret TEXT NOT NULL,
			readiness TEXT NOT NULL DEFAULT 'unknown' CHECK (readiness IN ('unknown','ready','failed')),
			can_read_orders BOOLEAN NOT NULL DEFAULT FALSE, integration_version BIGINT NOT NULL DEFAULT 1 CHECK (integration_version > 0),
			verified_at TIMESTAMPTZ NULL, last_error TEXT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.shopify_customer_oauth_states (
			state_hash TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations(id) ON DELETE CASCADE,
			nonce TEXT NOT NULL, return_to TEXT NOT NULL, offering_id TEXT NULL, expires_at TIMESTAMPTZ NOT NULL
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.shopify_customer_sessions (
			session_id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations(id) ON DELETE CASCADE,
			customer_id TEXT NOT NULL, shopify_customer_gid TEXT NOT NULL, encrypted_tokens TEXT NOT NULL, csrf_token TEXT NOT NULL,
			integration_version BIGINT NOT NULL, created_at TIMESTAMPTZ NOT NULL, last_seen_at TIMESTAMPTZ NOT NULL,
			expires_at TIMESTAMPTZ NOT NULL, revoked_at TIMESTAMPTZ NULL,
			FOREIGN KEY (customer_id,organization_id,shopify_customer_gid) REFERENCES ${safeSchema}.festival_customers(id,organization_id,shopify_customer_gid) ON DELETE CASCADE
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.festival_customer_staff_consents (
			customer_id TEXT NOT NULL, organization_id TEXT NOT NULL, privacy_notice_version TEXT NOT NULL,
			consented_at TIMESTAMPTZ NOT NULL, PRIMARY KEY (customer_id,privacy_notice_version),
			FOREIGN KEY (customer_id,organization_id) REFERENCES ${safeSchema}.festival_customers(id,organization_id) ON DELETE CASCADE
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.festival_customer_profile_access_audit (
			id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations(id) ON DELETE CASCADE,
			actor_uid TEXT NOT NULL, action TEXT NOT NULL CHECK (action IN ('view','search')),
			target_customer_id TEXT NULL, result_count INTEGER NULL CHECK (result_count >= 0), occurred_at TIMESTAMPTZ NOT NULL
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.festival_children (
			id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, parent_customer_id TEXT NOT NULL,
			display_name TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL,
			UNIQUE (id, organization_id), UNIQUE (id, organization_id, parent_customer_id),
			FOREIGN KEY (organization_id) REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			FOREIGN KEY (parent_customer_id, organization_id) REFERENCES ${safeSchema}.festival_customers (id, organization_id) ON DELETE CASCADE
		);
		CREATE UNIQUE INDEX IF NOT EXISTS festival_children_id_organization_key ON ${safeSchema}.festival_children (id, organization_id);
		CREATE UNIQUE INDEX IF NOT EXISTS festival_children_id_organization_parent_key ON ${safeSchema}.festival_children (id, organization_id, parent_customer_id);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.festival_child_age_snapshots (
			id TEXT PRIMARY KEY, child_id TEXT NOT NULL, organization_id TEXT NOT NULL,
			age INTEGER NOT NULL, created_at TIMESTAMPTZ NOT NULL, valid_until TIMESTAMPTZ NOT NULL, superseded_at TIMESTAMPTZ NULL,
			FOREIGN KEY (child_id, organization_id) REFERENCES ${safeSchema}.festival_children (id, organization_id) ON DELETE CASCADE
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.festival_class_waitlist_entries (
			id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			festival_id TEXT NOT NULL REFERENCES ${safeSchema}.festivals (id) ON DELETE CASCADE,
			festival_class_id TEXT NOT NULL REFERENCES ${safeSchema}.festival_class_configurations (id) ON DELETE CASCADE,
			parent_customer_id TEXT NOT NULL REFERENCES ${safeSchema}.festival_customers (id) ON DELETE CASCADE,
			child_id TEXT NOT NULL REFERENCES ${safeSchema}.festival_children (id) ON DELETE CASCADE,
			status TEXT NOT NULL CHECK (status IN ('active', 'withdrawn')),
			joined_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
			withdrawn_at TIMESTAMPTZ,
			created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
			UNIQUE (id, organization_id, festival_class_id, parent_customer_id, child_id),
			FOREIGN KEY (festival_class_id, organization_id, festival_id) REFERENCES ${safeSchema}.festival_class_configurations (id, organization_id, festival_id) ON DELETE CASCADE,
			FOREIGN KEY (parent_customer_id, organization_id) REFERENCES ${safeSchema}.festival_customers (id, organization_id) ON DELETE CASCADE,
			FOREIGN KEY (child_id, organization_id, parent_customer_id) REFERENCES ${safeSchema}.festival_children (id, organization_id, parent_customer_id) ON DELETE CASCADE
		);
		CREATE UNIQUE INDEX IF NOT EXISTS festival_class_waitlist_entries_reference_key ON ${safeSchema}.festival_class_waitlist_entries (id, organization_id, festival_class_id, parent_customer_id, child_id);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.festival_class_waitlist_events (
			id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			waitlist_entry_id UUID NOT NULL REFERENCES ${safeSchema}.festival_class_waitlist_entries (id) ON DELETE CASCADE,
			festival_class_id TEXT NOT NULL REFERENCES ${safeSchema}.festival_class_configurations (id) ON DELETE CASCADE,
			parent_customer_id TEXT NOT NULL REFERENCES ${safeSchema}.festival_customers (id) ON DELETE CASCADE,
			child_id TEXT NOT NULL REFERENCES ${safeSchema}.festival_children (id) ON DELETE CASCADE,
			action TEXT NOT NULL CHECK (action IN ('joined', 'withdrawn', 'rejoined')),
			actor_type TEXT NOT NULL CHECK (actor_type IN ('parent', 'admin')),
			actor_id TEXT NOT NULL,
			occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
			FOREIGN KEY (waitlist_entry_id, organization_id, festival_class_id, parent_customer_id, child_id)
				REFERENCES ${safeSchema}.festival_class_waitlist_entries (id, organization_id, festival_class_id, parent_customer_id, child_id) ON DELETE CASCADE
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.customer_festival_availability (
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			festival_id TEXT NOT NULL REFERENCES ${safeSchema}.festivals (id) ON DELETE CASCADE,
			customer_id TEXT NOT NULL,
			subject_type TEXT NOT NULL CHECK (subject_type IN ('accompanist', 'child')),
			subject_id TEXT NOT NULL,
			festival_date DATE NOT NULL,
			available_hours JSONB NOT NULL DEFAULT '[]'::jsonb,
			updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			PRIMARY KEY (organization_id, festival_id, subject_type, subject_id, festival_date),
			FOREIGN KEY (festival_id, organization_id) REFERENCES ${safeSchema}.festivals (id, organization_id) ON DELETE CASCADE,
			FOREIGN KEY (customer_id, organization_id) REFERENCES ${safeSchema}.festival_customers (id, organization_id) ON DELETE CASCADE,
			CONSTRAINT chk_customer_festival_availability_hours CHECK (jsonb_typeof(available_hours) = 'array' AND available_hours <@ '[8,9,10,11,12,13,14,15,16,17]'::jsonb)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.checkout_carts (
			reference TEXT PRIMARY KEY, shopify_cart_id TEXT NOT NULL,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			customer_id TEXT NOT NULL, session_id TEXT NOT NULL, integration_version BIGINT NOT NULL,
			status TEXT NOT NULL CHECK (status IN ('ready', 'checkout_started', 'expired', 'superseded')),
			expires_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.checkout_intents (
			id TEXT PRIMARY KEY, correlation_id TEXT NOT NULL UNIQUE,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			customer_id TEXT NOT NULL, session_id TEXT NOT NULL, idempotency_key TEXT NOT NULL,
			intent_type TEXT NOT NULL DEFAULT 'membership' CHECK (intent_type IN ('membership', 'class_entry')),
			offering_id TEXT NULL REFERENCES ${safeSchema}.products (id), entitlement_class TEXT NULL, duration_days INTEGER NULL,
			festival_class_id TEXT NULL REFERENCES ${safeSchema}.festival_class_configurations (id),
			child_id TEXT NULL REFERENCES ${safeSchema}.festival_children (id),
			shopify_product_gid TEXT NOT NULL, shopify_variant_gid TEXT NOT NULL, policy_version TEXT NULL,
			division_id TEXT NULL, division_name_snapshot TEXT NULL, staff_access_consent BOOLEAN NOT NULL DEFAULT FALSE,
			amount TEXT NOT NULL, currency_code TEXT NOT NULL, line_identity_protocol TEXT NULL,
			cart_reference TEXT NULL REFERENCES ${safeSchema}.checkout_carts (reference),
			status TEXT NOT NULL CHECK (status IN ('creating', 'ready', 'checkout_started', 'failed', 'expired', 'superseded', 'approved', 'rejected', 'needs_review')),
			expires_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			UNIQUE (id, organization_id),
			FOREIGN KEY (festival_class_id, organization_id) REFERENCES ${safeSchema}.festival_class_configurations (id, organization_id) ON DELETE RESTRICT,
			FOREIGN KEY (child_id, organization_id) REFERENCES ${safeSchema}.festival_children (id, organization_id) ON DELETE RESTRICT
		);
		CREATE UNIQUE INDEX IF NOT EXISTS checkout_intents_id_organization_key ON ${safeSchema}.checkout_intents (id, organization_id);
CREATE TABLE IF NOT EXISTS ${safeSchema}.class_checkout_executions (
    intent_id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, customer_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL, request_snapshot JSONB NOT NULL,
    storefront_binding JSONB NULL,
    state TEXT NOT NULL DEFAULT 'ready' CHECK (state IN ('ready','running','retryable','recovery_required','completed','rejected')),
    checkpoint TEXT NOT NULL DEFAULT 'prepared' CHECK (checkpoint IN ('prepared','create_dispatched','remote_cart_known','attached')),
    generation BIGINT NOT NULL DEFAULT 0 CHECK (generation >= 0),
    lease_owner TEXT NULL, lease_expires_at TIMESTAMPTZ NULL,
    shopify_cart_id TEXT NULL, result_code TEXT NULL,
    recovery_reference TEXT NOT NULL UNIQUE, recovery_recorded_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(), updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CHECK ((lease_owner IS NULL) = (lease_expires_at IS NULL)),
    CHECK ((state = 'running') = (lease_owner IS NOT NULL)),
    FOREIGN KEY (intent_id, organization_id) REFERENCES ${safeSchema}.checkout_intents(id, organization_id) ON DELETE RESTRICT,
    UNIQUE (intent_id, organization_id)
);
CREATE TABLE IF NOT EXISTS ${safeSchema}.class_checkout_execution_events (
    id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, intent_id TEXT NOT NULL,
    generation BIGINT NOT NULL, event_type TEXT NOT NULL, evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (intent_id, organization_id) REFERENCES ${safeSchema}.class_checkout_executions(intent_id, organization_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS class_checkout_executions_recovery_idx ON ${safeSchema}.class_checkout_executions (organization_id,customer_id,state);
CREATE INDEX IF NOT EXISTS idx_class_checkout_executions_running_lease ON ${safeSchema}.class_checkout_executions (organization_id, lease_expires_at) WHERE (state = 'running');
CREATE INDEX IF NOT EXISTS class_checkout_execution_events_intent_idx ON ${safeSchema}.class_checkout_execution_events (organization_id,intent_id,created_at);

		CREATE TABLE IF NOT EXISTS ${safeSchema}.checkout_intent_lines (
			id TEXT PRIMARY KEY,
			checkout_intent_id TEXT NOT NULL REFERENCES ${safeSchema}.checkout_intents (id) ON DELETE CASCADE,
			line_index INTEGER NOT NULL,
			line_type TEXT NOT NULL DEFAULT 'class_entry',
			festival_class_id TEXT NULL REFERENCES ${safeSchema}.festival_class_configurations (id),
			child_id TEXT NULL REFERENCES ${safeSchema}.festival_children (id),
			offering_id TEXT NULL REFERENCES ${safeSchema}.products (id),
			shopify_product_gid TEXT NOT NULL,
			shopify_variant_gid TEXT NOT NULL,
			amount TEXT NOT NULL,
			currency_code TEXT NOT NULL,
			division_id TEXT NULL,
			division_name_snapshot TEXT NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			class_registration_id TEXT NULL
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.class_registrations (
			id TEXT NOT NULL PRIMARY KEY,
			organization_id TEXT NOT NULL,
			festival_id TEXT NOT NULL,
			festival_class_id TEXT NOT NULL,
			parent_customer_id TEXT NOT NULL,
			child_id TEXT NOT NULL,
			state TEXT NOT NULL CHECK (state = ANY (ARRAY['draft'::text, 'waitlist'::text, 'available_for_registration'::text, 'registered'::text, 'withdrawn'::text, 'discarded'::text])),
			queued_at TIMESTAMPTZ NULL,
			offered_at TIMESTAMPTZ NULL,
			registered_at TIMESTAMPTZ NULL,
			withdrawn_at TIMESTAMPTZ NULL,
			discarded_at TIMESTAMPTZ NULL,
			checkout_intent_id TEXT NULL,
			checkout_intent_line_id TEXT NULL,
			shopify_order_gid TEXT NULL,
			shopify_order_line_gid TEXT NULL,
			paid_amount_cents INTEGER NULL CHECK (paid_amount_cents IS NULL OR paid_amount_cents >= 0),
			paid_currency_code TEXT NULL CHECK (paid_currency_code IS NULL OR paid_currency_code ~ '^[A-Z]{3}$'),
			admitted_cart_reference TEXT NULL,
			capacity_at_allocation INTEGER NULL CHECK (capacity_at_allocation IS NULL OR capacity_at_allocation > 0),
			placed_count_before_allocation INTEGER NULL CHECK (placed_count_before_allocation IS NULL OR placed_count_before_allocation >= 0),
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			UNIQUE (id, organization_id),
			FOREIGN KEY (organization_id) REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			FOREIGN KEY (festival_id, organization_id) REFERENCES ${safeSchema}.festivals (id, organization_id) ON DELETE CASCADE,
			FOREIGN KEY (festival_class_id, organization_id, festival_id) REFERENCES ${safeSchema}.festival_class_configurations (id, organization_id, festival_id) ON DELETE CASCADE,
			FOREIGN KEY (parent_customer_id, organization_id) REFERENCES ${safeSchema}.festival_customers (id, organization_id) ON DELETE CASCADE,
			FOREIGN KEY (child_id, organization_id, parent_customer_id) REFERENCES ${safeSchema}.festival_children (id, organization_id, parent_customer_id) ON DELETE CASCADE,
			FOREIGN KEY (checkout_intent_id, organization_id) REFERENCES ${safeSchema}.checkout_intents (id, organization_id) ON DELETE SET NULL (checkout_intent_id),
			FOREIGN KEY (checkout_intent_line_id) REFERENCES ${safeSchema}.checkout_intent_lines (id) ON DELETE SET NULL
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.class_registration_transitions (
			id BIGINT GENERATED BY DEFAULT AS IDENTITY NOT NULL PRIMARY KEY,
			organization_id TEXT NOT NULL,
			registration_id TEXT NOT NULL,
			festival_id TEXT NOT NULL,
			festival_class_id TEXT NOT NULL,
			from_state TEXT NULL CHECK (from_state IS NULL OR from_state = ANY (ARRAY['draft'::text, 'waitlist'::text, 'available_for_registration'::text, 'registered'::text, 'withdrawn'::text, 'discarded'::text])),
			to_state TEXT NOT NULL CHECK (to_state = ANY (ARRAY['draft'::text, 'waitlist'::text, 'available_for_registration'::text, 'registered'::text, 'withdrawn'::text, 'discarded'::text])),
			actor_type TEXT NOT NULL CHECK (actor_type = ANY (ARRAY['parent'::text, 'admin'::text, 'system'::text])),
			actor_id TEXT NOT NULL,
			reason TEXT NULL,
			metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
			occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			FOREIGN KEY (organization_id) REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			FOREIGN KEY (registration_id, organization_id) REFERENCES ${safeSchema}.class_registrations (id, organization_id) ON DELETE CASCADE,
			FOREIGN KEY (festival_id, organization_id) REFERENCES ${safeSchema}.festivals (id, organization_id) ON DELETE CASCADE,
			FOREIGN KEY (festival_class_id, organization_id, festival_id) REFERENCES ${safeSchema}.festival_class_configurations (id, organization_id, festival_id) ON DELETE CASCADE
		);
		DO $checkout_intent_lines_class_reg_fk$
		BEGIN
			IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '${safeSchema}.checkout_intent_lines'::regclass AND conname = 'checkout_intent_lines_class_registration_id_fkey') THEN
				ALTER TABLE ${safeSchema}.checkout_intent_lines
					ADD CONSTRAINT checkout_intent_lines_class_registration_id_fkey
					FOREIGN KEY (class_registration_id) REFERENCES ${safeSchema}.class_registrations (id) ON DELETE SET NULL;
			END IF;
		END $checkout_intent_lines_class_reg_fk$;
		CREATE TABLE IF NOT EXISTS ${safeSchema}.checkout_recovery_requests (
			id TEXT PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			customer_id TEXT NOT NULL,
			source_checkout_intent_id TEXT NOT NULL REFERENCES ${safeSchema}.checkout_intents (id) ON DELETE CASCADE,
			token_hash TEXT NOT NULL,
			status TEXT NOT NULL CHECK (status IN ('pending', 'consumed', 'expired', 'cancelled', 'invalidated')),
			requested_by_actor_uid TEXT NOT NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			expires_at TIMESTAMPTZ NOT NULL,
			consumed_at TIMESTAMPTZ NULL,
			FOREIGN KEY (source_checkout_intent_id, organization_id) REFERENCES ${safeSchema}.checkout_intents (id, organization_id) ON DELETE CASCADE
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.class_entitlements (
			id TEXT PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			festival_id TEXT NOT NULL REFERENCES ${safeSchema}.festivals (id) ON DELETE RESTRICT,
			festival_class_id TEXT NOT NULL REFERENCES ${safeSchema}.festival_class_configurations (id) ON DELETE RESTRICT,
			parent_customer_id TEXT NOT NULL,
			child_id TEXT NOT NULL REFERENCES ${safeSchema}.festival_children (id) ON DELETE RESTRICT,
			checkout_intent_id TEXT NOT NULL REFERENCES ${safeSchema}.checkout_intents (id) ON DELETE RESTRICT,
			checkout_intent_line_id TEXT NULL REFERENCES ${safeSchema}.checkout_intent_lines (id) ON DELETE SET NULL,
			shopify_order_gid TEXT NOT NULL,
			shopify_order_line_gid TEXT NOT NULL,
			paid_amount_cents INTEGER NOT NULL CHECK (paid_amount_cents >= 0),
			paid_currency_code TEXT NOT NULL CHECK (paid_currency_code ~ '^[A-Z]{3}$'),
			status TEXT NOT NULL CHECK (status IN ('confirmed', 'waitlisted', 'cancelled', 'revoked')),
			admitted_cart_reference TEXT NULL,
			capacity_at_allocation INTEGER NULL,
			placed_count_before_allocation INTEGER NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			FOREIGN KEY (parent_customer_id, organization_id) REFERENCES ${safeSchema}.festival_customers(id, organization_id) ON DELETE RESTRICT,
			FOREIGN KEY (festival_class_id, organization_id, festival_id) REFERENCES ${safeSchema}.festival_class_configurations(id, organization_id, festival_id) ON DELETE RESTRICT,
			FOREIGN KEY (child_id, organization_id, parent_customer_id) REFERENCES ${safeSchema}.festival_children(id, organization_id, parent_customer_id) ON DELETE RESTRICT,
			FOREIGN KEY (checkout_intent_id, organization_id) REFERENCES ${safeSchema}.checkout_intents(id, organization_id) ON DELETE RESTRICT
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.registration_change_logs (
			id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			festival_id TEXT REFERENCES ${safeSchema}.festivals (id) ON DELETE CASCADE,
			class_entitlement_id TEXT NOT NULL REFERENCES ${safeSchema}.class_registrations (id) ON DELETE CASCADE,
			action TEXT NOT NULL CHECK (action IN ('drop', 'transfer', 'waitlist_promote', 'revert')),
			actor_uid TEXT NOT NULL,
			actor_role TEXT NOT NULL CHECK (actor_role IN ('customer', 'admin', 'system')),
			previous_state JSONB NOT NULL,
			new_state JSONB NOT NULL,
			reason TEXT,
			created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.refund_events (
			id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			registration_change_log_id TEXT REFERENCES ${safeSchema}.registration_change_logs (id) ON DELETE SET NULL,
			class_entitlement_id TEXT REFERENCES ${safeSchema}.class_registrations (id) ON DELETE CASCADE,
			shopify_order_id TEXT,
			shopify_order_line_id TEXT,
			shopify_refund_id TEXT,
			amount_cents INTEGER NOT NULL,
			currency TEXT NOT NULL DEFAULT 'USD',
			status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'failed')),
			failure_reason TEXT,
			created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.membership_entitlements (
			id TEXT PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			customer_id TEXT NOT NULL, entitlement_class TEXT NOT NULL CHECK (entitlement_class IN ('teacher_membership', 'accompanist_membership')),
			source TEXT NOT NULL CHECK (source IN ('teacher_checkout', 'accompanist_form')),
			offering_id TEXT NULL REFERENCES ${safeSchema}.products (id), starts_on DATE NOT NULL, ends_on DATE NOT NULL, superseded_on DATE NULL,
			superseded_at TIMESTAMPTZ NULL, superseded_by_grant_id TEXT NULL REFERENCES ${safeSchema}.membership_entitlements (id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
			revoked_at TIMESTAMPTZ NULL, revoked_reason TEXT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			CHECK (ends_on > starts_on),
			CHECK (superseded_on IS NULL OR (superseded_on >= starts_on AND superseded_on <= ends_on)),
			CHECK ((entitlement_class = 'teacher_membership' AND source = 'teacher_checkout') OR (entitlement_class = 'accompanist_membership' AND source = 'accompanist_form')),
			FOREIGN KEY (customer_id, organization_id) REFERENCES ${safeSchema}.festival_customers(id, organization_id) ON DELETE CASCADE,
			EXCLUDE USING gist (organization_id WITH =, customer_id WITH =, entitlement_class WITH =, daterange(starts_on, COALESCE(superseded_on, ends_on), '[)') WITH &&) WHERE (revoked_at IS NULL)
		);
		-- Write-hot during the initial registration surge; avoid blocking DDL on this table.
		CREATE TABLE IF NOT EXISTS ${safeSchema}.registration_metadata (
			id TEXT NOT NULL,
			organization_id TEXT NOT NULL,
			festival_id TEXT NOT NULL,
			checkout_intent_id TEXT,
			checkout_intent_line_id TEXT,
			class_entitlement_id TEXT,
			teacher_membership_id TEXT NOT NULL,
			accompanist_membership_id TEXT,
			repertoire_json JSONB NOT NULL,
			registration_snapshot JSONB,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			class_registration_id TEXT,
			CONSTRAINT registration_metadata_pkey PRIMARY KEY (id),
			CONSTRAINT registration_metadata_id_organization_id_key UNIQUE (id, organization_id),
			CONSTRAINT registration_metadata_anchor_check CHECK (checkout_intent_id IS NOT NULL OR class_registration_id IS NOT NULL),
			CONSTRAINT registration_metadata_organization_id_fkey
				FOREIGN KEY (organization_id) REFERENCES ${safeSchema}.organizations(id) ON DELETE CASCADE,
			CONSTRAINT registration_metadata_festival_id_fkey
				FOREIGN KEY (festival_id) REFERENCES ${safeSchema}.festivals(id) ON DELETE RESTRICT,
			CONSTRAINT registration_metadata_checkout_intent_id_fkey
				FOREIGN KEY (checkout_intent_id) REFERENCES ${safeSchema}.checkout_intents(id) ON DELETE RESTRICT,
			CONSTRAINT registration_metadata_checkout_intent_line_id_fkey
				FOREIGN KEY (checkout_intent_line_id) REFERENCES ${safeSchema}.checkout_intent_lines(id) ON DELETE CASCADE,
			CONSTRAINT registration_metadata_class_entitlement_id_fkey
				FOREIGN KEY (class_entitlement_id) REFERENCES ${safeSchema}.class_entitlements(id) ON DELETE SET NULL,
			CONSTRAINT registration_metadata_class_registration_id_organization_id_fkey
				FOREIGN KEY (class_registration_id, organization_id) REFERENCES ${safeSchema}.class_registrations(id, organization_id) ON DELETE SET NULL (class_registration_id),
			CONSTRAINT registration_metadata_teacher_membership_id_fkey
				FOREIGN KEY (teacher_membership_id) REFERENCES ${safeSchema}.membership_entitlements(id) ON DELETE RESTRICT,
			CONSTRAINT registration_metadata_accompanist_membership_id_fkey
				FOREIGN KEY (accompanist_membership_id) REFERENCES ${safeSchema}.membership_entitlements(id) ON DELETE RESTRICT
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.repertoire_contributors (
			id TEXT PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations(id) ON DELETE CASCADE,
			display_name TEXT NOT NULL CHECK (btrim(display_name) <> ''),
			normalized_name TEXT NOT NULL CHECK (btrim(normalized_name) <> ''),
			is_active BOOLEAN NOT NULL DEFAULT TRUE,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			UNIQUE (id, organization_id),
			UNIQUE (organization_id, normalized_name)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.repertoire_works (
			id TEXT PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations(id) ON DELETE CASCADE,
			display_title TEXT NOT NULL CHECK (btrim(display_title) <> ''),
			normalized_title TEXT NOT NULL CHECK (btrim(normalized_title) <> ''),
			imslp_url TEXT NULL,
			is_active BOOLEAN NOT NULL DEFAULT TRUE,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			UNIQUE (id, organization_id)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.repertoire_classifications (
			id TEXT PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations(id) ON DELETE CASCADE,
			display_name TEXT NOT NULL CHECK (btrim(display_name) <> ''),
			normalized_name TEXT NOT NULL CHECK (btrim(normalized_name) <> ''),
			is_active BOOLEAN NOT NULL DEFAULT TRUE,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			UNIQUE (id, organization_id),
			UNIQUE (organization_id, normalized_name)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.repertoire_work_contributors (
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations(id) ON DELETE CASCADE,
			repertoire_work_id TEXT NOT NULL,
			repertoire_contributor_id TEXT NOT NULL,
			contributor_role TEXT NOT NULL CHECK (contributor_role IN ('Composer', 'Copyist', 'Editor', 'Arranger', 'Transcriber', 'Realizer', 'Orchestrator')),
			position SMALLINT NOT NULL CHECK (position BETWEEN 1 AND 3),
			PRIMARY KEY (repertoire_work_id, position),
			UNIQUE (repertoire_work_id, repertoire_contributor_id, contributor_role),
			FOREIGN KEY (repertoire_work_id, organization_id) REFERENCES ${safeSchema}.repertoire_works(id, organization_id) ON DELETE CASCADE,
			FOREIGN KEY (repertoire_contributor_id, organization_id) REFERENCES ${safeSchema}.repertoire_contributors(id, organization_id) ON DELETE RESTRICT
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.repertoire_work_classifications (
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations(id) ON DELETE CASCADE,
			repertoire_work_id TEXT NOT NULL,
			repertoire_classification_id TEXT NOT NULL,
			PRIMARY KEY (repertoire_work_id, repertoire_classification_id),
			FOREIGN KEY (repertoire_work_id, organization_id) REFERENCES ${safeSchema}.repertoire_works(id, organization_id) ON DELETE CASCADE,
			FOREIGN KEY (repertoire_classification_id, organization_id) REFERENCES ${safeSchema}.repertoire_classifications(id, organization_id) ON DELETE RESTRICT
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.registration_repertoire_items (
			id TEXT PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations(id) ON DELETE CASCADE,
			registration_metadata_id TEXT NOT NULL,
			repertoire_work_id TEXT NULL,
			title_snapshot TEXT NOT NULL CHECK (btrim(title_snapshot) <> ''),
			performed_movement_text TEXT NULL,
			duration_seconds INTEGER NOT NULL CHECK (duration_seconds > 0),
			display_order SMALLINT NOT NULL CHECK (display_order >= 0),
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			UNIQUE (id, organization_id),
			UNIQUE (registration_metadata_id, organization_id, display_order),
			FOREIGN KEY (registration_metadata_id, organization_id) REFERENCES ${safeSchema}.registration_metadata(id, organization_id) ON DELETE CASCADE,
			FOREIGN KEY (repertoire_work_id, organization_id) REFERENCES ${safeSchema}.repertoire_works(id, organization_id) ON DELETE SET NULL (repertoire_work_id)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.registration_repertoire_item_contributors (
			id TEXT PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations(id) ON DELETE CASCADE,
			registration_repertoire_item_id TEXT NOT NULL,
			repertoire_contributor_id TEXT NULL,
			display_name_snapshot TEXT NOT NULL CHECK (btrim(display_name_snapshot) <> ''),
			contributor_role TEXT NOT NULL CHECK (contributor_role IN ('Composer', 'Copyist', 'Editor', 'Arranger', 'Transcriber', 'Realizer', 'Orchestrator')),
			position SMALLINT NOT NULL CHECK (position BETWEEN 1 AND 3),
			UNIQUE (registration_repertoire_item_id, position),
			FOREIGN KEY (registration_repertoire_item_id, organization_id) REFERENCES ${safeSchema}.registration_repertoire_items(id, organization_id) ON DELETE CASCADE,
			FOREIGN KEY (repertoire_contributor_id, organization_id) REFERENCES ${safeSchema}.repertoire_contributors(id, organization_id) ON DELETE SET NULL (repertoire_contributor_id)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.repertoire_review_items (
			id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations(id) ON DELETE CASCADE,
			registration_repertoire_item_id TEXT NOT NULL UNIQUE REFERENCES ${safeSchema}.registration_repertoire_items(id) ON DELETE CASCADE,
			status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'claimed', 'approved', 'flagged')),
			claimed_by_uid TEXT,
			claimed_by_name TEXT,
			claimed_at TIMESTAMPTZ,
			flag_reason TEXT,
			flag_notes TEXT,
			reviewer_notes TEXT,
			resolved_work_id TEXT REFERENCES ${safeSchema}.repertoire_works(id) ON DELETE SET NULL,
			reviewed_at TIMESTAMPTZ,
			created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.membership_entitlement_cohorts (
			organization_id TEXT NOT NULL, customer_id TEXT NOT NULL,
			entitlement_class TEXT NOT NULL CHECK (entitlement_class IN ('teacher_membership', 'accompanist_membership')),
			version BIGINT NOT NULL DEFAULT 0 CHECK (version >= 0),
			PRIMARY KEY (organization_id, customer_id, entitlement_class),
			FOREIGN KEY (customer_id, organization_id) REFERENCES ${safeSchema}.festival_customers(id, organization_id) ON DELETE CASCADE
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.membership_identity_emails (
			organization_id TEXT NOT NULL, normalized_email TEXT NOT NULL, customer_id TEXT NOT NULL,
			PRIMARY KEY (organization_id, normalized_email), UNIQUE (organization_id, customer_id),
			FOREIGN KEY (customer_id, organization_id) REFERENCES ${safeSchema}.festival_customers(id, organization_id) ON DELETE CASCADE
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.membership_entitlement_divisions (
			entitlement_id TEXT NOT NULL REFERENCES ${safeSchema}.membership_entitlements(id) ON DELETE CASCADE,
			organization_id TEXT NOT NULL, division_id TEXT NOT NULL, division_name_snapshot TEXT NOT NULL,
			PRIMARY KEY (entitlement_id, division_id),
			FOREIGN KEY (division_id, organization_id) REFERENCES ${safeSchema}.organization_divisions(id, organization_id)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.membership_entitlement_revocations (
			id TEXT PRIMARY KEY, entitlement_id TEXT NOT NULL UNIQUE REFERENCES ${safeSchema}.membership_entitlements(id) ON DELETE RESTRICT,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations(id) ON DELETE CASCADE,
			actor_user_id TEXT NOT NULL REFERENCES ${safeSchema}.users(id) ON DELETE RESTRICT,
			reason TEXT NOT NULL CHECK (LENGTH(reason) BETWEEN 1 AND 500), revoked_at TIMESTAMPTZ NOT NULL
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.teacher_membership_entitlement_details (
			entitlement_id TEXT PRIMARY KEY REFERENCES ${safeSchema}.membership_entitlements(id) ON DELETE CASCADE,
			checkout_intent_id TEXT NOT NULL UNIQUE, shopify_order_gid TEXT NOT NULL, shopify_order_line_gid TEXT NOT NULL UNIQUE,
			paid_amount TEXT NOT NULL, paid_currency_code TEXT NOT NULL CHECK (paid_currency_code ~ '^[A-Z]{3}$'), duration_days INTEGER NOT NULL CHECK (duration_days > 0 AND duration_days <= 36500)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.accompanist_membership_entitlement_details (
			entitlement_id TEXT PRIMARY KEY REFERENCES ${safeSchema}.membership_entitlements(id) ON DELETE CASCADE,
			contact_name TEXT NOT NULL, contact_email TEXT NOT NULL, contact_city TEXT NOT NULL, contact_phone TEXT NOT NULL
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.teacher_profiles (
			id TEXT PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			customer_id TEXT NOT NULL,
			display_name TEXT NOT NULL,
			public_directory_opt_in BOOLEAN NOT NULL DEFAULT FALSE,
			approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'rejected')),
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			UNIQUE (organization_id, customer_id),
			UNIQUE (id, organization_id),
			FOREIGN KEY (customer_id, organization_id) REFERENCES ${safeSchema}.festival_customers (id, organization_id) ON DELETE CASCADE
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.teacher_profile_divisions (
			teacher_profile_id TEXT NOT NULL,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			division_id TEXT NOT NULL,
			PRIMARY KEY (teacher_profile_id, division_id),
			FOREIGN KEY (teacher_profile_id, organization_id) REFERENCES ${safeSchema}.teacher_profiles (id, organization_id) ON DELETE CASCADE,
			FOREIGN KEY (division_id, organization_id) REFERENCES ${safeSchema}.organization_divisions (id, organization_id) ON DELETE CASCADE
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.accompanist_profiles (
			id TEXT PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			customer_id TEXT NOT NULL,
			display_name TEXT NOT NULL,
			public_directory_opt_in BOOLEAN NOT NULL DEFAULT FALSE,
			approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'rejected')),
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			UNIQUE (organization_id, customer_id),
			UNIQUE (id, organization_id),
			FOREIGN KEY (customer_id, organization_id) REFERENCES ${safeSchema}.festival_customers (id, organization_id) ON DELETE CASCADE
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.accompanist_profile_divisions (
			accompanist_profile_id TEXT NOT NULL,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			division_id TEXT NOT NULL,
			PRIMARY KEY (accompanist_profile_id, division_id),
			FOREIGN KEY (accompanist_profile_id, organization_id) REFERENCES ${safeSchema}.accompanist_profiles (id, organization_id) ON DELETE CASCADE,
			FOREIGN KEY (division_id, organization_id) REFERENCES ${safeSchema}.organization_divisions (id, organization_id) ON DELETE CASCADE
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.shopify_webhook_deliveries (
			id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			shop_domain TEXT NOT NULL, webhook_id TEXT NOT NULL, topic TEXT NOT NULL CHECK (topic = 'orders/paid'),
			api_version TEXT NOT NULL CHECK (api_version = '2026-07'), shopify_order_gid TEXT NOT NULL,
			payload_sha256 TEXT NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
			status TEXT NOT NULL CHECK (status IN ('received', 'processing', 'processed', 'failed')),
			attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
			failure_category TEXT NULL CHECK (failure_category IN ('upstream', 'persistence', 'invalid')),
			failure_stage TEXT NULL CHECK (failure_stage IN ('order_read', 'projection')),
			failure_code TEXT NULL CHECK (failure_code IS NULL OR failure_code IN ('shopify_upstream', 'shopify_transport', 'invalid_data', 'paid_line_conflict', 'persistence', 'unexpected')),
			shopify_request_id TEXT NULL, failed_at TIMESTAMPTZ NULL,
			received_at TIMESTAMPTZ NOT NULL, processing_started_at TIMESTAMPTZ NULL, processed_at TIMESTAMPTZ NULL,
			UNIQUE (organization_id, webhook_id)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.shopify_order_projections (
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			shopify_order_gid TEXT NOT NULL, shopify_customer_gid TEXT NULL, correlation_id TEXT NULL,
			fully_paid_at TIMESTAMPTZ NULL, currency_code TEXT NULL,
			created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL,
			PRIMARY KEY (organization_id, shopify_order_gid)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.membership_validation_decisions (
			id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			customer_id TEXT NULL, checkout_intent_id TEXT NULL, shopify_order_gid TEXT NOT NULL, shopify_order_line_gid TEXT NULL,
			status TEXT NOT NULL CHECK (status IN ('pending_validation', 'approved', 'rejected', 'needs_review')),
			reason_code TEXT NULL CHECK (reason_code IS NULL OR reason_code IN ('correlation_missing', 'correlation_invalid', 'intent_expired', 'order_not_paid', 'payment_incomplete', 'payment_mismatch', 'customer_mismatch', 'offering_mismatch', 'division_invalid', 'duplicate_purchase', 'policy_mismatch', 'upstream_invalid')),
			created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL,
			UNIQUE (organization_id, shopify_order_gid), UNIQUE (organization_id, shopify_order_line_gid)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.membership_validation_decision_audits (
			id TEXT PRIMARY KEY,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			decision_id TEXT NOT NULL REFERENCES ${safeSchema}.membership_validation_decisions (id) ON DELETE RESTRICT,
			prior_status TEXT NOT NULL CHECK (prior_status IN ('pending_validation', 'needs_review')),
			final_status TEXT NOT NULL CHECK (final_status IN ('approved', 'rejected')),
			actor_user_id TEXT NOT NULL REFERENCES ${safeSchema}.users (id) ON DELETE RESTRICT,
			note TEXT NOT NULL CHECK (LENGTH(note) BETWEEN 1 AND 500),
			resolved_at TIMESTAMPTZ NOT NULL,
			UNIQUE (decision_id)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.membership_reconciliation_runs (
			id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			status TEXT NOT NULL CHECK (status IN ('completed', 'failed')),
			discovered_count INTEGER NOT NULL CHECK (discovered_count >= 0), processed_count INTEGER NOT NULL CHECK (processed_count >= 0),
			started_at TIMESTAMPTZ NOT NULL, finished_at TIMESTAMPTZ NOT NULL,
			failure_category TEXT NULL CHECK (failure_category IN ('upstream', 'persistence', 'invalid'))
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.app_user (
			id UUID PRIMARY KEY DEFAULT gen_random_uuid(), firebase_uid VARCHAR(128) NOT NULL UNIQUE,
			email VARCHAR(320) NOT NULL, full_name VARCHAR(255), is_active BOOLEAN NOT NULL DEFAULT TRUE,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.user_login_event (
			id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID NOT NULL REFERENCES ${safeSchema}.app_user(id) ON DELETE CASCADE,
			firebase_uid VARCHAR(128) NOT NULL, provider VARCHAR(64) NOT NULL, ip_address INET, user_agent TEXT,
			login_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.volunteers (
			id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			festival_id TEXT NOT NULL REFERENCES ${safeSchema}.festivals (id) ON DELETE CASCADE,
			firebase_uid TEXT NOT NULL, account_email TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			FOREIGN KEY (festival_id, organization_id) REFERENCES ${safeSchema}.festivals (id, organization_id) ON DELETE CASCADE,
			UNIQUE (id, festival_id, organization_id)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.volunteer_roles (
			id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			festival_id TEXT NOT NULL REFERENCES ${safeSchema}.festivals (id) ON DELETE CASCADE,
			slug TEXT NOT NULL, display_name TEXT NOT NULL, description TEXT NOT NULL, details_url TEXT NULL,
			is_room_proctor BOOLEAN NOT NULL DEFAULT FALSE,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			FOREIGN KEY (festival_id, organization_id) REFERENCES ${safeSchema}.festivals (id, organization_id) ON DELETE CASCADE,
			UNIQUE (id, festival_id, organization_id)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.volunteer_shifts (
			id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			festival_id TEXT NOT NULL REFERENCES ${safeSchema}.festivals (id) ON DELETE CASCADE,
			role_id TEXT NOT NULL,
			date DATE NOT NULL, period TEXT NOT NULL CHECK (period IN ('AM', 'PM')),
			time_text TEXT NULL, division TEXT NULL, adjudicator TEXT NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			FOREIGN KEY (festival_id, organization_id) REFERENCES ${safeSchema}.festivals (id, organization_id) ON DELETE CASCADE,
			FOREIGN KEY (role_id, festival_id, organization_id) REFERENCES ${safeSchema}.volunteer_roles (id, festival_id, organization_id) ON DELETE CASCADE,
			UNIQUE (id, festival_id, organization_id)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.volunteer_assignments (
			id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			festival_id TEXT NOT NULL REFERENCES ${safeSchema}.festivals (id) ON DELETE CASCADE,
			shift_id TEXT NOT NULL,
			volunteer_id TEXT NOT NULL,
			status TEXT NOT NULL CHECK (status IN ('active', 'cancelled')),
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), cancelled_at TIMESTAMPTZ NULL,
			FOREIGN KEY (festival_id, organization_id) REFERENCES ${safeSchema}.festivals (id, organization_id) ON DELETE CASCADE,
			FOREIGN KEY (shift_id, festival_id, organization_id) REFERENCES ${safeSchema}.volunteer_shifts (id, festival_id, organization_id) ON DELETE CASCADE,
			FOREIGN KEY (volunteer_id, festival_id, organization_id) REFERENCES ${safeSchema}.volunteers (id, festival_id, organization_id) ON DELETE CASCADE
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.rooms (
			id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			festival_id TEXT NOT NULL REFERENCES ${safeSchema}.festivals (id) ON DELETE CASCADE,
			name TEXT NOT NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			FOREIGN KEY (festival_id, organization_id) REFERENCES ${safeSchema}.festivals (id, organization_id) ON DELETE CASCADE,
			UNIQUE (id, festival_id, organization_id)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.scheduling_adjudicators (
			organization_id TEXT NOT NULL,
			festival_id TEXT NOT NULL,
			id TEXT NOT NULL,
			name TEXT NOT NULL CHECK (length(btrim(name)) > 0),
			qualified_class_ids JSONB NOT NULL CHECK (jsonb_array_length(qualified_class_ids) > 0),
			PRIMARY KEY (organization_id, festival_id, id),
			FOREIGN KEY (festival_id, organization_id) REFERENCES ${safeSchema}.festivals (id, organization_id) ON DELETE CASCADE
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.daily_room_assignments (
			organization_id TEXT NOT NULL,
			festival_id TEXT NOT NULL,
			room_id TEXT NOT NULL,
			assignment_date DATE NOT NULL,
			adjudicator_id TEXT NOT NULL,
			class_ids JSONB NOT NULL CHECK (jsonb_array_length(class_ids) > 0),
			PRIMARY KEY (organization_id, festival_id, room_id, assignment_date),
			CONSTRAINT daily_room_assignments_adjudicator_date_key UNIQUE (organization_id, festival_id, adjudicator_id, assignment_date),
			FOREIGN KEY (room_id, festival_id, organization_id) REFERENCES ${safeSchema}.rooms (id, festival_id, organization_id) ON DELETE CASCADE,
			FOREIGN KEY (organization_id, festival_id, adjudicator_id) REFERENCES ${safeSchema}.scheduling_adjudicators (organization_id, festival_id, id) ON DELETE CASCADE
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.scheduling_capacity_revisions (
			organization_id TEXT NOT NULL,
			festival_id TEXT NOT NULL,
			revision INTEGER NOT NULL CHECK (revision > 0),
			config JSONB NOT NULL CHECK (jsonb_typeof(config) = 'object'),
			actor_uid TEXT NOT NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			PRIMARY KEY (organization_id, festival_id, revision),
			FOREIGN KEY (festival_id, organization_id) REFERENCES ${safeSchema}.festivals (id, organization_id) ON DELETE CASCADE
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.room_piano_configurations (
			id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			festival_id TEXT NOT NULL REFERENCES ${safeSchema}.festivals (id) ON DELETE CASCADE,
			room_id TEXT NOT NULL,
			piano_type TEXT NOT NULL CHECK (piano_type IN ('upright', 'grand')),
			count INTEGER NOT NULL CHECK (count > 0),
			FOREIGN KEY (festival_id, organization_id) REFERENCES ${safeSchema}.festivals (id, organization_id) ON DELETE CASCADE,
			FOREIGN KEY (room_id, festival_id, organization_id) REFERENCES ${safeSchema}.rooms (id, festival_id, organization_id) ON DELETE CASCADE,
			UNIQUE (room_id, piano_type)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.credit_balances (
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			customer_id TEXT NOT NULL,
			balance_cents INTEGER NOT NULL DEFAULT 0 CHECK (balance_cents >= 0),
			currency_code TEXT NOT NULL DEFAULT 'USD',
			updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
			PRIMARY KEY (organization_id, customer_id)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.billing_adjustments (
			id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			customer_id TEXT NOT NULL,
			admin_user_id TEXT NOT NULL,
			adjustment_type TEXT NOT NULL CHECK (adjustment_type IN ('refund', 'credit_issue', 'credit_apply', 'manual_charge', 'write_off')),
			amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
			currency_code TEXT NOT NULL DEFAULT 'USD',
			reason TEXT NOT NULL,
			reference_type TEXT,
			reference_id TEXT,
			approved_decision_id TEXT,
			created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
			UNIQUE (organization_id, reference_type, reference_id, adjustment_type)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.billing_ledger (
			id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			customer_id TEXT NOT NULL,
			entry_type TEXT NOT NULL CHECK (entry_type IN ('credit', 'debit', 'adjustment')),
			amount_cents INTEGER NOT NULL,
			direction TEXT NOT NULL CHECK (direction IN ('inflow', 'outflow')),
			balance_after_cents INTEGER NOT NULL CHECK (balance_after_cents >= 0),
			currency_code TEXT NOT NULL DEFAULT 'USD',
			adjustment_id UUID REFERENCES ${safeSchema}.billing_adjustments (id) ON DELETE SET NULL,
			notes TEXT,
			created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.invoices (
			id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			customer_id TEXT NOT NULL,
			status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'paid', 'cancelled', 'written_off')),
			total_cents INTEGER NOT NULL DEFAULT 0,
			currency_code TEXT NOT NULL DEFAULT 'USD',
			due_date DATE,
			created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.invoice_line_items (
			id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
			invoice_id UUID NOT NULL REFERENCES ${safeSchema}.invoices (id) ON DELETE CASCADE,
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			description TEXT NOT NULL,
			amount_cents INTEGER NOT NULL,
			quantity INTEGER NOT NULL DEFAULT 1,
			reference_type TEXT,
			reference_id TEXT
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.message_templates (
			id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			template_key TEXT NOT NULL,
			channel TEXT NOT NULL CHECK (channel IN ('email', 'sms')),
			version INTEGER NOT NULL DEFAULT 1,
			subject TEXT,
			body TEXT NOT NULL,
			variables JSONB NOT NULL DEFAULT '[]'::jsonb,
			is_active BOOLEAN NOT NULL DEFAULT TRUE,
			created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
			UNIQUE (organization_id, template_key, version)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.message_events (
			id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			event_type TEXT NOT NULL,
			recipient_destination TEXT NOT NULL,
			payload JSONB NOT NULL DEFAULT '{}'::jsonb,
			idempotency_key TEXT NOT NULL,
			status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'failed', 'skipped')),
			created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
			updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
			UNIQUE (organization_id, idempotency_key)
		);
		CREATE TABLE IF NOT EXISTS ${safeSchema}.message_logs (
			id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
			organization_id TEXT NOT NULL REFERENCES ${safeSchema}.organizations (id) ON DELETE CASCADE,
			event_id UUID REFERENCES ${safeSchema}.message_events (id) ON DELETE CASCADE,
			template_id UUID REFERENCES ${safeSchema}.message_templates (id) ON DELETE SET NULL,
			channel TEXT NOT NULL CHECK (channel IN ('email', 'sms')),
			provider TEXT NOT NULL,
			status TEXT NOT NULL CHECK (status IN ('delivered', 'failed', 'retry')),
			provider_message_id TEXT,
			attempts INTEGER NOT NULL DEFAULT 1,
			error_message TEXT,
			created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
		);

		CREATE OR REPLACE FUNCTION ${safeSchema}.validate_catalog_subtype_reference()
		RETURNS TRIGGER AS $$
		DECLARE
			target_id TEXT;
			target_kind TEXT;
		BEGIN
			IF TG_TABLE_NAME = 'registration_catalog_values' THEN
				target_id := NEW.required_subtype_id;
			ELSE
				target_id := NEW.class_subtype_id;
			END IF;
			IF target_id IS NULL THEN RETURN NEW; END IF;
			SELECT kind INTO target_kind
			FROM ${safeSchema}.registration_catalog_values
			WHERE id = target_id AND organization_id = NEW.organization_id
			FOR SHARE;
			IF target_kind IS DISTINCT FROM 'class_subtype' THEN
				RAISE EXCEPTION 'Registration subtype reference must point to a class_subtype value'
					USING ERRCODE = '23503';
			END IF;
			RETURN NEW;
		END;
		$$ LANGUAGE plpgsql;
		CREATE OR REPLACE FUNCTION ${safeSchema}.prevent_referenced_catalog_kind_change()
		RETURNS TRIGGER AS $$
		BEGIN
			IF NEW.kind IS DISTINCT FROM OLD.kind AND (
				EXISTS (SELECT 1 FROM ${safeSchema}.registration_catalog_values v WHERE v.organization_id = OLD.organization_id AND v.required_subtype_id = OLD.id)
				OR EXISTS (SELECT 1 FROM ${safeSchema}.festival_class_configurations c WHERE c.organization_id = OLD.organization_id AND c.class_subtype_id = OLD.id)
				OR EXISTS (SELECT 1 FROM ${safeSchema}.festival_class_subtypes s WHERE s.organization_id = OLD.organization_id AND s.class_subtype_id = OLD.id)
			) THEN
				RAISE EXCEPTION 'Cannot change the kind of a referenced registration catalog value'
					USING ERRCODE = '23503';
			END IF;
			RETURN NEW;
		END;
		$$ LANGUAGE plpgsql;
		DO $catalog_type_triggers$
		BEGIN
			IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'registration_catalog_values_validate_required_subtype' AND tgrelid = '${safeSchema}.registration_catalog_values'::regclass) THEN
				CREATE TRIGGER registration_catalog_values_validate_required_subtype BEFORE INSERT OR UPDATE OF required_subtype_id, organization_id ON ${safeSchema}.registration_catalog_values FOR EACH ROW EXECUTE FUNCTION ${safeSchema}.validate_catalog_subtype_reference();
			END IF;
			IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'festival_class_configurations_validate_subtype_kind' AND tgrelid = '${safeSchema}.festival_class_configurations'::regclass) THEN
				CREATE TRIGGER festival_class_configurations_validate_subtype_kind BEFORE INSERT OR UPDATE OF class_subtype_id, organization_id ON ${safeSchema}.festival_class_configurations FOR EACH ROW EXECUTE FUNCTION ${safeSchema}.validate_catalog_subtype_reference();
			END IF;
			IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'festival_class_subtypes_validate_subtype_kind' AND tgrelid = '${safeSchema}.festival_class_subtypes'::regclass) THEN
				CREATE TRIGGER festival_class_subtypes_validate_subtype_kind BEFORE INSERT OR UPDATE OF class_subtype_id, organization_id ON ${safeSchema}.festival_class_subtypes FOR EACH ROW EXECUTE FUNCTION ${safeSchema}.validate_catalog_subtype_reference();
			END IF;
			IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'registration_catalog_values_prevent_referenced_kind_change' AND tgrelid = '${safeSchema}.registration_catalog_values'::regclass) THEN
				CREATE TRIGGER registration_catalog_values_prevent_referenced_kind_change BEFORE UPDATE OF kind ON ${safeSchema}.registration_catalog_values FOR EACH ROW EXECUTE FUNCTION ${safeSchema}.prevent_referenced_catalog_kind_change();
			END IF;
		END $catalog_type_triggers$;

        -- Admission is a soft cutoff, not a reservation. Serialize only the
        -- final count/read and attachment with count/capacity mutations.
        -- BEFORE STATEMENT takes the lock before row locks, including direct SQL
        -- and multi-line fulfillment, avoiding inconsistent lock ordering.
        CREATE OR REPLACE FUNCTION ${safeSchema}.lock_class_capacity_cutoff()
        RETURNS TRIGGER AS $$
        BEGIN
            PERFORM pg_advisory_xact_lock(hashtextextended('${safeSchema}:class-capacity-cutoff', 0));
            RETURN NULL;
        END;
        $$ LANGUAGE plpgsql;
        DO $capacity_triggers$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'lock_class_capacity_cutoff' AND tgrelid = '${safeSchema}.festival_class_configurations'::regclass) THEN
                CREATE TRIGGER lock_class_capacity_cutoff BEFORE INSERT OR UPDATE OR DELETE ON ${safeSchema}.festival_class_configurations FOR EACH STATEMENT EXECUTE FUNCTION ${safeSchema}.lock_class_capacity_cutoff();
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'lock_class_capacity_cutoff' AND tgrelid = '${safeSchema}.class_entitlements'::regclass) THEN
                CREATE TRIGGER lock_class_capacity_cutoff BEFORE INSERT OR UPDATE OR DELETE ON ${safeSchema}.class_entitlements FOR EACH STATEMENT EXECUTE FUNCTION ${safeSchema}.lock_class_capacity_cutoff();
            END IF;
            IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'lock_class_capacity_cutoff' AND tgrelid = '${safeSchema}.class_registrations'::regclass) THEN
                CREATE TRIGGER lock_class_capacity_cutoff BEFORE INSERT OR UPDATE OR DELETE ON ${safeSchema}.class_registrations FOR EACH STATEMENT EXECUTE FUNCTION ${safeSchema}.lock_class_capacity_cutoff();
            END IF;
        END $capacity_triggers$;

		CREATE OR REPLACE FUNCTION ${safeSchema}.enforce_shopify_shop_ownership()
		RETURNS TRIGGER AS $$
		BEGIN
			PERFORM pg_advisory_xact_lock(hashtextextended(NEW.store_domain, 0));
			IF NEW.verified_shop_domain IS NOT NULL THEN
				PERFORM pg_advisory_xact_lock(hashtextextended(NEW.verified_shop_domain, 0));
			END IF;
			IF EXISTS (SELECT 1 FROM ${safeSchema}.shopify_integrations existing WHERE existing.organization_id <> NEW.organization_id AND (existing.store_domain = NEW.store_domain OR existing.verified_shop_domain = NEW.store_domain OR (NEW.verified_shop_domain IS NOT NULL AND (existing.store_domain = NEW.verified_shop_domain OR existing.verified_shop_domain = NEW.verified_shop_domain)))) THEN
				RAISE EXCEPTION 'Shopify shop ownership conflict' USING ERRCODE = '23505';
			END IF;
			RETURN NEW;
		END;
		$$ LANGUAGE plpgsql;
		DO $create_trigger$
		BEGIN
			IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'enforce_shopify_shop_ownership' AND tgrelid = '${safeSchema}.shopify_integrations'::regclass) THEN
				CREATE TRIGGER enforce_shopify_shop_ownership BEFORE INSERT OR UPDATE OF store_domain, verified_shop_domain ON ${safeSchema}.shopify_integrations FOR EACH ROW EXECUTE FUNCTION ${safeSchema}.enforce_shopify_shop_ownership();
			END IF;
		END $create_trigger$;

		CREATE UNIQUE INDEX IF NOT EXISTS idx_organization_divisions_name ON ${safeSchema}.organization_divisions (organization_id, normalized_name);
		CREATE UNIQUE INDEX IF NOT EXISTS idx_organization_divisions_order ON ${safeSchema}.organization_divisions (organization_id, display_order);
		CREATE UNIQUE INDEX IF NOT EXISTS idx_invites_pending_org_email_lower ON ${safeSchema}.invites (organization_id, LOWER(email)) WHERE accepted_at IS NULL;
		CREATE UNIQUE INDEX IF NOT EXISTS idx_memberships_user_org ON ${safeSchema}.memberships (user_id, organization_id);
		CREATE UNIQUE INDEX IF NOT EXISTS idx_festivals_org_code ON ${safeSchema}.festivals (organization_id, code);
		CREATE UNIQUE INDEX IF NOT EXISTS idx_festivals_org_short_name ON ${safeSchema}.festivals (organization_id, short_name);
		CREATE UNIQUE INDEX IF NOT EXISTS idx_festivals_one_primary ON ${safeSchema}.festivals (organization_id) WHERE is_primary;
		CREATE UNIQUE INDEX IF NOT EXISTS idx_festivals_org_name_lower ON ${safeSchema}.festivals (organization_id, LOWER(name));
		CREATE UNIQUE INDEX IF NOT EXISTS idx_shopify_integrations_store_domain ON ${safeSchema}.shopify_integrations (store_domain);
		CREATE UNIQUE INDEX IF NOT EXISTS idx_shopify_integrations_verified_domain ON ${safeSchema}.shopify_integrations (verified_shop_domain) WHERE verified_shop_domain IS NOT NULL;
		CREATE UNIQUE INDEX IF NOT EXISTS idx_shopify_integrations_verified_gid ON ${safeSchema}.shopify_integrations (verified_shop_gid) WHERE verified_shop_gid IS NOT NULL;
		CREATE INDEX IF NOT EXISTS idx_products_organization_id ON ${safeSchema}.products (organization_id);
		CREATE UNIQUE INDEX IF NOT EXISTS idx_products_shopify_product_gid ON ${safeSchema}.products (shopify_product_gid);
		CREATE UNIQUE INDEX IF NOT EXISTS idx_products_shopify_variant_gid ON ${safeSchema}.products (shopify_variant_gid);
		CREATE UNIQUE INDEX IF NOT EXISTS idx_products_shopify_product_variant_gid ON ${safeSchema}.products (shopify_product_gid, shopify_variant_gid);
		CREATE UNIQUE INDEX IF NOT EXISTS idx_products_org_active_entitlement_class ON ${safeSchema}.products (organization_id, entitlement_class) WHERE product_category = 'membership' AND is_active;
		CREATE INDEX IF NOT EXISTS membership_entitlements_cohort_idx ON ${safeSchema}.membership_entitlements (organization_id, customer_id, entitlement_class, starts_on);
		CREATE INDEX IF NOT EXISTS idx_shopify_customer_sessions_org ON ${safeSchema}.shopify_customer_sessions(organization_id);
		CREATE INDEX IF NOT EXISTS idx_festival_customers_org_name ON ${safeSchema}.festival_customers(organization_id,LOWER(name));
		CREATE INDEX IF NOT EXISTS idx_festival_customers_org_email ON ${safeSchema}.festival_customers(organization_id,LOWER(email));
		CREATE INDEX IF NOT EXISTS idx_festival_customers_org_phone ON ${safeSchema}.festival_customers(organization_id,phone);
		CREATE UNIQUE INDEX IF NOT EXISTS idx_festival_children_parent_name ON ${safeSchema}.festival_children(organization_id, parent_customer_id, LOWER(display_name));
		CREATE INDEX IF NOT EXISTS idx_festival_child_age_snapshots_org_child_active ON ${safeSchema}.festival_child_age_snapshots (organization_id, child_id, created_at DESC) WHERE superseded_at IS NULL;
		CREATE UNIQUE INDEX IF NOT EXISTS idx_festival_child_age_snapshots_one_active ON ${safeSchema}.festival_child_age_snapshots (organization_id, child_id) WHERE superseded_at IS NULL;
		CREATE INDEX IF NOT EXISTS idx_customer_festival_availability_org_festival_customer ON ${safeSchema}.customer_festival_availability (organization_id, festival_id, customer_id);
		CREATE UNIQUE INDEX IF NOT EXISTS checkout_intents_scope_key ON ${safeSchema}.checkout_intents(organization_id, customer_id, session_id, idempotency_key);
		CREATE INDEX IF NOT EXISTS idx_recovery_requests_org_cust ON ${safeSchema}.checkout_recovery_requests (organization_id, customer_id);
		CREATE UNIQUE INDEX IF NOT EXISTS idx_recovery_requests_token_hash ON ${safeSchema}.checkout_recovery_requests (token_hash);
		CREATE INDEX IF NOT EXISTS membership_validation_customer_idx ON ${safeSchema}.membership_validation_decisions (organization_id, customer_id, created_at DESC);
		CREATE UNIQUE INDEX IF NOT EXISTS membership_validation_checkout_intent_idx ON ${safeSchema}.membership_validation_decisions (organization_id, checkout_intent_id) WHERE checkout_intent_id IS NOT NULL;
		CREATE INDEX IF NOT EXISTS shopify_webhook_reclaim_idx ON ${safeSchema}.shopify_webhook_deliveries (organization_id, status, received_at);
		CREATE INDEX IF NOT EXISTS membership_reconciliation_runs_tenant_idx ON ${safeSchema}.membership_reconciliation_runs (organization_id, finished_at DESC);
		CREATE INDEX IF NOT EXISTS idx_user_login_user_id ON ${safeSchema}.user_login_event(user_id);
		CREATE INDEX IF NOT EXISTS idx_user_login_firebase_uid ON ${safeSchema}.user_login_event(firebase_uid);
		CREATE UNIQUE INDEX IF NOT EXISTS idx_app_user_email_lower ON ${safeSchema}.app_user(lower(email));
		CREATE UNIQUE INDEX IF NOT EXISTS volunteers_org_festival_uid_key ON ${safeSchema}.volunteers (organization_id, festival_id, firebase_uid);
		CREATE INDEX IF NOT EXISTS volunteer_roles_org_festival_idx ON ${safeSchema}.volunteer_roles (organization_id, festival_id);
		CREATE INDEX IF NOT EXISTS volunteer_shifts_org_festival_role_idx ON ${safeSchema}.volunteer_shifts (organization_id, festival_id, role_id);
		CREATE UNIQUE INDEX IF NOT EXISTS volunteer_assignments_active_shift_key ON ${safeSchema}.volunteer_assignments (shift_id) WHERE status = 'active';
		CREATE INDEX IF NOT EXISTS rooms_org_festival_idx ON ${safeSchema}.rooms (organization_id, festival_id);
		CREATE INDEX IF NOT EXISTS room_piano_configurations_room_idx ON ${safeSchema}.room_piano_configurations (room_id);
		CREATE INDEX IF NOT EXISTS idx_class_entitlements_org_class ON ${safeSchema}.class_entitlements (organization_id, festival_class_id);
		CREATE INDEX IF NOT EXISTS idx_class_entitlements_org_parent ON ${safeSchema}.class_entitlements (organization_id, parent_customer_id);
		CREATE INDEX IF NOT EXISTS idx_class_entitlements_org_child ON ${safeSchema}.class_entitlements (organization_id, child_id);
		CREATE INDEX IF NOT EXISTS idx_class_entitlements_org_festival ON ${safeSchema}.class_entitlements (organization_id, festival_id);
		CREATE INDEX IF NOT EXISTS idx_class_entitlements_checkout_intent ON ${safeSchema}.class_entitlements (organization_id, checkout_intent_id);
		CREATE INDEX IF NOT EXISTS idx_class_entitlements_shopify_order ON ${safeSchema}.class_entitlements (organization_id, shopify_order_gid);
		CREATE UNIQUE INDEX IF NOT EXISTS idx_class_entitlements_order_line ON ${safeSchema}.class_entitlements (organization_id, shopify_order_line_gid);
		CREATE UNIQUE INDEX IF NOT EXISTS class_entitlements_checkout_intent_line_id_key
			ON ${safeSchema}.class_entitlements (checkout_intent_line_id)
			WHERE checkout_intent_line_id IS NOT NULL;
		CREATE INDEX IF NOT EXISTS idx_registration_change_logs_org_class_entitlement
			ON ${safeSchema}.registration_change_logs (organization_id, class_entitlement_id);
		CREATE INDEX IF NOT EXISTS idx_registration_change_logs_org_festival
			ON ${safeSchema}.registration_change_logs (organization_id, festival_id);
		CREATE INDEX IF NOT EXISTS idx_refund_events_org_class_entitlement
			ON ${safeSchema}.refund_events (organization_id, class_entitlement_id);
		CREATE INDEX IF NOT EXISTS idx_checkout_intents_org_class ON ${safeSchema}.checkout_intents (organization_id, festival_class_id) WHERE festival_class_id IS NOT NULL;
		CREATE INDEX IF NOT EXISTS idx_checkout_intents_org_child ON ${safeSchema}.checkout_intents (organization_id, child_id) WHERE child_id IS NOT NULL;
		CREATE INDEX IF NOT EXISTS idx_checkout_intent_lines_intent_id ON ${safeSchema}.checkout_intent_lines (checkout_intent_id);
		CREATE UNIQUE INDEX IF NOT EXISTS checkout_intent_lines_checkout_intent_id_line_index_key
			ON ${safeSchema}.checkout_intent_lines (checkout_intent_id, line_index);
		CREATE INDEX IF NOT EXISTS idx_checkout_intent_lines_child_id ON ${safeSchema}.checkout_intent_lines (child_id);
		CREATE INDEX IF NOT EXISTS idx_checkout_intent_lines_festival_class_id ON ${safeSchema}.checkout_intent_lines (festival_class_id);
		CREATE INDEX IF NOT EXISTS idx_checkout_intent_lines_class_registration
			ON ${safeSchema}.checkout_intent_lines (class_registration_id)
			WHERE class_registration_id IS NOT NULL;
		CREATE UNIQUE INDEX IF NOT EXISTS idx_class_registrations_active_unique
			ON ${safeSchema}.class_registrations (organization_id, festival_id, festival_class_id, child_id)
			WHERE state = ANY (ARRAY['draft'::text, 'waitlist'::text, 'available_for_registration'::text, 'registered'::text]);
		CREATE UNIQUE INDEX IF NOT EXISTS idx_class_registrations_order_line_unique
			ON ${safeSchema}.class_registrations (organization_id, shopify_order_line_gid)
			WHERE shopify_order_line_gid IS NOT NULL;
		CREATE UNIQUE INDEX IF NOT EXISTS idx_class_registrations_intent_line_unique
			ON ${safeSchema}.class_registrations (checkout_intent_line_id)
			WHERE checkout_intent_line_id IS NOT NULL;
		CREATE INDEX IF NOT EXISTS idx_class_registrations_registered_capacity
			ON ${safeSchema}.class_registrations (organization_id, festival_class_id)
			WHERE state = 'registered'::text;
		CREATE INDEX IF NOT EXISTS idx_class_registrations_waitlist_queue
			ON ${safeSchema}.class_registrations (organization_id, festival_class_id, queued_at, id)
			WHERE state = 'waitlist'::text;
		CREATE INDEX IF NOT EXISTS idx_class_registrations_draft_class
			ON ${safeSchema}.class_registrations (organization_id, festival_class_id)
			WHERE state = 'draft'::text;
		CREATE INDEX IF NOT EXISTS idx_class_registrations_parent_festival
			ON ${safeSchema}.class_registrations (organization_id, parent_customer_id, festival_id);
		CREATE INDEX IF NOT EXISTS idx_class_registration_transitions_registration
			ON ${safeSchema}.class_registration_transitions (organization_id, registration_id, occurred_at, id);
		CREATE INDEX IF NOT EXISTS registration_metadata_checkout_intent_id_idx
			ON ${safeSchema}.registration_metadata(checkout_intent_id);
		CREATE UNIQUE INDEX IF NOT EXISTS registration_metadata_checkout_intent_line_id_unique
			ON ${safeSchema}.registration_metadata(checkout_intent_line_id)
			WHERE checkout_intent_line_id IS NOT NULL;
		CREATE INDEX IF NOT EXISTS registration_metadata_organization_class_entitlement_idx
			ON ${safeSchema}.registration_metadata(organization_id, class_entitlement_id)
			WHERE class_entitlement_id IS NOT NULL;
		CREATE UNIQUE INDEX IF NOT EXISTS idx_registration_metadata_class_registration_unique
			ON ${safeSchema}.registration_metadata(class_registration_id)
			WHERE class_registration_id IS NOT NULL;
		CREATE INDEX IF NOT EXISTS idx_repertoire_contributors_name_trgm
			ON ${safeSchema}.repertoire_contributors USING gin (normalized_name public.gin_trgm_ops);
		CREATE INDEX IF NOT EXISTS idx_repertoire_works_active_title_trgm
			ON ${safeSchema}.repertoire_works USING gin (normalized_title public.gin_trgm_ops)
			WHERE is_active;
		CREATE INDEX IF NOT EXISTS repertoire_works_organization_title_idx
			ON ${safeSchema}.repertoire_works(organization_id, normalized_title);
		CREATE INDEX IF NOT EXISTS repertoire_work_contributors_contributor_idx
			ON ${safeSchema}.repertoire_work_contributors(organization_id, repertoire_contributor_id);
		CREATE INDEX IF NOT EXISTS repertoire_work_classifications_classification_idx
			ON ${safeSchema}.repertoire_work_classifications(organization_id, repertoire_classification_id, repertoire_work_id);
		CREATE INDEX IF NOT EXISTS registration_repertoire_items_work_idx
			ON ${safeSchema}.registration_repertoire_items(organization_id, repertoire_work_id)
			WHERE repertoire_work_id IS NOT NULL;
		CREATE INDEX IF NOT EXISTS registration_repertoire_item_contributors_contributor_idx
			ON ${safeSchema}.registration_repertoire_item_contributors(organization_id, repertoire_contributor_id)
			WHERE repertoire_contributor_id IS NOT NULL;
		CREATE INDEX IF NOT EXISTS idx_repertoire_review_items_org_status
			ON ${safeSchema}.repertoire_review_items (organization_id, status);
		CREATE INDEX IF NOT EXISTS idx_repertoire_review_items_org_claimed
			ON ${safeSchema}.repertoire_review_items (organization_id, claimed_by_uid);
		CREATE INDEX IF NOT EXISTS idx_billing_ledger_org_customer_created
			ON ${safeSchema}.billing_ledger (organization_id, customer_id, created_at);
		CREATE INDEX IF NOT EXISTS idx_message_logs_org_event
			ON ${safeSchema}.message_logs (organization_id, event_id);
		CREATE INDEX IF NOT EXISTS registration_catalog_values_required_subtype_idx ON ${safeSchema}.registration_catalog_values (organization_id, required_subtype_id);
		CREATE INDEX IF NOT EXISTS idx_festival_class_capacity_audit_logs_org_class_created
			ON ${safeSchema}.festival_class_capacity_audit_logs (organization_id, festival_class_id, created_at DESC);
		CREATE INDEX IF NOT EXISTS idx_teacher_profiles_org
			ON ${safeSchema}.teacher_profiles (organization_id);
		CREATE INDEX IF NOT EXISTS idx_teacher_profiles_directory
			ON ${safeSchema}.teacher_profiles (organization_id, public_directory_opt_in, approval_status);
		CREATE INDEX IF NOT EXISTS idx_teacher_profile_divisions_division_id
			ON ${safeSchema}.teacher_profile_divisions (division_id);
		CREATE INDEX IF NOT EXISTS idx_accompanist_profiles_org
			ON ${safeSchema}.accompanist_profiles (organization_id);
		CREATE INDEX IF NOT EXISTS idx_accompanist_profiles_directory
			ON ${safeSchema}.accompanist_profiles (organization_id, public_directory_opt_in, approval_status);
		CREATE INDEX IF NOT EXISTS idx_accompanist_profile_divisions_division_id
			ON ${safeSchema}.accompanist_profile_divisions (division_id);
		CREATE UNIQUE INDEX IF NOT EXISTS idx_waitlist_entries_active_unique
			ON ${safeSchema}.festival_class_waitlist_entries (organization_id, festival_class_id, child_id)
			WHERE status = 'active';
		CREATE INDEX IF NOT EXISTS idx_waitlist_entries_admin_roster
			ON ${safeSchema}.festival_class_waitlist_entries (organization_id, festival_class_id, status, joined_at);
		CREATE INDEX IF NOT EXISTS idx_waitlist_entries_parent_lookup
			ON ${safeSchema}.festival_class_waitlist_entries (organization_id, parent_customer_id, status);
		CREATE INDEX IF NOT EXISTS idx_waitlist_events_entry
			ON ${safeSchema}.festival_class_waitlist_events (organization_id, waitlist_entry_id, occurred_at);
		CREATE INDEX IF NOT EXISTS idx_waitlist_events_class
			ON ${safeSchema}.festival_class_waitlist_events (organization_id, festival_class_id, occurred_at);
		CREATE INDEX IF NOT EXISTS membership_validation_decision_audits_org_idx
			ON ${safeSchema}.membership_validation_decision_audits (organization_id, resolved_at DESC);
	`;
}

const initializations = new Map<string, Promise<void>>();

/** Provisions an isolated test schema from the canonical DDL. For test fixtures only. */
export async function provisionPostgresTestSchema(
	schema: string,
): Promise<void> {
	const safeSchema = postgresSchemaName(schema);
	await sql.begin(async (transaction) => {
		await transaction.unsafe(
			"SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
			[safeSchema],
		);
		await transaction.unsafe(buildCanonicalPostgresSchemaSql(safeSchema));
	});
}

/** Verifies that the target schema has already been initialized by migrations. */
export async function initializePostgresSchema(schema: string): Promise<void> {
	const safeSchema = postgresSchemaName(schema);
	const existing = initializations.get(safeSchema);
	if (existing) return existing;

	const initialization = (async () => {
		const notInitializedError = () =>
			new Error(
				`Database schema "${safeSchema}" is not initialized. Run "bun run migrate" before starting the backend.`,
			);
		const schemata = await sql.unsafe(
			"SELECT 1 FROM information_schema.schemata WHERE schema_name = $1",
			[safeSchema],
		);
		if (schemata.length === 0) {
			throw notInitializedError();
		}
		const regclasses = await sql.unsafe(
			"SELECT to_regclass($1) AS migrations_reg, to_regclass($2) AS organizations_reg",
			[`${safeSchema}.schema_migrations`, `${safeSchema}.organizations`],
		);
		if (!regclasses[0]?.migrations_reg || !regclasses[0]?.organizations_reg) {
			throw notInitializedError();
		}
		try {
			await sql.unsafe(`SELECT 1 FROM ${safeSchema}.schema_migrations LIMIT 1`);
		} catch {
			throw notInitializedError();
		}
	})();

	initializations.set(safeSchema, initialization);
	try {
		await initialization;
	} catch (error) {
		initializations.delete(safeSchema);
		throw error;
	}
}
