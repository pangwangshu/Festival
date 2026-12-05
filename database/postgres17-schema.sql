--
-- PostgreSQL database dump
--


-- Dumped from database version 17.12
-- Dumped by pg_dump version 17.12

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: orgs; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA orgs;

--
-- Name: btree_gist; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;


--
-- Name: pg_trgm; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;


--
-- Name: pgcrypto; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;


--
-- Name: enforce_shopify_shop_ownership(); Type: FUNCTION; Schema: orgs; Owner: -
--

CREATE FUNCTION orgs.enforce_shopify_shop_ownership() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
		BEGIN
			PERFORM pg_advisory_xact_lock(hashtextextended(NEW.store_domain, 0));
			IF NEW.verified_shop_domain IS NOT NULL THEN
				PERFORM pg_advisory_xact_lock(hashtextextended(NEW.verified_shop_domain, 0));
			END IF;
			IF EXISTS (SELECT 1 FROM orgs.shopify_integrations existing WHERE existing.organization_id <> NEW.organization_id AND (existing.store_domain = NEW.store_domain OR existing.verified_shop_domain = NEW.store_domain OR (NEW.verified_shop_domain IS NOT NULL AND (existing.store_domain = NEW.verified_shop_domain OR existing.verified_shop_domain = NEW.verified_shop_domain)))) THEN
				RAISE EXCEPTION 'Shopify shop ownership conflict' USING ERRCODE = '23505';
			END IF;
			RETURN NEW;
		END;
		$$;


--
-- Name: lock_class_capacity_cutoff(); Type: FUNCTION; Schema: orgs; Owner: -
--

CREATE FUNCTION orgs.lock_class_capacity_cutoff() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('orgs:class-capacity-cutoff', 0));
    RETURN NULL;
END;
$$;


--
-- Name: prevent_referenced_catalog_kind_change(); Type: FUNCTION; Schema: orgs; Owner: -
--

CREATE FUNCTION orgs.prevent_referenced_catalog_kind_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NEW.kind IS DISTINCT FROM OLD.kind AND (
        EXISTS (SELECT 1 FROM orgs.registration_catalog_values v WHERE v.organization_id = OLD.organization_id AND v.required_subtype_id = OLD.id)
        OR EXISTS (SELECT 1 FROM orgs.festival_class_configurations c WHERE c.organization_id = OLD.organization_id AND c.class_subtype_id = OLD.id)
        OR EXISTS (SELECT 1 FROM orgs.festival_class_subtypes s WHERE s.organization_id = OLD.organization_id AND s.class_subtype_id = OLD.id)
    ) THEN
        RAISE EXCEPTION 'Cannot change the kind of a referenced registration catalog value'
            USING ERRCODE = '23503';
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: validate_catalog_subtype_reference(); Type: FUNCTION; Schema: orgs; Owner: -
--

CREATE FUNCTION orgs.validate_catalog_subtype_reference() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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
    FROM orgs.registration_catalog_values
    WHERE id = target_id AND organization_id = NEW.organization_id
    FOR SHARE;
    IF target_kind IS DISTINCT FROM 'class_subtype' THEN
        RAISE EXCEPTION 'Registration subtype reference must point to a class_subtype value'
            USING ERRCODE = '23503';
    END IF;
    RETURN NEW;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: accompanist_membership_entitlement_details; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.accompanist_membership_entitlement_details (
    entitlement_id text NOT NULL,
    contact_name text NOT NULL,
    contact_email text NOT NULL,
    contact_city text NOT NULL,
    contact_phone text NOT NULL
);


--
-- Name: accompanist_profile_divisions; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.accompanist_profile_divisions (
    accompanist_profile_id text NOT NULL,
    organization_id text NOT NULL,
    division_id text NOT NULL
);


--
-- Name: accompanist_profiles; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.accompanist_profiles (
    id text NOT NULL,
    organization_id text NOT NULL,
    customer_id text NOT NULL,
    display_name text NOT NULL,
    public_directory_opt_in boolean DEFAULT false NOT NULL,
    approval_status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT accompanist_profiles_approval_status_check CHECK ((approval_status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])))
);


--
-- Name: app_user; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.app_user (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    firebase_uid character varying(128) NOT NULL,
    email character varying(320) NOT NULL,
    full_name character varying(255),
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: billing_adjustments; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.billing_adjustments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id text NOT NULL,
    customer_id text NOT NULL,
    admin_user_id text NOT NULL,
    adjustment_type text NOT NULL,
    amount_cents integer NOT NULL,
    currency_code text DEFAULT 'USD'::text NOT NULL,
    reason text NOT NULL,
    reference_type text,
    reference_id text,
    approved_decision_id text,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT billing_adjustments_adjustment_type_check CHECK ((adjustment_type = ANY (ARRAY['refund'::text, 'credit_issue'::text, 'credit_apply'::text, 'manual_charge'::text, 'write_off'::text]))),
    CONSTRAINT billing_adjustments_amount_cents_check CHECK ((amount_cents > 0))
);


--
-- Name: billing_ledger; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.billing_ledger (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id text NOT NULL,
    customer_id text NOT NULL,
    entry_type text NOT NULL,
    amount_cents integer NOT NULL,
    direction text NOT NULL,
    balance_after_cents integer NOT NULL,
    currency_code text DEFAULT 'USD'::text NOT NULL,
    adjustment_id uuid,
    notes text,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT billing_ledger_balance_after_cents_check CHECK ((balance_after_cents >= 0)),
    CONSTRAINT billing_ledger_direction_check CHECK ((direction = ANY (ARRAY['inflow'::text, 'outflow'::text]))),
    CONSTRAINT billing_ledger_entry_type_check CHECK ((entry_type = ANY (ARRAY['credit'::text, 'debit'::text, 'adjustment'::text])))
);


--
-- Name: checkout_carts; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.checkout_carts (
    reference text NOT NULL,
    shopify_cart_id text NOT NULL,
    organization_id text NOT NULL,
    customer_id text NOT NULL,
    session_id text NOT NULL,
    integration_version bigint NOT NULL,
    status text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT checkout_carts_status_check CHECK ((status = ANY (ARRAY['ready'::text, 'checkout_started'::text, 'expired'::text, 'superseded'::text])))
);


--
-- Name: checkout_intent_lines; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.checkout_intent_lines (
    id text NOT NULL,
    checkout_intent_id text NOT NULL,
    line_index integer NOT NULL,
    line_type text DEFAULT 'class_entry'::text NOT NULL,
    festival_class_id text,
    child_id text,
    offering_id text,
    shopify_product_gid text NOT NULL,
    shopify_variant_gid text NOT NULL,
    amount text NOT NULL,
    currency_code text NOT NULL,
    division_id text,
    division_name_snapshot text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    class_registration_id text
);


--
-- Name: checkout_intents; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.checkout_intents (
    id text NOT NULL,
    correlation_id text NOT NULL,
    organization_id text NOT NULL,
    customer_id text NOT NULL,
    session_id text NOT NULL,
    idempotency_key text NOT NULL,
    intent_type text DEFAULT 'membership'::text NOT NULL,
    offering_id text,
    entitlement_class text,
    duration_days integer,
    festival_class_id text,
    child_id text,
    shopify_product_gid text NOT NULL,
    shopify_variant_gid text NOT NULL,
    policy_version text,
    division_id text,
    division_name_snapshot text,
    staff_access_consent boolean DEFAULT false NOT NULL,
    amount text NOT NULL,
    currency_code text NOT NULL,
    line_identity_protocol text,
    cart_reference text,
    status text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT checkout_intents_intent_type_check CHECK ((intent_type = ANY (ARRAY['membership'::text, 'class_entry'::text]))),
    CONSTRAINT checkout_intents_status_check CHECK ((status = ANY (ARRAY['creating'::text, 'ready'::text, 'checkout_started'::text, 'failed'::text, 'expired'::text, 'superseded'::text, 'approved'::text, 'rejected'::text, 'needs_review'::text])))
);


--
-- Name: checkout_recovery_requests; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.checkout_recovery_requests (
    id text NOT NULL,
    organization_id text NOT NULL,
    customer_id text NOT NULL,
    source_checkout_intent_id text NOT NULL,
    token_hash text NOT NULL,
    status text NOT NULL,
    requested_by_actor_uid text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    CONSTRAINT checkout_recovery_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'consumed'::text, 'expired'::text, 'cancelled'::text, 'invalidated'::text])))
);


--
-- Name: class_checkout_execution_events; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.class_checkout_execution_events (
    id text NOT NULL,
    organization_id text NOT NULL,
    intent_id text NOT NULL,
    generation bigint NOT NULL,
    event_type text NOT NULL,
    evidence jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);


--
-- Name: class_checkout_executions; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.class_checkout_executions (
    intent_id text NOT NULL,
    organization_id text NOT NULL,
    customer_id text NOT NULL,
    fingerprint text NOT NULL,
    request_snapshot jsonb NOT NULL,
    storefront_binding jsonb,
    state text DEFAULT 'ready'::text NOT NULL,
    checkpoint text DEFAULT 'prepared'::text NOT NULL,
    generation bigint DEFAULT 0 NOT NULL,
    lease_owner text,
    lease_expires_at timestamp with time zone,
    shopify_cart_id text,
    result_code text,
    recovery_reference text NOT NULL,
    recovery_recorded_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT class_checkout_executions_check CHECK (((lease_owner IS NULL) = (lease_expires_at IS NULL))),
    CONSTRAINT class_checkout_executions_check1 CHECK (((state = 'running'::text) = (lease_owner IS NOT NULL))),
    CONSTRAINT class_checkout_executions_checkpoint_check CHECK ((checkpoint = ANY (ARRAY['prepared'::text, 'create_dispatched'::text, 'remote_cart_known'::text, 'attached'::text]))),
    CONSTRAINT class_checkout_executions_generation_check CHECK ((generation >= 0)),
    CONSTRAINT class_checkout_executions_state_check CHECK ((state = ANY (ARRAY['ready'::text, 'running'::text, 'retryable'::text, 'recovery_required'::text, 'completed'::text, 'rejected'::text])))
);


--
-- Name: class_entitlements; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.class_entitlements (
    id text NOT NULL,
    organization_id text NOT NULL,
    festival_id text NOT NULL,
    festival_class_id text NOT NULL,
    parent_customer_id text NOT NULL,
    child_id text NOT NULL,
    checkout_intent_id text NOT NULL,
    checkout_intent_line_id text,
    shopify_order_gid text NOT NULL,
    shopify_order_line_gid text NOT NULL,
    paid_amount_cents integer NOT NULL,
    paid_currency_code text NOT NULL,
    status text NOT NULL,
    admitted_cart_reference text,
    capacity_at_allocation integer,
    placed_count_before_allocation integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT class_entitlements_paid_amount_cents_check CHECK ((paid_amount_cents >= 0)),
    CONSTRAINT class_entitlements_paid_currency_code_check CHECK ((paid_currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT class_entitlements_status_check CHECK ((status = ANY (ARRAY['confirmed'::text, 'waitlisted'::text, 'cancelled'::text, 'revoked'::text])))
);


--
-- Name: class_registration_transitions; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.class_registration_transitions (
    id bigint NOT NULL,
    organization_id text NOT NULL,
    registration_id text NOT NULL,
    festival_id text NOT NULL,
    festival_class_id text NOT NULL,
    from_state text,
    to_state text NOT NULL,
    actor_type text NOT NULL,
    actor_id text NOT NULL,
    reason text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT class_registration_transitions_actor_type_check CHECK ((actor_type = ANY (ARRAY['parent'::text, 'admin'::text, 'system'::text]))),
    CONSTRAINT class_registration_transitions_from_state_check CHECK (((from_state IS NULL) OR (from_state = ANY (ARRAY['draft'::text, 'waitlist'::text, 'available_for_registration'::text, 'registered'::text, 'withdrawn'::text, 'discarded'::text])))),
    CONSTRAINT class_registration_transitions_to_state_check CHECK ((to_state = ANY (ARRAY['draft'::text, 'waitlist'::text, 'available_for_registration'::text, 'registered'::text, 'withdrawn'::text, 'discarded'::text])))
);


--
-- Name: class_registration_transitions_id_seq; Type: SEQUENCE; Schema: orgs; Owner: -
--

ALTER TABLE orgs.class_registration_transitions ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME orgs.class_registration_transitions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: class_registrations; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.class_registrations (
    id text NOT NULL,
    organization_id text NOT NULL,
    festival_id text NOT NULL,
    festival_class_id text NOT NULL,
    parent_customer_id text NOT NULL,
    child_id text NOT NULL,
    state text NOT NULL,
    queued_at timestamp with time zone,
    offered_at timestamp with time zone,
    registered_at timestamp with time zone,
    withdrawn_at timestamp with time zone,
    discarded_at timestamp with time zone,
    checkout_intent_id text,
    checkout_intent_line_id text,
    shopify_order_gid text,
    shopify_order_line_gid text,
    paid_amount_cents integer,
    paid_currency_code text,
    admitted_cart_reference text,
    capacity_at_allocation integer,
    placed_count_before_allocation integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT class_registrations_capacity_at_allocation_check CHECK (((capacity_at_allocation IS NULL) OR (capacity_at_allocation > 0))),
    CONSTRAINT class_registrations_paid_amount_cents_check CHECK (((paid_amount_cents IS NULL) OR (paid_amount_cents >= 0))),
    CONSTRAINT class_registrations_paid_currency_code_check CHECK (((paid_currency_code IS NULL) OR (paid_currency_code ~ '^[A-Z]{3}$'::text))),
    CONSTRAINT class_registrations_placed_count_before_allocation_check CHECK (((placed_count_before_allocation IS NULL) OR (placed_count_before_allocation >= 0))),
    CONSTRAINT class_registrations_state_check CHECK ((state = ANY (ARRAY['draft'::text, 'waitlist'::text, 'available_for_registration'::text, 'registered'::text, 'withdrawn'::text, 'discarded'::text])))
);


--
-- Name: credit_balances; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.credit_balances (
    organization_id text NOT NULL,
    customer_id text NOT NULL,
    balance_cents integer DEFAULT 0 NOT NULL,
    currency_code text DEFAULT 'USD'::text NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT credit_balances_balance_cents_check CHECK ((balance_cents >= 0))
);


--
-- Name: customer_festival_availability; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.customer_festival_availability (
    organization_id text NOT NULL,
    festival_id text NOT NULL,
    customer_id text NOT NULL,
    subject_type text NOT NULL,
    subject_id text NOT NULL,
    festival_date date NOT NULL,
    available_hours jsonb DEFAULT '[]'::jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_customer_festival_availability_hours CHECK (((jsonb_typeof(available_hours) = 'array'::text) AND (available_hours <@ '[8, 9, 10, 11, 12, 13, 14, 15, 16, 17]'::jsonb))),
    CONSTRAINT customer_festival_availability_subject_type_check CHECK ((subject_type = ANY (ARRAY['accompanist'::text, 'child'::text])))
);


--
-- Name: daily_room_assignments; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.daily_room_assignments (
    organization_id text NOT NULL,
    festival_id text NOT NULL,
    room_id text NOT NULL,
    assignment_date date NOT NULL,
    adjudicator_id text NOT NULL,
    class_ids jsonb NOT NULL,
    CONSTRAINT daily_room_assignments_class_ids_check CHECK ((jsonb_array_length(class_ids) > 0))
);


--
-- Name: festival_child_age_snapshots; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.festival_child_age_snapshots (
    id text NOT NULL,
    child_id text NOT NULL,
    organization_id text NOT NULL,
    age integer NOT NULL,
    created_at timestamp with time zone NOT NULL,
    valid_until timestamp with time zone NOT NULL,
    superseded_at timestamp with time zone
);


--
-- Name: festival_children; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.festival_children (
    id text NOT NULL,
    organization_id text NOT NULL,
    parent_customer_id text NOT NULL,
    display_name text NOT NULL,
    created_at timestamp with time zone NOT NULL
);


--
-- Name: festival_class_capacity_audit_logs; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.festival_class_capacity_audit_logs (
    id text NOT NULL,
    organization_id text NOT NULL,
    festival_id text NOT NULL,
    festival_class_id text NOT NULL,
    actor_uid text,
    action text NOT NULL,
    previous_capacity integer,
    new_capacity integer NOT NULL,
    placed_count_at_change integer NOT NULL,
    availability_after_change text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT festival_class_capacity_audit_l_availability_after_change_check CHECK ((availability_after_change = ANY (ARRAY['open'::text, 'waitlist'::text]))),
    CONSTRAINT festival_class_capacity_audit_logs_action_check CHECK ((action = ANY (ARRAY['class_created'::text, 'capacity_updated'::text]))),
    CONSTRAINT festival_class_capacity_audit_logs_new_capacity_check CHECK ((new_capacity > 0)),
    CONSTRAINT festival_class_capacity_audit_logs_placed_count_at_change_check CHECK ((placed_count_at_change >= 0)),
    CONSTRAINT festival_class_capacity_audit_logs_previous_capacity_check CHECK (((previous_capacity IS NULL) OR (previous_capacity > 0)))
);


--
-- Name: festival_class_configurations; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.festival_class_configurations (
    id text NOT NULL,
    organization_id text NOT NULL,
    festival_id text NOT NULL,
    display_name text NOT NULL,
    class_subtype_id text NOT NULL,
    division_id text NOT NULL,
    minimum_age integer NOT NULL,
    maximum_age integer NOT NULL,
    price text NOT NULL,
    maximum_performance_pieces integer NOT NULL,
    performance_minutes integer NOT NULL,
    capacity integer NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    shopify_product_gid text NOT NULL,
    shopify_variant_gid text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT festival_class_configurations_check CHECK (((minimum_age >= 0) AND (maximum_age >= minimum_age) AND (maximum_performance_pieces = ANY (ARRAY[1, 2, 3])) AND (performance_minutes > 0) AND (capacity > 0)))
);


--
-- Name: festival_class_subtypes; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.festival_class_subtypes (
    organization_id text NOT NULL,
    festival_id text NOT NULL,
    class_subtype_id text NOT NULL
);


--
-- Name: festival_class_waitlist_entries; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.festival_class_waitlist_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id text NOT NULL,
    festival_id text NOT NULL,
    festival_class_id text NOT NULL,
    parent_customer_id text NOT NULL,
    child_id text NOT NULL,
    status text NOT NULL,
    joined_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    withdrawn_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT festival_class_waitlist_entries_status_check CHECK ((status = ANY (ARRAY['active'::text, 'withdrawn'::text])))
);


--
-- Name: festival_class_waitlist_events; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.festival_class_waitlist_events (
    id bigint NOT NULL,
    organization_id text NOT NULL,
    waitlist_entry_id uuid NOT NULL,
    festival_class_id text NOT NULL,
    parent_customer_id text NOT NULL,
    child_id text NOT NULL,
    action text NOT NULL,
    actor_type text NOT NULL,
    actor_id text NOT NULL,
    occurred_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT festival_class_waitlist_events_action_check CHECK ((action = ANY (ARRAY['joined'::text, 'withdrawn'::text, 'rejoined'::text]))),
    CONSTRAINT festival_class_waitlist_events_actor_type_check CHECK ((actor_type = ANY (ARRAY['parent'::text, 'admin'::text])))
);


--
-- Name: festival_class_waitlist_events_id_seq; Type: SEQUENCE; Schema: orgs; Owner: -
--

ALTER TABLE orgs.festival_class_waitlist_events ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME orgs.festival_class_waitlist_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: festival_customer_profile_access_audit; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.festival_customer_profile_access_audit (
    id bigint NOT NULL,
    organization_id text NOT NULL,
    actor_uid text NOT NULL,
    action text NOT NULL,
    target_customer_id text,
    result_count integer,
    occurred_at timestamp with time zone NOT NULL,
    CONSTRAINT festival_customer_profile_access_audit_action_check CHECK ((action = ANY (ARRAY['view'::text, 'search'::text]))),
    CONSTRAINT festival_customer_profile_access_audit_result_count_check CHECK ((result_count >= 0))
);


--
-- Name: festival_customer_profile_access_audit_id_seq; Type: SEQUENCE; Schema: orgs; Owner: -
--

ALTER TABLE orgs.festival_customer_profile_access_audit ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME orgs.festival_customer_profile_access_audit_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: festival_customer_staff_consents; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.festival_customer_staff_consents (
    customer_id text NOT NULL,
    organization_id text NOT NULL,
    privacy_notice_version text NOT NULL,
    consented_at timestamp with time zone NOT NULL
);


--
-- Name: festival_customers; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.festival_customers (
    id text NOT NULL,
    organization_id text NOT NULL,
    shopify_customer_gid text NOT NULL,
    name text,
    name_source text,
    name_updated_at timestamp with time zone,
    email text,
    email_source text,
    email_updated_at timestamp with time zone,
    mailing_address jsonb,
    mailing_address_source text,
    mailing_address_updated_at timestamp with time zone,
    phone text,
    phone_source text,
    phone_updated_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT festival_customers_email_source_check CHECK ((email_source = ANY (ARRAY['shopify'::text, 'festival'::text]))),
    CONSTRAINT festival_customers_mailing_address_source_check CHECK ((mailing_address_source = ANY (ARRAY['shopify'::text, 'festival'::text]))),
    CONSTRAINT festival_customers_name_source_check CHECK ((name_source = ANY (ARRAY['shopify'::text, 'festival'::text]))),
    CONSTRAINT festival_customers_phone_source_check CHECK ((phone_source = ANY (ARRAY['shopify'::text, 'festival'::text])))
);


--
-- Name: festivals; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.festivals (
    id text NOT NULL,
    organization_id text NOT NULL,
    code text NOT NULL,
    short_name text NOT NULL,
    is_primary boolean DEFAULT false NOT NULL,
    name text NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    registration_opens_at timestamp with time zone,
    registration_closes_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: invites; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.invites (
    id text NOT NULL,
    token text NOT NULL,
    organization_id text NOT NULL,
    email text NOT NULL,
    role text NOT NULL,
    invited_by_user_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    accepted_at timestamp with time zone
);


--
-- Name: invoice_line_items; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.invoice_line_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    invoice_id uuid NOT NULL,
    organization_id text NOT NULL,
    description text NOT NULL,
    amount_cents integer NOT NULL,
    quantity integer DEFAULT 1 NOT NULL,
    reference_type text,
    reference_id text
);


--
-- Name: invoices; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.invoices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id text NOT NULL,
    customer_id text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    total_cents integer DEFAULT 0 NOT NULL,
    currency_code text DEFAULT 'USD'::text NOT NULL,
    due_date date,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT invoices_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'issued'::text, 'paid'::text, 'cancelled'::text, 'written_off'::text])))
);


