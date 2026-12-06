// Serves the static site the way GitHub Pages did:
// /page -> page.html, /dir/ -> dir/index.html, /dir -> 301 /dir/, missing -> 404.html (status 404).
// Also: www and http -> https apex (301), /page/ -> /page when page.html exists (301), noindex on workers.dev.
const APEX = 'win10minutes.app';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.hostname === 'www.' + APEX || (url.protocol === 'http:' && url.hostname === APEX)) {
      url.hostname = APEX;
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
    }

    const res = await withRange(request, withCharset(await serve(request, env, url)));
    if (url.hostname.endsWith('.workers.dev')) {
      const out = new Response(res.body, res);
      out.headers.set('X-Robots-Tag', 'noindex');
      return out;
    }
    return res;
  },
};

async function serve(request, env, url) {
  const path = decodeURIComponent(url.pathname);
  // Old direct Mac downloads (too large for Worker assets); the Mac app is on the App Store now.
  if (path.startsWith('/downloads/')) {
    return Response.redirect(new URL('/', url).toString(), 301);
  }
  const tryPath = async (p) => {
    const u = new URL(url);
    u.pathname = p;
    const r = await env.ASSETS.fetch(new Request(u.toString(), request));
    return r.status === 404 ? null : r;
  };
  const redirect = (p) => {
    const u = new URL(url);
    u.pathname = p;
    return Response.redirect(u.toString(), 301);
  };

  if (path.endsWith('/')) {
    const idx = await tryPath(path + 'index.html');
    if (idx) return idx;
    const trimmed = path.replace(/\/+$/, '');
    if (trimmed && (await tryPath(trimmed + '.html'))) return redirect(trimmed);
  } else {
    const exact = await tryPath(path);
    if (exact) return exact;
    if (!/\.[a-z0-9]+$/i.test(path)) {
      const html = await tryPath(path + '.html');
      if (html) return html;
      if (await tryPath(path + '/index.html')) return redirect(path + '/');
    }
  }

  const notFound = await tryPath('/404.html');
  return new Response(notFound ? notFound.body : 'Not found', {
    status: 404,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}

// GitHub Pages sent charset=utf-8 on text files; keep that.
function withCharset(res) {
  const type = res.headers.get('content-type') || '';
  if (!/^(text\/|application\/(xml|json|javascript))/.test(type) || /charset=/i.test(type)) return res;
  const out = new Response(res.body, res);
  out.headers.set('content-type', type + '; charset=utf-8');
  return out;
}

// Safari needs byte ranges (206) to play the hero videos; GitHub Pages supported them.
async function withRange(request, res) {
  const range = request.headers.get('range');
  if (res.status !== 200) return res;
  if (!range) {
    const out = new Response(res.body, res);
    out.headers.set('accept-ranges', 'bytes');
    return out;
  }
  const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  const buf = await res.arrayBuffer();
  const size = buf.byteLength;
  let start, end;
  if (m && m[1] !== '') { start = +m[1]; end = m[2] !== '' ? Math.min(+m[2], size - 1) : size - 1; }
  else if (m && m[2] !== '') { start = Math.max(size - +m[2], 0); end = size - 1; }
  if (start === undefined || start > end || start >= size) {
    return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
  }
  const out = new Response(buf.slice(start, end + 1), { status: 206, headers: res.headers });
  out.headers.set('content-range', `bytes ${start}-${end}/${size}`);
  out.headers.set('content-length', String(end - start + 1));
  out.headers.set('accept-ranges', 'bytes');
  return out;
}
