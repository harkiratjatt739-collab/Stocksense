// Real Stock Data Service — Yahoo Finance via local Vite / Vercel API proxy,
// with CORS proxy fallback for pure static hosting.

export interface LiveQuote {
  symbol: string;
  price: number;
  change: number;
  changePercent: number;
  volume: number;
  marketCap: number;
  high: number;
  low: number;
  open: number;
  prevClose: number;
  peRatio: number;
  forwardPE?: number;
  eps: number;
  dividendYield?: number;
  fiftyDayAvg?: number;
  twoHundredDayAvg?: number;
  high52w: number;
  low52w: number;
  name: string;
  exchange: string;
  quoteType?: string;
  currency: string;
  lastUpdated: number; // timestamp ms
}

export interface OHLCBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface StockSearchResult {
  symbol: string;
  name: string;
  exchange: string;
  quoteType: string;
  sector: string;
}

export const MARKET_INDEX_YAHOO_MAP: Record<string, { yahooSymbol: string; prefix?: string; decimals?: number }> = {
  SPX:  { yahooSymbol: '^GSPC', decimals: 2 },
  COMP: { yahooSymbol: '^IXIC', decimals: 2 },
  DJI:  { yahooSymbol: '^DJI', decimals: 2 },
  BTC:  { yahooSymbol: 'BTC-USD', prefix: '$', decimals: 0 },
  GC:   { yahooSymbol: 'GC=F', prefix: '$', decimals: 0 },
  VIX:  { yahooSymbol: '^VIX', decimals: 2 },
};

// ─── CORS proxy fallback chain (for pure static hosting) ─────────────────────
const PROXIES = [
  (url: string) => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
  (url: string) => `https://corsproxy.io/?${encodeURIComponent(url)}`,
  (url: string) => `https://api.cors.lol/?${url}`,
];

async function fetchWithProxies(targetUrl: string, timeout = 8000): Promise<any> {
  for (const proxy of PROXIES) {
    try {
      const proxyUrl = proxy(targetUrl);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeout);
      const res = await fetch(proxyUrl, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) continue;
      const json = await res.json();
      return json;
    } catch {
      continue;
    }
  }
  return null;
}

function parseV8ChartQuote(symbol: string, data: any): LiveQuote | null {
  const result = data?.chart?.result?.[0];
  if (!result?.meta) return null;
  const meta = result.meta;
  const q0 = result.indicators?.quote?.[0];

  const price = meta.regularMarketPrice ?? meta.previousClose ?? 0;
  if (!price) return null;
  const prev = meta.chartPreviousClose ?? meta.previousClose ?? price;
  const change = parseFloat((meta.fulldayChange ?? (price - prev)).toFixed(2));
  const changePct = parseFloat(
    (meta.regularMarketChangePercent ?? (prev ? (change / prev) * 100 : 0)).toFixed(2)
  );

  return {
    symbol,
    price: parseFloat(price.toFixed(2)),
    change,
    changePercent: changePct,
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

// ─── Global ticker search ─────────────────────────────────────────────────────
export async function searchStocks(query: string): Promise<StockSearchResult[]> {
  const clean = query.trim();
  if (!clean) return [];

  try {
    const res = await fetch(`/api/yahoo/search?q=${encodeURIComponent(clean)}`, {
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const json = await res.json();
      if (Array.isArray(json?.results)) {
        return json.results as StockSearchResult[];
      }
    }
  } catch {
    // Fall back to CORS proxy chain
  }

  const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(clean)}&quotesCount=10&newsCount=0`;
  const data = await fetchWithProxies(url, 6000);
  const rows = Array.isArray(data?.quotes) ? data.quotes : [];
  const allowed = new Set(['EQUITY', 'ETF', 'MUTUALFUND', 'CRYPTOCURRENCY', 'INDEX']);
  return rows
    .filter((q: any) => q?.symbol && allowed.has(q.quoteType || 'EQUITY'))
    .slice(0, 10)
    .map((q: any) => ({
      symbol: q.symbol,
      name: q.longname || q.shortname || q.symbol,
      exchange: q.exchDisp || q.exchange || '',
      quoteType: q.quoteType || 'EQUITY',
      sector: q.sectorDisp || q.sector || q.industryDisp || q.industry || 'Market Equity',
    }));
}

// ─── Single quote ─────────────────────────────────────────────────────────────
export async function fetchLiveQuote(symbol: string): Promise<LiveQuote | null> {
  try {
    const res = await fetch(`/api/yahoo/quotes?symbols=${encodeURIComponent(symbol)}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const json = await res.json();
      if (json?.quotes?.[symbol]) return json.quotes[symbol];
    }
  } catch {
    // Fall through to CORS proxies
  }

  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d&includePrePost=false`;
  const data = await fetchWithProxies(url);
  return parseV8ChartQuote(symbol, data);
}

// ─── Batch quote (local Vite/Vercel proxy primary, v8 proxy chain fallback) ───
export async function fetchBatchQuotes(symbols: string[]): Promise<Record<string, LiveQuote>> {
  const joined = symbols.join(',');

  try {
    const res = await fetch(`/api/yahoo/quotes?symbols=${encodeURIComponent(joined)}`, {
      signal: AbortSignal.timeout(12000),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.quotes && Object.keys(data.quotes).length > 0) {
        return data.quotes as Record<string, LiveQuote>;
      }
    }
  } catch {
    // Fall back to CORS proxy chain if backend route isn't present
  }

  const map: Record<string, LiveQuote> = {};
  const batchSize = 5;
  for (let i = 0; i < symbols.length; i += batchSize) {
    const chunk = symbols.slice(i, i + batchSize);
    const settled = await Promise.allSettled(
      chunk.map(async (sym) => {
        const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=1d&includePrePost=false`;
        const data = await fetchWithProxies(url, 6000);
        return parseV8ChartQuote(sym, data);
      })
    );
    for (const item of settled) {
      if (item.status === 'fulfilled' && item.value) {
        map[item.value.symbol] = item.value;
      }
    }
  }
  return map;
}