--
-- Name: membership_division_policies; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.membership_division_policies (
    organization_id text NOT NULL,
    entitlement_class text NOT NULL,
    policy text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT membership_division_policies_entitlement_class_check CHECK ((entitlement_class = ANY (ARRAY['teacher_membership'::text, 'accompanist_membership'::text]))),
    CONSTRAINT membership_division_policies_policy_check CHECK ((policy = ANY (ARRAY['exactly_one'::text, 'one_to_two'::text, 'one_to_all'::text])))
);


--
-- Name: membership_division_policy_history; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.membership_division_policy_history (
    id text NOT NULL,
    organization_id text NOT NULL,
    entitlement_class text NOT NULL,
    policy text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT membership_division_policy_history_entitlement_class_check CHECK ((entitlement_class = ANY (ARRAY['teacher_membership'::text, 'accompanist_membership'::text]))),
    CONSTRAINT membership_division_policy_history_policy_check CHECK ((policy = ANY (ARRAY['exactly_one'::text, 'one_to_two'::text, 'one_to_all'::text])))
);


--
-- Name: membership_entitlement_cohorts; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.membership_entitlement_cohorts (
    organization_id text NOT NULL,
    customer_id text NOT NULL,
    entitlement_class text NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    CONSTRAINT membership_entitlement_cohorts_entitlement_class_check CHECK ((entitlement_class = ANY (ARRAY['teacher_membership'::text, 'accompanist_membership'::text]))),
    CONSTRAINT membership_entitlement_cohorts_version_check CHECK ((version >= 0))
);


--
-- Name: membership_entitlement_divisions; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.membership_entitlement_divisions (
    entitlement_id text NOT NULL,
    organization_id text NOT NULL,
    division_id text NOT NULL,
    division_name_snapshot text NOT NULL
);


--
-- Name: membership_entitlement_revocations; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.membership_entitlement_revocations (
    id text NOT NULL,
    entitlement_id text NOT NULL,
    organization_id text NOT NULL,
    actor_user_id text NOT NULL,
    reason text NOT NULL,
    revoked_at timestamp with time zone NOT NULL,
    CONSTRAINT membership_entitlement_revocations_reason_check CHECK (((length(reason) >= 1) AND (length(reason) <= 500)))
);


--
-- Name: membership_entitlements; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.membership_entitlements (
    id text NOT NULL,
    organization_id text NOT NULL,
    customer_id text NOT NULL,
    entitlement_class text NOT NULL,
    source text NOT NULL,
    offering_id text,
    starts_on date NOT NULL,
    ends_on date NOT NULL,
    superseded_on date,
    superseded_at timestamp with time zone,
    superseded_by_grant_id text,
    revoked_at timestamp with time zone,
    revoked_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT membership_entitlements_check CHECK ((ends_on > starts_on)),
    CONSTRAINT membership_entitlements_check1 CHECK (((superseded_on IS NULL) OR ((superseded_on >= starts_on) AND (superseded_on <= ends_on)))),
    CONSTRAINT membership_entitlements_check2 CHECK ((((entitlement_class = 'teacher_membership'::text) AND (source = 'teacher_checkout'::text)) OR ((entitlement_class = 'accompanist_membership'::text) AND (source = 'accompanist_form'::text)))),
    CONSTRAINT membership_entitlements_entitlement_class_check CHECK ((entitlement_class = ANY (ARRAY['teacher_membership'::text, 'accompanist_membership'::text]))),
    CONSTRAINT membership_entitlements_source_check CHECK ((source = ANY (ARRAY['teacher_checkout'::text, 'accompanist_form'::text]))),
    CONSTRAINT membership_entitlements_superseded_on_check CHECK (((superseded_on IS NULL) OR ((superseded_on >= starts_on) AND (superseded_on <= ends_on))))
);


--
-- Name: membership_identity_emails; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.membership_identity_emails (
    organization_id text NOT NULL,
    normalized_email text NOT NULL,
    customer_id text NOT NULL
);


--
-- Name: membership_reconciliation_runs; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.membership_reconciliation_runs (
    id text NOT NULL,
    organization_id text NOT NULL,
    status text NOT NULL,
    discovered_count integer NOT NULL,
    processed_count integer NOT NULL,
    started_at timestamp with time zone NOT NULL,
    finished_at timestamp with time zone NOT NULL,
    failure_category text,
    CONSTRAINT membership_reconciliation_runs_discovered_count_check CHECK ((discovered_count >= 0)),
    CONSTRAINT membership_reconciliation_runs_failure_category_check CHECK ((failure_category = ANY (ARRAY['upstream'::text, 'persistence'::text, 'invalid'::text]))),
    CONSTRAINT membership_reconciliation_runs_processed_count_check CHECK ((processed_count >= 0)),
    CONSTRAINT membership_reconciliation_runs_status_check CHECK ((status = ANY (ARRAY['completed'::text, 'failed'::text])))
);


--
-- Name: membership_validation_decision_audits; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.membership_validation_decision_audits (
    id text NOT NULL,
    organization_id text NOT NULL,
    decision_id text NOT NULL,
    prior_status text NOT NULL,
    final_status text NOT NULL,
    actor_user_id text NOT NULL,
    note text NOT NULL,
    resolved_at timestamp with time zone NOT NULL,
    CONSTRAINT membership_validation_decision_audits_final_status_check CHECK ((final_status = ANY (ARRAY['approved'::text, 'rejected'::text]))),
    CONSTRAINT membership_validation_decision_audits_note_check CHECK (((length(note) >= 1) AND (length(note) <= 500))),
    CONSTRAINT membership_validation_decision_audits_prior_status_check CHECK ((prior_status = ANY (ARRAY['pending_validation'::text, 'needs_review'::text])))
);


--
-- Name: membership_validation_decisions; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.membership_validation_decisions (
    id text NOT NULL,
    organization_id text NOT NULL,
    customer_id text,
    checkout_intent_id text,
    shopify_order_gid text NOT NULL,
    shopify_order_line_gid text,
    status text NOT NULL,
    reason_code text,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT membership_validation_decisions_reason_code_check CHECK (((reason_code IS NULL) OR (reason_code = ANY (ARRAY['correlation_missing'::text, 'correlation_invalid'::text, 'intent_expired'::text, 'order_not_paid'::text, 'payment_incomplete'::text, 'payment_mismatch'::text, 'customer_mismatch'::text, 'offering_mismatch'::text, 'division_invalid'::text, 'duplicate_purchase'::text, 'policy_mismatch'::text, 'upstream_invalid'::text])))),
    CONSTRAINT membership_validation_decisions_status_check CHECK ((status = ANY (ARRAY['pending_validation'::text, 'approved'::text, 'rejected'::text, 'needs_review'::text])))
);


--
-- Name: memberships; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.memberships (
    id text NOT NULL,
    organization_id text NOT NULL,
    user_id text NOT NULL,
    role text NOT NULL,
    origin text NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    welcome_dismissed_at timestamp with time zone
);


--
-- Name: message_events; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.message_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id text NOT NULL,
    event_type text NOT NULL,
    recipient_destination text NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    idempotency_key text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT message_events_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'delivered'::text, 'failed'::text, 'skipped'::text])))
);


--
-- Name: message_logs; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.message_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id text NOT NULL,
    event_id uuid,
    template_id uuid,
    channel text NOT NULL,
    provider text NOT NULL,
    status text NOT NULL,
    provider_message_id text,
    attempts integer DEFAULT 1 NOT NULL,
    error_message text,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT message_logs_channel_check CHECK ((channel = ANY (ARRAY['email'::text, 'sms'::text]))),
    CONSTRAINT message_logs_status_check CHECK ((status = ANY (ARRAY['delivered'::text, 'failed'::text, 'retry'::text])))
);


--
-- Name: message_templates; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.message_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id text NOT NULL,
    template_key text NOT NULL,
    channel text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    subject text,
    body text NOT NULL,
    variables jsonb DEFAULT '[]'::jsonb NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT message_templates_channel_check CHECK ((channel = ANY (ARRAY['email'::text, 'sms'::text])))
);


--
-- Name: organization_divisions; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.organization_divisions (
    id text NOT NULL,
    organization_id text NOT NULL,
    display_name text NOT NULL,
    normalized_name text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    display_order integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT organization_divisions_display_order_check CHECK ((display_order >= 0))
);


--
-- Name: organizations; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.organizations (
    id text NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    timezone text DEFAULT 'UTC'::text NOT NULL,
    default_currency_code text DEFAULT 'USD'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: products; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.products (
    id text NOT NULL,
    organization_id text NOT NULL,
    product_category text NOT NULL,
    entitlement_class text NOT NULL,
    duration_days integer NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    shopify_product_gid text NOT NULL,
    shopify_variant_gid text NOT NULL,
    product_name_snapshot text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT products_duration_days_check CHECK (((duration_days > 0) AND (duration_days <= 36500))),
    CONSTRAINT products_entitlement_class_check CHECK ((entitlement_class = ANY (ARRAY['teacher_membership'::text, 'accompanist_membership'::text]))),
    CONSTRAINT products_product_category_check CHECK ((product_category = 'membership'::text))
);


--
-- Name: refund_events; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.refund_events (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    organization_id text NOT NULL,
    registration_change_log_id text,
    class_entitlement_id text,
    shopify_order_id text,
    shopify_order_line_id text,
    shopify_refund_id text,
    amount_cents integer NOT NULL,
    currency text DEFAULT 'USD'::text NOT NULL,
    status text NOT NULL,
    failure_reason text,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT refund_events_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'completed'::text, 'failed'::text])))
);


--
-- Name: registration_age_configurations; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.registration_age_configurations (
    organization_id text NOT NULL,
    registration_age_date date NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: registration_catalog_values; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.registration_catalog_values (
    id text NOT NULL,
    organization_id text NOT NULL,
    kind text NOT NULL,
    display_name text NOT NULL,
    normalized_name text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    display_order integer NOT NULL,
    required_subtype_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    collaborative boolean DEFAULT false NOT NULL,
    CONSTRAINT registration_catalog_values_check CHECK (((required_subtype_id IS NULL) OR (required_subtype_id <> id))),
    CONSTRAINT registration_catalog_values_collaborative_subtype_check CHECK (((kind = 'class_subtype'::text) OR (collaborative = false))),
    CONSTRAINT registration_catalog_values_display_order_check CHECK ((display_order >= 0)),
    CONSTRAINT registration_catalog_values_kind_check CHECK ((kind = ANY (ARRAY['class_subtype'::text, 'instrument'::text])))
);


--
-- Name: registration_change_logs; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.registration_change_logs (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    organization_id text NOT NULL,
    festival_id text,
    class_entitlement_id text NOT NULL,
    action text NOT NULL,
    actor_uid text NOT NULL,
    actor_role text NOT NULL,
    previous_state jsonb NOT NULL,
    new_state jsonb NOT NULL,
    reason text,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT registration_change_logs_action_check CHECK ((action = ANY (ARRAY['drop'::text, 'transfer'::text, 'waitlist_promote'::text, 'revert'::text]))),
    CONSTRAINT registration_change_logs_actor_role_check CHECK ((actor_role = ANY (ARRAY['customer'::text, 'admin'::text, 'system'::text])))
);


--
-- Name: registration_metadata; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.registration_metadata (
    id text NOT NULL,
    organization_id text NOT NULL,
    festival_id text NOT NULL,
    checkout_intent_id text,
    checkout_intent_line_id text,
    class_entitlement_id text,
    teacher_membership_id text NOT NULL,
    accompanist_membership_id text,
    repertoire_json jsonb NOT NULL,
    registration_snapshot jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    class_registration_id text,
    CONSTRAINT registration_metadata_anchor_check CHECK (((checkout_intent_id IS NOT NULL) OR (class_registration_id IS NOT NULL)))
);


--
-- Name: registration_repertoire_item_contributors; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.registration_repertoire_item_contributors (
    id text NOT NULL,
    organization_id text NOT NULL,
    registration_repertoire_item_id text NOT NULL,
    repertoire_contributor_id text,
    display_name_snapshot text NOT NULL,
    contributor_role text NOT NULL,
    "position" smallint NOT NULL,
    CONSTRAINT registration_repertoire_item_contri_display_name_snapshot_check CHECK ((btrim(display_name_snapshot) <> ''::text)),
    CONSTRAINT registration_repertoire_item_contributor_contributor_role_check CHECK ((contributor_role = ANY (ARRAY['Composer'::text, 'Copyist'::text, 'Editor'::text, 'Arranger'::text, 'Transcriber'::text, 'Realizer'::text, 'Orchestrator'::text]))),
    CONSTRAINT registration_repertoire_item_contributors_position_check CHECK ((("position" >= 1) AND ("position" <= 3)))
);


--
-- Name: registration_repertoire_items; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.registration_repertoire_items (
    id text NOT NULL,
    organization_id text NOT NULL,
    registration_metadata_id text NOT NULL,
    repertoire_work_id text,
    title_snapshot text NOT NULL,
    performed_movement_text text,
    duration_seconds integer NOT NULL,
    display_order smallint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT registration_repertoire_items_display_order_check CHECK ((display_order >= 0)),
    CONSTRAINT registration_repertoire_items_duration_seconds_check CHECK ((duration_seconds > 0)),
    CONSTRAINT registration_repertoire_items_title_snapshot_check CHECK ((btrim(title_snapshot) <> ''::text))
);


--
-- Name: repertoire_classifications; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.repertoire_classifications (
    id text NOT NULL,
    organization_id text NOT NULL,
    display_name text NOT NULL,
    normalized_name text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT repertoire_classifications_display_name_check CHECK ((btrim(display_name) <> ''::text)),
    CONSTRAINT repertoire_classifications_normalized_name_check CHECK ((btrim(normalized_name) <> ''::text))
);


--
-- Name: repertoire_contributors; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.repertoire_contributors (
    id text NOT NULL,
    organization_id text NOT NULL,
    display_name text NOT NULL,
    normalized_name text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT repertoire_contributors_display_name_check CHECK ((btrim(display_name) <> ''::text)),
    CONSTRAINT repertoire_contributors_normalized_name_check CHECK ((btrim(normalized_name) <> ''::text))
);


--
-- Name: repertoire_review_items; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.repertoire_review_items (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    organization_id text NOT NULL,
    registration_repertoire_item_id text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    claimed_by_uid text,
    claimed_by_name text,
    claimed_at timestamp with time zone,
    flag_reason text,
    flag_notes text,
    reviewer_notes text,
    resolved_work_id text,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT repertoire_review_items_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'claimed'::text, 'approved'::text, 'flagged'::text])))
);


--
-- Name: repertoire_work_classifications; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.repertoire_work_classifications (
    organization_id text NOT NULL,
    repertoire_work_id text NOT NULL,
    repertoire_classification_id text NOT NULL
);


--
-- Name: repertoire_work_contributors; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.repertoire_work_contributors (
    organization_id text NOT NULL,
    repertoire_work_id text NOT NULL,
    repertoire_contributor_id text NOT NULL,
    contributor_role text NOT NULL,
    "position" smallint NOT NULL,
    CONSTRAINT repertoire_work_contributors_contributor_role_check CHECK ((contributor_role = ANY (ARRAY['Composer'::text, 'Copyist'::text, 'Editor'::text, 'Arranger'::text, 'Transcriber'::text, 'Realizer'::text, 'Orchestrator'::text]))),
    CONSTRAINT repertoire_work_contributors_position_check CHECK ((("position" >= 1) AND ("position" <= 3)))
);


--
-- Name: repertoire_works; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.repertoire_works (
    id text NOT NULL,
    organization_id text NOT NULL,
    display_title text NOT NULL,
    normalized_title text NOT NULL,
    imslp_url text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT repertoire_works_display_title_check CHECK ((btrim(display_title) <> ''::text)),
    CONSTRAINT repertoire_works_normalized_title_check CHECK ((btrim(normalized_title) <> ''::text))
);


