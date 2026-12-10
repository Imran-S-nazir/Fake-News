/**
 * Telegram API relay for hosts that cannot reach api.telegram.org (connections time out, e.g. some Render/Railway
 * networks). Deploy on Cloudflare Workers (free), then set TELEGRAM_API_BASE_URL=https://<worker>.<you>.workers.dev
 * in the app. Only your bot can use it: set the Worker variable BOT_ID to the number before the ":" in your bot token
 * (that number is public; the token itself is never stored here).
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const botId = String(env.BOT_ID || '').trim();
    const allowed = botId && (url.pathname.startsWith(`/bot${botId}:`) || url.pathname.startsWith(`/file/bot${botId}:`));
    if (!allowed) return new Response('Not found', { status: 404 });
    const init = {
      method: request.method,
      headers: { 'content-type': request.headers.get('content-type') || 'application/json' },
      body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
    };
    return fetch(`https://api.telegram.org${url.pathname}${url.search}`, init);
  },
};
