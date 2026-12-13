
const GAMEBANANA_API = 'https://gamebanana.com/apiv11';
const ROBLOX_GAME_ID = '2879';
const SEARCH_PAGE_SIZE = 15;
const SEARCH_FIELDS = '_idRow,_sName,_sProfileUrl,_aPreviewMedia,_aSubmitter,_aRootCategory,_aSubCategory,_bIsNsfw,_bHasContentRatings,_tsDateAdded';
const DETAIL_FIELDS = '_idRow,_sName,_sProfileUrl,_sText,_aFiles,_aSubmitter,_bIsNsfw,_sVersion';
const MAX_DOWNLOAD_BYTES = 60 * 1024 * 1024;

function getCorsHeaders(request, env) {
  const requestOrigin = request.headers.get('Origin') || '';
  const configured = String(env.CORS_ALLOW_ORIGIN || '*')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean);

  const wildcard = configured.includes('*');
  const allowed = wildcard || !requestOrigin || configured.includes(requestOrigin);
  const origin = wildcard || !requestOrigin ? '*' : allowed ? requestOrigin : '';

  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Accept, Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

function jsonResponse(data, status, corsHeaders, extraHeaders = {}) {
  const headers = new Headers(corsHeaders);

  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', 'no-store');

  for (const [name, value] of Object.entries(extraHeaders)) {
    headers.set(name, value);
  }

  return new Response(JSON.stringify(data), {
    status,
    headers
  });
}

function isValidSearchPayload(data) {
  return Boolean(
    data &&
    typeof data === 'object' &&
    !Array.isArray(data) &&
    Array.isArray(data._aRecords) &&
    data._aMetadata &&
    typeof data._aMetadata === 'object' &&
    !Array.isArray(data._aMetadata)
  );
}

async function fetchGameBananaJson(url, cacheTtl) {
  const upstream = await fetch(url, {
    method: 'GET',
    redirect: 'follow',
    headers: {
      Accept: 'application/json',
      'User-Agent': 'Cursor-Studio-GameBanana-Proxy/1.0'
    },
    cf: {
      cacheEverything: true,
      cacheTtl
    }
  });

  if (!upstream.ok) {
    throw new Response(
      JSON.stringify({
        error: `GameBanana respondeu HTTP ${upstream.status}.`
      }),
      {
        status: upstream.status,
        headers: {
          'Content-Type': 'application/json; charset=utf-8'
        }
      }
    );
  }

  const text = await upstream.text();

  if (!text.trim()) {
    throw new Error('A API retornou uma resposta vazia.');
  }

  let data;

  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('A API retornou JSON inválido.');
  }

  return data;
}

async function handleSearch(url, corsHeaders) {
  const query = (url.searchParams.get('q') || 'cursor').trim();

  const pageValue = Number.parseInt(
    url.searchParams.get('page') || '1',
    10
  );

  const page = Number.isInteger(pageValue)
    ? Math.min(Math.max(pageValue, 1), 500)
    : 1;

  if (!query || query.length > 80) {
    return jsonResponse(
      { error: 'Informe um termo de busca com até 80 caracteres.' },
      400,
      corsHeaders
    );
  }

  const upstreamUrl = new URL(
    `${GAMEBANANA_API}/Util/Search/Results`
  );

  upstreamUrl.searchParams.set('_sSearchString', query);
  upstreamUrl.searchParams.set('_idGameRow', ROBLOX_GAME_ID);
  upstreamUrl.searchParams.set('_sModelName', 'Mod');
  upstreamUrl.searchParams.set('_nPage', String(page));
  upstreamUrl.searchParams.set('_nPerpage', String(SEARCH_PAGE_SIZE));
  upstreamUrl.searchParams.set('_csvProperties', SEARCH_FIELDS);

  try {
    const data = await fetchGameBananaJson(upstreamUrl, 60);

    if (!isValidSearchPayload(data)) {
      return jsonResponse(
        {
          error: 'A resposta de busca do GameBanana não possui o formato esperado.'
        },
        502,
        corsHeaders
      );
    }

    return jsonResponse(
      data,
      200,
      corsHeaders,
      { 'X-GameBanana-Status': 'ok' }
    );
  } catch (error) {
    if (error instanceof Response) {
      const detail = await error.json().catch(() => ({}));

      return jsonResponse(
        detail,
        error.status,
        corsHeaders,
        { 'X-GameBanana-Status': 'error' }
      );
    }

    return jsonResponse(
      {
        error: error.message || 'Falha ao consultar o GameBanana.'
      },
      502,
      corsHeaders,
      { 'X-GameBanana-Status': 'error' }
    );
  }
}