--
-- Name: room_piano_configurations; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.room_piano_configurations (
    id text NOT NULL,
    organization_id text NOT NULL,
    festival_id text NOT NULL,
    room_id text NOT NULL,
    piano_type text NOT NULL,
    count integer NOT NULL,
    CONSTRAINT room_piano_configurations_count_check CHECK ((count > 0)),
    CONSTRAINT room_piano_configurations_piano_type_check CHECK ((piano_type = ANY (ARRAY['upright'::text, 'grand'::text])))
);


--
-- Name: rooms; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.rooms (
    id text NOT NULL,
    organization_id text NOT NULL,
    festival_id text NOT NULL,
    name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: scheduling_adjudicators; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.scheduling_adjudicators (
    organization_id text NOT NULL,
    festival_id text NOT NULL,
    id text NOT NULL,
    name text NOT NULL,
    qualified_class_ids jsonb NOT NULL,
    CONSTRAINT scheduling_adjudicators_name_check CHECK ((length(btrim(name)) > 0)),
    CONSTRAINT scheduling_adjudicators_qualified_class_ids_check CHECK ((jsonb_array_length(qualified_class_ids) > 0))
);


--
-- Name: scheduling_capacity_revisions; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.scheduling_capacity_revisions (
    organization_id text NOT NULL,
    festival_id text NOT NULL,
    revision integer NOT NULL,
    config jsonb NOT NULL,
    actor_uid text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT scheduling_capacity_revisions_config_check CHECK ((jsonb_typeof(config) = 'object'::text)),
    CONSTRAINT scheduling_capacity_revisions_revision_check CHECK ((revision > 0))
);


--
-- Name: schema_migrations; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.schema_migrations (
    version text NOT NULL,
    filename text NOT NULL,
    checksum text NOT NULL,
    applied_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: shopify_customer_account_integrations; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.shopify_customer_account_integrations (
    organization_id text NOT NULL,
    storefront_domain text NOT NULL,
    client_id text NOT NULL,
    encrypted_client_secret text NOT NULL,
    readiness text DEFAULT 'unknown'::text NOT NULL,
    can_read_orders boolean DEFAULT false NOT NULL,
    integration_version bigint DEFAULT 1 NOT NULL,
    verified_at timestamp with time zone,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT shopify_customer_account_integrations_integration_version_check CHECK ((integration_version > 0)),
    CONSTRAINT shopify_customer_account_integrations_readiness_check CHECK ((readiness = ANY (ARRAY['unknown'::text, 'ready'::text, 'failed'::text])))
);


--
-- Name: shopify_customer_oauth_states; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.shopify_customer_oauth_states (
    state_hash text NOT NULL,
    organization_id text NOT NULL,
    nonce text NOT NULL,
    return_to text NOT NULL,
    offering_id text,
    expires_at timestamp with time zone NOT NULL
);


--
-- Name: shopify_customer_sessions; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.shopify_customer_sessions (
    session_id text NOT NULL,
    organization_id text NOT NULL,
    customer_id text NOT NULL,
    shopify_customer_gid text NOT NULL,
    encrypted_tokens text NOT NULL,
    csrf_token text NOT NULL,
    integration_version bigint NOT NULL,
    created_at timestamp with time zone NOT NULL,
    last_seen_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone
);


--
-- Name: shopify_integrations; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.shopify_integrations (
    organization_id text NOT NULL,
    store_domain text NOT NULL,
    client_id text NOT NULL,
    encrypted_client_secret text NOT NULL,
    encrypted_storefront_private_token text,
    verification_status text DEFAULT 'unknown'::text NOT NULL,
    verified_shop_gid text,
    verified_shop_domain text,
    granted_scopes text[] DEFAULT '{}'::text[] NOT NULL,
    can_read_products boolean DEFAULT false NOT NULL,
    can_write_products boolean DEFAULT false NOT NULL,
    can_write_inventory boolean DEFAULT false NOT NULL,
    can_read_orders boolean DEFAULT false NOT NULL,
    integration_version bigint DEFAULT 1 NOT NULL,
    verified_at timestamp with time zone,
    last_tested_at timestamp with time zone,
    last_error text,
    last_failure_category text,
    webhook_readiness_status text DEFAULT 'unknown'::text NOT NULL,
    webhook_checked_at timestamp with time zone,
    webhook_error text,
    webhook_failure_category text,
    webhook_request_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT shopify_integrations_integration_version_check CHECK ((integration_version > 0)),
    CONSTRAINT shopify_integrations_last_failure_category_check CHECK (((last_failure_category IS NULL) OR (last_failure_category = ANY (ARRAY['credentials'::text, 'identity_mismatch'::text, 'shop_ownership_conflict'::text, 'missing_scope'::text, 'transport'::text, 'upstream'::text])))),
    CONSTRAINT shopify_integrations_verification_status_check CHECK ((verification_status = ANY (ARRAY['unknown'::text, 'ok'::text, 'failed'::text]))),
    CONSTRAINT shopify_integrations_webhook_failure_category_check CHECK (((webhook_failure_category IS NULL) OR (webhook_failure_category = ANY (ARRAY['configuration'::text, 'missing_scope'::text, 'permission'::text, 'protected_data'::text, 'callback'::text, 'transport'::text, 'upstream'::text])))),
    CONSTRAINT shopify_integrations_webhook_readiness_status_check CHECK ((webhook_readiness_status = ANY (ARRAY['unknown'::text, 'checking'::text, 'ready'::text, 'failed'::text]))),
    CONSTRAINT shopify_integrations_webhook_request_id_check CHECK (((webhook_request_id IS NULL) OR (webhook_request_id ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'::text))),
    CONSTRAINT shopify_integrations_webhook_result_check CHECK ((((webhook_readiness_status = 'unknown'::text) AND (webhook_checked_at IS NULL) AND (webhook_error IS NULL) AND (webhook_failure_category IS NULL) AND (webhook_request_id IS NULL)) OR ((webhook_readiness_status = ANY (ARRAY['checking'::text, 'ready'::text])) AND (webhook_checked_at IS NOT NULL) AND (webhook_error IS NULL) AND (webhook_failure_category IS NULL) AND (webhook_request_id IS NULL)) OR ((webhook_readiness_status = 'failed'::text) AND (webhook_checked_at IS NOT NULL) AND (webhook_error IS NOT NULL) AND (webhook_failure_category IS NOT NULL))))
);


--
-- Name: shopify_order_projections; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.shopify_order_projections (
    organization_id text NOT NULL,
    shopify_order_gid text NOT NULL,
    shopify_customer_gid text,
    correlation_id text,
    fully_paid_at timestamp with time zone,
    currency_code text,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL
);


--
-- Name: shopify_webhook_deliveries; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.shopify_webhook_deliveries (
    id text NOT NULL,
    organization_id text NOT NULL,
    shop_domain text NOT NULL,
    webhook_id text NOT NULL,
    topic text NOT NULL,
    api_version text NOT NULL,
    shopify_order_gid text NOT NULL,
    payload_sha256 text NOT NULL,
    status text NOT NULL,
    attempt_count integer DEFAULT 0 NOT NULL,
    failure_category text,
    failure_stage text,
    failure_code text,
    shopify_request_id text,
    failed_at timestamp with time zone,
    received_at timestamp with time zone NOT NULL,
    processing_started_at timestamp with time zone,
    processed_at timestamp with time zone,
    CONSTRAINT shopify_webhook_deliveries_api_version_check CHECK ((api_version = '2026-07'::text)),
    CONSTRAINT shopify_webhook_deliveries_attempt_count_check CHECK ((attempt_count >= 0)),
    CONSTRAINT shopify_webhook_deliveries_failure_category_check CHECK ((failure_category = ANY (ARRAY['upstream'::text, 'persistence'::text, 'invalid'::text]))),
    CONSTRAINT shopify_webhook_deliveries_failure_code_check CHECK (((failure_code IS NULL) OR (failure_code = ANY (ARRAY['shopify_upstream'::text, 'shopify_transport'::text, 'invalid_data'::text, 'paid_line_conflict'::text, 'persistence'::text, 'unexpected'::text])))),
    CONSTRAINT shopify_webhook_deliveries_failure_stage_check CHECK ((failure_stage = ANY (ARRAY['order_read'::text, 'projection'::text]))),
    CONSTRAINT shopify_webhook_deliveries_payload_sha256_check CHECK ((payload_sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT shopify_webhook_deliveries_status_check CHECK ((status = ANY (ARRAY['received'::text, 'processing'::text, 'processed'::text, 'failed'::text]))),
    CONSTRAINT shopify_webhook_deliveries_topic_check CHECK ((topic = 'orders/paid'::text))
);


--
-- Name: teacher_membership_entitlement_details; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.teacher_membership_entitlement_details (
    entitlement_id text NOT NULL,
    checkout_intent_id text NOT NULL,
    shopify_order_gid text NOT NULL,
    shopify_order_line_gid text NOT NULL,
    paid_amount text NOT NULL,
    paid_currency_code text NOT NULL,
    duration_days integer NOT NULL,
    CONSTRAINT teacher_membership_entitlement_details_duration_days_check CHECK (((duration_days > 0) AND (duration_days <= 36500))),
    CONSTRAINT teacher_membership_entitlement_details_paid_currency_code_check CHECK ((paid_currency_code ~ '^[A-Z]{3}$'::text))
);


--
-- Name: teacher_profile_divisions; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.teacher_profile_divisions (
    teacher_profile_id text NOT NULL,
    organization_id text NOT NULL,
    division_id text NOT NULL
);


--
-- Name: teacher_profiles; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.teacher_profiles (
    id text NOT NULL,
    organization_id text NOT NULL,
    customer_id text NOT NULL,
    display_name text NOT NULL,
    public_directory_opt_in boolean DEFAULT false NOT NULL,
    approval_status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT teacher_profiles_approval_status_check CHECK ((approval_status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])))
);


--
-- Name: user_login_event; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.user_login_event (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    firebase_uid character varying(128) NOT NULL,
    provider character varying(64) NOT NULL,
    ip_address inet,
    user_agent text,
    login_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: users; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.users (
    id text NOT NULL,
    firebase_uid text NOT NULL,
    email text NOT NULL,
    display_name text NOT NULL,
    disassociated boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: volunteer_assignments; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.volunteer_assignments (
    id text NOT NULL,
    organization_id text NOT NULL,
    festival_id text NOT NULL,
    shift_id text NOT NULL,
    volunteer_id text NOT NULL,
    status text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    cancelled_at timestamp with time zone,
    CONSTRAINT volunteer_assignments_status_check CHECK ((status = ANY (ARRAY['active'::text, 'cancelled'::text])))
);


--
-- Name: volunteer_roles; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.volunteer_roles (
    id text NOT NULL,
    organization_id text NOT NULL,
    festival_id text NOT NULL,
    slug text NOT NULL,
    display_name text NOT NULL,
    description text NOT NULL,
    details_url text,
    is_room_proctor boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: volunteer_shifts; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.volunteer_shifts (
    id text NOT NULL,
    organization_id text NOT NULL,
    festival_id text NOT NULL,
    role_id text NOT NULL,
    date date NOT NULL,
    period text NOT NULL,
    time_text text,
    division text,
    adjudicator text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT volunteer_shifts_period_check CHECK ((period = ANY (ARRAY['AM'::text, 'PM'::text])))
);


--
-- Name: volunteers; Type: TABLE; Schema: orgs; Owner: -
--

CREATE TABLE orgs.volunteers (
    id text NOT NULL,
    organization_id text NOT NULL,
    festival_id text NOT NULL,
    firebase_uid text NOT NULL,
    account_email text NOT NULL,
    name text NOT NULL,
    phone text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: accompanist_membership_entitlement_details accompanist_membership_entitlement_details_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.accompanist_membership_entitlement_details
    ADD CONSTRAINT accompanist_membership_entitlement_details_pkey PRIMARY KEY (entitlement_id);


--
-- Name: accompanist_profile_divisions accompanist_profile_divisions_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.accompanist_profile_divisions
    ADD CONSTRAINT accompanist_profile_divisions_pkey PRIMARY KEY (accompanist_profile_id, division_id);


--
-- Name: accompanist_profiles accompanist_profiles_id_organization_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.accompanist_profiles
    ADD CONSTRAINT accompanist_profiles_id_organization_id_key UNIQUE (id, organization_id);


--
-- Name: accompanist_profiles accompanist_profiles_organization_id_customer_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.accompanist_profiles
    ADD CONSTRAINT accompanist_profiles_organization_id_customer_id_key UNIQUE (organization_id, customer_id);


--
-- Name: accompanist_profiles accompanist_profiles_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.accompanist_profiles
    ADD CONSTRAINT accompanist_profiles_pkey PRIMARY KEY (id);


--
-- Name: app_user app_user_firebase_uid_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.app_user
    ADD CONSTRAINT app_user_firebase_uid_key UNIQUE (firebase_uid);


--
-- Name: app_user app_user_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.app_user
    ADD CONSTRAINT app_user_pkey PRIMARY KEY (id);


--
-- Name: billing_adjustments billing_adjustments_organization_id_reference_type_referenc_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.billing_adjustments
    ADD CONSTRAINT billing_adjustments_organization_id_reference_type_referenc_key UNIQUE (organization_id, reference_type, reference_id, adjustment_type);


--
-- Name: billing_adjustments billing_adjustments_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.billing_adjustments
    ADD CONSTRAINT billing_adjustments_pkey PRIMARY KEY (id);


--
-- Name: billing_ledger billing_ledger_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.billing_ledger
    ADD CONSTRAINT billing_ledger_pkey PRIMARY KEY (id);


--
-- Name: checkout_carts checkout_carts_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_carts
    ADD CONSTRAINT checkout_carts_pkey PRIMARY KEY (reference);


--
-- Name: checkout_intent_lines checkout_intent_lines_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_intent_lines
    ADD CONSTRAINT checkout_intent_lines_pkey PRIMARY KEY (id);


--
-- Name: checkout_intents checkout_intents_correlation_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_intents
    ADD CONSTRAINT checkout_intents_correlation_id_key UNIQUE (correlation_id);


--
-- Name: checkout_intents checkout_intents_id_organization_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_intents
    ADD CONSTRAINT checkout_intents_id_organization_id_key UNIQUE (id, organization_id);


--
-- Name: checkout_intents checkout_intents_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_intents
    ADD CONSTRAINT checkout_intents_pkey PRIMARY KEY (id);


--
-- Name: checkout_recovery_requests checkout_recovery_requests_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_recovery_requests
    ADD CONSTRAINT checkout_recovery_requests_pkey PRIMARY KEY (id);


--
-- Name: class_checkout_execution_events class_checkout_execution_events_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_checkout_execution_events
    ADD CONSTRAINT class_checkout_execution_events_pkey PRIMARY KEY (id);


--
-- Name: class_checkout_executions class_checkout_executions_intent_id_organization_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_checkout_executions
    ADD CONSTRAINT class_checkout_executions_intent_id_organization_id_key UNIQUE (intent_id, organization_id);


--
-- Name: class_checkout_executions class_checkout_executions_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_checkout_executions
    ADD CONSTRAINT class_checkout_executions_pkey PRIMARY KEY (intent_id);


--
-- Name: class_checkout_executions class_checkout_executions_recovery_reference_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_checkout_executions
    ADD CONSTRAINT class_checkout_executions_recovery_reference_key UNIQUE (recovery_reference);


--
-- Name: class_entitlements class_entitlements_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_entitlements
    ADD CONSTRAINT class_entitlements_pkey PRIMARY KEY (id);


--
-- Name: class_registration_transitions class_registration_transitions_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_registration_transitions
    ADD CONSTRAINT class_registration_transitions_pkey PRIMARY KEY (id);


--
-- Name: class_registrations class_registrations_id_organization_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_registrations
    ADD CONSTRAINT class_registrations_id_organization_id_key UNIQUE (id, organization_id);


--
-- Name: class_registrations class_registrations_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_registrations
    ADD CONSTRAINT class_registrations_pkey PRIMARY KEY (id);


--
-- Name: credit_balances credit_balances_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.credit_balances
    ADD CONSTRAINT credit_balances_pkey PRIMARY KEY (organization_id, customer_id);


--
-- Name: customer_festival_availability customer_festival_availability_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.customer_festival_availability
    ADD CONSTRAINT customer_festival_availability_pkey PRIMARY KEY (organization_id, festival_id, subject_type, subject_id, festival_date);


--
-- Name: daily_room_assignments daily_room_assignments_adjudicator_date_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.daily_room_assignments
    ADD CONSTRAINT daily_room_assignments_adjudicator_date_key UNIQUE (organization_id, festival_id, adjudicator_id, assignment_date);


--
-- Name: daily_room_assignments daily_room_assignments_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.daily_room_assignments
    ADD CONSTRAINT daily_room_assignments_pkey PRIMARY KEY (organization_id, festival_id, room_id, assignment_date);


--
-- Name: festival_child_age_snapshots festival_child_age_snapshots_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_child_age_snapshots
    ADD CONSTRAINT festival_child_age_snapshots_pkey PRIMARY KEY (id);


--
-- Name: festival_children festival_children_id_organization_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_children
    ADD CONSTRAINT festival_children_id_organization_id_key UNIQUE (id, organization_id);


--
-- Name: festival_children festival_children_id_organization_id_parent_customer_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_children
    ADD CONSTRAINT festival_children_id_organization_id_parent_customer_id_key UNIQUE (id, organization_id, parent_customer_id);


--
-- Name: festival_children festival_children_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_children
    ADD CONSTRAINT festival_children_pkey PRIMARY KEY (id);


--
-- Name: festival_class_capacity_audit_logs festival_class_capacity_audit_logs_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_capacity_audit_logs
    ADD CONSTRAINT festival_class_capacity_audit_logs_pkey PRIMARY KEY (id);


--
-- Name: festival_class_configurations festival_class_configurations_id_organization_id_festival_i_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_configurations
    ADD CONSTRAINT festival_class_configurations_id_organization_id_festival_i_key UNIQUE (id, organization_id, festival_id);


--
-- Name: festival_class_configurations festival_class_configurations_id_organization_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_configurations
    ADD CONSTRAINT festival_class_configurations_id_organization_id_key UNIQUE (id, organization_id);


--
-- Name: festival_class_configurations festival_class_configurations_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_configurations
    ADD CONSTRAINT festival_class_configurations_pkey PRIMARY KEY (id);


--
-- Name: festival_class_configurations festival_class_configurations_shopify_product_gid_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_configurations
    ADD CONSTRAINT festival_class_configurations_shopify_product_gid_key UNIQUE (shopify_product_gid);


--
-- Name: festival_class_configurations festival_class_configurations_shopify_variant_gid_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_configurations
    ADD CONSTRAINT festival_class_configurations_shopify_variant_gid_key UNIQUE (shopify_variant_gid);


--
-- Name: festival_class_subtypes festival_class_subtypes_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_subtypes
    ADD CONSTRAINT festival_class_subtypes_pkey PRIMARY KEY (festival_id, class_subtype_id);


--
-- Name: festival_class_waitlist_entries festival_class_waitlist_entri_id_organization_id_festival_c_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_waitlist_entries
    ADD CONSTRAINT festival_class_waitlist_entri_id_organization_id_festival_c_key UNIQUE (id, organization_id, festival_class_id, parent_customer_id, child_id);


--
-- Name: festival_class_waitlist_entries festival_class_waitlist_entries_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_waitlist_entries
    ADD CONSTRAINT festival_class_waitlist_entries_pkey PRIMARY KEY (id);


--
-- Name: festival_class_waitlist_events festival_class_waitlist_events_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_waitlist_events
    ADD CONSTRAINT festival_class_waitlist_events_pkey PRIMARY KEY (id);


--
-- Name: festival_customer_profile_access_audit festival_customer_profile_access_audit_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_customer_profile_access_audit
    ADD CONSTRAINT festival_customer_profile_access_audit_pkey PRIMARY KEY (id);


--
-- Name: festival_customer_staff_consents festival_customer_staff_consents_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_customer_staff_consents
    ADD CONSTRAINT festival_customer_staff_consents_pkey PRIMARY KEY (customer_id, privacy_notice_version);


--
-- Name: festival_customers festival_customers_id_organization_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_customers
    ADD CONSTRAINT festival_customers_id_organization_id_key UNIQUE (id, organization_id);


--
-- Name: festival_customers festival_customers_id_organization_id_shopify_customer_gid_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_customers
    ADD CONSTRAINT festival_customers_id_organization_id_shopify_customer_gid_key UNIQUE (id, organization_id, shopify_customer_gid);


--
-- Name: festival_customers festival_customers_organization_id_shopify_customer_gid_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_customers
    ADD CONSTRAINT festival_customers_organization_id_shopify_customer_gid_key UNIQUE (organization_id, shopify_customer_gid);


--
-- Name: festival_customers festival_customers_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_customers
    ADD CONSTRAINT festival_customers_pkey PRIMARY KEY (id);


--
-- Name: festivals festivals_id_organization_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festivals
    ADD CONSTRAINT festivals_id_organization_id_key UNIQUE (id, organization_id);


--
-- Name: festivals festivals_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festivals
    ADD CONSTRAINT festivals_pkey PRIMARY KEY (id);


--
-- Name: invites invites_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.invites
    ADD CONSTRAINT invites_pkey PRIMARY KEY (id);


--
-- Name: invites invites_token_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.invites
    ADD CONSTRAINT invites_token_key UNIQUE (token);


--
-- Name: invoice_line_items invoice_line_items_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.invoice_line_items
    ADD CONSTRAINT invoice_line_items_pkey PRIMARY KEY (id);


--
-- Name: invoices invoices_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.invoices
    ADD CONSTRAINT invoices_pkey PRIMARY KEY (id);


--
-- Name: membership_division_policies membership_division_policies_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_division_policies
    ADD CONSTRAINT membership_division_policies_pkey PRIMARY KEY (organization_id, entitlement_class);


--
-- Name: membership_division_policy_history membership_division_policy_history_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_division_policy_history
    ADD CONSTRAINT membership_division_policy_history_pkey PRIMARY KEY (id);


--
-- Name: membership_entitlement_cohorts membership_entitlement_cohorts_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_entitlement_cohorts
    ADD CONSTRAINT membership_entitlement_cohorts_pkey PRIMARY KEY (organization_id, customer_id, entitlement_class);


--
-- Name: membership_entitlement_divisions membership_entitlement_divisions_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_entitlement_divisions
    ADD CONSTRAINT membership_entitlement_divisions_pkey PRIMARY KEY (entitlement_id, division_id);


--
-- Name: membership_entitlement_revocations membership_entitlement_revocations_entitlement_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_entitlement_revocations
    ADD CONSTRAINT membership_entitlement_revocations_entitlement_id_key UNIQUE (entitlement_id);


--
-- Name: membership_entitlement_revocations membership_entitlement_revocations_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_entitlement_revocations
    ADD CONSTRAINT membership_entitlement_revocations_pkey PRIMARY KEY (id);


--
-- Name: membership_entitlements membership_entitlements_organization_id_customer_id_entitl_excl; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_entitlements
    ADD CONSTRAINT membership_entitlements_organization_id_customer_id_entitl_excl EXCLUDE USING gist (organization_id WITH =, customer_id WITH =, entitlement_class WITH =, daterange(starts_on, COALESCE(superseded_on, ends_on), '[)'::text) WITH &&) WHERE ((revoked_at IS NULL));


--
-- Name: membership_entitlements membership_entitlements_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_entitlements
    ADD CONSTRAINT membership_entitlements_pkey PRIMARY KEY (id);


--
-- Name: membership_identity_emails membership_identity_emails_organization_id_customer_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_identity_emails
    ADD CONSTRAINT membership_identity_emails_organization_id_customer_id_key UNIQUE (organization_id, customer_id);


--
-- Name: membership_identity_emails membership_identity_emails_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_identity_emails
    ADD CONSTRAINT membership_identity_emails_pkey PRIMARY KEY (organization_id, normalized_email);


--
-- Name: membership_reconciliation_runs membership_reconciliation_runs_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_reconciliation_runs
    ADD CONSTRAINT membership_reconciliation_runs_pkey PRIMARY KEY (id);


--
-- Name: membership_validation_decisions membership_validation_decisio_organization_id_shopify_orde_key1; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_validation_decisions
    ADD CONSTRAINT membership_validation_decisio_organization_id_shopify_orde_key1 UNIQUE (organization_id, shopify_order_line_gid);


--
-- Name: membership_validation_decisions membership_validation_decisio_organization_id_shopify_order_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_validation_decisions
    ADD CONSTRAINT membership_validation_decisio_organization_id_shopify_order_key UNIQUE (organization_id, shopify_order_gid);


--
-- Name: membership_validation_decision_audits membership_validation_decision_audits_decision_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_validation_decision_audits
    ADD CONSTRAINT membership_validation_decision_audits_decision_id_key UNIQUE (decision_id);


--
-- Name: membership_validation_decision_audits membership_validation_decision_audits_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_validation_decision_audits
    ADD CONSTRAINT membership_validation_decision_audits_pkey PRIMARY KEY (id);


--
-- Name: membership_validation_decisions membership_validation_decisions_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_validation_decisions
    ADD CONSTRAINT membership_validation_decisions_pkey PRIMARY KEY (id);


--
-- Name: memberships memberships_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.memberships
    ADD CONSTRAINT memberships_pkey PRIMARY KEY (id);


--
-- Name: message_events message_events_organization_id_idempotency_key_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.message_events
    ADD CONSTRAINT message_events_organization_id_idempotency_key_key UNIQUE (organization_id, idempotency_key);


--
-- Name: message_events message_events_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.message_events
    ADD CONSTRAINT message_events_pkey PRIMARY KEY (id);


--
-- Name: message_logs message_logs_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.message_logs
    ADD CONSTRAINT message_logs_pkey PRIMARY KEY (id);


--
-- Name: message_templates message_templates_organization_id_template_key_version_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.message_templates
    ADD CONSTRAINT message_templates_organization_id_template_key_version_key UNIQUE (organization_id, template_key, version);


--
-- Name: message_templates message_templates_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.message_templates
    ADD CONSTRAINT message_templates_pkey PRIMARY KEY (id);


--
-- Name: organization_divisions organization_divisions_id_organization_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.organization_divisions
    ADD CONSTRAINT organization_divisions_id_organization_id_key UNIQUE (id, organization_id);


--
-- Name: organization_divisions organization_divisions_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.organization_divisions
    ADD CONSTRAINT organization_divisions_pkey PRIMARY KEY (id);


--
-- Name: organizations organizations_name_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.organizations
    ADD CONSTRAINT organizations_name_key UNIQUE (name);


--
-- Name: organizations organizations_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.organizations
    ADD CONSTRAINT organizations_pkey PRIMARY KEY (id);


--
-- Name: organizations organizations_slug_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.organizations
    ADD CONSTRAINT organizations_slug_key UNIQUE (slug);


--
-- Name: products products_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.products
    ADD CONSTRAINT products_pkey PRIMARY KEY (id);


--
-- Name: refund_events refund_events_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.refund_events
    ADD CONSTRAINT refund_events_pkey PRIMARY KEY (id);


--
-- Name: registration_age_configurations registration_age_configurations_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_age_configurations
    ADD CONSTRAINT registration_age_configurations_pkey PRIMARY KEY (organization_id);


--
-- Name: registration_catalog_values registration_catalog_values_id_organization_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_catalog_values
    ADD CONSTRAINT registration_catalog_values_id_organization_id_key UNIQUE (id, organization_id);


--
-- Name: registration_catalog_values registration_catalog_values_organization_id_kind_display_or_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_catalog_values
    ADD CONSTRAINT registration_catalog_values_organization_id_kind_display_or_key UNIQUE (organization_id, kind, display_order);


--
-- Name: registration_catalog_values registration_catalog_values_organization_id_kind_normalized_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_catalog_values
    ADD CONSTRAINT registration_catalog_values_organization_id_kind_normalized_key UNIQUE (organization_id, kind, normalized_name);


--
-- Name: registration_catalog_values registration_catalog_values_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_catalog_values
    ADD CONSTRAINT registration_catalog_values_pkey PRIMARY KEY (id);


--
-- Name: registration_change_logs registration_change_logs_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_change_logs
    ADD CONSTRAINT registration_change_logs_pkey PRIMARY KEY (id);


--
-- Name: registration_metadata registration_metadata_id_organization_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_metadata
    ADD CONSTRAINT registration_metadata_id_organization_id_key UNIQUE (id, organization_id);


--
-- Name: registration_metadata registration_metadata_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_metadata
    ADD CONSTRAINT registration_metadata_pkey PRIMARY KEY (id);


--
-- Name: registration_repertoire_item_contributors registration_repertoire_item__registration_repertoire_item__key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_repertoire_item_contributors
    ADD CONSTRAINT registration_repertoire_item__registration_repertoire_item__key UNIQUE (registration_repertoire_item_id, "position");


--
-- Name: registration_repertoire_item_contributors registration_repertoire_item_contributors_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_repertoire_item_contributors
    ADD CONSTRAINT registration_repertoire_item_contributors_pkey PRIMARY KEY (id);


--
-- Name: registration_repertoire_items registration_repertoire_items_id_organization_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_repertoire_items
    ADD CONSTRAINT registration_repertoire_items_id_organization_id_key UNIQUE (id, organization_id);


--
-- Name: registration_repertoire_items registration_repertoire_items_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_repertoire_items
    ADD CONSTRAINT registration_repertoire_items_pkey PRIMARY KEY (id);


--
-- Name: registration_repertoire_items registration_repertoire_items_registration_metadata_id_orga_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_repertoire_items
    ADD CONSTRAINT registration_repertoire_items_registration_metadata_id_orga_key UNIQUE (registration_metadata_id, organization_id, display_order);


--
-- Name: repertoire_classifications repertoire_classifications_id_organization_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_classifications
    ADD CONSTRAINT repertoire_classifications_id_organization_id_key UNIQUE (id, organization_id);


--
-- Name: repertoire_classifications repertoire_classifications_organization_id_normalized_name_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_classifications
    ADD CONSTRAINT repertoire_classifications_organization_id_normalized_name_key UNIQUE (organization_id, normalized_name);


--
-- Name: repertoire_classifications repertoire_classifications_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_classifications
    ADD CONSTRAINT repertoire_classifications_pkey PRIMARY KEY (id);


--
-- Name: repertoire_contributors repertoire_contributors_id_organization_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_contributors
    ADD CONSTRAINT repertoire_contributors_id_organization_id_key UNIQUE (id, organization_id);


--
-- Name: repertoire_contributors repertoire_contributors_organization_id_normalized_name_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_contributors
    ADD CONSTRAINT repertoire_contributors_organization_id_normalized_name_key UNIQUE (organization_id, normalized_name);


--
-- Name: repertoire_contributors repertoire_contributors_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_contributors
    ADD CONSTRAINT repertoire_contributors_pkey PRIMARY KEY (id);


--
-- Name: repertoire_review_items repertoire_review_items_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_review_items
    ADD CONSTRAINT repertoire_review_items_pkey PRIMARY KEY (id);


--
-- Name: repertoire_review_items repertoire_review_items_registration_repertoire_item_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_review_items
    ADD CONSTRAINT repertoire_review_items_registration_repertoire_item_id_key UNIQUE (registration_repertoire_item_id);


--
-- Name: repertoire_work_classifications repertoire_work_classifications_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_work_classifications
    ADD CONSTRAINT repertoire_work_classifications_pkey PRIMARY KEY (repertoire_work_id, repertoire_classification_id);


--
-- Name: repertoire_work_contributors repertoire_work_contributors_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_work_contributors
    ADD CONSTRAINT repertoire_work_contributors_pkey PRIMARY KEY (repertoire_work_id, "position");


--
-- Name: repertoire_work_contributors repertoire_work_contributors_repertoire_work_id_repertoire__key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_work_contributors
    ADD CONSTRAINT repertoire_work_contributors_repertoire_work_id_repertoire__key UNIQUE (repertoire_work_id, repertoire_contributor_id, contributor_role);


--
-- Name: repertoire_works repertoire_works_id_organization_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_works
    ADD CONSTRAINT repertoire_works_id_organization_id_key UNIQUE (id, organization_id);


--
-- Name: repertoire_works repertoire_works_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_works
    ADD CONSTRAINT repertoire_works_pkey PRIMARY KEY (id);


--
-- Name: room_piano_configurations room_piano_configurations_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.room_piano_configurations
    ADD CONSTRAINT room_piano_configurations_pkey PRIMARY KEY (id);


--
-- Name: room_piano_configurations room_piano_configurations_room_id_piano_type_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.room_piano_configurations
    ADD CONSTRAINT room_piano_configurations_room_id_piano_type_key UNIQUE (room_id, piano_type);


--
-- Name: rooms rooms_id_festival_id_organization_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.rooms
    ADD CONSTRAINT rooms_id_festival_id_organization_id_key UNIQUE (id, festival_id, organization_id);


--
-- Name: rooms rooms_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.rooms
    ADD CONSTRAINT rooms_pkey PRIMARY KEY (id);


--
-- Name: scheduling_adjudicators scheduling_adjudicators_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.scheduling_adjudicators
    ADD CONSTRAINT scheduling_adjudicators_pkey PRIMARY KEY (organization_id, festival_id, id);


--
-- Name: scheduling_capacity_revisions scheduling_capacity_revisions_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.scheduling_capacity_revisions
    ADD CONSTRAINT scheduling_capacity_revisions_pkey PRIMARY KEY (organization_id, festival_id, revision);


--
-- Name: schema_migrations schema_migrations_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (version);


--
-- Name: shopify_customer_account_integrations shopify_customer_account_integrations_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.shopify_customer_account_integrations
    ADD CONSTRAINT shopify_customer_account_integrations_pkey PRIMARY KEY (organization_id);


--
-- Name: shopify_customer_oauth_states shopify_customer_oauth_states_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.shopify_customer_oauth_states
    ADD CONSTRAINT shopify_customer_oauth_states_pkey PRIMARY KEY (state_hash);


--
-- Name: shopify_customer_sessions shopify_customer_sessions_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.shopify_customer_sessions
    ADD CONSTRAINT shopify_customer_sessions_pkey PRIMARY KEY (session_id);


--
-- Name: shopify_integrations shopify_integrations_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.shopify_integrations
    ADD CONSTRAINT shopify_integrations_pkey PRIMARY KEY (organization_id);


--
-- Name: shopify_order_projections shopify_order_projections_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.shopify_order_projections
    ADD CONSTRAINT shopify_order_projections_pkey PRIMARY KEY (organization_id, shopify_order_gid);


--
-- Name: shopify_webhook_deliveries shopify_webhook_deliveries_organization_id_webhook_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.shopify_webhook_deliveries
    ADD CONSTRAINT shopify_webhook_deliveries_organization_id_webhook_id_key UNIQUE (organization_id, webhook_id);


--
-- Name: shopify_webhook_deliveries shopify_webhook_deliveries_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.shopify_webhook_deliveries
    ADD CONSTRAINT shopify_webhook_deliveries_pkey PRIMARY KEY (id);


--
-- Name: teacher_membership_entitlement_details teacher_membership_entitlement_detai_shopify_order_line_gid_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.teacher_membership_entitlement_details
    ADD CONSTRAINT teacher_membership_entitlement_detai_shopify_order_line_gid_key UNIQUE (shopify_order_line_gid);


--
-- Name: teacher_membership_entitlement_details teacher_membership_entitlement_details_checkout_intent_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.teacher_membership_entitlement_details
    ADD CONSTRAINT teacher_membership_entitlement_details_checkout_intent_id_key UNIQUE (checkout_intent_id);


--
-- Name: teacher_membership_entitlement_details teacher_membership_entitlement_details_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.teacher_membership_entitlement_details
    ADD CONSTRAINT teacher_membership_entitlement_details_pkey PRIMARY KEY (entitlement_id);


--
-- Name: teacher_profile_divisions teacher_profile_divisions_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.teacher_profile_divisions
    ADD CONSTRAINT teacher_profile_divisions_pkey PRIMARY KEY (teacher_profile_id, division_id);


--
-- Name: teacher_profiles teacher_profiles_id_organization_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.teacher_profiles
    ADD CONSTRAINT teacher_profiles_id_organization_id_key UNIQUE (id, organization_id);


--
-- Name: teacher_profiles teacher_profiles_organization_id_customer_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.teacher_profiles
    ADD CONSTRAINT teacher_profiles_organization_id_customer_id_key UNIQUE (organization_id, customer_id);


--
-- Name: teacher_profiles teacher_profiles_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.teacher_profiles
    ADD CONSTRAINT teacher_profiles_pkey PRIMARY KEY (id);


--
-- Name: user_login_event user_login_event_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.user_login_event
    ADD CONSTRAINT user_login_event_pkey PRIMARY KEY (id);


--
-- Name: users users_email_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.users
    ADD CONSTRAINT users_email_key UNIQUE (email);


--
-- Name: users users_firebase_uid_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.users
    ADD CONSTRAINT users_firebase_uid_key UNIQUE (firebase_uid);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: volunteer_assignments volunteer_assignments_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteer_assignments
    ADD CONSTRAINT volunteer_assignments_pkey PRIMARY KEY (id);


--
-- Name: volunteer_roles volunteer_roles_id_festival_id_organization_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteer_roles
    ADD CONSTRAINT volunteer_roles_id_festival_id_organization_id_key UNIQUE (id, festival_id, organization_id);


--
-- Name: volunteer_roles volunteer_roles_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteer_roles
    ADD CONSTRAINT volunteer_roles_pkey PRIMARY KEY (id);


--
-- Name: volunteer_shifts volunteer_shifts_id_festival_id_organization_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteer_shifts
    ADD CONSTRAINT volunteer_shifts_id_festival_id_organization_id_key UNIQUE (id, festival_id, organization_id);


--
-- Name: volunteer_shifts volunteer_shifts_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteer_shifts
    ADD CONSTRAINT volunteer_shifts_pkey PRIMARY KEY (id);


--
-- Name: volunteers volunteers_id_festival_id_organization_id_key; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteers
    ADD CONSTRAINT volunteers_id_festival_id_organization_id_key UNIQUE (id, festival_id, organization_id);


--
-- Name: volunteers volunteers_pkey; Type: CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteers
    ADD CONSTRAINT volunteers_pkey PRIMARY KEY (id);


--
-- Name: checkout_intent_lines_checkout_intent_id_line_index_key; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX checkout_intent_lines_checkout_intent_id_line_index_key ON orgs.checkout_intent_lines USING btree (checkout_intent_id, line_index);


--
-- Name: checkout_intents_id_organization_key; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX checkout_intents_id_organization_key ON orgs.checkout_intents USING btree (id, organization_id);


--
-- Name: checkout_intents_scope_key; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX checkout_intents_scope_key ON orgs.checkout_intents USING btree (organization_id, customer_id, session_id, idempotency_key);


--
-- Name: class_checkout_execution_events_intent_idx; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX class_checkout_execution_events_intent_idx ON orgs.class_checkout_execution_events USING btree (organization_id, intent_id, created_at);


--
-- Name: class_checkout_executions_recovery_idx; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX class_checkout_executions_recovery_idx ON orgs.class_checkout_executions USING btree (organization_id, customer_id, state);


--
-- Name: class_entitlements_checkout_intent_line_id_key; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX class_entitlements_checkout_intent_line_id_key ON orgs.class_entitlements USING btree (checkout_intent_line_id) WHERE (checkout_intent_line_id IS NOT NULL);


--
-- Name: festival_children_id_organization_key; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX festival_children_id_organization_key ON orgs.festival_children USING btree (id, organization_id);


--
-- Name: festival_children_id_organization_parent_key; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX festival_children_id_organization_parent_key ON orgs.festival_children USING btree (id, organization_id, parent_customer_id);


--
-- Name: festival_class_configurations_id_organization_festival_key; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX festival_class_configurations_id_organization_festival_key ON orgs.festival_class_configurations USING btree (id, organization_id, festival_id);


--
-- Name: festival_class_configurations_id_organization_key; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX festival_class_configurations_id_organization_key ON orgs.festival_class_configurations USING btree (id, organization_id);


--
-- Name: festival_class_waitlist_entries_reference_key; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX festival_class_waitlist_entries_reference_key ON orgs.festival_class_waitlist_entries USING btree (id, organization_id, festival_class_id, parent_customer_id, child_id);


--
-- Name: idx_accompanist_profile_divisions_division_id; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_accompanist_profile_divisions_division_id ON orgs.accompanist_profile_divisions USING btree (division_id);


--
-- Name: idx_accompanist_profiles_directory; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_accompanist_profiles_directory ON orgs.accompanist_profiles USING btree (organization_id, public_directory_opt_in, approval_status);


--
-- Name: idx_accompanist_profiles_org; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_accompanist_profiles_org ON orgs.accompanist_profiles USING btree (organization_id);


--
-- Name: idx_app_user_email_lower; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_app_user_email_lower ON orgs.app_user USING btree (lower((email)::text));


--
-- Name: idx_billing_ledger_org_customer_created; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_billing_ledger_org_customer_created ON orgs.billing_ledger USING btree (organization_id, customer_id, created_at);


--
-- Name: idx_checkout_intent_lines_child_id; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_checkout_intent_lines_child_id ON orgs.checkout_intent_lines USING btree (child_id);


--
-- Name: idx_checkout_intent_lines_class_registration; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_checkout_intent_lines_class_registration ON orgs.checkout_intent_lines USING btree (class_registration_id) WHERE (class_registration_id IS NOT NULL);


--
-- Name: idx_checkout_intent_lines_festival_class_id; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_checkout_intent_lines_festival_class_id ON orgs.checkout_intent_lines USING btree (festival_class_id);


--
-- Name: idx_checkout_intent_lines_intent_id; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_checkout_intent_lines_intent_id ON orgs.checkout_intent_lines USING btree (checkout_intent_id);


--
-- Name: idx_checkout_intents_org_child; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_checkout_intents_org_child ON orgs.checkout_intents USING btree (organization_id, child_id) WHERE (child_id IS NOT NULL);


--
-- Name: idx_checkout_intents_org_class; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_checkout_intents_org_class ON orgs.checkout_intents USING btree (organization_id, festival_class_id) WHERE (festival_class_id IS NOT NULL);


--
-- Name: idx_class_checkout_executions_running_lease; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_class_checkout_executions_running_lease ON orgs.class_checkout_executions USING btree (organization_id, lease_expires_at) WHERE (state = 'running'::text);


--
-- Name: idx_class_entitlements_checkout_intent; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_class_entitlements_checkout_intent ON orgs.class_entitlements USING btree (organization_id, checkout_intent_id);


--
-- Name: idx_class_entitlements_order_line; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_class_entitlements_order_line ON orgs.class_entitlements USING btree (organization_id, shopify_order_line_gid);


--
-- Name: idx_class_entitlements_org_child; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_class_entitlements_org_child ON orgs.class_entitlements USING btree (organization_id, child_id);


--
-- Name: idx_class_entitlements_org_class; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_class_entitlements_org_class ON orgs.class_entitlements USING btree (organization_id, festival_class_id);


--
-- Name: idx_class_entitlements_org_festival; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_class_entitlements_org_festival ON orgs.class_entitlements USING btree (organization_id, festival_id);


--
-- Name: idx_class_entitlements_org_parent; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_class_entitlements_org_parent ON orgs.class_entitlements USING btree (organization_id, parent_customer_id);


--
-- Name: idx_class_entitlements_shopify_order; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_class_entitlements_shopify_order ON orgs.class_entitlements USING btree (organization_id, shopify_order_gid);


--
-- Name: idx_class_registration_transitions_registration; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_class_registration_transitions_registration ON orgs.class_registration_transitions USING btree (organization_id, registration_id, occurred_at, id);


--
-- Name: idx_class_registrations_active_unique; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_class_registrations_active_unique ON orgs.class_registrations USING btree (organization_id, festival_id, festival_class_id, child_id) WHERE (state = ANY (ARRAY['draft'::text, 'waitlist'::text, 'available_for_registration'::text, 'registered'::text]));


--
-- Name: idx_class_registrations_draft_class; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_class_registrations_draft_class ON orgs.class_registrations USING btree (organization_id, festival_class_id) WHERE (state = 'draft'::text);


--
-- Name: idx_class_registrations_intent_line_unique; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_class_registrations_intent_line_unique ON orgs.class_registrations USING btree (checkout_intent_line_id) WHERE (checkout_intent_line_id IS NOT NULL);


--
-- Name: idx_class_registrations_order_line_unique; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_class_registrations_order_line_unique ON orgs.class_registrations USING btree (organization_id, shopify_order_line_gid) WHERE (shopify_order_line_gid IS NOT NULL);


--
-- Name: idx_class_registrations_parent_festival; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_class_registrations_parent_festival ON orgs.class_registrations USING btree (organization_id, parent_customer_id, festival_id);


--
-- Name: idx_class_registrations_registered_capacity; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_class_registrations_registered_capacity ON orgs.class_registrations USING btree (organization_id, festival_class_id) WHERE (state = 'registered'::text);


--
-- Name: idx_class_registrations_waitlist_queue; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_class_registrations_waitlist_queue ON orgs.class_registrations USING btree (organization_id, festival_class_id, queued_at, id) WHERE (state = 'waitlist'::text);


--
-- Name: idx_customer_festival_availability_org_festival_customer; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_customer_festival_availability_org_festival_customer ON orgs.customer_festival_availability USING btree (organization_id, festival_id, customer_id);


--
-- Name: idx_festival_child_age_snapshots_one_active; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_festival_child_age_snapshots_one_active ON orgs.festival_child_age_snapshots USING btree (organization_id, child_id) WHERE (superseded_at IS NULL);


--
-- Name: idx_festival_child_age_snapshots_org_child_active; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_festival_child_age_snapshots_org_child_active ON orgs.festival_child_age_snapshots USING btree (organization_id, child_id, created_at DESC) WHERE (superseded_at IS NULL);


--
-- Name: idx_festival_children_parent_name; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_festival_children_parent_name ON orgs.festival_children USING btree (organization_id, parent_customer_id, lower(display_name));


--
-- Name: idx_festival_class_capacity_audit_logs_org_class_created; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_festival_class_capacity_audit_logs_org_class_created ON orgs.festival_class_capacity_audit_logs USING btree (organization_id, festival_class_id, created_at DESC);


--
-- Name: idx_festival_customers_org_email; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_festival_customers_org_email ON orgs.festival_customers USING btree (organization_id, lower(email));


--
-- Name: idx_festival_customers_org_name; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_festival_customers_org_name ON orgs.festival_customers USING btree (organization_id, lower(name));


--
-- Name: idx_festival_customers_org_phone; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_festival_customers_org_phone ON orgs.festival_customers USING btree (organization_id, phone);


--
-- Name: idx_festivals_one_primary; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_festivals_one_primary ON orgs.festivals USING btree (organization_id) WHERE is_primary;


--
-- Name: idx_festivals_org_code; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_festivals_org_code ON orgs.festivals USING btree (organization_id, code);


--
-- Name: idx_festivals_org_name_lower; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_festivals_org_name_lower ON orgs.festivals USING btree (organization_id, lower(name));


--
-- Name: idx_festivals_org_short_name; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_festivals_org_short_name ON orgs.festivals USING btree (organization_id, short_name);


--
-- Name: idx_invites_pending_org_email_lower; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_invites_pending_org_email_lower ON orgs.invites USING btree (organization_id, lower(email)) WHERE (accepted_at IS NULL);


--
-- Name: idx_memberships_user_org; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_memberships_user_org ON orgs.memberships USING btree (user_id, organization_id);


--
-- Name: idx_message_logs_org_event; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_message_logs_org_event ON orgs.message_logs USING btree (organization_id, event_id);


--
-- Name: idx_organization_divisions_name; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_organization_divisions_name ON orgs.organization_divisions USING btree (organization_id, normalized_name);


--
-- Name: idx_organization_divisions_order; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_organization_divisions_order ON orgs.organization_divisions USING btree (organization_id, display_order);


--
-- Name: idx_products_org_active_entitlement_class; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_products_org_active_entitlement_class ON orgs.products USING btree (organization_id, entitlement_class) WHERE ((product_category = 'membership'::text) AND is_active);


--
-- Name: idx_products_organization_id; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_products_organization_id ON orgs.products USING btree (organization_id);


--
-- Name: idx_products_shopify_product_gid; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_products_shopify_product_gid ON orgs.products USING btree (shopify_product_gid);


--
-- Name: idx_products_shopify_product_variant_gid; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_products_shopify_product_variant_gid ON orgs.products USING btree (shopify_product_gid, shopify_variant_gid);


--
-- Name: idx_products_shopify_variant_gid; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_products_shopify_variant_gid ON orgs.products USING btree (shopify_variant_gid);


--
-- Name: idx_recovery_requests_org_cust; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_recovery_requests_org_cust ON orgs.checkout_recovery_requests USING btree (organization_id, customer_id);


--
-- Name: idx_recovery_requests_token_hash; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_recovery_requests_token_hash ON orgs.checkout_recovery_requests USING btree (token_hash);


--
-- Name: idx_refund_events_org_class_entitlement; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_refund_events_org_class_entitlement ON orgs.refund_events USING btree (organization_id, class_entitlement_id);


--
-- Name: idx_registration_change_logs_org_class_entitlement; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_registration_change_logs_org_class_entitlement ON orgs.registration_change_logs USING btree (organization_id, class_entitlement_id);


--
-- Name: idx_registration_change_logs_org_festival; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_registration_change_logs_org_festival ON orgs.registration_change_logs USING btree (organization_id, festival_id);


--
-- Name: idx_registration_metadata_class_registration_unique; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_registration_metadata_class_registration_unique ON orgs.registration_metadata USING btree (class_registration_id) WHERE (class_registration_id IS NOT NULL);


--
-- Name: idx_repertoire_contributors_name_trgm; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_repertoire_contributors_name_trgm ON orgs.repertoire_contributors USING gin (normalized_name public.gin_trgm_ops);


--
-- Name: idx_repertoire_review_items_org_claimed; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_repertoire_review_items_org_claimed ON orgs.repertoire_review_items USING btree (organization_id, claimed_by_uid);


--
-- Name: idx_repertoire_review_items_org_status; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_repertoire_review_items_org_status ON orgs.repertoire_review_items USING btree (organization_id, status);


--
-- Name: idx_repertoire_works_active_title_trgm; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_repertoire_works_active_title_trgm ON orgs.repertoire_works USING gin (normalized_title public.gin_trgm_ops) WHERE is_active;


--
-- Name: idx_shopify_customer_sessions_org; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_shopify_customer_sessions_org ON orgs.shopify_customer_sessions USING btree (organization_id);


--
-- Name: idx_shopify_integrations_store_domain; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_shopify_integrations_store_domain ON orgs.shopify_integrations USING btree (store_domain);


--
-- Name: idx_shopify_integrations_verified_domain; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_shopify_integrations_verified_domain ON orgs.shopify_integrations USING btree (verified_shop_domain) WHERE (verified_shop_domain IS NOT NULL);


--
-- Name: idx_shopify_integrations_verified_gid; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_shopify_integrations_verified_gid ON orgs.shopify_integrations USING btree (verified_shop_gid) WHERE (verified_shop_gid IS NOT NULL);


--
-- Name: idx_teacher_profile_divisions_division_id; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_teacher_profile_divisions_division_id ON orgs.teacher_profile_divisions USING btree (division_id);


--
-- Name: idx_teacher_profiles_directory; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_teacher_profiles_directory ON orgs.teacher_profiles USING btree (organization_id, public_directory_opt_in, approval_status);


--
-- Name: idx_teacher_profiles_org; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_teacher_profiles_org ON orgs.teacher_profiles USING btree (organization_id);


--
-- Name: idx_user_login_firebase_uid; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_user_login_firebase_uid ON orgs.user_login_event USING btree (firebase_uid);


--
-- Name: idx_user_login_user_id; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_user_login_user_id ON orgs.user_login_event USING btree (user_id);


--
-- Name: idx_waitlist_entries_active_unique; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX idx_waitlist_entries_active_unique ON orgs.festival_class_waitlist_entries USING btree (organization_id, festival_class_id, child_id) WHERE (status = 'active'::text);


--
-- Name: idx_waitlist_entries_admin_roster; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_waitlist_entries_admin_roster ON orgs.festival_class_waitlist_entries USING btree (organization_id, festival_class_id, status, joined_at);


--
-- Name: idx_waitlist_entries_parent_lookup; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_waitlist_entries_parent_lookup ON orgs.festival_class_waitlist_entries USING btree (organization_id, parent_customer_id, status);


--
-- Name: idx_waitlist_events_class; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_waitlist_events_class ON orgs.festival_class_waitlist_events USING btree (organization_id, festival_class_id, occurred_at);


--
-- Name: idx_waitlist_events_entry; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX idx_waitlist_events_entry ON orgs.festival_class_waitlist_events USING btree (organization_id, waitlist_entry_id, occurred_at);


--
-- Name: membership_entitlements_cohort_idx; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX membership_entitlements_cohort_idx ON orgs.membership_entitlements USING btree (organization_id, customer_id, entitlement_class, starts_on);


--
-- Name: membership_reconciliation_runs_tenant_idx; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX membership_reconciliation_runs_tenant_idx ON orgs.membership_reconciliation_runs USING btree (organization_id, finished_at DESC);


--
-- Name: membership_validation_checkout_intent_idx; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX membership_validation_checkout_intent_idx ON orgs.membership_validation_decisions USING btree (organization_id, checkout_intent_id) WHERE (checkout_intent_id IS NOT NULL);


--
-- Name: membership_validation_customer_idx; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX membership_validation_customer_idx ON orgs.membership_validation_decisions USING btree (organization_id, customer_id, created_at DESC);


--
-- Name: membership_validation_decision_audits_org_idx; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX membership_validation_decision_audits_org_idx ON orgs.membership_validation_decision_audits USING btree (organization_id, resolved_at DESC);


--
-- Name: registration_catalog_values_id_organization_key; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX registration_catalog_values_id_organization_key ON orgs.registration_catalog_values USING btree (id, organization_id);


--
-- Name: registration_catalog_values_required_subtype_idx; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX registration_catalog_values_required_subtype_idx ON orgs.registration_catalog_values USING btree (organization_id, required_subtype_id);


--
-- Name: registration_metadata_checkout_intent_id_idx; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX registration_metadata_checkout_intent_id_idx ON orgs.registration_metadata USING btree (checkout_intent_id);


--
-- Name: registration_metadata_checkout_intent_line_id_unique; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX registration_metadata_checkout_intent_line_id_unique ON orgs.registration_metadata USING btree (checkout_intent_line_id) WHERE (checkout_intent_line_id IS NOT NULL);


--
-- Name: registration_metadata_organization_class_entitlement_idx; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX registration_metadata_organization_class_entitlement_idx ON orgs.registration_metadata USING btree (organization_id, class_entitlement_id) WHERE (class_entitlement_id IS NOT NULL);


--
-- Name: registration_repertoire_item_contributors_contributor_idx; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX registration_repertoire_item_contributors_contributor_idx ON orgs.registration_repertoire_item_contributors USING btree (organization_id, repertoire_contributor_id) WHERE (repertoire_contributor_id IS NOT NULL);


--
-- Name: registration_repertoire_items_work_idx; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX registration_repertoire_items_work_idx ON orgs.registration_repertoire_items USING btree (organization_id, repertoire_work_id) WHERE (repertoire_work_id IS NOT NULL);


--
-- Name: repertoire_work_classifications_classification_idx; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX repertoire_work_classifications_classification_idx ON orgs.repertoire_work_classifications USING btree (organization_id, repertoire_classification_id, repertoire_work_id);


--
-- Name: repertoire_work_contributors_contributor_idx; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX repertoire_work_contributors_contributor_idx ON orgs.repertoire_work_contributors USING btree (organization_id, repertoire_contributor_id);


--
-- Name: repertoire_works_organization_title_idx; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX repertoire_works_organization_title_idx ON orgs.repertoire_works USING btree (organization_id, normalized_title);


--
-- Name: room_piano_configurations_room_idx; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX room_piano_configurations_room_idx ON orgs.room_piano_configurations USING btree (room_id);


--
-- Name: rooms_org_festival_idx; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX rooms_org_festival_idx ON orgs.rooms USING btree (organization_id, festival_id);


--
-- Name: shopify_webhook_reclaim_idx; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX shopify_webhook_reclaim_idx ON orgs.shopify_webhook_deliveries USING btree (organization_id, status, received_at);


--
-- Name: volunteer_assignments_active_shift_key; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX volunteer_assignments_active_shift_key ON orgs.volunteer_assignments USING btree (shift_id) WHERE (status = 'active'::text);


--
-- Name: volunteer_roles_org_festival_idx; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX volunteer_roles_org_festival_idx ON orgs.volunteer_roles USING btree (organization_id, festival_id);


--
-- Name: volunteer_shifts_org_festival_role_idx; Type: INDEX; Schema: orgs; Owner: -
--

CREATE INDEX volunteer_shifts_org_festival_role_idx ON orgs.volunteer_shifts USING btree (organization_id, festival_id, role_id);


--
-- Name: volunteers_org_festival_uid_key; Type: INDEX; Schema: orgs; Owner: -
--

CREATE UNIQUE INDEX volunteers_org_festival_uid_key ON orgs.volunteers USING btree (organization_id, festival_id, firebase_uid);


--
-- Name: shopify_integrations enforce_shopify_shop_ownership; Type: TRIGGER; Schema: orgs; Owner: -
--

CREATE TRIGGER enforce_shopify_shop_ownership BEFORE INSERT OR UPDATE OF store_domain, verified_shop_domain ON orgs.shopify_integrations FOR EACH ROW EXECUTE FUNCTION orgs.enforce_shopify_shop_ownership();


--
-- Name: festival_class_configurations festival_class_configurations_validate_subtype_kind; Type: TRIGGER; Schema: orgs; Owner: -
--

CREATE TRIGGER festival_class_configurations_validate_subtype_kind BEFORE INSERT OR UPDATE OF class_subtype_id, organization_id ON orgs.festival_class_configurations FOR EACH ROW EXECUTE FUNCTION orgs.validate_catalog_subtype_reference();


--
-- Name: festival_class_subtypes festival_class_subtypes_validate_subtype_kind; Type: TRIGGER; Schema: orgs; Owner: -
--

CREATE TRIGGER festival_class_subtypes_validate_subtype_kind BEFORE INSERT OR UPDATE OF class_subtype_id, organization_id ON orgs.festival_class_subtypes FOR EACH ROW EXECUTE FUNCTION orgs.validate_catalog_subtype_reference();


--
-- Name: class_entitlements lock_class_capacity_cutoff; Type: TRIGGER; Schema: orgs; Owner: -
--

CREATE TRIGGER lock_class_capacity_cutoff BEFORE INSERT OR DELETE OR UPDATE ON orgs.class_entitlements FOR EACH STATEMENT EXECUTE FUNCTION orgs.lock_class_capacity_cutoff();


--
-- Name: class_registrations lock_class_capacity_cutoff; Type: TRIGGER; Schema: orgs; Owner: -
--

CREATE TRIGGER lock_class_capacity_cutoff BEFORE INSERT OR DELETE OR UPDATE ON orgs.class_registrations FOR EACH STATEMENT EXECUTE FUNCTION orgs.lock_class_capacity_cutoff();


--
-- Name: festival_class_configurations lock_class_capacity_cutoff; Type: TRIGGER; Schema: orgs; Owner: -
--

CREATE TRIGGER lock_class_capacity_cutoff BEFORE INSERT OR DELETE OR UPDATE ON orgs.festival_class_configurations FOR EACH STATEMENT EXECUTE FUNCTION orgs.lock_class_capacity_cutoff();


--
-- Name: registration_catalog_values registration_catalog_values_prevent_referenced_kind_change; Type: TRIGGER; Schema: orgs; Owner: -
--

CREATE TRIGGER registration_catalog_values_prevent_referenced_kind_change BEFORE UPDATE OF kind ON orgs.registration_catalog_values FOR EACH ROW EXECUTE FUNCTION orgs.prevent_referenced_catalog_kind_change();


--
-- Name: registration_catalog_values registration_catalog_values_validate_required_subtype; Type: TRIGGER; Schema: orgs; Owner: -
--

CREATE TRIGGER registration_catalog_values_validate_required_subtype BEFORE INSERT OR UPDATE OF required_subtype_id, organization_id ON orgs.registration_catalog_values FOR EACH ROW EXECUTE FUNCTION orgs.validate_catalog_subtype_reference();


--
-- Name: accompanist_membership_entitlement_details accompanist_membership_entitlement_details_entitlement_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.accompanist_membership_entitlement_details
    ADD CONSTRAINT accompanist_membership_entitlement_details_entitlement_id_fkey FOREIGN KEY (entitlement_id) REFERENCES orgs.membership_entitlements(id) ON DELETE CASCADE;


--
-- Name: accompanist_profile_divisions accompanist_profile_divisions_accompanist_profile_id_organ_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.accompanist_profile_divisions
    ADD CONSTRAINT accompanist_profile_divisions_accompanist_profile_id_organ_fkey FOREIGN KEY (accompanist_profile_id, organization_id) REFERENCES orgs.accompanist_profiles(id, organization_id) ON DELETE CASCADE;


--
-- Name: accompanist_profile_divisions accompanist_profile_divisions_division_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.accompanist_profile_divisions
    ADD CONSTRAINT accompanist_profile_divisions_division_id_organization_id_fkey FOREIGN KEY (division_id, organization_id) REFERENCES orgs.organization_divisions(id, organization_id) ON DELETE CASCADE;


--
-- Name: accompanist_profile_divisions accompanist_profile_divisions_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.accompanist_profile_divisions
    ADD CONSTRAINT accompanist_profile_divisions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: accompanist_profiles accompanist_profiles_customer_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.accompanist_profiles
    ADD CONSTRAINT accompanist_profiles_customer_id_organization_id_fkey FOREIGN KEY (customer_id, organization_id) REFERENCES orgs.festival_customers(id, organization_id) ON DELETE CASCADE;


--
-- Name: accompanist_profiles accompanist_profiles_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.accompanist_profiles
    ADD CONSTRAINT accompanist_profiles_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: billing_adjustments billing_adjustments_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.billing_adjustments
    ADD CONSTRAINT billing_adjustments_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: billing_ledger billing_ledger_adjustment_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.billing_ledger
    ADD CONSTRAINT billing_ledger_adjustment_id_fkey FOREIGN KEY (adjustment_id) REFERENCES orgs.billing_adjustments(id) ON DELETE SET NULL;


--
-- Name: billing_ledger billing_ledger_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.billing_ledger
    ADD CONSTRAINT billing_ledger_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: checkout_carts checkout_carts_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_carts
    ADD CONSTRAINT checkout_carts_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: checkout_intent_lines checkout_intent_lines_checkout_intent_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_intent_lines
    ADD CONSTRAINT checkout_intent_lines_checkout_intent_id_fkey FOREIGN KEY (checkout_intent_id) REFERENCES orgs.checkout_intents(id) ON DELETE CASCADE;


--
-- Name: checkout_intent_lines checkout_intent_lines_child_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_intent_lines
    ADD CONSTRAINT checkout_intent_lines_child_id_fkey FOREIGN KEY (child_id) REFERENCES orgs.festival_children(id);


--
-- Name: checkout_intent_lines checkout_intent_lines_class_registration_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_intent_lines
    ADD CONSTRAINT checkout_intent_lines_class_registration_id_fkey FOREIGN KEY (class_registration_id) REFERENCES orgs.class_registrations(id) ON DELETE SET NULL;


--
-- Name: checkout_intent_lines checkout_intent_lines_festival_class_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_intent_lines
    ADD CONSTRAINT checkout_intent_lines_festival_class_id_fkey FOREIGN KEY (festival_class_id) REFERENCES orgs.festival_class_configurations(id);


--
-- Name: checkout_intent_lines checkout_intent_lines_offering_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_intent_lines
    ADD CONSTRAINT checkout_intent_lines_offering_id_fkey FOREIGN KEY (offering_id) REFERENCES orgs.products(id);


--
-- Name: checkout_intents checkout_intents_cart_reference_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_intents
    ADD CONSTRAINT checkout_intents_cart_reference_fkey FOREIGN KEY (cart_reference) REFERENCES orgs.checkout_carts(reference);


--
-- Name: checkout_intents checkout_intents_child_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_intents
    ADD CONSTRAINT checkout_intents_child_id_fkey FOREIGN KEY (child_id) REFERENCES orgs.festival_children(id);


--
-- Name: checkout_intents checkout_intents_child_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_intents
    ADD CONSTRAINT checkout_intents_child_id_organization_id_fkey FOREIGN KEY (child_id, organization_id) REFERENCES orgs.festival_children(id, organization_id) ON DELETE RESTRICT;


--
-- Name: checkout_intents checkout_intents_child_tenant_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_intents
    ADD CONSTRAINT checkout_intents_child_tenant_fkey FOREIGN KEY (child_id, organization_id) REFERENCES orgs.festival_children(id, organization_id) ON DELETE RESTRICT;


--
-- Name: checkout_intents checkout_intents_class_tenant_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_intents
    ADD CONSTRAINT checkout_intents_class_tenant_fkey FOREIGN KEY (festival_class_id, organization_id) REFERENCES orgs.festival_class_configurations(id, organization_id) ON DELETE RESTRICT;


--
-- Name: checkout_intents checkout_intents_festival_class_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_intents
    ADD CONSTRAINT checkout_intents_festival_class_id_fkey FOREIGN KEY (festival_class_id) REFERENCES orgs.festival_class_configurations(id);


--
-- Name: checkout_intents checkout_intents_festival_class_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_intents
    ADD CONSTRAINT checkout_intents_festival_class_id_organization_id_fkey FOREIGN KEY (festival_class_id, organization_id) REFERENCES orgs.festival_class_configurations(id, organization_id) ON DELETE RESTRICT;


--
-- Name: checkout_intents checkout_intents_offering_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_intents
    ADD CONSTRAINT checkout_intents_offering_id_fkey FOREIGN KEY (offering_id) REFERENCES orgs.products(id);


--
-- Name: checkout_intents checkout_intents_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_intents
    ADD CONSTRAINT checkout_intents_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: checkout_recovery_requests checkout_recovery_requests_intent_tenant_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_recovery_requests
    ADD CONSTRAINT checkout_recovery_requests_intent_tenant_fkey FOREIGN KEY (source_checkout_intent_id, organization_id) REFERENCES orgs.checkout_intents(id, organization_id) ON DELETE CASCADE;


--
-- Name: checkout_recovery_requests checkout_recovery_requests_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_recovery_requests
    ADD CONSTRAINT checkout_recovery_requests_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: checkout_recovery_requests checkout_recovery_requests_source_checkout_intent_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_recovery_requests
    ADD CONSTRAINT checkout_recovery_requests_source_checkout_intent_id_fkey FOREIGN KEY (source_checkout_intent_id) REFERENCES orgs.checkout_intents(id) ON DELETE CASCADE;


--
-- Name: checkout_recovery_requests checkout_recovery_requests_source_checkout_intent_id_organ_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.checkout_recovery_requests
    ADD CONSTRAINT checkout_recovery_requests_source_checkout_intent_id_organ_fkey FOREIGN KEY (source_checkout_intent_id, organization_id) REFERENCES orgs.checkout_intents(id, organization_id) ON DELETE CASCADE;


--
-- Name: class_checkout_execution_events class_checkout_execution_events_intent_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_checkout_execution_events
    ADD CONSTRAINT class_checkout_execution_events_intent_id_organization_id_fkey FOREIGN KEY (intent_id, organization_id) REFERENCES orgs.class_checkout_executions(intent_id, organization_id) ON DELETE RESTRICT;


--
-- Name: class_checkout_executions class_checkout_executions_intent_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_checkout_executions
    ADD CONSTRAINT class_checkout_executions_intent_id_organization_id_fkey FOREIGN KEY (intent_id, organization_id) REFERENCES orgs.checkout_intents(id, organization_id) ON DELETE RESTRICT;


--
-- Name: class_entitlements class_entitlements_checkout_intent_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_entitlements
    ADD CONSTRAINT class_entitlements_checkout_intent_id_fkey FOREIGN KEY (checkout_intent_id) REFERENCES orgs.checkout_intents(id) ON DELETE RESTRICT;


--
-- Name: class_entitlements class_entitlements_checkout_intent_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_entitlements
    ADD CONSTRAINT class_entitlements_checkout_intent_id_organization_id_fkey FOREIGN KEY (checkout_intent_id, organization_id) REFERENCES orgs.checkout_intents(id, organization_id) ON DELETE RESTRICT;


--
-- Name: class_entitlements class_entitlements_checkout_intent_line_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_entitlements
    ADD CONSTRAINT class_entitlements_checkout_intent_line_id_fkey FOREIGN KEY (checkout_intent_line_id) REFERENCES orgs.checkout_intent_lines(id) ON DELETE SET NULL;


--
-- Name: class_entitlements class_entitlements_checkout_intent_tenant_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_entitlements
    ADD CONSTRAINT class_entitlements_checkout_intent_tenant_fkey FOREIGN KEY (checkout_intent_id, organization_id) REFERENCES orgs.checkout_intents(id, organization_id) ON DELETE RESTRICT;


--
-- Name: class_entitlements class_entitlements_child_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_entitlements
    ADD CONSTRAINT class_entitlements_child_id_fkey FOREIGN KEY (child_id) REFERENCES orgs.festival_children(id) ON DELETE RESTRICT;


--
-- Name: class_entitlements class_entitlements_child_id_organization_id_parent_custome_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_entitlements
    ADD CONSTRAINT class_entitlements_child_id_organization_id_parent_custome_fkey FOREIGN KEY (child_id, organization_id, parent_customer_id) REFERENCES orgs.festival_children(id, organization_id, parent_customer_id) ON DELETE RESTRICT;


--
-- Name: class_entitlements class_entitlements_child_parent_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_entitlements
    ADD CONSTRAINT class_entitlements_child_parent_fkey FOREIGN KEY (child_id, organization_id, parent_customer_id) REFERENCES orgs.festival_children(id, organization_id, parent_customer_id) ON DELETE RESTRICT;


--
-- Name: class_entitlements class_entitlements_class_scope_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_entitlements
    ADD CONSTRAINT class_entitlements_class_scope_fkey FOREIGN KEY (festival_class_id, organization_id, festival_id) REFERENCES orgs.festival_class_configurations(id, organization_id, festival_id) ON DELETE RESTRICT;


--
-- Name: class_entitlements class_entitlements_festival_class_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_entitlements
    ADD CONSTRAINT class_entitlements_festival_class_id_fkey FOREIGN KEY (festival_class_id) REFERENCES orgs.festival_class_configurations(id) ON DELETE RESTRICT;


--
-- Name: class_entitlements class_entitlements_festival_class_id_organization_id_festi_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_entitlements
    ADD CONSTRAINT class_entitlements_festival_class_id_organization_id_festi_fkey FOREIGN KEY (festival_class_id, organization_id, festival_id) REFERENCES orgs.festival_class_configurations(id, organization_id, festival_id) ON DELETE RESTRICT;


--
-- Name: class_entitlements class_entitlements_festival_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_entitlements
    ADD CONSTRAINT class_entitlements_festival_id_fkey FOREIGN KEY (festival_id) REFERENCES orgs.festivals(id) ON DELETE RESTRICT;


--
-- Name: class_entitlements class_entitlements_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_entitlements
    ADD CONSTRAINT class_entitlements_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: class_entitlements class_entitlements_parent_customer_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_entitlements
    ADD CONSTRAINT class_entitlements_parent_customer_id_organization_id_fkey FOREIGN KEY (parent_customer_id, organization_id) REFERENCES orgs.festival_customers(id, organization_id) ON DELETE RESTRICT;


--
-- Name: class_registration_transitions class_registration_transition_festival_class_id_organizati_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_registration_transitions
    ADD CONSTRAINT class_registration_transition_festival_class_id_organizati_fkey FOREIGN KEY (festival_class_id, organization_id, festival_id) REFERENCES orgs.festival_class_configurations(id, organization_id, festival_id) ON DELETE CASCADE;


--
-- Name: class_registration_transitions class_registration_transition_registration_id_organization_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_registration_transitions
    ADD CONSTRAINT class_registration_transition_registration_id_organization_fkey FOREIGN KEY (registration_id, organization_id) REFERENCES orgs.class_registrations(id, organization_id) ON DELETE CASCADE;


--
-- Name: class_registration_transitions class_registration_transitions_festival_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_registration_transitions
    ADD CONSTRAINT class_registration_transitions_festival_id_organization_id_fkey FOREIGN KEY (festival_id, organization_id) REFERENCES orgs.festivals(id, organization_id) ON DELETE CASCADE;


--
-- Name: class_registration_transitions class_registration_transitions_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_registration_transitions
    ADD CONSTRAINT class_registration_transitions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: class_registrations class_registrations_checkout_intent_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_registrations
    ADD CONSTRAINT class_registrations_checkout_intent_id_organization_id_fkey FOREIGN KEY (checkout_intent_id, organization_id) REFERENCES orgs.checkout_intents(id, organization_id) ON DELETE SET NULL (checkout_intent_id);


--
-- Name: class_registrations class_registrations_checkout_intent_line_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_registrations
    ADD CONSTRAINT class_registrations_checkout_intent_line_id_fkey FOREIGN KEY (checkout_intent_line_id) REFERENCES orgs.checkout_intent_lines(id) ON DELETE SET NULL;


--
-- Name: class_registrations class_registrations_child_id_organization_id_parent_custom_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_registrations
    ADD CONSTRAINT class_registrations_child_id_organization_id_parent_custom_fkey FOREIGN KEY (child_id, organization_id, parent_customer_id) REFERENCES orgs.festival_children(id, organization_id, parent_customer_id) ON DELETE CASCADE;


--
-- Name: class_registrations class_registrations_festival_class_id_organization_id_fest_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_registrations
    ADD CONSTRAINT class_registrations_festival_class_id_organization_id_fest_fkey FOREIGN KEY (festival_class_id, organization_id, festival_id) REFERENCES orgs.festival_class_configurations(id, organization_id, festival_id) ON DELETE CASCADE;


--
-- Name: class_registrations class_registrations_festival_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_registrations
    ADD CONSTRAINT class_registrations_festival_id_organization_id_fkey FOREIGN KEY (festival_id, organization_id) REFERENCES orgs.festivals(id, organization_id) ON DELETE CASCADE;


--
-- Name: class_registrations class_registrations_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_registrations
    ADD CONSTRAINT class_registrations_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: class_registrations class_registrations_parent_customer_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.class_registrations
    ADD CONSTRAINT class_registrations_parent_customer_id_organization_id_fkey FOREIGN KEY (parent_customer_id, organization_id) REFERENCES orgs.festival_customers(id, organization_id) ON DELETE CASCADE;


--
-- Name: credit_balances credit_balances_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.credit_balances
    ADD CONSTRAINT credit_balances_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: customer_festival_availability customer_festival_availability_customer_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.customer_festival_availability
    ADD CONSTRAINT customer_festival_availability_customer_id_organization_id_fkey FOREIGN KEY (customer_id, organization_id) REFERENCES orgs.festival_customers(id, organization_id) ON DELETE CASCADE;


--
-- Name: customer_festival_availability customer_festival_availability_festival_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.customer_festival_availability
    ADD CONSTRAINT customer_festival_availability_festival_id_fkey FOREIGN KEY (festival_id) REFERENCES orgs.festivals(id) ON DELETE CASCADE;


--
-- Name: customer_festival_availability customer_festival_availability_festival_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.customer_festival_availability
    ADD CONSTRAINT customer_festival_availability_festival_id_organization_id_fkey FOREIGN KEY (festival_id, organization_id) REFERENCES orgs.festivals(id, organization_id) ON DELETE CASCADE;


--
-- Name: customer_festival_availability customer_festival_availability_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.customer_festival_availability
    ADD CONSTRAINT customer_festival_availability_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: daily_room_assignments daily_room_assignments_organization_id_festival_id_adjudic_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.daily_room_assignments
    ADD CONSTRAINT daily_room_assignments_organization_id_festival_id_adjudic_fkey FOREIGN KEY (organization_id, festival_id, adjudicator_id) REFERENCES orgs.scheduling_adjudicators(organization_id, festival_id, id) ON DELETE CASCADE;


--
-- Name: daily_room_assignments daily_room_assignments_room_id_festival_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.daily_room_assignments
    ADD CONSTRAINT daily_room_assignments_room_id_festival_id_organization_id_fkey FOREIGN KEY (room_id, festival_id, organization_id) REFERENCES orgs.rooms(id, festival_id, organization_id) ON DELETE CASCADE;


--
-- Name: festival_child_age_snapshots festival_child_age_snapshots_child_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_child_age_snapshots
    ADD CONSTRAINT festival_child_age_snapshots_child_id_organization_id_fkey FOREIGN KEY (child_id, organization_id) REFERENCES orgs.festival_children(id, organization_id) ON DELETE CASCADE;


--
-- Name: festival_child_age_snapshots festival_child_age_snapshots_child_tenant_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_child_age_snapshots
    ADD CONSTRAINT festival_child_age_snapshots_child_tenant_fkey FOREIGN KEY (child_id, organization_id) REFERENCES orgs.festival_children(id, organization_id) ON DELETE CASCADE;


--
-- Name: festival_children festival_children_organization_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_children
    ADD CONSTRAINT festival_children_organization_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: festival_children festival_children_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_children
    ADD CONSTRAINT festival_children_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: festival_children festival_children_parent_customer_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_children
    ADD CONSTRAINT festival_children_parent_customer_id_organization_id_fkey FOREIGN KEY (parent_customer_id, organization_id) REFERENCES orgs.festival_customers(id, organization_id) ON DELETE CASCADE;


--
-- Name: festival_children festival_children_parent_customer_tenant_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_children
    ADD CONSTRAINT festival_children_parent_customer_tenant_fkey FOREIGN KEY (parent_customer_id, organization_id) REFERENCES orgs.festival_customers(id, organization_id) ON DELETE CASCADE;


--
-- Name: festival_class_capacity_audit_logs festival_class_capacity_audit_festival_class_id_organizati_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_capacity_audit_logs
    ADD CONSTRAINT festival_class_capacity_audit_festival_class_id_organizati_fkey FOREIGN KEY (festival_class_id, organization_id, festival_id) REFERENCES orgs.festival_class_configurations(id, organization_id, festival_id) ON DELETE CASCADE;


--
-- Name: festival_class_capacity_audit_logs festival_class_capacity_audit_logs_class_scope_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_capacity_audit_logs
    ADD CONSTRAINT festival_class_capacity_audit_logs_class_scope_fkey FOREIGN KEY (festival_class_id, organization_id, festival_id) REFERENCES orgs.festival_class_configurations(id, organization_id, festival_id) ON DELETE CASCADE;


--
-- Name: festival_class_capacity_audit_logs festival_class_capacity_audit_logs_festival_class_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_capacity_audit_logs
    ADD CONSTRAINT festival_class_capacity_audit_logs_festival_class_id_fkey FOREIGN KEY (festival_class_id) REFERENCES orgs.festival_class_configurations(id) ON DELETE CASCADE;


--
-- Name: festival_class_capacity_audit_logs festival_class_capacity_audit_logs_festival_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_capacity_audit_logs
    ADD CONSTRAINT festival_class_capacity_audit_logs_festival_id_fkey FOREIGN KEY (festival_id) REFERENCES orgs.festivals(id) ON DELETE CASCADE;


--
-- Name: festival_class_capacity_audit_logs festival_class_capacity_audit_logs_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_capacity_audit_logs
    ADD CONSTRAINT festival_class_capacity_audit_logs_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: festival_class_configurations festival_class_configurations_class_subtype_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_configurations
    ADD CONSTRAINT festival_class_configurations_class_subtype_id_fkey FOREIGN KEY (class_subtype_id) REFERENCES orgs.registration_catalog_values(id);


--
-- Name: festival_class_configurations festival_class_configurations_class_subtype_id_organizatio_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_configurations
    ADD CONSTRAINT festival_class_configurations_class_subtype_id_organizatio_fkey FOREIGN KEY (class_subtype_id, organization_id) REFERENCES orgs.registration_catalog_values(id, organization_id) ON DELETE RESTRICT;


--
-- Name: festival_class_configurations festival_class_configurations_division_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_configurations
    ADD CONSTRAINT festival_class_configurations_division_id_fkey FOREIGN KEY (division_id) REFERENCES orgs.organization_divisions(id);


--
-- Name: festival_class_configurations festival_class_configurations_division_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_configurations
    ADD CONSTRAINT festival_class_configurations_division_id_organization_id_fkey FOREIGN KEY (division_id, organization_id) REFERENCES orgs.organization_divisions(id, organization_id) ON DELETE RESTRICT;


--
-- Name: festival_class_configurations festival_class_configurations_division_tenant_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_configurations
    ADD CONSTRAINT festival_class_configurations_division_tenant_fkey FOREIGN KEY (division_id, organization_id) REFERENCES orgs.organization_divisions(id, organization_id) ON DELETE RESTRICT;


--
-- Name: festival_class_configurations festival_class_configurations_festival_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_configurations
    ADD CONSTRAINT festival_class_configurations_festival_id_fkey FOREIGN KEY (festival_id) REFERENCES orgs.festivals(id) ON DELETE RESTRICT;


--
-- Name: festival_class_configurations festival_class_configurations_festival_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_configurations
    ADD CONSTRAINT festival_class_configurations_festival_id_organization_id_fkey FOREIGN KEY (festival_id, organization_id) REFERENCES orgs.festivals(id, organization_id) ON DELETE RESTRICT;


--
-- Name: festival_class_configurations festival_class_configurations_festival_tenant_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_configurations
    ADD CONSTRAINT festival_class_configurations_festival_tenant_fkey FOREIGN KEY (festival_id, organization_id) REFERENCES orgs.festivals(id, organization_id) ON DELETE RESTRICT;


--
-- Name: festival_class_configurations festival_class_configurations_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_configurations
    ADD CONSTRAINT festival_class_configurations_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: festival_class_configurations festival_class_configurations_subtype_tenant_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_configurations
    ADD CONSTRAINT festival_class_configurations_subtype_tenant_fkey FOREIGN KEY (class_subtype_id, organization_id) REFERENCES orgs.registration_catalog_values(id, organization_id) ON DELETE RESTRICT;


--
-- Name: festival_class_subtypes festival_class_subtypes_class_subtype_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_subtypes
    ADD CONSTRAINT festival_class_subtypes_class_subtype_id_fkey FOREIGN KEY (class_subtype_id) REFERENCES orgs.registration_catalog_values(id) ON DELETE RESTRICT;


--
-- Name: festival_class_subtypes festival_class_subtypes_class_subtype_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_subtypes
    ADD CONSTRAINT festival_class_subtypes_class_subtype_id_organization_id_fkey FOREIGN KEY (class_subtype_id, organization_id) REFERENCES orgs.registration_catalog_values(id, organization_id) ON DELETE RESTRICT;


--
-- Name: festival_class_subtypes festival_class_subtypes_festival_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_subtypes
    ADD CONSTRAINT festival_class_subtypes_festival_id_fkey FOREIGN KEY (festival_id) REFERENCES orgs.festivals(id) ON DELETE CASCADE;


--
-- Name: festival_class_subtypes festival_class_subtypes_festival_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_subtypes
    ADD CONSTRAINT festival_class_subtypes_festival_id_organization_id_fkey FOREIGN KEY (festival_id, organization_id) REFERENCES orgs.festivals(id, organization_id) ON DELETE CASCADE;


--
-- Name: festival_class_subtypes festival_class_subtypes_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_subtypes
    ADD CONSTRAINT festival_class_subtypes_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: festival_class_subtypes festival_class_subtypes_subtype_tenant_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_subtypes
    ADD CONSTRAINT festival_class_subtypes_subtype_tenant_fkey FOREIGN KEY (class_subtype_id, organization_id) REFERENCES orgs.registration_catalog_values(id, organization_id) ON DELETE RESTRICT;


--
-- Name: festival_class_waitlist_entries festival_class_waitlist_entri_child_id_organization_id_par_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_waitlist_entries
    ADD CONSTRAINT festival_class_waitlist_entri_child_id_organization_id_par_fkey FOREIGN KEY (child_id, organization_id, parent_customer_id) REFERENCES orgs.festival_children(id, organization_id, parent_customer_id) ON DELETE CASCADE;


--
-- Name: festival_class_waitlist_entries festival_class_waitlist_entri_festival_class_id_organizati_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_waitlist_entries
    ADD CONSTRAINT festival_class_waitlist_entri_festival_class_id_organizati_fkey FOREIGN KEY (festival_class_id, organization_id, festival_id) REFERENCES orgs.festival_class_configurations(id, organization_id, festival_id) ON DELETE CASCADE;


--
-- Name: festival_class_waitlist_entries festival_class_waitlist_entri_parent_customer_id_organizat_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_waitlist_entries
    ADD CONSTRAINT festival_class_waitlist_entri_parent_customer_id_organizat_fkey FOREIGN KEY (parent_customer_id, organization_id) REFERENCES orgs.festival_customers(id, organization_id) ON DELETE CASCADE;


--
-- Name: festival_class_waitlist_entries festival_class_waitlist_entries_child_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_waitlist_entries
    ADD CONSTRAINT festival_class_waitlist_entries_child_id_fkey FOREIGN KEY (child_id) REFERENCES orgs.festival_children(id) ON DELETE CASCADE;


--
-- Name: festival_class_waitlist_entries festival_class_waitlist_entries_child_parent_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_waitlist_entries
    ADD CONSTRAINT festival_class_waitlist_entries_child_parent_fkey FOREIGN KEY (child_id, organization_id, parent_customer_id) REFERENCES orgs.festival_children(id, organization_id, parent_customer_id) ON DELETE CASCADE;


--
-- Name: festival_class_waitlist_entries festival_class_waitlist_entries_class_scope_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_waitlist_entries
    ADD CONSTRAINT festival_class_waitlist_entries_class_scope_fkey FOREIGN KEY (festival_class_id, organization_id, festival_id) REFERENCES orgs.festival_class_configurations(id, organization_id, festival_id) ON DELETE CASCADE;


--
-- Name: festival_class_waitlist_entries festival_class_waitlist_entries_festival_class_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_waitlist_entries
    ADD CONSTRAINT festival_class_waitlist_entries_festival_class_id_fkey FOREIGN KEY (festival_class_id) REFERENCES orgs.festival_class_configurations(id) ON DELETE CASCADE;


--
-- Name: festival_class_waitlist_entries festival_class_waitlist_entries_festival_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_waitlist_entries
    ADD CONSTRAINT festival_class_waitlist_entries_festival_id_fkey FOREIGN KEY (festival_id) REFERENCES orgs.festivals(id) ON DELETE CASCADE;


--
-- Name: festival_class_waitlist_entries festival_class_waitlist_entries_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_waitlist_entries
    ADD CONSTRAINT festival_class_waitlist_entries_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: festival_class_waitlist_entries festival_class_waitlist_entries_parent_customer_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_waitlist_entries
    ADD CONSTRAINT festival_class_waitlist_entries_parent_customer_id_fkey FOREIGN KEY (parent_customer_id) REFERENCES orgs.festival_customers(id) ON DELETE CASCADE;


--
-- Name: festival_class_waitlist_entries festival_class_waitlist_entries_parent_tenant_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_waitlist_entries
    ADD CONSTRAINT festival_class_waitlist_entries_parent_tenant_fkey FOREIGN KEY (parent_customer_id, organization_id) REFERENCES orgs.festival_customers(id, organization_id) ON DELETE CASCADE;


--
-- Name: festival_class_waitlist_events festival_class_waitlist_event_waitlist_entry_id_organizati_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_waitlist_events
    ADD CONSTRAINT festival_class_waitlist_event_waitlist_entry_id_organizati_fkey FOREIGN KEY (waitlist_entry_id, organization_id, festival_class_id, parent_customer_id, child_id) REFERENCES orgs.festival_class_waitlist_entries(id, organization_id, festival_class_id, parent_customer_id, child_id) ON DELETE CASCADE;


--
-- Name: festival_class_waitlist_events festival_class_waitlist_events_child_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_waitlist_events
    ADD CONSTRAINT festival_class_waitlist_events_child_id_fkey FOREIGN KEY (child_id) REFERENCES orgs.festival_children(id) ON DELETE CASCADE;


--
-- Name: festival_class_waitlist_events festival_class_waitlist_events_entry_scope_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_waitlist_events
    ADD CONSTRAINT festival_class_waitlist_events_entry_scope_fkey FOREIGN KEY (waitlist_entry_id, organization_id, festival_class_id, parent_customer_id, child_id) REFERENCES orgs.festival_class_waitlist_entries(id, organization_id, festival_class_id, parent_customer_id, child_id) ON DELETE CASCADE;


--
-- Name: festival_class_waitlist_events festival_class_waitlist_events_festival_class_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_waitlist_events
    ADD CONSTRAINT festival_class_waitlist_events_festival_class_id_fkey FOREIGN KEY (festival_class_id) REFERENCES orgs.festival_class_configurations(id) ON DELETE CASCADE;


--
-- Name: festival_class_waitlist_events festival_class_waitlist_events_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_waitlist_events
    ADD CONSTRAINT festival_class_waitlist_events_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: festival_class_waitlist_events festival_class_waitlist_events_parent_customer_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_waitlist_events
    ADD CONSTRAINT festival_class_waitlist_events_parent_customer_id_fkey FOREIGN KEY (parent_customer_id) REFERENCES orgs.festival_customers(id) ON DELETE CASCADE;


--
-- Name: festival_class_waitlist_events festival_class_waitlist_events_waitlist_entry_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_class_waitlist_events
    ADD CONSTRAINT festival_class_waitlist_events_waitlist_entry_id_fkey FOREIGN KEY (waitlist_entry_id) REFERENCES orgs.festival_class_waitlist_entries(id) ON DELETE CASCADE;


--
-- Name: festival_customer_profile_access_audit festival_customer_profile_access_audit_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_customer_profile_access_audit
    ADD CONSTRAINT festival_customer_profile_access_audit_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: festival_customer_staff_consents festival_customer_staff_consen_customer_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_customer_staff_consents
    ADD CONSTRAINT festival_customer_staff_consen_customer_id_organization_id_fkey FOREIGN KEY (customer_id, organization_id) REFERENCES orgs.festival_customers(id, organization_id) ON DELETE CASCADE;


--
-- Name: festival_customers festival_customers_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festival_customers
    ADD CONSTRAINT festival_customers_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: festivals festivals_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.festivals
    ADD CONSTRAINT festivals_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: invites invites_invited_by_user_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.invites
    ADD CONSTRAINT invites_invited_by_user_id_fkey FOREIGN KEY (invited_by_user_id) REFERENCES orgs.users(id) ON DELETE CASCADE;


--
-- Name: invites invites_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.invites
    ADD CONSTRAINT invites_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: invoice_line_items invoice_line_items_invoice_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.invoice_line_items
    ADD CONSTRAINT invoice_line_items_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES orgs.invoices(id) ON DELETE CASCADE;


--
-- Name: invoice_line_items invoice_line_items_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.invoice_line_items
    ADD CONSTRAINT invoice_line_items_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: invoices invoices_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.invoices
    ADD CONSTRAINT invoices_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: membership_division_policies membership_division_policies_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_division_policies
    ADD CONSTRAINT membership_division_policies_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: membership_division_policy_history membership_division_policy_history_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_division_policy_history
    ADD CONSTRAINT membership_division_policy_history_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: membership_entitlement_cohorts membership_entitlement_cohorts_customer_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_entitlement_cohorts
    ADD CONSTRAINT membership_entitlement_cohorts_customer_id_organization_id_fkey FOREIGN KEY (customer_id, organization_id) REFERENCES orgs.festival_customers(id, organization_id) ON DELETE CASCADE;


--
-- Name: membership_entitlement_divisions membership_entitlement_divisio_division_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_entitlement_divisions
    ADD CONSTRAINT membership_entitlement_divisio_division_id_organization_id_fkey FOREIGN KEY (division_id, organization_id) REFERENCES orgs.organization_divisions(id, organization_id);


--
-- Name: membership_entitlement_divisions membership_entitlement_divisions_entitlement_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_entitlement_divisions
    ADD CONSTRAINT membership_entitlement_divisions_entitlement_id_fkey FOREIGN KEY (entitlement_id) REFERENCES orgs.membership_entitlements(id) ON DELETE CASCADE;


--
-- Name: membership_entitlement_revocations membership_entitlement_revocations_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_entitlement_revocations
    ADD CONSTRAINT membership_entitlement_revocations_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES orgs.users(id) ON DELETE RESTRICT;


--
-- Name: membership_entitlement_revocations membership_entitlement_revocations_entitlement_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_entitlement_revocations
    ADD CONSTRAINT membership_entitlement_revocations_entitlement_id_fkey FOREIGN KEY (entitlement_id) REFERENCES orgs.membership_entitlements(id) ON DELETE RESTRICT;


--
-- Name: membership_entitlement_revocations membership_entitlement_revocations_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_entitlement_revocations
    ADD CONSTRAINT membership_entitlement_revocations_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: membership_entitlements membership_entitlements_customer_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_entitlements
    ADD CONSTRAINT membership_entitlements_customer_id_organization_id_fkey FOREIGN KEY (customer_id, organization_id) REFERENCES orgs.festival_customers(id, organization_id) ON DELETE CASCADE;


--
-- Name: membership_entitlements membership_entitlements_offering_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_entitlements
    ADD CONSTRAINT membership_entitlements_offering_id_fkey FOREIGN KEY (offering_id) REFERENCES orgs.products(id);


--
-- Name: membership_entitlements membership_entitlements_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_entitlements
    ADD CONSTRAINT membership_entitlements_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: membership_entitlements membership_entitlements_superseded_by_grant_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_entitlements
    ADD CONSTRAINT membership_entitlements_superseded_by_grant_id_fkey FOREIGN KEY (superseded_by_grant_id) REFERENCES orgs.membership_entitlements(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;


--
-- Name: membership_identity_emails membership_identity_emails_customer_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_identity_emails
    ADD CONSTRAINT membership_identity_emails_customer_id_organization_id_fkey FOREIGN KEY (customer_id, organization_id) REFERENCES orgs.festival_customers(id, organization_id) ON DELETE CASCADE;


--
-- Name: membership_reconciliation_runs membership_reconciliation_runs_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_reconciliation_runs
    ADD CONSTRAINT membership_reconciliation_runs_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: membership_validation_decision_audits membership_validation_decision_audits_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_validation_decision_audits
    ADD CONSTRAINT membership_validation_decision_audits_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES orgs.users(id) ON DELETE RESTRICT;


--
-- Name: membership_validation_decision_audits membership_validation_decision_audits_decision_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_validation_decision_audits
    ADD CONSTRAINT membership_validation_decision_audits_decision_id_fkey FOREIGN KEY (decision_id) REFERENCES orgs.membership_validation_decisions(id) ON DELETE RESTRICT;


--
-- Name: membership_validation_decision_audits membership_validation_decision_audits_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_validation_decision_audits
    ADD CONSTRAINT membership_validation_decision_audits_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: membership_validation_decisions membership_validation_decisions_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.membership_validation_decisions
    ADD CONSTRAINT membership_validation_decisions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: memberships memberships_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.memberships
    ADD CONSTRAINT memberships_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: memberships memberships_user_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.memberships
    ADD CONSTRAINT memberships_user_id_fkey FOREIGN KEY (user_id) REFERENCES orgs.users(id) ON DELETE CASCADE;


--
-- Name: message_events message_events_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.message_events
    ADD CONSTRAINT message_events_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: message_logs message_logs_event_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.message_logs
    ADD CONSTRAINT message_logs_event_id_fkey FOREIGN KEY (event_id) REFERENCES orgs.message_events(id) ON DELETE CASCADE;


--
-- Name: message_logs message_logs_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.message_logs
    ADD CONSTRAINT message_logs_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: message_logs message_logs_template_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.message_logs
    ADD CONSTRAINT message_logs_template_id_fkey FOREIGN KEY (template_id) REFERENCES orgs.message_templates(id) ON DELETE SET NULL;


--
-- Name: message_templates message_templates_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.message_templates
    ADD CONSTRAINT message_templates_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: organization_divisions organization_divisions_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.organization_divisions
    ADD CONSTRAINT organization_divisions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE RESTRICT;


--
-- Name: products products_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.products
    ADD CONSTRAINT products_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: refund_events refund_events_class_entitlement_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.refund_events
    ADD CONSTRAINT refund_events_class_entitlement_id_fkey FOREIGN KEY (class_entitlement_id) REFERENCES orgs.class_registrations(id) ON DELETE CASCADE;


--
-- Name: refund_events refund_events_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.refund_events
    ADD CONSTRAINT refund_events_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: refund_events refund_events_registration_change_log_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.refund_events
    ADD CONSTRAINT refund_events_registration_change_log_id_fkey FOREIGN KEY (registration_change_log_id) REFERENCES orgs.registration_change_logs(id) ON DELETE SET NULL;


--
-- Name: registration_age_configurations registration_age_configurations_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_age_configurations
    ADD CONSTRAINT registration_age_configurations_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: registration_catalog_values registration_catalog_values_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_catalog_values
    ADD CONSTRAINT registration_catalog_values_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: registration_catalog_values registration_catalog_values_required_subtype_id_organizati_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_catalog_values
    ADD CONSTRAINT registration_catalog_values_required_subtype_id_organizati_fkey FOREIGN KEY (required_subtype_id, organization_id) REFERENCES orgs.registration_catalog_values(id, organization_id) ON DELETE SET NULL (required_subtype_id);


--
-- Name: registration_catalog_values registration_catalog_values_required_subtype_tenant_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_catalog_values
    ADD CONSTRAINT registration_catalog_values_required_subtype_tenant_fkey FOREIGN KEY (required_subtype_id, organization_id) REFERENCES orgs.registration_catalog_values(id, organization_id) ON DELETE SET NULL (required_subtype_id);


--
-- Name: registration_change_logs registration_change_logs_class_entitlement_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_change_logs
    ADD CONSTRAINT registration_change_logs_class_entitlement_id_fkey FOREIGN KEY (class_entitlement_id) REFERENCES orgs.class_registrations(id) ON DELETE CASCADE;


--
-- Name: registration_change_logs registration_change_logs_festival_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_change_logs
    ADD CONSTRAINT registration_change_logs_festival_id_fkey FOREIGN KEY (festival_id) REFERENCES orgs.festivals(id) ON DELETE CASCADE;


--
-- Name: registration_change_logs registration_change_logs_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_change_logs
    ADD CONSTRAINT registration_change_logs_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: registration_metadata registration_metadata_accompanist_membership_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_metadata
    ADD CONSTRAINT registration_metadata_accompanist_membership_id_fkey FOREIGN KEY (accompanist_membership_id) REFERENCES orgs.membership_entitlements(id) ON DELETE RESTRICT;


--
-- Name: registration_metadata registration_metadata_checkout_intent_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_metadata
    ADD CONSTRAINT registration_metadata_checkout_intent_id_fkey FOREIGN KEY (checkout_intent_id) REFERENCES orgs.checkout_intents(id) ON DELETE RESTRICT;


--
-- Name: registration_metadata registration_metadata_checkout_intent_line_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_metadata
    ADD CONSTRAINT registration_metadata_checkout_intent_line_id_fkey FOREIGN KEY (checkout_intent_line_id) REFERENCES orgs.checkout_intent_lines(id) ON DELETE CASCADE;


--
-- Name: registration_metadata registration_metadata_class_entitlement_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_metadata
    ADD CONSTRAINT registration_metadata_class_entitlement_id_fkey FOREIGN KEY (class_entitlement_id) REFERENCES orgs.class_entitlements(id) ON DELETE SET NULL;


--
-- Name: registration_metadata registration_metadata_class_registration_id_organization_id_fke; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_metadata
    ADD CONSTRAINT registration_metadata_class_registration_id_organization_id_fke FOREIGN KEY (class_registration_id, organization_id) REFERENCES orgs.class_registrations(id, organization_id) ON DELETE SET NULL (class_registration_id);


--
-- Name: registration_metadata registration_metadata_festival_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_metadata
    ADD CONSTRAINT registration_metadata_festival_id_fkey FOREIGN KEY (festival_id) REFERENCES orgs.festivals(id) ON DELETE RESTRICT;


--
-- Name: registration_metadata registration_metadata_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_metadata
    ADD CONSTRAINT registration_metadata_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: registration_metadata registration_metadata_teacher_membership_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_metadata
    ADD CONSTRAINT registration_metadata_teacher_membership_id_fkey FOREIGN KEY (teacher_membership_id) REFERENCES orgs.membership_entitlements(id) ON DELETE RESTRICT;


--
-- Name: registration_repertoire_item_contributors registration_repertoire_item__registration_repertoire_item_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_repertoire_item_contributors
    ADD CONSTRAINT registration_repertoire_item__registration_repertoire_item_fkey FOREIGN KEY (registration_repertoire_item_id, organization_id) REFERENCES orgs.registration_repertoire_items(id, organization_id) ON DELETE CASCADE;


--
-- Name: registration_repertoire_item_contributors registration_repertoire_item__repertoire_contributor_id_or_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_repertoire_item_contributors
    ADD CONSTRAINT registration_repertoire_item__repertoire_contributor_id_or_fkey FOREIGN KEY (repertoire_contributor_id, organization_id) REFERENCES orgs.repertoire_contributors(id, organization_id) ON DELETE SET NULL (repertoire_contributor_id);


--
-- Name: registration_repertoire_item_contributors registration_repertoire_item_contributors_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_repertoire_item_contributors
    ADD CONSTRAINT registration_repertoire_item_contributors_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: registration_repertoire_items registration_repertoire_items_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_repertoire_items
    ADD CONSTRAINT registration_repertoire_items_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: registration_repertoire_items registration_repertoire_items_registration_metadata_id_org_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_repertoire_items
    ADD CONSTRAINT registration_repertoire_items_registration_metadata_id_org_fkey FOREIGN KEY (registration_metadata_id, organization_id) REFERENCES orgs.registration_metadata(id, organization_id) ON DELETE CASCADE;


--
-- Name: registration_repertoire_items registration_repertoire_items_repertoire_work_id_organizat_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.registration_repertoire_items
    ADD CONSTRAINT registration_repertoire_items_repertoire_work_id_organizat_fkey FOREIGN KEY (repertoire_work_id, organization_id) REFERENCES orgs.repertoire_works(id, organization_id) ON DELETE SET NULL (repertoire_work_id);


--
-- Name: repertoire_classifications repertoire_classifications_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_classifications
    ADD CONSTRAINT repertoire_classifications_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: repertoire_contributors repertoire_contributors_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_contributors
    ADD CONSTRAINT repertoire_contributors_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: repertoire_review_items repertoire_review_items_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_review_items
    ADD CONSTRAINT repertoire_review_items_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: repertoire_review_items repertoire_review_items_registration_repertoire_item_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_review_items
    ADD CONSTRAINT repertoire_review_items_registration_repertoire_item_id_fkey FOREIGN KEY (registration_repertoire_item_id) REFERENCES orgs.registration_repertoire_items(id) ON DELETE CASCADE;


--
-- Name: repertoire_review_items repertoire_review_items_resolved_work_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_review_items
    ADD CONSTRAINT repertoire_review_items_resolved_work_id_fkey FOREIGN KEY (resolved_work_id) REFERENCES orgs.repertoire_works(id) ON DELETE SET NULL;


--
-- Name: repertoire_work_classifications repertoire_work_classificatio_repertoire_classification_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_work_classifications
    ADD CONSTRAINT repertoire_work_classificatio_repertoire_classification_id_fkey FOREIGN KEY (repertoire_classification_id, organization_id) REFERENCES orgs.repertoire_classifications(id, organization_id) ON DELETE RESTRICT;


--
-- Name: repertoire_work_classifications repertoire_work_classificatio_repertoire_work_id_organizat_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_work_classifications
    ADD CONSTRAINT repertoire_work_classificatio_repertoire_work_id_organizat_fkey FOREIGN KEY (repertoire_work_id, organization_id) REFERENCES orgs.repertoire_works(id, organization_id) ON DELETE CASCADE;


--
-- Name: repertoire_work_classifications repertoire_work_classifications_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_work_classifications
    ADD CONSTRAINT repertoire_work_classifications_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: repertoire_work_contributors repertoire_work_contributors_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_work_contributors
    ADD CONSTRAINT repertoire_work_contributors_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: repertoire_work_contributors repertoire_work_contributors_repertoire_contributor_id_org_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_work_contributors
    ADD CONSTRAINT repertoire_work_contributors_repertoire_contributor_id_org_fkey FOREIGN KEY (repertoire_contributor_id, organization_id) REFERENCES orgs.repertoire_contributors(id, organization_id) ON DELETE RESTRICT;


--
-- Name: repertoire_work_contributors repertoire_work_contributors_repertoire_work_id_organizati_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_work_contributors
    ADD CONSTRAINT repertoire_work_contributors_repertoire_work_id_organizati_fkey FOREIGN KEY (repertoire_work_id, organization_id) REFERENCES orgs.repertoire_works(id, organization_id) ON DELETE CASCADE;


--
-- Name: repertoire_works repertoire_works_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.repertoire_works
    ADD CONSTRAINT repertoire_works_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: room_piano_configurations room_piano_configurations_festival_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.room_piano_configurations
    ADD CONSTRAINT room_piano_configurations_festival_id_fkey FOREIGN KEY (festival_id) REFERENCES orgs.festivals(id) ON DELETE CASCADE;


--
-- Name: room_piano_configurations room_piano_configurations_festival_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.room_piano_configurations
    ADD CONSTRAINT room_piano_configurations_festival_id_organization_id_fkey FOREIGN KEY (festival_id, organization_id) REFERENCES orgs.festivals(id, organization_id) ON DELETE CASCADE;


--
-- Name: room_piano_configurations room_piano_configurations_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.room_piano_configurations
    ADD CONSTRAINT room_piano_configurations_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: room_piano_configurations room_piano_configurations_room_id_festival_id_organization_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.room_piano_configurations
    ADD CONSTRAINT room_piano_configurations_room_id_festival_id_organization_fkey FOREIGN KEY (room_id, festival_id, organization_id) REFERENCES orgs.rooms(id, festival_id, organization_id) ON DELETE CASCADE;


--
-- Name: rooms rooms_festival_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.rooms
    ADD CONSTRAINT rooms_festival_id_fkey FOREIGN KEY (festival_id) REFERENCES orgs.festivals(id) ON DELETE CASCADE;


--
-- Name: rooms rooms_festival_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.rooms
    ADD CONSTRAINT rooms_festival_id_organization_id_fkey FOREIGN KEY (festival_id, organization_id) REFERENCES orgs.festivals(id, organization_id) ON DELETE CASCADE;


--
-- Name: rooms rooms_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.rooms
    ADD CONSTRAINT rooms_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: scheduling_adjudicators scheduling_adjudicators_festival_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.scheduling_adjudicators
    ADD CONSTRAINT scheduling_adjudicators_festival_id_organization_id_fkey FOREIGN KEY (festival_id, organization_id) REFERENCES orgs.festivals(id, organization_id) ON DELETE CASCADE;


--
-- Name: scheduling_capacity_revisions scheduling_capacity_revisions_festival_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.scheduling_capacity_revisions
    ADD CONSTRAINT scheduling_capacity_revisions_festival_id_organization_id_fkey FOREIGN KEY (festival_id, organization_id) REFERENCES orgs.festivals(id, organization_id) ON DELETE CASCADE;


--
-- Name: shopify_customer_account_integrations shopify_customer_account_integrations_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.shopify_customer_account_integrations
    ADD CONSTRAINT shopify_customer_account_integrations_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: shopify_customer_oauth_states shopify_customer_oauth_states_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.shopify_customer_oauth_states
    ADD CONSTRAINT shopify_customer_oauth_states_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: shopify_customer_sessions shopify_customer_sessions_customer_id_organization_id_shop_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.shopify_customer_sessions
    ADD CONSTRAINT shopify_customer_sessions_customer_id_organization_id_shop_fkey FOREIGN KEY (customer_id, organization_id, shopify_customer_gid) REFERENCES orgs.festival_customers(id, organization_id, shopify_customer_gid) ON DELETE CASCADE;


--
-- Name: shopify_customer_sessions shopify_customer_sessions_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.shopify_customer_sessions
    ADD CONSTRAINT shopify_customer_sessions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: shopify_integrations shopify_integrations_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.shopify_integrations
    ADD CONSTRAINT shopify_integrations_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: shopify_order_projections shopify_order_projections_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.shopify_order_projections
    ADD CONSTRAINT shopify_order_projections_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: shopify_webhook_deliveries shopify_webhook_deliveries_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.shopify_webhook_deliveries
    ADD CONSTRAINT shopify_webhook_deliveries_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: teacher_membership_entitlement_details teacher_membership_entitlement_details_entitlement_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.teacher_membership_entitlement_details
    ADD CONSTRAINT teacher_membership_entitlement_details_entitlement_id_fkey FOREIGN KEY (entitlement_id) REFERENCES orgs.membership_entitlements(id) ON DELETE CASCADE;


--
-- Name: teacher_profile_divisions teacher_profile_divisions_division_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.teacher_profile_divisions
    ADD CONSTRAINT teacher_profile_divisions_division_id_organization_id_fkey FOREIGN KEY (division_id, organization_id) REFERENCES orgs.organization_divisions(id, organization_id) ON DELETE CASCADE;


--
-- Name: teacher_profile_divisions teacher_profile_divisions_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.teacher_profile_divisions
    ADD CONSTRAINT teacher_profile_divisions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: teacher_profile_divisions teacher_profile_divisions_teacher_profile_id_organization__fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.teacher_profile_divisions
    ADD CONSTRAINT teacher_profile_divisions_teacher_profile_id_organization__fkey FOREIGN KEY (teacher_profile_id, organization_id) REFERENCES orgs.teacher_profiles(id, organization_id) ON DELETE CASCADE;


--
-- Name: teacher_profiles teacher_profiles_customer_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.teacher_profiles
    ADD CONSTRAINT teacher_profiles_customer_id_organization_id_fkey FOREIGN KEY (customer_id, organization_id) REFERENCES orgs.festival_customers(id, organization_id) ON DELETE CASCADE;


--
-- Name: teacher_profiles teacher_profiles_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.teacher_profiles
    ADD CONSTRAINT teacher_profiles_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: user_login_event user_login_event_user_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.user_login_event
    ADD CONSTRAINT user_login_event_user_id_fkey FOREIGN KEY (user_id) REFERENCES orgs.app_user(id) ON DELETE CASCADE;


--
-- Name: volunteer_assignments volunteer_assignments_festival_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteer_assignments
    ADD CONSTRAINT volunteer_assignments_festival_id_fkey FOREIGN KEY (festival_id) REFERENCES orgs.festivals(id) ON DELETE CASCADE;


--
-- Name: volunteer_assignments volunteer_assignments_festival_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteer_assignments
    ADD CONSTRAINT volunteer_assignments_festival_id_organization_id_fkey FOREIGN KEY (festival_id, organization_id) REFERENCES orgs.festivals(id, organization_id) ON DELETE CASCADE;


--
-- Name: volunteer_assignments volunteer_assignments_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteer_assignments
    ADD CONSTRAINT volunteer_assignments_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: volunteer_assignments volunteer_assignments_shift_id_festival_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteer_assignments
    ADD CONSTRAINT volunteer_assignments_shift_id_festival_id_organization_id_fkey FOREIGN KEY (shift_id, festival_id, organization_id) REFERENCES orgs.volunteer_shifts(id, festival_id, organization_id) ON DELETE CASCADE;


--
-- Name: volunteer_assignments volunteer_assignments_volunteer_id_festival_id_organizatio_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteer_assignments
    ADD CONSTRAINT volunteer_assignments_volunteer_id_festival_id_organizatio_fkey FOREIGN KEY (volunteer_id, festival_id, organization_id) REFERENCES orgs.volunteers(id, festival_id, organization_id) ON DELETE CASCADE;


--
-- Name: volunteer_roles volunteer_roles_festival_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteer_roles
    ADD CONSTRAINT volunteer_roles_festival_id_fkey FOREIGN KEY (festival_id) REFERENCES orgs.festivals(id) ON DELETE CASCADE;


--
-- Name: volunteer_roles volunteer_roles_festival_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteer_roles
    ADD CONSTRAINT volunteer_roles_festival_id_organization_id_fkey FOREIGN KEY (festival_id, organization_id) REFERENCES orgs.festivals(id, organization_id) ON DELETE CASCADE;


--
-- Name: volunteer_roles volunteer_roles_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteer_roles
    ADD CONSTRAINT volunteer_roles_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: volunteer_shifts volunteer_shifts_festival_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteer_shifts
    ADD CONSTRAINT volunteer_shifts_festival_id_fkey FOREIGN KEY (festival_id) REFERENCES orgs.festivals(id) ON DELETE CASCADE;


--
-- Name: volunteer_shifts volunteer_shifts_festival_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteer_shifts
    ADD CONSTRAINT volunteer_shifts_festival_id_organization_id_fkey FOREIGN KEY (festival_id, organization_id) REFERENCES orgs.festivals(id, organization_id) ON DELETE CASCADE;


--
-- Name: volunteer_shifts volunteer_shifts_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteer_shifts
    ADD CONSTRAINT volunteer_shifts_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- Name: volunteer_shifts volunteer_shifts_role_id_festival_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteer_shifts
    ADD CONSTRAINT volunteer_shifts_role_id_festival_id_organization_id_fkey FOREIGN KEY (role_id, festival_id, organization_id) REFERENCES orgs.volunteer_roles(id, festival_id, organization_id) ON DELETE CASCADE;


--
-- Name: volunteers volunteers_festival_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteers
    ADD CONSTRAINT volunteers_festival_id_fkey FOREIGN KEY (festival_id) REFERENCES orgs.festivals(id) ON DELETE CASCADE;


--
-- Name: volunteers volunteers_festival_id_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteers
    ADD CONSTRAINT volunteers_festival_id_organization_id_fkey FOREIGN KEY (festival_id, organization_id) REFERENCES orgs.festivals(id, organization_id) ON DELETE CASCADE;


--
-- Name: volunteers volunteers_organization_id_fkey; Type: FK CONSTRAINT; Schema: orgs; Owner: -
--

ALTER TABLE ONLY orgs.volunteers
    ADD CONSTRAINT volunteers_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES orgs.organizations(id) ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--


