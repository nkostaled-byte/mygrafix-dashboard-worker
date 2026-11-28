-- ============================================================
-- Image Studio Migration
-- ============================================================
-- Adds:
--   - Per-user daily generation quota (atomic, Africa/Johannesburg)
--   - Image generation records owned by auth_user_id
--   - RPCs used by the Worker to reserve/complete/fail generations
--
-- Run this once in the Supabase SQL editor (or via your migration
-- runner) before deploying the Worker changes.
-- ============================================================

-- ============================================================
-- 1. Tables
-- ============================================================

CREATE TABLE IF NOT EXISTS public.image_generation_usage (
    auth_user_id UUID NOT NULL,
    usage_date DATE NOT NULL,
    used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT image_generation_usage_pkey PRIMARY KEY (auth_user_id, usage_date)
);

CREATE TABLE IF NOT EXISTS public.image_generations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    auth_user_id UUID NOT NULL,
    client_id TEXT NULL,
    request_id UUID NOT NULL,
    prompt TEXT NOT NULL,
    style TEXT NULL,
    aspect_ratio TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'completed', 'failed')),
    storage_key TEXT NULL,
    content_type TEXT NULL,
    file_size INTEGER NULL,
    provider TEXT NOT NULL DEFAULT 'cloudflare-workers-ai',
    model TEXT NULL,
    error_message TEXT NULL,
    usage_date DATE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at TIMESTAMPTZ NULL,
    CONSTRAINT image_generations_request_unique UNIQUE (auth_user_id, request_id)
);

COMMENT ON TABLE public.image_generation_usage IS
    'Atomic per-user daily image generation counter. usage_date is Africa/Johannesburg.';
COMMENT ON TABLE public.image_generations IS
    'Private image generation records. Images live in R2 and are served only via the Worker.';

-- ============================================================
-- 2. Indexes
-- ============================================================

