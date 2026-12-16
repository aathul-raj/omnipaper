# Omnipaper

A reading feed for new research, from the sciences to the humanities. Omnipaper gathers fresh papers from arXiv, bioRxiv, medRxiv, OSF Preprints, Europe PMC and OpenAlex (including history, literature and language, philosophy, theology and religion, and the arts) and shows them one abstract to a screen. It learns what holds your attention from how you read, not only from what you click. Save what you mean to read into named groups, each paper with a note of up to 140 characters, follow what is gaining attention on the Trending page, and search or browse the whole archive.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FYOUR-GITHUB-USER%2Fomnipaper&project-name=omnipaper&repository-name=omnipaper&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22neon%22%2C%22productSlug%22%3A%22neon%22%2C%22protocol%22%3A%22storage%22%7D%5D)

> Before using the button, push this folder to a GitHub repository and replace `YOUR-GITHUB-USER` in the button link above with your account or organisation.

---

## Deploying

The button clones the repository into your Vercel account and provisions a **Neon Postgres** database through the Vercel Marketplace, which is what Vercel Postgres became. Neon's free plan is enough. Nothing else is required.

1. Push the project to GitHub and fix the button link as described above.
2. Click **Deploy with Vercel**. Accept the Neon database when asked, and keep the default region or choose one near you.
3. The first build creates the tables and seeds the index for up to four minutes. On later builds this step only tops the index up.
4. Open the site, create an account, and answer the three short questions.

**If the database wasn't attached** (for example, you imported the repository by hand): in the Vercel project go to **Storage → Create → Neon**, connect it to the project, then **Redeploy**. Omnipaper reads `DATABASE_URL` or `POSTGRES_URL`, whichever the integration provides, and creates its own schema on first use.

**Required:** add a `CRON_SECRET` environment variable (any long random string). Vercel then signs its cron calls and the ingest endpoint rejects everyone else; in production the endpoint refuses to run without it. It also keys the hashes used for rate limiting.

### How the index stays fresh on the free plan

On Hobby each cron job may run at most once a day, but a project may have many cron jobs. `vercel.json` therefore defines six, at 01:30, 05:30, 09:30, 13:30, 17:30 and 21:30 UTC, so the index is refreshed every four hours. The first lands shortly after arXiv's nightly announcement. `vercel.json` also turns on Fluid compute, which lets Hobby functions run for up to 300 seconds. Each cron run has a 260-second budget, enough for every source in one pass: a full run after 12 hours took 131 seconds in testing.

Between cron runs, a visit to the app while the index is more than an hour old starts a short background refresh after the response is sent, using `after()` from `next/server`. Every source keeps a cursor, so work too large for one run, such as a big bioRxiv window, continues on the next. A lock row stops two runs from overlapping.

## Local development

You need Node 20.9 or newer and any Postgres 14+.

```bash
createdb omnipaper_dev
cp .env.example .env.local          # set DATABASE_URL
npm install
npm run setup                       # creates tables and seeds the index (about 4 min)
npm run dev                         # http://localhost:3000
```

Other scripts:

| Command | What it does |
| --- | --- |
| `npm run ingest -- 120` | Run every due ingest job for up to 120 s |
| `npm run ingest -- 60 arxiv,semantic` | Run only the named jobs |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run build` | Setup or top-up, then `next build` (what Vercel runs) |

### Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` / `POSTGRES_URL` | yes (set by the Neon integration) | Postgres connection string. Neon hosts use Neon's HTTP driver; other hosts use `pg`. |
| `CRON_SECRET` | required in production | Protects `/api/cron/ingest`; also keys the IP hashes for rate limits unless `SESSION_SECRET` is set. |
| `SESSION_SECRET` | optional | A separate key for those IP hashes. |
| `OPENALEX_API_KEY` | recommended | A free key from openalex.org. With it, OpenAlex fetches 100 articles per request and covers all 16 fields every day; without it, a small shared daily allowance covers two fields per run. |
| `MAX_PAPERS` | optional | Soft cap on stored papers, default 45,000. Each paper takes about 9.5 KB with its indexes, so the default uses roughly 430 MB of Neon Free's 1 GB. Saved papers are never pruned. |
| `OMNIPAPER_SEED_MS` | optional | Build-time seeding budget, default 240,000 ms. |
| `OMNIPAPER_SKIP_SEED` | optional | Set to `1` to skip seeding during the build. |

