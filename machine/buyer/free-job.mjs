// Node 20+. Run in your own private directory. Keep the saved file to recover this job.
import { randomBytes } from 'node:crypto';
import { open, readFile } from 'node:fs/promises';
const origin = 'https://batteries.kinganlogic.com';
const file = process.argv[2];
if (!file) throw Error('Usage: node free-job.mjs /private/path/bni-job.json');
let bearer;
try {
  const handle = await open(file, 'wx', 0o600);
  try { bearer = randomBytes(32).toString('hex'); await handle.writeFile(JSON.stringify({ bearer })); }
  finally { await handle.close(); }
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  bearer = JSON.parse(await readFile(file, 'utf8')).bearer;
}
if (!/^[a-f0-9]{64}$/.test(bearer)) throw Error('Invalid local job key');
const scope = { products: ['LER2938','80-548900'], inventory: { AA: 1, AAA: 2 }, tools: [] };
async function post(url, body) {
  if (new URL(url).origin !== origin) throw Error('Unexpected destination');
  const response = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.headers.get('content-type')?.includes('application/json')) throw Error('Expected JSON; HTTP '+response.status);
  const data = await response.json();
  if (!response.ok) throw Error('HTTP ' + response.status + ': ' + (data.error ?? 'request failed'));
  return data;
}
const delegation = await post('https://batteries.kinganlogic.com/readiness/api/v1/delegate', scope);
if (typeof delegation.id !== 'string') throw Error('Missing job reference');
const job = { id: delegation.id };
let state = await post('https://batteries.kinganlogic.com/readiness/api/v1/status', job);
for (let attempt = 0; attempt < 4 && ['researching','accepted'].includes(state.status); attempt++) {
  await new Promise(resolve => setTimeout(resolve, 1000));
  state = await post('https://batteries.kinganlogic.com/readiness/api/v1/status', job);
}
const result = await post('https://batteries.kinganlogic.com/readiness/api/v1/result', job);
console.log(JSON.stringify({ id: job.id, status: result.status, expiresAt: result.expiresAt, result: result.result, issues: result.issues }, null, 2));
