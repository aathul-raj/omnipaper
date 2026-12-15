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

export function daysAgo(n: number): Date {
  return new Date(Date.now() - n * 86400_000);
}
