/**
 * Schema migrations. Each migration is a list of idempotent statements, so a
 * migration that is interrupted can simply run again.
 */
type Runner = (text: string, params: unknown[]) => Promise<Record<string, unknown>[]>;

const MIGRATIONS: { version: number; statements: string[] }[] = [
  {
    version: 1,
    statements: [
      `CREATE TABLE IF NOT EXISTS users (
        id serial PRIMARY KEY,
        username text NOT NULL,
        username_lower text NOT NULL UNIQUE,
        password_hash text NOT NULL,
        onboarded boolean NOT NULL DEFAULT false,
        settings jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE IF NOT EXISTS sessions (
        token_hash text PRIMARY KEY,
        user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at timestamptz NOT NULL DEFAULT now(),
        last_seen_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL,
        user_agent text
      )`,
      `CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id)`,
      `CREATE TABLE IF NOT EXISTS auth_failures (
        id bigserial PRIMARY KEY,
        key text NOT NULL,
        at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE INDEX IF NOT EXISTS auth_failures_key_idx ON auth_failures(key, at)`,
      `CREATE TABLE IF NOT EXISTS papers (
        id serial PRIMARY KEY,
        key text NOT NULL UNIQUE,
        source text NOT NULL,
        title text NOT NULL,
        title_norm text NOT NULL,
        abstract text NOT NULL,
        authors text[] NOT NULL DEFAULT '{}',
        author_count int NOT NULL DEFAULT 0,
        published_at timestamptz NOT NULL,
        topics text[] NOT NULL DEFAULT '{}',
        raw_categories text[] NOT NULL DEFAULT '{}',
        venue text,
        doi text,
        arxiv_id text,
        url text NOT NULL,
        pdf_url text,
        terms jsonb NOT NULL DEFAULT '{}'::jsonb,
        term_keys text[] NOT NULL DEFAULT '{}',
        hf_upvotes int NOT NULL DEFAULT 0,
        hn_points int NOT NULL DEFAULT 0,
        hn_comments int NOT NULL DEFAULT 0,
        citations int NOT NULL DEFAULT 0,
        saves int NOT NULL DEFAULT 0,
        opens int NOT NULL DEFAULT 0,
        views int NOT NULL DEFAULT 0,
        dismissals int NOT NULL DEFAULT 0,
        attention real NOT NULL DEFAULT 0,
        trend_score real NOT NULL DEFAULT 0,
        ingested_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE INDEX IF NOT EXISTS papers_doi_idx ON papers (lower(doi)) WHERE doi IS NOT NULL`,
      `CREATE INDEX IF NOT EXISTS papers_arxiv_idx ON papers (arxiv_id) WHERE arxiv_id IS NOT NULL`,
      `CREATE INDEX IF NOT EXISTS papers_title_norm_idx ON papers (title_norm)`,
      `CREATE INDEX IF NOT EXISTS papers_published_idx ON papers (published_at DESC)`,
      `CREATE INDEX IF NOT EXISTS papers_trend_idx ON papers (trend_score DESC)`,
      `CREATE INDEX IF NOT EXISTS papers_topics_idx ON papers USING gin (topics)`,
      `CREATE INDEX IF NOT EXISTS papers_term_keys_idx ON papers USING gin (term_keys)`,
      `CREATE INDEX IF NOT EXISTS papers_fts_idx ON papers USING gin (to_tsvector('english', title || ' ' || abstract))`,
      `CREATE TABLE IF NOT EXISTS paper_snapshots (
        paper_id int NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
        taken_at timestamptz NOT NULL,
        attention real NOT NULL,
        PRIMARY KEY (paper_id, taken_at)
      )`,
      `CREATE TABLE IF NOT EXISTS term_stats (
        term text PRIMARY KEY,
        df int NOT NULL DEFAULT 0
      )`,
      `CREATE TABLE IF NOT EXISTS impressions (
        user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        paper_id int NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
        first_seen_at timestamptz NOT NULL DEFAULT now(),
        last_seen_at timestamptz NOT NULL DEFAULT now(),
        dwell_ms int NOT NULL DEFAULT 0,
        views int NOT NULL DEFAULT 0,
        reward real NOT NULL DEFAULT 0,
        flags int NOT NULL DEFAULT 0,
        surface text,
        PRIMARY KEY (user_id, paper_id)
      )`,
      `CREATE INDEX IF NOT EXISTS impressions_paper_idx ON impressions (paper_id)`,
      `CREATE INDEX IF NOT EXISTS impressions_user_time_idx ON impressions (user_id, last_seen_at DESC)`,
      `CREATE TABLE IF NOT EXISTS events (
        id bigserial PRIMARY KEY,
        user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        paper_id int REFERENCES papers(id) ON DELETE CASCADE,
        kind text NOT NULL,
        value real NOT NULL DEFAULT 0,
        at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE INDEX IF NOT EXISTS events_at_idx ON events (at)`,
      `CREATE INDEX IF NOT EXISTS events_paper_idx ON events (paper_id, at)`,
      `CREATE TABLE IF NOT EXISTS saves (
        user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        paper_id int NOT NULL REFERENCES papers(id),
        note text CHECK (note IS NULL OR char_length(note) <= 140),
        is_read boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (user_id, paper_id)
      )`,
      `CREATE INDEX IF NOT EXISTS saves_paper_idx ON saves (paper_id)`,
      `CREATE TABLE IF NOT EXISTS collections (
        id serial PRIMARY KEY,
        user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
        created_at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS collections_user_name_idx ON collections (user_id, lower(name))`,
      `CREATE TABLE IF NOT EXISTS collection_items (
        collection_id int NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
        user_id int NOT NULL,
        paper_id int NOT NULL,
        added_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (collection_id, paper_id),
        FOREIGN KEY (user_id, paper_id) REFERENCES saves(user_id, paper_id) ON DELETE CASCADE
      )`,
      `CREATE INDEX IF NOT EXISTS collection_items_user_idx ON collection_items (user_id, paper_id)`,
      `CREATE TABLE IF NOT EXISTS user_models (
        user_id int PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        model jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE IF NOT EXISTS app_state (
        key text PRIMARY KEY,
        value jsonb NOT NULL DEFAULT '{}'::jsonb,
        locked_until timestamptz,
        updated_at timestamptz NOT NULL DEFAULT now()
      )`,
    ],
  },
  {
    // Latent semantic space (see lib/reco/lsa.ts and lib/reco/semantic.ts).
    version: 2,
    statements: [
      `ALTER TABLE papers ADD COLUMN IF NOT EXISTS emb text`,
      `ALTER TABLE papers ADD COLUMN IF NOT EXISTS emb_v int NOT NULL DEFAULT 0`,
      `ALTER TABLE papers ADD COLUMN IF NOT EXISTS sem_keys int[]`,
      `CREATE INDEX IF NOT EXISTS papers_sem_keys_idx ON papers USING gin (sem_keys)`,
      `CREATE INDEX IF NOT EXISTS papers_emb_v_idx ON papers (emb_v, id)`,
      `CREATE TABLE IF NOT EXISTS term_vecs (
        term text PRIMARY KEY,
        v text NOT NULL
      )`,
    ],
  },
  {
    // Request rate limits (see lib/ratelimit.ts).
    version: 3,
    statements: [
      `CREATE TABLE IF NOT EXISTS rate_hits (
        key text NOT NULL,
        win bigint NOT NULL,
        n int NOT NULL DEFAULT 0,
        at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (key, win)
      )`,
      `CREATE INDEX IF NOT EXISTS rate_hits_at_idx ON rate_hits (at)`,
      // Failed sign-ins were keyed by raw IP address; they're now keyed by a
      // keyed hash of it, so the old rows go.
      `DELETE FROM auth_failures WHERE key LIKE 'ip:%' OR key LIKE 'signup:%'`,
      // Humanities: arXiv's history-and-philosophy categories now have a home.
      `UPDATE papers SET topics = array_prepend('hist.sci', array_remove(array_remove(topics, 'phys.app'), 'math.comb'))
        WHERE source = 'arxiv' AND raw_categories[1] IN ('physics.hist-ph', 'math.HO') AND NOT ('hist.sci' = ANY(topics))`,
      // OpenAlex records whose title is plainly not English (the language
      // metadata was wrong); unsaved ones only.
      `DELETE FROM papers p WHERE p.source = 'openalex'
         AND (p.title ~ '[А-Яа-яЁё]' OR (SELECT count(*) FROM regexp_split_to_table(lower(p.title), '[^[:alpha:]]+') w
               WHERE w IN ('de','del','los','las','y','en','con','para','por','da','do','dos','das','em','um','uma','und','der','die','das','für','von','mit','les','du','et','pour','dans','della','dei')) >= 3)
         AND NOT EXISTS (SELECT 1 FROM saves s WHERE s.paper_id = p.id)`,
    ],
  },  {
    // Religion moved out of Philosophy into its own Theology & religion field.
    // Readers who chose it, or all of Philosophy, keep it.
    version: 4,
    statements: [
      `UPDATE users SET settings = jsonb_set(settings, '{fields}', (settings->'fields') || '["theo"]'::jsonb)
        WHERE jsonb_typeof(settings->'fields') = 'array' AND NOT settings->'fields' ? 'theo'
          AND ((jsonb_typeof(settings->'topics') = 'array' AND settings->'topics' ? 'phil.rel')
            OR (settings->'fields' ? 'phil' AND NOT EXISTS (
                  SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(settings->'topics') = 'array' THEN settings->'topics' ELSE '[]'::jsonb END) t
                   WHERE t LIKE 'phil.%')))`,
      `UPDATE users SET settings = jsonb_set(settings, '{topics}',
          (SELECT coalesce(jsonb_agg(CASE WHEN t = 'phil.rel' THEN 'theo.rel' ELSE t END), '[]'::jsonb) FROM jsonb_array_elements_text(settings->'topics') t))
        WHERE jsonb_typeof(settings->'topics') = 'array' AND settings->'topics' ? 'phil.rel'`,
      `UPDATE user_models um SET model = jsonb_set(um.model, '{fields}', um.model->'fields' || '["theo"]'::jsonb)
        FROM users u WHERE u.id = um.user_id AND u.settings->'fields' ? 'theo'
          AND jsonb_typeof(um.model->'fields') = 'array' AND NOT um.model->'fields' ? 'theo'`,
      `UPDATE user_models SET model = jsonb_set(model #- '{topics,phil.rel}', '{topics,theo.rel}', model->'topics'->'phil.rel')
        WHERE jsonb_typeof(model->'topics') = 'object' AND model->'topics' ? 'phil.rel' AND NOT model->'topics' ? 'theo.rel'`,
      `UPDATE user_models SET model = jsonb_set(model, '{muteTopics}',
          (SELECT coalesce(jsonb_agg(CASE WHEN t = 'phil.rel' THEN 'theo.rel' ELSE t END), '[]'::jsonb) FROM jsonb_array_elements_text(model->'muteTopics') t))
        WHERE jsonb_typeof(model->'muteTopics') = 'array' AND model->'muteTopics' ? 'phil.rel'`,
      `UPDATE papers SET topics = array_replace(topics, 'phil.rel', 'theo.rel') WHERE 'phil.rel' = ANY(topics)`,
    ],
  },
  {
    // Humanities scholarship ages over months, not weeks. age_scale slows a
    // paper's clock for recency windows, ranking and pruning; a trigger keeps
    // it in step with the paper's field.
    version: 5,
    statements: [
      `ALTER TABLE papers ADD COLUMN IF NOT EXISTS age_scale smallint NOT NULL DEFAULT 1`,
      `CREATE OR REPLACE FUNCTION papers_age_scale() RETURNS trigger LANGUAGE plpgsql AS $fn$
       BEGIN
         NEW.age_scale := CASE WHEN split_part(NEW.topics[1], '.', 1) IN ('hist', 'lit', 'phil', 'theo', 'arts') THEN 8 ELSE 1 END;
         RETURN NEW;
       END
       $fn$`,
      `DROP TRIGGER IF EXISTS papers_age_scale_trg ON papers`,
      `CREATE TRIGGER papers_age_scale_trg BEFORE INSERT OR UPDATE OF topics ON papers FOR EACH ROW EXECUTE FUNCTION papers_age_scale()`,
      `UPDATE papers SET age_scale = 8 WHERE split_part(topics[1], '.', 1) IN ('hist', 'lit', 'phil', 'theo', 'arts') AND age_scale <> 8`,
    ],
  },
];

export const LATEST_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

async function currentVersion(run: Runner): Promise<number> {
  try {
    const rows = await run(`SELECT coalesce(max(version), 0) AS v FROM schema_migrations`, []);
    return Number(rows[0]?.v ?? 0);
  } catch {
    return 0;
  }
}

export async function migrate(run: Runner): Promise<void> {
  if ((await currentVersion(run)) >= LATEST_VERSION) return;
  await run(
    `CREATE TABLE IF NOT EXISTS schema_migrations (version int PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`,
    [],
  );
  const current = await currentVersion(run);
  for (const m of MIGRATIONS) {
    if (m.version <= current) continue;
    for (const stmt of m.statements) {
      try {
        await run(stmt, []);
      } catch (err) {
        // Two cold starts racing on CREATE ... IF NOT EXISTS can collide on the
        // catalog; the statement is idempotent, so one retry settles it.
        await new Promise((r) => setTimeout(r, 400));
        await run(stmt, []);
        void err;
      }
    }
    await run(`INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING`, [m.version]);
  }
}
