import type { Stock } from '../types';
import type { LiveQuote, OHLCBar } from '../services/stockApi';
import { formatMarketCap, formatVolume } from '../services/stockApi';
import { STOCKS } from '../data/stockData';

function buildFallbackHistory(base: number, days = 20): { date: string; price: number }[] {
  const history: { date: string; price: number }[] = [];
  for (let i = days; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const wave = Math.sin(i * 0.45) * 0.02;
    const val = i === 0 ? base : parseFloat((base * (1 - i * 0.002 + wave)).toFixed(2));
    history.push({
      date: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      price: val,
    });
  }
  return history;
}

/**
 * Converts a live Yahoo Finance quote + optional OHLC bars into a complete Stock object
 * with data-driven BUY/HOLD/SELL recommendation, risk assessment, advantages, risks, and AI thesis.
 */
export function buildStockFromQuote(
  quote: LiveQuote,
  bars?: OHLCBar[],
  sectorHint?: string
): Stock {
  const curated = STOCKS[quote.symbol];
  const priceHistory =
    bars && bars.length > 0
      ? bars.map(b => ({ date: b.date, price: b.close }))
      : curated?.priceHistory ?? buildFallbackHistory(quote.price);

  if (curated) {
    return {
      ...curated,
      price: quote.price,
      change: quote.change,
      changePercent: quote.changePercent,
      volume: quote.volume > 0 ? formatVolume(quote.volume) : curated.volume,
      marketCap: quote.marketCap > 0 ? formatMarketCap(quote.marketCap) : curated.marketCap,
      peRatio: quote.peRatio > 0 ? quote.peRatio : curated.peRatio,
      eps: quote.eps !== 0 ? quote.eps : curated.eps,
      high52w: quote.high52w > 0 ? quote.high52w : curated.high52w,
      low52w: quote.low52w > 0 ? quote.low52w : curated.low52w,
      priceHistory,
    };
  }

  const high52w = quote.high52w > 0 ? quote.high52w : quote.price;
  const low52w = quote.low52w > 0 ? quote.low52w : quote.price;
  const rangeSpan = high52w > low52w ? (high52w - low52w) / low52w : 0;
  const rangePos = high52w > low52w ? (quote.price - low52w) / (high52w - low52w) : 0.5;
  const above50d = quote.fiftyDayAvg && quote.fiftyDayAvg > 0 ? quote.price >= quote.fiftyDayAvg : null;
  const above200d = quote.twoHundredDayAvg && quote.twoHundredDayAvg > 0 ? quote.price >= quote.twoHundredDayAvg : null;

  // Quantitative scoring (0 - 100)
  let score = 55;
  if (above50d === true) score += 8;
  if (above50d === false) score -= 6;
  if (above200d === true) score += 10;
  if (above200d === false) score -= 8;
  if (quote.eps > 0) score += 8;
  if (quote.eps < 0) score -= 10;
  if (quote.peRatio > 0 && quote.peRatio < 25) score += 8;
  if (quote.peRatio > 60) score -= 6;
  if (quote.forwardPE && quote.peRatio && quote.forwardPE < quote.peRatio * 0.85) score += 6;
  if (quote.dividendYield && quote.dividendYield >= 1.5) score += 4;
  if (rangePos > 0.25 && rangePos < 0.85) score += 4;
  if (quote.changePercent > 0) score += 2;

  const clampedScore = Math.max(35, Math.min(92, Math.round(score)));
  const recommendation: 'BUY' | 'HOLD' | 'SELL' =
    clampedScore >= 68 ? 'BUY' : clampedScore >= 50 ? 'HOLD' : 'SELL';
  const confidence = recommendation === 'BUY'
    ? Math.max(66, Math.min(91, clampedScore))
    : recommendation === 'HOLD'
    ? Math.max(54, Math.min(74, clampedScore + 6))
    : Math.max(58, Math.min(82, 100 - clampedScore + 25));

  const riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' =
    quote.quoteType === 'CRYPTOCURRENCY' || rangeSpan > 0.75 || quote.eps < 0 || quote.peRatio > 65
      ? 'HIGH'
      : rangeSpan > 0.35 || quote.peRatio > 30
      ? 'MEDIUM'
      : 'LOW';

  const advantages: string[] = [];
  if (above200d === true && quote.twoHundredDayAvg) {
    advantages.push(`Trading above 200-day moving average (${quote.currency} ${quote.twoHundredDayAvg.toFixed(2)}), confirming a positive long-term trend`);
  }
  if (above50d === true && quote.fiftyDayAvg) {
    advantages.push(`Positive medium-term momentum above 50-day average (${quote.currency} ${quote.fiftyDayAvg.toFixed(2)})`);
  }
  if (quote.eps > 0) {
    advantages.push(`Profitable business generating positive EPS of ${quote.currency} ${quote.eps.toFixed(2)}`);
  }
  if (quote.peRatio > 0 && quote.peRatio < 25) {
    advantages.push(`Reasonable trailing valuation at ${quote.peRatio.toFixed(1)}x earnings`);
  }
  if (quote.forwardPE && quote.peRatio && quote.forwardPE < quote.peRatio) {
    advantages.push(`Forward P/E (${quote.forwardPE.toFixed(1)}x) signals expected earnings growth vs trailing P/E (${quote.peRatio.toFixed(1)}x)`);
  }
  if (quote.dividendYield && quote.dividendYield > 0.5) {
    advantages.push(`Provides shareholder income with a ${quote.dividendYield.toFixed(2)}% dividend yield`);
  }
  if (quote.marketCap >= 50_000_000_000) {
    advantages.push(`Large-cap market presence (${formatMarketCap(quote.marketCap)}) offers liquidity and institutional backing`);
  }
  if (advantages.length < 3) {
    advantages.push(`Listed on ${quote.exchange || 'major global exchange'} with active daily trading volume (${formatVolume(quote.volume)})`);
    advantages.push(`Currently positioned ${Math.round(rangePos * 100)}% through its 52-week trading range (${low52w.toFixed(2)} – ${high52w.toFixed(2)})`);
  }

  const risks: string[] = [];
  if (quote.peRatio > 45) {
    risks.push(`Elevated P/E multiple (${quote.peRatio.toFixed(1)}x) prices in aggressive growth and leaves less margin for error`);
  }
  if (quote.eps < 0) {
    risks.push(`Negative trailing EPS (${quote.eps.toFixed(2)}) indicates ongoing profitability or margin pressure`);
  }
  if (above200d === false && quote.twoHundredDayAvg) {
    risks.push(`Trading below its 200-day moving average (${quote.twoHundredDayAvg.toFixed(2)}), indicating technical resistance overhead`);
  }
  if (rangeSpan > 0.5) {
    risks.push(`Wide 52-week price swing (${Math.round(rangeSpan * 100)}% spread from low to high) reflects elevated volatility`);
  }
  if (rangePos > 0.9) {
    risks.push(`Near 52-week high (${high52w.toFixed(2)}), increasing short-term pullback risk`);
  }
  if (risks.length < 3) {
    risks.push('Macroeconomic shifts, interest rate changes, and sector rotation can impact near-term multiples');
    risks.push('Quarterly earnings misses or forward guidance revisions can trigger sharp price swings');
    risks.push('Competitive and regulatory developments in the underlying industry remain ongoing watch items');
  }

  const sector = sectorHint || (quote.quoteType === 'ETF' ? 'ETF / Fund' : quote.quoteType === 'CRYPTOCURRENCY' ? 'Cryptocurrency' : 'Global Equity');
  const mktCapText = quote.marketCap > 0 ? formatMarketCap(quote.marketCap) : 'N/A';
  const peText = quote.peRatio > 0 ? `${quote.peRatio.toFixed(1)}x` : 'N/A';

  const trendSummary =
    above200d === true
      ? 'above its 200-day trendline'
      : above200d === false
      ? 'below its 200-day trendline'
      : 'within its 52-week channel';

  const aiAnalysis = `${quote.name} (${quote.symbol}) trades at ${quote.currency} ${quote.price.toFixed(2)} on ${quote.exchange || 'the market'} (${quote.changePercent >= 0 ? '+' : ''}${quote.changePercent.toFixed(2)}% today), sitting ${trendSummary}. With a market cap of ${mktCapText}, P/E ratio of ${peText}, and 52-week range of ${low52w.toFixed(2)}–${high52w.toFixed(2)}, quantitative trend and valuation signals point to a ${recommendation} rating with ${confidence}% confidence and a ${riskLevel} risk profile.`;

  return {
    symbol: quote.symbol,
    name: quote.name,
    price: quote.price,
    change: quote.change,
    changePercent: quote.changePercent,
    volume: quote.volume > 0 ? formatVolume(quote.volume) : 'N/A',
    marketCap: mktCapText,
    peRatio: quote.peRatio,
    high52w,
    low52w,
    eps: quote.eps,
    sector,
    description: `${quote.name} (${quote.symbol}) is a ${quote.quoteType?.toLowerCase() || 'listed security'} traded on ${quote.exchange || 'global markets'} in ${quote.currency}.`,
    recommendation,
    confidence,
    riskLevel,
    advantages: advantages.slice(0, 5),
    risks: risks.slice(0, 5),
    aiAnalysis,
    priceHistory,
  };
}
