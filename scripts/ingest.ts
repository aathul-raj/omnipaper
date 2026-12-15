/** Manual ingest: `npm run ingest -- [seconds] [job,job]` */
import './env';
import { runIngest } from '../lib/ingest';

const seconds = Number(process.argv[2] || 120);
const only = process.argv[3]?.split(',').filter(Boolean);
runIngest({ budgetMs: seconds * 1000, force: true, only, log: (s) => console.log(s) })
  .then((r) => console.log(JSON.stringify(r, null, 2)))
  .catch((e) => console.error(e))
  .finally(() => setTimeout(() => process.exit(0), 50));
