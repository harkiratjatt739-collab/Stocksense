import React, { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  fetchBatchQuotes,
  fetchHistoricalOHLC,
  fetchLiveQuote,
  MARKET_INDEX_YAHOO_MAP,
} from '../services/stockApi';
import type { LiveQuote, OHLCBar } from '../services/stockApi';
import { STOCKS, MARKET_INDICES } from '../data/stockData';
import { buildStockFromQuote } from '../utils/stockAnalysis';
import type { MarketIndex, Stock } from '../types';

export type DataStatus = 'idle' | 'loading' | 'live' | 'partial' | 'error';

interface StockDataContextValue {
  quotes: Record<string, LiveQuote>;
  indices: MarketIndex[];
  history: Record<string, OHLCBar[]>;
  customStocks: Record<string, Stock>;
  allKnownStocks: Stock[];
  status: DataStatus;
  lastUpdated: Date | null;
  liveCount: number;
  totalCount: number;
  refreshAll: () => void;
  fetchHistory: (symbol: string) => Promise<void>;
  loadStock: (symbol: string, sectorHint?: string) => Promise<Stock | null>;
  getStock: (symbol: string) => Stock | null;
  getPrice: (symbol: string) => number;
  getChange: (symbol: string) => number;
  getChangePct: (symbol: string) => number;
}

const StockDataContext = createContext<StockDataContextValue | null>(null);

const CORE_SYMBOLS = Object.keys(STOCKS);
const INDEX_YAHOO_SYMBOLS = Object.values(MARKET_INDEX_YAHOO_MAP).map(m => m.yahooSymbol);
const REFRESH_INTERVAL_MS = 60_000; // 1 minute