// ─── Historical OHLC for charts ──────────────────────────────────────────────
export async function fetchHistoricalOHLC(symbol: string, days = 30): Promise<OHLCBar[]> {
  const range = days <= 7 ? '5d' : days <= 30 ? '1mo' : days <= 90 ? '3mo' : '6mo';

  let data: any = null;
  try {
    const res = await fetch(
      `/api/yahoo/chart?symbol=${encodeURIComponent(symbol)}&range=${range}`,
      { signal: AbortSignal.timeout(10000) }
    );
    if (res.ok) {
      data = await res.json();
    }
  } catch {
    data = null;
  }

  if (!data?.chart?.result?.[0]) {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=${range}`;
    data = await fetchWithProxies(url, 10000);
  }

  if (!data?.chart?.result?.[0]) return [];

  const result = data.chart.result[0];
  const timestamps: number[] = result.timestamp ?? [];
  const quote = result.indicators?.quote?.[0];
  if (!quote || timestamps.length === 0) return [];

  return timestamps
    .map((ts, i) => ({
      date: new Date(ts * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      open:   parseFloat((quote.open?.[i]   ?? 0).toFixed(2)),
      high:   parseFloat((quote.high?.[i]   ?? 0).toFixed(2)),
      low:    parseFloat((quote.low?.[i]    ?? 0).toFixed(2)),
      close:  parseFloat((quote.close?.[i]  ?? 0).toFixed(2)),
      volume: Math.round(quote.volume?.[i]  ?? 0),
    }))
    .filter(b => b.close > 0);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
export function formatVolume(vol: number): string {
  if (vol >= 1_000_000_000) return (vol / 1_000_000_000).toFixed(1) + 'B';
  if (vol >= 1_000_000)     return (vol / 1_000_000).toFixed(1) + 'M';
  if (vol >= 1_000)         return (vol / 1_000).toFixed(1) + 'K';
  return vol.toString();
}

export function formatMarketCap(cap: number): string {
  if (cap >= 1_000_000_000_000) return '$' + (cap / 1_000_000_000_000).toFixed(2) + 'T';
  if (cap >= 1_000_000_000)     return '$' + (cap / 1_000_000_000).toFixed(1) + 'B';
  if (cap >= 1_000_000)         return '$' + (cap / 1_000_000).toFixed(0) + 'M';
  return '$' + cap.toFixed(0);
}
