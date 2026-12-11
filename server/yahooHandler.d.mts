import type { Connect } from 'vite';

export function fetchYahooChart(symbol: string, range?: string): Promise<unknown>;
export function fetchYahooQuotes(symbols: string[]): Promise<{ source: string; quotes: Record<string, unknown> }>;
export function searchYahooSymbols(query: string): Promise<unknown[]>;
export function attachYahooMiddleware(middlewares: Connect.Server): void;
