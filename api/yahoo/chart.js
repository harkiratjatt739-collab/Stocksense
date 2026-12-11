import { fetchYahooChart } from '../../server/yahooHandler.mjs';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const symbol = typeof req.query?.symbol === 'string' ? req.query.symbol.trim() : '';
    const range = typeof req.query?.range === 'string' ? req.query.range.trim() : '1mo';
    if (!symbol) {
      return res.status(400).json({ error: 'Missing symbol' });
    }
    const data = await fetchYahooChart(symbol, range);
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=120');
    return res.status(200).json(data);
  } catch (err) {
    return res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to fetch Yahoo chart',
    });
  }
}
