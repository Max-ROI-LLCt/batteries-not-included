// The initial document is public and identical for every tap, including link previews.
export const ENTRY_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Open your Christmas Eve Board</title>
<style>body{margin:2rem auto;padding:0 1rem;max-width:32rem;background:#faf5e9;color:#21352a;font:18px/1.5 system-ui}</style></head>
<body><h1>Christmas Eve Board</h1><p id="message" role="status">Opening your private board…</p>
<noscript>Enable JavaScript and reopen the link from your text, or text LIST for your plan.</noscript>
<script src="/board-entry.js"></script></body></html>`;

export const ENTRY_JS = `(async function () {
  const token = location.hash.slice(1);
  history.replaceState(null, '', '/b/');
  const message = document.getElementById('message');
  const invalid = "This link doesn't work. Open the full link in your text, or text BOARD for a new one.";
  const moving = token.startsWith('m.') && token.length <= 190;
  if (!moving && token.length !== 76) { message.textContent = invalid; return; }
  try {
    const response = await fetch(moving ? '/api/board/migrate' : '/api/board/session', {
      method: 'POST', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(token)
    });
    if (response.status === 204) { location.replace('/board'); return; }
    if (response.status === 404) { message.textContent = invalid; return; }
  } catch {}
  message.textContent = 'Could not open your board. Tap the link in your text again to retry.';
})();`;