export const StockDataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [rawQuotes, setRawQuotes] = useState<Record<string, LiveQuote>>({});
  const [history, setHistory]     = useState<Record<string, OHLCBar[]>>({});
  const [customStocks, setCustomStocks] = useState<Record<string, Stock>>({});
  const [status, setStatus]       = useState<DataStatus>('idle');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const fetchingHistory = useRef<Set<string>>(new Set());
  const customSymbolsRef = useRef<string[]>([]);

  useEffect(() => {
    customSymbolsRef.current = Object.keys(customStocks);
  }, [customStocks]);

  const refreshAll = useCallback(async () => {
    setStatus('loading');
    try {
      const batchSymbols = Array.from(
        new Set([...CORE_SYMBOLS, ...customSymbolsRef.current, ...INDEX_YAHOO_SYMBOLS])
      );
      const data = await fetchBatchQuotes(batchSymbols);
      const tracked = [...CORE_SYMBOLS, ...customSymbolsRef.current];
      const stockCount = tracked.filter(sym => !!data[sym]).length;
      if (stockCount === 0) {
        setStatus('error');
      } else {
        setRawQuotes(prev => ({ ...prev, ...data }));
        setLastUpdated(new Date());
        setStatus(stockCount === tracked.length ? 'live' : 'partial');
      }
    } catch {
      setStatus('error');
    }
  }, []);

  // Fetch history for a single symbol (lazy — only when needed)
  const fetchHistory = useCallback(async (symbol: string) => {
    if (fetchingHistory.current.has(symbol)) return;
    if (history[symbol] && history[symbol].length > 0) return;
    fetchingHistory.current.add(symbol);
    try {
      const bars = await fetchHistoricalOHLC(symbol, 30);
      if (bars.length > 0) {
        setHistory(prev => ({ ...prev, [symbol]: bars }));
      }
    } finally {
      fetchingHistory.current.delete(symbol);
    }
  }, [history]);

  // Dynamically load ANY stock ticker worldwide from Yahoo Finance and register it globally
  const loadStock = useCallback(async (symbol: string, sectorHint?: string): Promise<Stock | null> => {
    const sym = symbol.trim().toUpperCase();
    if (!sym) return null;

    // Fetch live quote & 1mo chart in parallel if not already fetched
    const existingQuote = rawQuotes[sym];
    const existingBars = history[sym];

    const [quote, bars] = await Promise.all([
      existingQuote ? Promise.resolve(existingQuote) : fetchLiveQuote(sym),
      existingBars && existingBars.length > 0 ? Promise.resolve(existingBars) : fetchHistoricalOHLC(sym, 30),
    ]);

    if (bars.length > 0) {
      setHistory(prev => ({ ...prev, [sym]: bars }));
    }

    if (quote) {
      setRawQuotes(prev => ({ ...prev, [sym]: quote }));
      const built = buildStockFromQuote(quote, bars, sectorHint || customStocks[sym]?.sector);
      if (!STOCKS[sym]) {
        setCustomStocks(prev => ({ ...prev, [sym]: built }));
      }
      setLastUpdated(new Date());
      setStatus(prev => (prev === 'error' || prev === 'idle' ? 'partial' : prev));
      return built;
    }

    if (STOCKS[sym]) {
      return STOCKS[sym];
    }
    if (customStocks[sym]) {
      return customStocks[sym];
    }
    return null;
  }, [rawQuotes, history, customStocks]);

  // Initial load + periodic refresh
  useEffect(() => {
    refreshAll();
    const interval = setInterval(refreshAll, REFRESH_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [refreshAll]);

  const trackedSymbols = useMemo(
    () => Array.from(new Set([...CORE_SYMBOLS, ...Object.keys(customStocks)])),
    [customStocks]
  );

  // Separate tracked stock quotes from index quotes
  const quotes = useMemo(() => {
    const map: Record<string, LiveQuote> = {};
    for (const sym of trackedSymbols) {
      if (rawQuotes[sym]) map[sym] = rawQuotes[sym];
    }
    return map;
  }, [rawQuotes, trackedSymbols]);

  const allKnownStocks = useMemo<Stock[]>(() => {
    return trackedSymbols.map((sym) => {
      const liveQ = quotes[sym];
      const base = STOCKS[sym] ?? customStocks[sym];
      if (liveQ) {
        return buildStockFromQuote(liveQ, history[sym], base?.sector);
      }
      return base;
    }).filter(Boolean);
  }, [trackedSymbols, quotes, customStocks, history]);

  const getStock = useCallback((symbol: string): Stock | null => {
    const sym = symbol.trim().toUpperCase();
    const base = STOCKS[sym] ?? customStocks[sym];
    const liveQ = quotes[sym];
    if (liveQ) {
      return buildStockFromQuote(liveQ, history[sym], base?.sector);
    }
    return base ?? null;
  }, [quotes, customStocks, history]);

  const indices = useMemo<MarketIndex[]>(() => {
    return MARKET_INDICES.map((fallback) => {
      const cfg = MARKET_INDEX_YAHOO_MAP[fallback.symbol];
      const live = cfg ? rawQuotes[cfg.yahooSymbol] : undefined;
      if (!live) return fallback;
      const decimals = cfg.decimals ?? 2;
      const formatted = live.price.toLocaleString('en-US', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      });
      return {
        ...fallback,
        value: `${cfg.prefix ?? ''}${formatted}`,
        change: parseFloat(live.changePercent.toFixed(2)),
      };
    });
  }, [rawQuotes]);

  // Helper getters — fall back to static/custom data if no live quote
  const getPrice = useCallback((sym: string) => {
    const upper = sym.toUpperCase();
    return quotes[upper]?.price ?? STOCKS[upper]?.price ?? customStocks[upper]?.price ?? 0;
  }, [quotes, customStocks]);

  const getChange = useCallback((sym: string) => {
    const upper = sym.toUpperCase();
    return quotes[upper]?.change ?? STOCKS[upper]?.change ?? customStocks[upper]?.change ?? 0;
  }, [quotes, customStocks]);

  const getChangePct = useCallback((sym: string) => {
    const upper = sym.toUpperCase();
    return quotes[upper]?.changePercent ?? STOCKS[upper]?.changePercent ?? customStocks[upper]?.changePercent ?? 0;
  }, [quotes, customStocks]);

  const value: StockDataContextValue = {
    quotes,
    indices,
    history,
    customStocks,
    allKnownStocks,
    status,
    lastUpdated,
    liveCount: Object.keys(quotes).length,
    totalCount: trackedSymbols.length,
    refreshAll,
    fetchHistory,
    loadStock,
    getStock,
    getPrice,
    getChange,
    getChangePct,
  };

  return (
    <StockDataContext.Provider value={value}>
      {children}
    </StockDataContext.Provider>
  );
};

export function useStockData() {
  const ctx = useContext(StockDataContext);
  if (!ctx) throw new Error('useStockData must be used inside StockDataProvider');
  return ctx;
}
