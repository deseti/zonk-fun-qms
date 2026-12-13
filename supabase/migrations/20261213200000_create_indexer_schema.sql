CREATE TABLE public.chain_blocks (
    chain_id bigint NOT NULL CHECK (chain_id > 0),
    factory_address text NOT NULL CHECK (factory_address ~ '^0x[0-9a-f]{40}$'),
    block_number bigint NOT NULL CHECK (block_number >= 0),
    block_hash text NOT NULL CHECK (block_hash ~ '^0x[0-9a-f]{64}$'),
    parent_hash text NOT NULL CHECK (parent_hash ~ '^0x[0-9a-f]{64}$'),
    block_timestamp timestamptz NOT NULL,
    PRIMARY KEY (chain_id, factory_address, block_number)
);

CREATE TABLE public.indexer_checkpoints (
    chain_id bigint NOT NULL CHECK (chain_id > 0),
    factory_address text NOT NULL CHECK (factory_address ~ '^0x[0-9a-f]{40}$'),
    last_processed_block bigint NOT NULL CHECK (last_processed_block >= 0),
    last_processed_hash text NOT NULL CHECK (last_processed_hash ~ '^0x[0-9a-f]{64}$'),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (chain_id, factory_address)
);

CREATE TABLE public.chain_events (
    chain_id bigint NOT NULL CHECK (chain_id > 0),
    tx_hash text NOT NULL CHECK (tx_hash ~ '^0x[0-9a-f]{64}$'),
    log_index integer NOT NULL CHECK (log_index >= 0),
    factory_address text NOT NULL CHECK (factory_address ~ '^0x[0-9a-f]{40}$'),
    address text NOT NULL CHECK (address ~ '^0x[0-9a-f]{40}$'),
    event_name text NOT NULL CHECK (
        event_name IN ('TokenCreated', 'TokensBought', 'TokensSold')
    ),
    block_number bigint NOT NULL CHECK (block_number >= 0),
    block_hash text NOT NULL CHECK (block_hash ~ '^0x[0-9a-f]{64}$'),
    block_timestamp timestamptz NOT NULL,
    event_data jsonb NOT NULL CHECK (jsonb_typeof(event_data) = 'object'),
    PRIMARY KEY (chain_id, tx_hash, log_index),
    FOREIGN KEY (chain_id, factory_address, block_number)
        REFERENCES public.chain_blocks (chain_id, factory_address, block_number)
);

CREATE INDEX chain_events_factory_block_idx
    ON public.chain_events (chain_id, factory_address, block_number, log_index);

CREATE TABLE public.tokens (
    chain_id bigint NOT NULL CHECK (chain_id > 0),
    token_address text NOT NULL CHECK (token_address ~ '^0x[0-9a-f]{40}$'),
    curve_address text NOT NULL CHECK (curve_address ~ '^0x[0-9a-f]{40}$'),
    creator_address text NOT NULL CHECK (creator_address ~ '^0x[0-9a-f]{40}$'),
    factory_address text NOT NULL CHECK (factory_address ~ '^0x[0-9a-f]{40}$'),
    name text NOT NULL,
    symbol text NOT NULL,
    total_supply numeric(78, 0) NOT NULL CHECK (total_supply >= 0),
    tx_hash text NOT NULL,
    log_index integer NOT NULL,
    block_number bigint NOT NULL CHECK (block_number >= 0),
    created_at timestamptz NOT NULL,
    PRIMARY KEY (chain_id, token_address),
    UNIQUE (chain_id, curve_address),
    FOREIGN KEY (chain_id, tx_hash, log_index)
        REFERENCES public.chain_events (chain_id, tx_hash, log_index)
        ON DELETE CASCADE
);

CREATE INDEX tokens_factory_idx ON public.tokens (chain_id, factory_address);
CREATE INDEX tokens_creator_idx ON public.tokens (chain_id, creator_address);

