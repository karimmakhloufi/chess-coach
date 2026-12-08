// Production coach backend: forwards the browser's Claude API requests and adds the API key,
// which never reaches the browser. Everything else (prompts, Stockfish checks, fact check)
// runs in the browser. An Edge Function, because Netlify's serverless functions stop streams
// after 10 s and a coach answer streams for longer.
//
// Set the key in Netlify: Site configuration → Environment variables → ANTHROPIC_API_KEY.

declare const Netlify: { env: { get(name: string): string | undefined } };

const MODEL = 'claude-sonnet-5-5';
const EFFORT = 'low';

export default async (req: Request): Promise<Response> => {
  const url = new URL(req.url);
  // The SDK posts to <baseURL>/v1/messages (with ?beta=true for beta features).
  const path = url.pathname.replace(/^\/api\/coach/, '');
  if (req.method !== 'POST' || path !== '/v1/messages') return new Response('Not found', { status: 404 });

  // Locked to the setup the app uses (Sonnet, low effort; see DEFAULT_MODEL in
  // src/lib/coach/providers.ts), so the key can't be spent on anything pricier.
  const body = await req.text();
  let request: { model?: unknown; output_config?: { effort?: unknown } };
  try {
    request = JSON.parse(body);
  } catch {
    return new Response('Bad request', { status: 400 });
  }
  if (request.model !== MODEL || request.output_config?.effort !== EFFORT) {
    return new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: `Only ${MODEL} at ${EFFORT} effort is allowed.` } }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }

  const headers = new Headers({
    'content-type': 'application/json',
    'x-api-key': Netlify.env.get('ANTHROPIC_API_KEY') ?? '',
    'anthropic-version': req.headers.get('anthropic-version') ?? '2023-06-01',
  });
  const beta = req.headers.get('anthropic-beta');
  if (beta) headers.set('anthropic-beta', beta);

  const res = await fetch(`https://api.anthropic.com${path}${url.search}`, {
    method: 'POST',
    headers,
    body,
  });
  // Stream the answer back as is.
  return new Response(res.body, {
    status: res.status,
    headers: { 'content-type': res.headers.get('content-type') ?? 'application/json' },
  });
};

export const config = { path: '/api/coach/*' };
