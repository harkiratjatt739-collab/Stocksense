import React, { useState, useEffect, useRef } from 'react';
import { Search, Globe, Loader } from 'lucide-react';
import { useStockData } from '../context/StockDataContext';
import { searchStocks } from '../services/stockApi';
import type { StockSearchResult } from '../services/stockApi';

interface GlobalStockSearchProps {
  placeholder?: string;
  excludeSymbols?: string[];
  buttonLabel?: string;
  buttonIcon?: React.ReactNode;
  value?: string;
  onValueChange?: (val: string) => void;
  onSelect: (symbol: string, sectorHint?: string) => void | Promise<void>;
  maxWidth?: string;
}

export const GlobalStockSearch: React.FC<GlobalStockSearchProps> = ({
  placeholder = 'Search any stock worldwide (e.g. PLTR, KO, RELIANCE.NS, SPY)...',
  excludeSymbols = [],
  buttonLabel,
  buttonIcon,
  value,
  onValueChange,
  onSelect,
  maxWidth = '600px',
}) => {
  const [internalQuery, setInternalQuery] = useState('');
  const query = value !== undefined ? value : internalQuery;
  const setQuery = (v: string) => {
    if (onValueChange) onValueChange(v);
    else setInternalQuery(v);
  };

  const { allKnownStocks, quotes } = useStockData();
  const [remoteResults, setRemoteResults] = useState<StockSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const excludedSet = new Set(excludeSymbols.map(s => s.toUpperCase()));

  // Instant local matches
  const localMatches = query.trim().length > 0
    ? allKnownStocks.filter(s => {
        if (excludedSet.has(s.symbol.toUpperCase())) return false;
        const q = query.trim().toLowerCase();
        return s.symbol.toLowerCase().includes(q) || s.name.toLowerCase().includes(q);
      })
    : [];

  // Debounced global Yahoo Finance search
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 1) {
      setRemoteResults([]);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await searchStocks(trimmed);
        if (!cancelled) {
          setRemoteResults(res.filter(r => !excludedSet.has(r.symbol.toUpperCase())));
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Merge local + remote without duplicates
  const seen = new Set<string>();
  const combined: {
    symbol: string;
    name: string;
    exchange: string;
    quoteType: string;
    sector: string;
    isTracked: boolean;
    price?: number;
    changePct?: number;
  }[] = [];

  for (const s of localMatches) {
    seen.add(s.symbol.toUpperCase());
    const lq = quotes[s.symbol];
    combined.push({
      symbol: s.symbol,
      name: s.name,
      exchange: lq?.exchange || s.sector,
      quoteType: lq?.quoteType || 'EQUITY',
      sector: s.sector,
      isTracked: true,
      price: lq?.price ?? s.price,
      changePct: lq?.changePercent ?? s.changePercent,
    });
  }

  for (const r of remoteResults) {
    if (seen.has(r.symbol.toUpperCase())) continue;
    seen.add(r.symbol.toUpperCase());
    combined.push({
      symbol: r.symbol,
      name: r.name,
      exchange: r.exchange,
      quoteType: r.quoteType,
      sector: r.sector,
      isTracked: false,
    });
  }

  const pick = (sym: string, sectorHint?: string) => {
    setOpen(false);
    onSelect(sym.toUpperCase(), sectorHint);
  };

  const handleSubmit = () => {
    const trimmed = query.trim().toUpperCase();
    if (!trimmed) return;
    if (combined.length > 0) {
      const exact = combined.find(c => c.symbol.toUpperCase() === trimmed);
      const chosen = exact ?? combined[0];
      pick(chosen.symbol, chosen.sector);
    } else {
      pick(trimmed);
    }
  };

  return (
    <div ref={containerRef} style={{ position: 'relative', width: '100%', maxWidth }}>
      <div style={{ display: 'flex', gap: '10px' }}>
        <div style={{ position: 'relative', flex: 1 }}>
          <Search size={16} color="#64748b" style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)' }} />
          <input
            className="input-field"
            style={{ paddingLeft: '40px', paddingRight: searching ? '36px' : '14px', fontSize: '14px' }}
            placeholder={placeholder}
            value={query}
            onFocus={() => setOpen(true)}
            onChange={e => { setQuery(e.target.value); setOpen(true); }}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSubmit();
              }
            }}
          />
          {searching && (
            <Loader
              size={14}
              color="#3b82f6"
              style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', animation: 'spin 1s linear infinite' }}
            />
          )}
        </div>
        {buttonLabel && (
          <button type="button" className="btn-primary" onClick={handleSubmit}>
            {buttonIcon} {buttonLabel}
          </button>
        )}
      </div>

      {open && query.trim().length > 0 && (combined.length > 0 || searching) && (
        <div
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            right: 0,
            background: '#0d1117',
            border: '1px solid rgba(59,130,246,0.35)',
            borderRadius: '12px',
            marginTop: '6px',
            overflow: 'hidden',
            zIndex: 80,
            maxHeight: '360px',
            overflowY: 'auto',
            boxShadow: '0 16px 40px rgba(0,0,0,0.6)',
          }}
        >
          {combined.slice(0, 10).map(item => (
            <div
              key={item.symbol}
              onClick={() => pick(item.symbol, item.sector)}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '10px 14px',
                cursor: 'pointer',
                borderBottom: '1px solid rgba(255,255,255,0.05)',
                gap: '12px',
              }}
              onMouseEnter={e => (e.currentTarget.style.background = 'rgba(59,130,246,0.12)')}
              onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 700, color: '#3b82f6', fontSize: '14px' }}>{item.symbol}</span>
                  <span style={{ color: '#e2e8f0', fontSize: '13px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '240px' }}>
                    {item.name}
                  </span>
                </div>
                <div style={{ color: '#64748b', fontSize: '11px', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span>{item.exchange || 'Global Market'}</span>
                  <span>·</span>
                  <span>{item.quoteType}</span>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                {item.price !== undefined ? (
                  <>
                    <span style={{ color: '#e2e8f0', fontWeight: 600, fontSize: '13px' }}>${item.price.toFixed(2)}</span>
                    <span style={{ color: (item.changePct ?? 0) >= 0 ? '#10b981' : '#ef4444', fontSize: '12px', fontWeight: 600 }}>
                      {(item.changePct ?? 0) >= 0 ? '+' : ''}{(item.changePct ?? 0).toFixed(2)}%
                    </span>
                  </>
                ) : (
                  <span style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10px', background: 'rgba(99,102,241,0.15)', color: '#a5b4fc', padding: '2px 7px', borderRadius: '8px', fontWeight: 700 }}>
                    <Globe size={10} /> GLOBAL
                  </span>
                )}
              </div>
            </div>
          ))}
          {combined.length === 0 && searching && (
            <div style={{ padding: '14px', color: '#64748b', fontSize: '13px', textAlign: 'center' }}>
              Searching global stock markets…
            </div>
          )}
        </div>
      )}
    </div>
  );
};
