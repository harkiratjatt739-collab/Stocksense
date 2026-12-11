import { searchYahooSymbols } from '../../server/yahooHandler.mjs';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const q = typeof req.query?.q === 'string' ? req.query.q.trim() : '';
    if (!q) {
      return res.status(200).json({ results: [] });
    }
    const results = await searchYahooSymbols(q);
    res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=300');
    return res.status(200).json({ results });
  } catch (err) {
    return res.status(502).json({
      error: err instanceof Error ? err.message : 'Search failed',
      results: [],
    });
  }
}