CREATE INDEX IF NOT EXISTS idx_image_generations_user_created
    ON public.image_generations (auth_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_image_generations_user_status
    ON public.image_generations (auth_user_id, status);

-- ============================================================
-- 3. Row Level Security
-- ============================================================
-- The Worker uses the service role, which bypasses RLS. Enabling RLS with
-- no anon/authenticated policies means these tables cannot be read directly
-- from the browser with a user JWT.

ALTER TABLE public.image_generation_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.image_generations ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- 4. Helper functions
-- ============================================================

-- Refund any generation that has been "pending" for too long (e.g. the
-- Worker crashed after reserving quota). The Worker uses a 90s provider
-- timeout, so 30 minutes is comfortably beyond any live request.
CREATE OR REPLACE FUNCTION public.reap_stale_image_generations(
    p_auth_user_id UUID,
    p_older_than INTERVAL DEFAULT INTERVAL '30 minutes'
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_row RECORD;
    v_count INTEGER := 0;
BEGIN
    FOR v_row IN
        UPDATE public.image_generations
           SET status = 'failed',
               error_message = 'Generation timed out.',
               completed_at = now()
         WHERE auth_user_id = p_auth_user_id
           AND status = 'pending'
           AND created_at < (now() - p_older_than)
        RETURNING usage_date
    LOOP
        UPDATE public.image_generation_usage
           SET used_count = GREATEST(used_count - 1, 0),
               updated_at = now()
         WHERE auth_user_id = p_auth_user_id
           AND usage_date = v_row.usage_date;

        v_count := v_count + 1;
    END LOOP;

    RETURN v_count;
END;
$$;

-- Read today's usage without consuming anything.
CREATE OR REPLACE FUNCTION public.get_image_generation_usage(
    p_auth_user_id UUID,
    p_limit INTEGER DEFAULT 10
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_limit INTEGER := GREATEST(COALESCE(p_limit, 10), 1);
    v_usage_date DATE := (now() AT TIME ZONE 'Africa/Johannesburg')::DATE;
    v_reset_at TIMESTAMPTZ := ((v_usage_date + 1)::TIMESTAMP AT TIME ZONE 'Africa/Johannesburg');
    v_used INTEGER;
BEGIN
    PERFORM public.reap_stale_image_generations(p_auth_user_id);

    SELECT used_count INTO v_used
      FROM public.image_generation_usage
     WHERE auth_user_id = p_auth_user_id
       AND usage_date = v_usage_date;

    v_used := COALESCE(v_used, 0);

    RETURN jsonb_build_object(
        'limit', v_limit,
        'used', v_used,
        'remaining', GREATEST(v_limit - v_used, 0),
        'usage_date', v_usage_date,
        'reset_at', v_reset_at
    );
END;
$$;

-- Atomically reserve one generation. This is the only place quota is
-- incremented on the success path. Concurrency is handled by the row lock
-- taken by the conditional UPDATE, so 20 parallel requests cannot exceed
-- the limit.
--
-- Returns:
--   { status: 'reserved', generation_id, used, remaining, limit, usage_date, reset_at }
--   { status: 'limit_reached', used, remaining: 0, limit, usage_date, reset_at }
--   { status: 'duplicate', generation_id, generation_status }
CREATE OR REPLACE FUNCTION public.reserve_image_generation(
    p_auth_user_id UUID,
    p_client_id TEXT,
    p_prompt TEXT,
    p_style TEXT,
    p_aspect_ratio TEXT,
    p_request_id UUID,
    p_limit INTEGER DEFAULT 10
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_limit INTEGER := GREATEST(COALESCE(p_limit, 10), 1);
    v_usage_date DATE := (now() AT TIME ZONE 'Africa/Johannesburg')::DATE;
    v_reset_at TIMESTAMPTZ := ((v_usage_date + 1)::TIMESTAMP AT TIME ZONE 'Africa/Johannesburg');
    v_used INTEGER;
    v_existing RECORD;
    v_id UUID;
BEGIN
    PERFORM public.reap_stale_image_generations(p_auth_user_id);

    -- Idempotency: the same request id never consumes a second credit.
    SELECT id, status INTO v_existing
      FROM public.image_generations
     WHERE auth_user_id = p_auth_user_id
       AND request_id = p_request_id
     LIMIT 1;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'status', 'duplicate',
            'generation_id', v_existing.id,
            'generation_status', v_existing.status
        );
    END IF;

    INSERT INTO public.image_generation_usage (auth_user_id, usage_date, used_count)
    VALUES (p_auth_user_id, v_usage_date, 0)
    ON CONFLICT (auth_user_id, usage_date) DO NOTHING;

    UPDATE public.image_generation_usage
       SET used_count = used_count + 1,
           updated_at = now()
     WHERE auth_user_id = p_auth_user_id
       AND usage_date = v_usage_date
       AND used_count < v_limit
    RETURNING used_count INTO v_used;

    IF v_used IS NULL THEN
        SELECT used_count INTO v_used
          FROM public.image_generation_usage
         WHERE auth_user_id = p_auth_user_id
           AND usage_date = v_usage_date;

        RETURN jsonb_build_object(
            'status', 'limit_reached',
            'used', COALESCE(v_used, 0),
            'remaining', 0,
            'limit', v_limit,
            'usage_date', v_usage_date,
            'reset_at', v_reset_at
        );
    END IF;

    INSERT INTO public.image_generations (
        auth_user_id, client_id, request_id, prompt, style, aspect_ratio,
        status, usage_date
    )
    VALUES (
        p_auth_user_id, p_client_id, p_request_id, p_prompt, p_style, p_aspect_ratio,
        'pending', v_usage_date
    )
    RETURNING id INTO v_id;

    RETURN jsonb_build_object(
        'status', 'reserved',
        'generation_id', v_id,
        'used', v_used,
        'remaining', GREATEST(v_limit - v_used, 0),
        'limit', v_limit,
        'usage_date', v_usage_date,
        'reset_at', v_reset_at
    );
END;
$$;

-- Mark a reserved generation as completed. Idempotent: replaying the same
-- completion with the same storage key returns success without changes.
CREATE OR REPLACE FUNCTION public.complete_image_generation(
    p_generation_id UUID,
    p_auth_user_id UUID,
    p_storage_key TEXT,
    p_content_type TEXT,
    p_file_size INTEGER,
    p_model TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_row public.image_generations%ROWTYPE;
BEGIN
    UPDATE public.image_generations
       SET status = 'completed',
           storage_key = p_storage_key,
           content_type = p_content_type,
           file_size = p_file_size,
           model = p_model,
           error_message = NULL,
           completed_at = now()
     WHERE id = p_generation_id
       AND auth_user_id = p_auth_user_id
       AND status = 'pending'
    RETURNING * INTO v_row;

    IF FOUND THEN
        RETURN jsonb_build_object('success', true, 'generation', to_jsonb(v_row));
    END IF;

    SELECT * INTO v_row
      FROM public.image_generations
     WHERE id = p_generation_id
       AND auth_user_id = p_auth_user_id;

    IF FOUND AND v_row.status = 'completed' AND v_row.storage_key = p_storage_key THEN
        RETURN jsonb_build_object('success', true, 'generation', to_jsonb(v_row), 'already_completed', true);
    END IF;

    RETURN jsonb_build_object('success', false, 'error', 'Generation is not pending.');
END;
$$;

-- Mark a reserved generation as failed and refund the quota exactly once.
-- The WHERE status = 'pending' guard makes double-refunds impossible.
CREATE OR REPLACE FUNCTION public.fail_image_generation(
    p_generation_id UUID,
    p_auth_user_id UUID,
    p_error TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_usage_date DATE;
BEGIN
    UPDATE public.image_generations
       SET status = 'failed',
           error_message = LEFT(COALESCE(p_error, ''), 500),
           completed_at = now()
     WHERE id = p_generation_id
       AND auth_user_id = p_auth_user_id
       AND status = 'pending'
    RETURNING usage_date INTO v_usage_date;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'refunded', false);
    END IF;

    UPDATE public.image_generation_usage
       SET used_count = GREATEST(used_count - 1, 0),
           updated_at = now()
     WHERE auth_user_id = p_auth_user_id
       AND usage_date = v_usage_date;

    RETURN jsonb_build_object('success', true, 'refunded', true);
END;
$$;

-- ============================================================
-- 5. Permissions
-- ============================================================
-- Only the service role executes these RPCs (the Worker). Browser clients
-- never call them directly.
--
-- Important: Supabase grants EXECUTE to anon/authenticated by default. A
-- REVOKE FROM PUBLIC alone does not remove those explicit grants, so both
-- roles must be revoked explicitly or anonymous clients could reserve quota
-- for any auth_user_id.

REVOKE ALL ON FUNCTION public.reap_stale_image_generations(UUID, INTERVAL) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_image_generation_usage(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_image_generation(UUID, TEXT, TEXT, TEXT, TEXT, UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_image_generation(UUID, UUID, TEXT, TEXT, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fail_image_generation(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.reap_stale_image_generations(UUID, INTERVAL) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_image_generation_usage(UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_image_generation(UUID, TEXT, TEXT, TEXT, TEXT, UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_image_generation(UUID, UUID, TEXT, TEXT, INTEGER, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.fail_image_generation(UUID, UUID, TEXT) TO service_role;

REVOKE ALL ON TABLE public.image_generation_usage FROM anon, authenticated;
REVOKE ALL ON TABLE public.image_generations FROM anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON public.image_generation_usage TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.image_generations TO service_role;