CREATE TABLE public.trades (
    chain_id bigint NOT NULL CHECK (chain_id > 0),
    tx_hash text NOT NULL CHECK (tx_hash ~ '^0x[0-9a-f]{64}$'),
    log_index integer NOT NULL CHECK (log_index >= 0),
    factory_address text NOT NULL CHECK (factory_address ~ '^0x[0-9a-f]{40}$'),
    token_address text NOT NULL CHECK (token_address ~ '^0x[0-9a-f]{40}$'),
    curve_address text NOT NULL CHECK (curve_address ~ '^0x[0-9a-f]{40}$'),
    side text NOT NULL CHECK (side IN ('buy', 'sell')),
    trader_address text NOT NULL CHECK (trader_address ~ '^0x[0-9a-f]{40}$'),
    qms_gross_amount numeric(78, 0) NOT NULL CHECK (qms_gross_amount >= 0),
    qms_net_amount numeric(78, 0) NOT NULL CHECK (qms_net_amount >= 0),
    qms_fee_amount numeric(78, 0) NOT NULL CHECK (qms_fee_amount >= 0),
    token_amount numeric(78, 0) NOT NULL CHECK (token_amount >= 0),
    block_number bigint NOT NULL CHECK (block_number >= 0),
    traded_at timestamptz NOT NULL,
    PRIMARY KEY (chain_id, tx_hash, log_index),
    FOREIGN KEY (chain_id, tx_hash, log_index)
        REFERENCES public.chain_events (chain_id, tx_hash, log_index)
        ON DELETE CASCADE,
    FOREIGN KEY (chain_id, token_address)
        REFERENCES public.tokens (chain_id, token_address)
        ON DELETE CASCADE
);

CREATE INDEX trades_token_block_idx
    ON public.trades (chain_id, token_address, block_number DESC, log_index DESC);
CREATE INDEX trades_trader_idx ON public.trades (chain_id, trader_address);

ALTER TABLE public.chain_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indexer_checkpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chain_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trades ENABLE ROW LEVEL SECURITY;

CREATE POLICY indexer_service_read ON public.chain_blocks
    FOR SELECT TO service_role USING (true);
CREATE POLICY indexer_service_read ON public.indexer_checkpoints
    FOR SELECT TO service_role USING (true);
CREATE POLICY indexer_service_read ON public.chain_events
    FOR SELECT TO service_role USING (true);
CREATE POLICY indexer_service_read ON public.tokens
    FOR SELECT TO service_role USING (true);
CREATE POLICY indexer_service_read ON public.trades
    FOR SELECT TO service_role USING (true);

REVOKE ALL ON TABLE
    public.chain_blocks,
    public.indexer_checkpoints,
    public.chain_events,
    public.tokens,
    public.trades
FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE
    public.chain_blocks,
    public.indexer_checkpoints,
    public.chain_events,
    public.tokens,
    public.trades
TO service_role;

