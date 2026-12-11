import { fetchYahooQuotes } from '../../server/yahooHandler.mjs';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const raw = typeof req.query?.symbols === 'string' ? req.query.symbols : '';
    const symbols = raw.split(',').map(s => s.trim()).filter(Boolean);
    const data = await fetchYahooQuotes(symbols);
    res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');
    return res.status(200).json(data);
  } catch (err) {
    return res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to fetch Yahoo quotes',
      quotes: {},
    });
  }
}
