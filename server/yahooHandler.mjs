// Shared Yahoo Finance proxy handler used by both Vite dev/preview middleware and Vercel Serverless Functions.

const YAHOO_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept': 'application/json,text/plain,*/*',
};

const QUOTE_FIELDS = [
  'regularMarketPrice',
  'regularMarketChange',
  'regularMarketChangePercent',
  'regularMarketVolume',
  'marketCap',
  'regularMarketOpen',
  'regularMarketDayHigh',
  'regularMarketDayLow',
  'fiftyTwoWeekHigh',
  'fiftyTwoWeekLow',
  'fiftyDayAverage',
  'twoHundredDayAverage',
  'trailingPE',
  'forwardPE',
  'epsTrailingTwelveMonths',
  'dividendYield',
  'longName',
  'shortName',
  'exchangeName',
  'fullExchangeName',
  'quoteType',
  'currency',
  'regularMarketPreviousClose',
].join(',');

const ALLOWED_SEARCH_TYPES = new Set(['EQUITY', 'ETF', 'MUTUALFUND', 'CRYPTOCURRENCY', 'INDEX']);

let cachedAuth = null; // { cookie: string, crumb: string, expiresAt: number }
let authInFlight = null;

async function refreshYahooAuth() {
  if (authInFlight) return authInFlight;
  authInFlight = (async () => {
    try {
      const r1 = await fetch('https://fc.yahoo.com', {
        headers: YAHOO_HEADERS,
        signal: AbortSignal.timeout(6000),
      });
      const setCookie = r1.headers.get('set-cookie');
      const cookie = setCookie ? setCookie.split(';')[0] : '';
      if (!cookie) throw new Error('No session cookie from fc.yahoo.com');

      const r2 = await fetch('https://query1.finance.yahoo.com/v1/test/getcrumb', {
        headers: { ...YAHOO_HEADERS, Cookie: cookie },
        signal: AbortSignal.timeout(6000),
      });
      if (!r2.ok) throw new Error(`Crumb fetch failed: ${r2.status}`);
      const crumb = (await r2.text()).trim();
      if (!crumb || crumb.startsWith('<')) throw new Error('Invalid crumb received');

      cachedAuth = {
        cookie,
        crumb,
        expiresAt: Date.now() + 20 * 60 * 1000, // 20 minutes
      };
      return cachedAuth;
    } finally {
      authInFlight = null;
    }
  })();
  return authInFlight;
}

async function getYahooAuth(forceRefresh = false) {
  if (!forceRefresh && cachedAuth && Date.now() < cachedAuth.expiresAt) {
    return cachedAuth;
  }
  return refreshYahooAuth();
}

function mapV7Quote(q) {
  const price = q.regularMarketPrice ?? 0;
  const prev = q.regularMarketPreviousClose ?? price;
  const change = parseFloat((q.regularMarketChange ?? (price - prev)).toFixed(2));
  const changePercent = parseFloat((q.regularMarketChangePercent ?? (prev ? (change / prev) * 100 : 0)).toFixed(2));

  return {
    symbol: q.symbol,
    price: parseFloat(price.toFixed(2)),
    change,
    changePercent,
    volume: q.regularMarketVolume ?? 0,
    marketCap: q.marketCap ?? 0,
    high: q.regularMarketDayHigh ?? price,
    low: q.regularMarketDayLow ?? price,
    open: q.regularMarketOpen ?? price,
    prevClose: parseFloat(prev.toFixed(2)),
    peRatio: typeof q.trailingPE === 'number' ? parseFloat(q.trailingPE.toFixed(1)) : 0,
    forwardPE: typeof q.forwardPE === 'number' ? parseFloat(q.forwardPE.toFixed(1)) : 0,
    eps: typeof q.epsTrailingTwelveMonths === 'number' ? parseFloat(q.epsTrailingTwelveMonths.toFixed(2)) : 0,
    dividendYield: typeof q.dividendYield === 'number' ? parseFloat(q.dividendYield.toFixed(2)) : 0,
    fiftyDayAvg: typeof q.fiftyDayAverage === 'number' ? parseFloat(q.fiftyDayAverage.toFixed(2)) : 0,
    twoHundredDayAvg: typeof q.twoHundredDayAverage === 'number' ? parseFloat(q.twoHundredDayAverage.toFixed(2)) : 0,
    high52w: q.fiftyTwoWeekHigh ?? price,
    low52w: q.fiftyTwoWeekLow ?? price,
    name: q.longName ?? q.shortName ?? q.symbol,
    exchange: q.fullExchangeName ?? q.exchangeName ?? '',
    quoteType: q.quoteType ?? 'EQUITY',
    currency: q.currency ?? 'USD',
    lastUpdated: Date.now(),
  };
}

function mapV8ChartToQuote(symbol, data) {
  const result = data?.chart?.result?.[0];
  if (!result?.meta) return null;
  const meta = result.meta;
  const q0 = result.indicators?.quote?.[0];

  const price = meta.regularMarketPrice ?? meta.previousClose ?? 0;
  if (!price) return null;
  const prev = meta.chartPreviousClose ?? meta.previousClose ?? price;
  const change = parseFloat((meta.fulldayChange ?? (price - prev)).toFixed(2));
  const changePercent = parseFloat(
    (meta.regularMarketChangePercent ?? (prev ? (change / prev) * 100 : 0)).toFixed(2)
  );

  return {
    symbol,
    price: parseFloat(price.toFixed(2)),
    change,
    changePercent,
    volume: meta.regularMarketVolume ?? q0?.volume?.[0] ?? 0,
    marketCap: meta.marketCap ?? 0,
    high: meta.regularMarketDayHigh ?? q0?.high?.[0] ?? price,
    low: meta.regularMarketDayLow ?? q0?.low?.[0] ?? price,
    open: meta.regularMarketOpen ?? q0?.open?.[0] ?? price,
    prevClose: parseFloat(prev.toFixed(2)),
    peRatio: meta.trailingPE ?? 0,
    forwardPE: 0,
    eps: meta.trailingEps ?? 0,
    dividendYield: 0,
    fiftyDayAvg: 0,
    twoHundredDayAvg: 0,
    high52w: meta.fiftyTwoWeekHigh ?? price,
    low52w: meta.fiftyTwoWeekLow ?? price,
    name: meta.longName ?? meta.shortName ?? symbol,
    exchange: meta.fullExchangeName ?? meta.exchangeName ?? '',
    quoteType: meta.instrumentType ?? 'EQUITY',
    currency: meta.currency ?? 'USD',
    lastUpdated: Date.now(),
  };
}

export async function fetchYahooChart(symbol, range = '1mo') {
  const safeRange = ['1d', '5d', '1mo', '3mo', '6mo', '1y'].includes(range) ? range : '1mo';
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=${safeRange}&includePrePost=false`;
  const res = await fetch(url, {
    headers: YAHOO_HEADERS,
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`Yahoo chart ${symbol} returned ${res.status}`);
  }
  return res.json();
}

export async function searchYahooSymbols(query) {
  const clean = (query || '').trim();
  if (!clean) return [];
  const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(clean)}&quotesCount=12&newsCount=0`;
  const res = await fetch(url, {
    headers: YAHOO_HEADERS,
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) {
    throw new Error(`Yahoo search returned ${res.status}`);
  }
  const json = await res.json();
  const rows = Array.isArray(json?.quotes) ? json.quotes : [];
  return rows
    .filter(q => q?.symbol && ALLOWED_SEARCH_TYPES.has(q.quoteType || 'EQUITY'))
    .slice(0, 10)
    .map(q => ({
      symbol: q.symbol,
      name: q.longname || q.shortname || q.symbol,
      exchange: q.exchDisp || q.exchange || '',
      quoteType: q.quoteType || 'EQUITY',
      sector: q.sectorDisp || q.sector || q.industryDisp || q.industry || (q.quoteType === 'ETF' ? 'ETF' : q.quoteType === 'CRYPTOCURRENCY' ? 'Crypto' : 'Market Equity'),
    }));
}

export async function fetchYahooQuotes(symbols) {
  const cleanSymbols = [...new Set(symbols.map(s => s.trim()).filter(Boolean))];
  if (cleanSymbols.length === 0) return { source: 'empty', quotes: {} };

  // Primary: batch v7/finance/quote with cookie + crumb
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const auth = await getYahooAuth(attempt > 0);
      const url = `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(cleanSymbols.join(','))}&fields=${QUOTE_FIELDS}&crumb=${encodeURIComponent(auth.crumb)}`;
      const res = await fetch(url, {
        headers: { ...YAHOO_HEADERS, Cookie: auth.cookie },
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 401 || res.status === 403) {
        cachedAuth = null;
        continue;
      }
      if (!res.ok) break;
      const json = await res.json();
      const rows = json?.quoteResponse?.result;
      if (Array.isArray(rows) && rows.length > 0) {
        const quotes = {};
        for (const q of rows) {
          if (q?.symbol && typeof q.regularMarketPrice === 'number') {
            quotes[q.symbol] = mapV7Quote(q);
          }
        }
        if (Object.keys(quotes).length > 0) {
          return { source: 'yahoo-v7', quotes };
        }
      }
    } catch {
      cachedAuth = null;
    }
  }

  // Fallback: parallel v8/finance/chart?range=1d per symbol (no crumb required)
  const quotes = {};
  const entries = await Promise.allSettled(
    cleanSymbols.map(async (sym) => {
      const data = await fetchYahooChart(sym, '1d');
      return mapV8ChartToQuote(sym, data);
    })
  );
  for (const item of entries) {
    if (item.status === 'fulfilled' && item.value) {
      quotes[item.value.symbol] = item.value;
    }
  }
  return { source: 'yahoo-v8', quotes };
}

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');
  res.end(JSON.stringify(payload));
}

export function attachYahooMiddleware(middlewares) {
  middlewares.use('/api/yahoo/quotes', async (req, res, next) => {
    if (req.method !== 'GET') return next();
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const raw = url.searchParams.get('symbols') || '';
      const symbols = raw.split(',').map(s => s.trim()).filter(Boolean);
      const data = await fetchYahooQuotes(symbols);
      sendJson(res, 200, data);
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : 'Failed to fetch quotes', quotes: {} });
    }
  });

  middlewares.use('/api/yahoo/chart', async (req, res, next) => {
    if (req.method !== 'GET') return next();
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const symbol = (url.searchParams.get('symbol') || '').trim();
      const range = (url.searchParams.get('range') || '1mo').trim();
      if (!symbol) return sendJson(res, 400, { error: 'Missing symbol' });
      const data = await fetchYahooChart(symbol, range);
      sendJson(res, 200, data);
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : 'Failed to fetch chart' });
    }
  });

  middlewares.use('/api/yahoo/search', async (req, res, next) => {
    if (req.method !== 'GET') return next();
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const q = (url.searchParams.get('q') || '').trim();
      if (!q) return sendJson(res, 200, { results: [] });
      const results = await searchYahooSymbols(q);
      sendJson(res, 200, { results });
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : 'Search failed', results: [] });
    }
  });
}