## How the feed learns

The feed works like a short-video feed, driven by attention rather than likes, but with signals suited to reading. It is pure TypeScript with no ML runtime, so it runs inside ordinary serverless functions on the free plan.

**Signals.** For every card, the client measures how long the abstract was on screen against how long it should take *you* to read the part that was visible. Your reading pace is learned from your own reading. It also records whether you expanded the abstract, opened the paper, went to the PDF, copied a citation, saved it, wrote a note, came back to it, or dismissed it. The clock pauses when the tab is hidden or you stop interacting. Events are batched and sent with `sendBeacon`, so nothing is lost when you leave.

**Representations.**
- *Lexical:* every paper has a TF-IDF vector over stemmed words and phrases, weighted towards the title.
- *Semantic:* a latent semantic space (LSA) is learned from the corpus with a randomized SVD written in TypeScript (`lib/reco/lsa.ts`). It trains on 10,000 recent papers in seconds and is retrained as the corpus grows. It knows that "chain-of-thought", "test-time scaling" and "RLVR" belong together, even when two papers share few words. Papers are clustered in this space for retrieval.

**Your model** (`lib/reco/model.ts`) is a set of evidence that updates after every batch of events:
- long-term and session (45-minute half-life) interest profiles;
- Beta posteriors over about 70 topics, sampled with Thompson sampling so uncertain topics still get tried;
- author affinities;
- recent loved and dismissed papers, used as item-to-item anchors;
- your interests in the semantic space: loved papers grouped by closeness, so separate interests (say, exoplanets and medieval history) each keep their own centre instead of being averaged into one;
- your personal offsets to a logistic-regression ranker over 16 features, trained online on top of global weights that every reader's feedback refines.

Updates use the features as they were *before* each event, so the ranker never learns from its own answer.

**Each batch** (`lib/reco/feed.ts`):
1. Draws candidates from eight independent sources: your topics, your terms, the semantic neighbourhood of each of your interests, readers with overlapping libraries, trending papers, the newest papers in your fields, a sample from every field you follow, and a random exploration pool.
2. Scores them with exploration noise.
3. Re-ranks for diversity, so one loved paper, one topic or one author can't take over a batch (repeated authors decay, as in X's open-sourced ranker).
4. Writes a footnote saying why each paper is there.

**Breadth first.** A new reader's feed covers everything they said they read. While the model is young, every field you chose has a fair share of every batch and appears in every batch. No single topic, and no single loved paper, can take more than its share. The best papers of each field and topic are always kept on the shortlist, so one onboarding pick or one long read can't tilt the whole feed. As evidence accumulates, over roughly twenty batches, the shares relax until the ranking alone decides. Learning runs from the first card throughout; early on it decides *which* papers fill each field's share, and later *how large* each share is. Neighbouring cards come from different fields where possible.

Exploration adapts to engagement. If you keep scrolling past everything, batches widen and take more risks until something lands. Once something does, the feed narrows towards it.

**Design notes.** The approach follows what current large feeds do, scaled to a free serverless plan. Like X's open-sourced *For You* ranker, it predicts engagement from a reader's recent history, counts explicit negative actions against a paper, and decays repeated authors. Like multi-interest retrieval (MIND, ComiRec, SPARC), it keeps several interest centres per reader. Dwell time is judged against each abstract's length and your own reading pace, the same correction duration-aware rewards make for video length. Large generative recommenders (OneRec) and transformer rankers need GPU training on billions of interactions, so they don't fit here. Neural paper embeddings such as SPECTER2 would sharpen the semantic space, but need either a model runtime too large for a free function or an outside API.

