export type RawPaper = {
  key: string; // canonical key: arxiv:<id> | doi:<doi> | osf:<id> | openalex:<id> | epmc:<src>:<id>
  source: 'arxiv' | 'biorxiv' | 'medrxiv' | 'osf' | 'europepmc' | 'openalex';
  title: string;
  abstract: string;
  authors: string[];
  publishedAt: Date;
  topics: string[];
  rawCategories: string[];
  venue?: string | null;
  doi?: string | null;
  arxivId?: string | null;
  url: string;
  pdfUrl?: string | null;
  hfUpvotes?: number;
  hnPoints?: number;
  hnComments?: number;
  citations?: number;
};

export type JobContext = {
  deadline: number; // epoch ms by which the job must return
  state: Record<string, unknown>;
  seed: boolean; // first run on an empty index: favour breadth
};

export type JobResult = {
  state: Record<string, unknown>;
  added: number;
  note?: string;
};

export function timeLeft(ctx: { deadline: number }): number {
  return ctx.deadline - Date.now();
}

export function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Soft cap on stored papers (MAX_PAPERS). */
export function maxPapers(): number {
  return Math.max(5000, Number(process.env.MAX_PAPERS) || 45000);
}

/**
 * The humanities' share of storage. They are filled until they roughly match
 * everything else, and when the archive is full each side keeps its share.
 */
export const HUM_SHARE = 0.45;

export function daysAgo(n: number): Date {
  return new Date(Date.now() - n * 86400_000);
}