async function handleItem(id, corsHeaders) {
  const upstreamUrl = new URL(
    `${GAMEBANANA_API}/Mod/${id}`
  );

  upstreamUrl.searchParams.set(
    '_csvProperties',
    DETAIL_FIELDS
  );

  try {
    const data = await fetchGameBananaJson(upstreamUrl, 180);

    const valid =
      data &&
      typeof data === 'object' &&
      !Array.isArray(data) &&
      Number(data._idRow) === Number(id) &&
      Array.isArray(data._aFiles);

    if (!valid) {
      return jsonResponse(
        {
          error: 'A resposta da publicação não possui o formato esperado.'
        },
        502,
        corsHeaders
      );
    }

    if (data._bIsNsfw === true) {
      return jsonResponse(
        {
          error: 'Esta publicação está marcada como conteúdo adulto.'
        },
        403,
        corsHeaders
      );
    }

    return jsonResponse(
      data,
      200,
      corsHeaders,
      { 'X-GameBanana-Status': 'ok' }
    );
  } catch (error) {
    if (error instanceof Response) {
      const detail = await error.json().catch(() => ({}));

      return jsonResponse(
        detail,
        error.status,
        corsHeaders,
        { 'X-GameBanana-Status': 'error' }
      );
    }

    return jsonResponse(
      {
        error: error.message || 'Falha ao consultar a publicação.'
      },
      502,
      corsHeaders,
      { 'X-GameBanana-Status': 'error' }
    );
  }
}

async function handleDownload(id, corsHeaders) {
  const downloadUrl = `https://gamebanana.com/dl/${id}`;

  let upstream;

  try {
    upstream = await fetch(downloadUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': 'Cursor-Studio-GameBanana-Proxy/1.0'
      }
    });
  } catch {
    return jsonResponse(
      {
        error: 'Não foi possível baixar o arquivo do GameBanana.'
      },
      502,
      corsHeaders
    );
  }

  const finalUrl = new URL(upstream.url || downloadUrl);

  if (
    !(
      finalUrl.hostname === 'gamebanana.com' ||
      finalUrl.hostname.endsWith('.gamebanana.com')
    )
  ) {
    return jsonResponse(
      {
        error: 'O destino do download não pertence ao GameBanana.'
      },
      502,
      corsHeaders
    );
  }

  if (!upstream.ok || !upstream.body) {
    return jsonResponse(
      {
        error: `O download respondeu HTTP ${upstream.status}.`
      },
      upstream.status || 502,
      corsHeaders
    );
  }

  const contentLength = Number(
    upstream.headers.get('Content-Length') || 0
  );

  if (contentLength > MAX_DOWNLOAD_BYTES) {
    return jsonResponse(
      {
        error: 'O arquivo excede o limite de 60 MB para importação.'
      },
      413,
      corsHeaders
    );
  }

  const headers = new Headers(corsHeaders);

  headers.set(
    'Content-Type',
    upstream.headers.get('Content-Type') ||
    'application/octet-stream'
  );

  headers.set(
    'Content-Disposition',
    upstream.headers.get('Content-Disposition') ||
    'attachment'
  );

  headers.set('Cache-Control', 'private, no-store');

  if (contentLength) {
    headers.set('Content-Length', String(contentLength));
  }

  return new Response(upstream.body, {
    status: 200,
    headers
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const corsHeaders = getCorsHeaders(request, env);

    if (url.pathname.startsWith('/api/')) {
      if (!corsHeaders['Access-Control-Allow-Origin']) {
        return jsonResponse(
          { error: 'Origem não autorizada.' },
          403,
          corsHeaders
        );
      }

      if (request.method === 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: corsHeaders
        });
      }

      if (request.method !== 'GET') {
        return jsonResponse(
          { error: 'Método não permitido.' },
          405,
          corsHeaders,
          { Allow: 'GET, OPTIONS' }
        );
      }

      if (url.pathname === '/api/marketplace/search') {
        return handleSearch(url, corsHeaders);
      }

      const itemMatch = url.pathname.match(
        /^\/api\/marketplace\/items\/(\d+)$/
      );

      if (itemMatch) {
        return handleItem(itemMatch[1], corsHeaders);
      }

      const downloadMatch = url.pathname.match(
        /^\/api\/marketplace\/downloads\/(\d+)$/
      );

      if (downloadMatch) {
        return handleDownload(downloadMatch[1], corsHeaders);
      }

      return jsonResponse(
        { error: 'Endpoint não encontrado.' },
        404,
        corsHeaders
      );
    }

    return env.ASSETS.fetch(request);
  }
};