**Evaluation.** The ranker was tuned against simulated readers whose real taste was hidden from their onboarding answers: diffusion models plus protein design, LLM reasoning, and exoplanets. Each reader lingered on abstracts that matched and skipped the rest in one or two seconds, on the real index. Averaged over four runs, the two broader tastes went from a 2.6–4.5% base rate to 50–85% of each batch within two to four batches of eight. For the narrowest taste, every exoplanet paper in the index (a 1.7% base rate) was found. A second simulation checks breadth. A reader who chose computer science, biology and physics, and whose single onboarding pick was a biology paper, now gets about a third of each batch from every field from the first batch onwards. Before breadth-first composition, the same reader got about 80% biology. A third simulation gives readers two unrelated hidden interests. With one average taste vector, a reader who liked robotics and immunology got a 10 : 29 split of matching papers, and both interests appeared together in 3 of 8 later batches. With multi-interest modelling the split is 22 : 21, both appear in 5 of 8 batches, and single-interest results are unchanged.

You can see and edit what the model believes in **Settings → What Omnipaper has learned**: topic affinities, recurring threads (click one to forget it), authors you return to, and muted topics and authors. **Reset recommendations** keeps your library and starts the model again.

## Trending

Attention combines Hugging Face daily-paper upvotes, Hacker News points and comments, citations (capped, so old classics don't dominate), and saves, opens and dismissals on Omnipaper. Hourly snapshots give each paper a *trend score*: attention gained over the last 48 hours, discounted by age. New papers that are taking off therefore outrank old papers that are merely popular. There are three views:
- **In your fields** blends trend with your personal relevance.
- **Everywhere** is the raw ranking.
- **Just in** shows papers from the last three days, ordered by fit.

## Search

Search covers titles, abstracts and author names, with quotes for phrases, a minus sign to exclude, and direct lookup of arXiv ids and DOIs. Results can be narrowed to a field and sorted by best match or newest. A query that names a field or topic ("theology", "machine learning", "dark matter") also offers that topic. With no query, the page is a directory of every field and topic in the archive with paper counts; any topic opens as a newest-first list. Results open in the reader and can be saved, noted or dismissed like anywhere else.

Search feeds the recommender:
- A query adds its words to your session interests strongly and to your long-term ones faintly, so the next batches of the feed lean towards it. In a simulation, searching "CRISPR gene editing" took a new reader's next batch of eight from no CRISPR papers to about two.
- A topic you browse, or one a query names, gains a little weight.
- Papers opened or saved from search results become anchors for similar papers, and count towards topics and authors.
- They train only your own ranker, at half weight. The query, not the ranker, picked them, so they would skew the ranking shared by everyone.
- Lookups of arXiv ids and DOIs say nothing about taste and are ignored.

## Sources

| Source | What is taken |
| --- | --- |
| arXiv | Daily announcement feeds for every archive, via `rss.arxiv.org`, including history and philosophy of physics and history of mathematics. The API is used for id lookups and the first backfill. |
| bioRxiv, medRxiv | Recent first versions, paged by date window. |
| OSF Preprints | PsyArXiv, SocArXiv, EdArXiv. |
| Europe PMC | Other preprint servers, plus the most-cited recent open-access journal articles. |
| OpenAlex | Sciences and social sciences: highly cited recent open-access articles, rotating through fields. Humanities (history, archaeology and classics, literature and linguistics, philosophy, religious studies, art, music, film and museums): articles from core journals, newest first, since citations come too slowly to rank new work there. Theology: articles from about fifty established theology, biblical-studies and church-history journals, picked by hand because few theology journals are among those OpenAlex marks as core. English only, checked against the text as well as the metadata. |
| Hugging Face, Hacker News | Attention signals for papers already in the index, plus new papers from HF daily papers. |

**Balancing the humanities.** arXiv alone adds about a thousand papers a day, and humanities journals publish far less, so the humanities have their own job (`runHumanities` in `lib/ingest/sources/openalex.ts`). Each field takes its newest articles, then pages back through the last fifteen months, one page per field in turn, until the humanities roughly match the rest of the archive. When the archive reaches `MAX_PAPERS`, each side keeps at least its share (45% for the humanities) and the oldest papers go first within each side. From an archive of 7,000 science papers, one cron run added about 7,100 humanities papers in 35 seconds: 1,300 to 1,700 per field.

Humanities scholarship stays current for months rather than days, so humanities papers age eight times more slowly (`papers.age_scale`, kept by a trigger) in the feed's recency windows, its freshness feature, onboarding and pruning. A history article from four months ago competes like a science paper from two weeks ago. The semantic space reserves 40% of its training sample for them. In simulation, a reader who chose only humanities fields gets about 90% humanities, spread evenly across their fields, with a median paper age of six days. A reader of computer science and history gets an even split, and a science-only reader sees a humanities paper only as occasional exploration.

Duplicates across sources are merged by DOI, arXiv id and normalised title. ChemRxiv is not included: its API sits behind a bot challenge that blocks server-side requests.

## Accounts and security

**Passwords and sessions**
- Accounts are a username and password; there are no third-party sign-ins. Passwords are hashed with scrypt (N=2¹⁵). Weak, common and username-containing passwords are refused.
- Sessions are random 256-bit tokens, stored only as SHA-256 hashes, in an `HttpOnly`, `SameSite=Lax` cookie (`__Host-` prefixed on Vercel) with a 30-day sliding expiry. A reader keeps at most 20 sessions. Changing the password signs out every other session.
- Sign-in is rate-limited per username and per IP, and unknown usernames take as long to reject as wrong passwords. Re-entering the password to change it or delete the account has the same lockout, so a borrowed session can't guess it.
- After signing in, only same-site paths are followed (`//host`, `/\host`, `/..//host` and control characters are refused).

**Requests**
- JSON API routes refuse cross-site requests three ways: the `SameSite` cookie; `Origin` and `Sec-Fetch-Site` checks on anything that changes state; and request bodies must be JSON, which a form on another site cannot send. Server actions get Next.js's own origin check.
- Every reader has per-minute limits on API requests, counted in Postgres so they hold across serverless instances (`lib/ratelimit.ts`).
- The cron endpoint requires `CRON_SECRET` in production, compared in constant time.

**Pages**
- Every page gets a Content-Security-Policy with a fresh nonce from `proxy.ts`, so only the app's own scripts run (no `'unsafe-inline'` scripts). API responses get `default-src 'none'`. HSTS, frame denial, `nosniff` and a same-origin opener policy are set everywhere.
- Abstracts are escaped before typesetting, and KaTeX runs with `trust: false`.
- Links from paper metadata are kept only if they are plain `http(s)` URLs, at ingest and again before display.

**Data**
- Nothing one reader does is visible to another. Collaborative suggestions, "readers who saved this" and save counts appear only when at least three other readers stand behind them, so they can't single out one person's library.
- A reader's actions count once per paper towards the shared ranking weights and the public counters. Each reader can also make only so many shared updates a day. Replaying events can't push a paper up the trending list or skew everyone's feed.
- Words from papers and searches are stored in prototype-free maps, so terms like `constructor` can't corrupt a reader's model.
- IP addresses are never stored; rate limits key on a keyed hash of them. Raw reading events are kept for 45 days.
- Responses from outside sources are size-capped, and API keys are removed from stored error messages.
- Deleting an account removes the library, notes, groups, reading history, model, sessions and rate-limit records.

## Project layout

```
app/                 routes (App Router)
  (auth)/            sign in, sign up, server actions
  (app)/             feed, trending, library, search, paper, settings
  welcome/           three-step onboarding
  api/               feed, events, saves, collections, dismiss, export, cron …
components/          client components (feed, reader, save popover, library …)
lib/
  ingest/            sources, de-duplication, scheduler, trending
  reco/              model, features, learning, ranking, LSA, semantic index
  auth.ts db.ts migrate.ts taxonomy.ts text.ts tex.ts …
scripts/             setup (build-time seeding) and manual ingest
```

Type is set in Newsreader and IBM Plex Mono; icons are from Phosphor. TeX in titles and abstracts is typeset on the server with KaTeX.