CREATE OR REPLACE FUNCTION public.commit_indexer_batch(
    p_chain_id bigint,
    p_factory_address text,
    p_expected_block_number bigint,
    p_expected_block_hash text,
    p_checkpoint_block_number bigint,
    p_checkpoint_block_hash text,
    p_blocks jsonb,
    p_events jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
    v_current_block bigint;
    v_current_hash text;
    v_block record;
    v_event record;
    v_existing_hash text;
    v_token public.tokens%ROWTYPE;
    v_existing_event public.chain_events%ROWTYPE;
BEGIN
    IF p_chain_id <= 0
        OR p_factory_address !~ '^0x[0-9a-f]{40}$'
        OR jsonb_typeof(p_blocks) <> 'array'
        OR jsonb_typeof(p_events) <> 'array'
    THEN
        RAISE EXCEPTION 'Invalid indexer batch arguments';
    END IF;

    PERFORM pg_advisory_xact_lock(
        hashtextextended(p_chain_id::text || ':' || p_factory_address, 0)
    );

    SELECT last_processed_block, last_processed_hash
    INTO v_current_block, v_current_hash
    FROM public.indexer_checkpoints
    WHERE chain_id = p_chain_id AND factory_address = p_factory_address
    FOR UPDATE;

    IF FOUND THEN
        IF v_current_block = p_checkpoint_block_number
            AND v_current_hash = p_checkpoint_block_hash
        THEN
            RETURN jsonb_build_object(
                'last_processed_block', v_current_block,
                'last_processed_hash', v_current_hash
            );
        END IF;
        IF p_expected_block_number IS NULL
            OR v_current_block <> p_expected_block_number
            OR v_current_hash <> p_expected_block_hash
        THEN
            RAISE EXCEPTION 'Indexer checkpoint changed concurrently';
        END IF;
        IF p_checkpoint_block_number <= p_expected_block_number THEN
            RAISE EXCEPTION 'Indexer checkpoint must advance';
        END IF;
    ELSIF p_expected_block_number IS NOT NULL OR p_expected_block_hash IS NOT NULL THEN
        RAISE EXCEPTION 'Indexer checkpoint is missing or changed concurrently';
    END IF;

    FOR v_block IN
        SELECT *
        FROM jsonb_to_recordset(p_blocks) AS item(
            block_number bigint,
            block_hash text,
            parent_hash text,
            block_timestamp timestamptz
        )
    LOOP
        SELECT block_hash
        INTO v_existing_hash
        FROM public.chain_blocks
        WHERE chain_id = p_chain_id
            AND factory_address = p_factory_address
            AND block_number = v_block.block_number;

        IF FOUND AND v_existing_hash <> v_block.block_hash THEN
            RAISE EXCEPTION 'Block hash changed without checkpoint rewind';
        END IF;

        INSERT INTO public.chain_blocks (
            chain_id, factory_address, block_number, block_hash, parent_hash, block_timestamp
        )
        VALUES (
            p_chain_id, p_factory_address, v_block.block_number, v_block.block_hash,
            v_block.parent_hash, v_block.block_timestamp
        )
        ON CONFLICT (chain_id, factory_address, block_number) DO NOTHING;
    END LOOP;

    FOR v_event IN
        SELECT *
        FROM jsonb_to_recordset(p_events) AS item(
            event_name text,
            address text,
            block_number bigint,
            block_hash text,
            tx_hash text,
            log_index integer,
            block_timestamp timestamptz,
            event_data jsonb
        )
        ORDER BY block_number, log_index
    LOOP
        SELECT block_hash
        INTO v_existing_hash
        FROM public.chain_blocks
        WHERE chain_id = p_chain_id
            AND factory_address = p_factory_address
            AND block_number = v_event.block_number;

        IF NOT FOUND OR v_existing_hash <> v_event.block_hash THEN
            RAISE EXCEPTION 'Event does not match a persisted canonical block';
        END IF;

        IF v_event.event_name IN ('TokensBought', 'TokensSold') THEN
            SELECT *
            INTO v_token
            FROM public.tokens
            WHERE chain_id = p_chain_id
                AND factory_address = p_factory_address
                AND curve_address = v_event.address;

            IF NOT FOUND THEN
                CONTINUE;
            END IF;
        ELSIF v_event.event_name = 'TokenCreated' THEN
            IF v_event.address <> p_factory_address THEN
                RAISE EXCEPTION 'TokenCreated event did not originate from the configured Factory';
            END IF;
        ELSE
            RAISE EXCEPTION 'Unsupported event name: %', v_event.event_name;
        END IF;

        INSERT INTO public.chain_events (
            chain_id, tx_hash, log_index, factory_address, address, event_name,
            block_number, block_hash, block_timestamp, event_data
        )
        VALUES (
            p_chain_id, v_event.tx_hash, v_event.log_index, p_factory_address,
            v_event.address, v_event.event_name, v_event.block_number, v_event.block_hash,
            v_event.block_timestamp, v_event.event_data
        )
        ON CONFLICT (chain_id, tx_hash, log_index) DO NOTHING;

        SELECT *
        INTO v_existing_event
        FROM public.chain_events
        WHERE chain_id = p_chain_id
            AND tx_hash = v_event.tx_hash
            AND log_index = v_event.log_index;

        IF v_existing_event.event_name <> v_event.event_name
            OR v_existing_event.address <> v_event.address
            OR v_existing_event.block_hash <> v_event.block_hash
            OR v_existing_event.event_data <> v_event.event_data
        THEN
            RAISE EXCEPTION 'Conflicting event identity in indexer batch';
        END IF;

        IF v_event.event_name = 'TokenCreated' THEN
            INSERT INTO public.tokens (
                chain_id, token_address, curve_address, creator_address, factory_address,
                name, symbol, total_supply, tx_hash, log_index, block_number, created_at
            )
            VALUES (
                p_chain_id,
                v_event.event_data ->> 'token',
                v_event.event_data ->> 'curve',
                v_event.event_data ->> 'creator',
                p_factory_address,
                v_event.event_data ->> 'name',
                v_event.event_data ->> 'symbol',
                (v_event.event_data ->> 'totalSupply')::numeric(78, 0),
                v_event.tx_hash,
                v_event.log_index,
                v_event.block_number,
                v_event.block_timestamp
            )
            ON CONFLICT (chain_id, token_address) DO NOTHING;

            SELECT *
            INTO v_token
            FROM public.tokens
            WHERE chain_id = p_chain_id
                AND token_address = v_event.event_data ->> 'token';

            IF v_token.curve_address <> v_event.event_data ->> 'curve'
                OR v_token.creator_address <> v_event.event_data ->> 'creator'
                OR v_token.name <> v_event.event_data ->> 'name'
                OR v_token.symbol <> v_event.event_data ->> 'symbol'
                OR v_token.total_supply <> (v_event.event_data ->> 'totalSupply')::numeric(78, 0)
                OR v_token.tx_hash <> v_event.tx_hash
                OR v_token.log_index <> v_event.log_index
            THEN
                RAISE EXCEPTION 'Conflicting token creation event';
            END IF;
        ELSE
            INSERT INTO public.trades (
                chain_id, tx_hash, log_index, factory_address, token_address, curve_address,
                side, trader_address, qms_gross_amount, qms_net_amount, qms_fee_amount,
                token_amount, block_number, traded_at
            )
            VALUES (
                p_chain_id,
                v_event.tx_hash,
                v_event.log_index,
                p_factory_address,
                v_token.token_address,
                v_event.address,
                CASE WHEN v_event.event_name = 'TokensBought' THEN 'buy' ELSE 'sell' END,
                CASE
                    WHEN v_event.event_name = 'TokensBought' THEN v_event.event_data ->> 'buyer'
                    ELSE v_event.event_data ->> 'seller'
                END,
                CASE
                    WHEN v_event.event_name = 'TokensBought'
                        THEN (v_event.event_data ->> 'grossQmsIn')::numeric(78, 0)
                    ELSE (v_event.event_data ->> 'grossQmsOut')::numeric(78, 0)
                END,
                CASE
                    WHEN v_event.event_name = 'TokensBought'
                        THEN (v_event.event_data ->> 'netQmsIn')::numeric(78, 0)
                    ELSE (v_event.event_data ->> 'netQmsOut')::numeric(78, 0)
                END,
                (v_event.event_data ->> 'fee')::numeric(78, 0),
                CASE
                    WHEN v_event.event_name = 'TokensBought'
                        THEN (v_event.event_data ->> 'tokenOut')::numeric(78, 0)
                    ELSE (v_event.event_data ->> 'tokenIn')::numeric(78, 0)
                END,
                v_event.block_number,
                v_event.block_timestamp
            )
            ON CONFLICT (chain_id, tx_hash, log_index) DO NOTHING;
        END IF;
    END LOOP;

    SELECT block_hash
    INTO v_existing_hash
    FROM public.chain_blocks
    WHERE chain_id = p_chain_id
        AND factory_address = p_factory_address
        AND block_number = p_checkpoint_block_number;

    IF NOT FOUND OR v_existing_hash <> p_checkpoint_block_hash THEN
        RAISE EXCEPTION 'Checkpoint header is missing from the indexer batch';
    END IF;

    INSERT INTO public.indexer_checkpoints (
        chain_id, factory_address, last_processed_block, last_processed_hash, updated_at
    )
    VALUES (
        p_chain_id, p_factory_address, p_checkpoint_block_number, p_checkpoint_block_hash, now()
    )
    ON CONFLICT (chain_id, factory_address) DO UPDATE
    SET last_processed_block = EXCLUDED.last_processed_block,
        last_processed_hash = EXCLUDED.last_processed_hash,
        updated_at = now();

    RETURN jsonb_build_object(
        'last_processed_block', p_checkpoint_block_number,
        'last_processed_hash', p_checkpoint_block_hash
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.rewind_indexer_checkpoint(
    p_chain_id bigint,
    p_factory_address text,
    p_expected_block_number bigint,
    p_expected_block_hash text,
    p_ancestor_block_number bigint,
    p_ancestor_block_hash text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
    v_current_block bigint;
    v_current_hash text;
    v_ancestor_hash text;
BEGIN
    PERFORM pg_advisory_xact_lock(
        hashtextextended(p_chain_id::text || ':' || p_factory_address, 0)
    );

    SELECT last_processed_block, last_processed_hash
    INTO v_current_block, v_current_hash
    FROM public.indexer_checkpoints
    WHERE chain_id = p_chain_id AND factory_address = p_factory_address
    FOR UPDATE;

    IF NOT FOUND
        OR v_current_block <> p_expected_block_number
        OR v_current_hash <> p_expected_block_hash
        OR p_ancestor_block_number >= p_expected_block_number
    THEN
        RAISE EXCEPTION 'Indexer checkpoint changed before rewind';
    END IF;

    SELECT block_hash
    INTO v_ancestor_hash
    FROM public.chain_blocks
    WHERE chain_id = p_chain_id
        AND factory_address = p_factory_address
        AND block_number = p_ancestor_block_number;

    IF NOT FOUND OR v_ancestor_hash <> p_ancestor_block_hash THEN
        RAISE EXCEPTION 'Rewind ancestor is not in the stored canonical history';
    END IF;

    DELETE FROM public.chain_events
    WHERE chain_id = p_chain_id
        AND factory_address = p_factory_address
        AND block_number > p_ancestor_block_number;

    DELETE FROM public.chain_blocks
    WHERE chain_id = p_chain_id
        AND factory_address = p_factory_address
        AND block_number > p_ancestor_block_number;

    UPDATE public.indexer_checkpoints
    SET last_processed_block = p_ancestor_block_number,
        last_processed_hash = p_ancestor_block_hash,
        updated_at = now()
    WHERE chain_id = p_chain_id AND factory_address = p_factory_address;

    RETURN jsonb_build_object(
        'last_processed_block', p_ancestor_block_number,
        'last_processed_hash', p_ancestor_block_hash
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.commit_indexer_batch(
    bigint, text, bigint, text, bigint, text, jsonb, jsonb
) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rewind_indexer_checkpoint(
    bigint, text, bigint, text, bigint, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.commit_indexer_batch(
    bigint, text, bigint, text, bigint, text, jsonb, jsonb
) TO service_role;
GRANT EXECUTE ON FUNCTION public.rewind_indexer_checkpoint(
    bigint, text, bigint, text, bigint, text
) TO service_role;
