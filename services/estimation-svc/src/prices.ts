import { authorize, notFound, type AuthUser } from '@housevision/shared';
import { CAN_SET_PRICES, type Deps } from './core.js';

export interface UserPrice { itemId: string; pricePaise: number; note: string | null; setBy: string; setAt: string }
interface Row { item_id: string; price_paise: string; note: string | null; set_by: string; set_at: Date }
const toPrice = (r: Row): UserPrice => ({ itemId: r.item_id, pricePaise: Number(r.price_paise), note: r.note, setBy: r.set_by, setAt: r.set_at.toISOString() });

/** FR-EST-10: the project's own prices, e.g. from a contractor's quote. Estimates mark them as user-entered. */
export class PriceService {
  constructor(private readonly d: Deps) {}

  async map(projectId: string): Promise<Record<string, number>> {
    const { rows } = await this.d.pool.query<Row>('SELECT item_id, price_paise FROM project_prices WHERE project_id = $1', [projectId]);
    return Object.fromEntries(rows.map(r => [r.item_id, Number(r.price_paise)]));
  }

  async list(projectId: string, token: string) {
    await this.d.membership.read(projectId, token);
    const { rows } = await this.d.pool.query<Row>('SELECT * FROM project_prices WHERE project_id = $1 ORDER BY item_id', [projectId]);
    return { items: rows.map(toPrice) };
  }

  async put(user: AuthUser, token: string, projectId: string, itemId: string, b: { pricePaise: number; note?: string | null }) {
    const m = authorize(await this.d.membership.get(projectId, token), { roles: CAN_SET_PRICES, writable: true });
    const catalog = await this.d.catalogs.forRegion(m.region);
    if (!catalog.items.some(i => i.id === itemId)) throw notFound(`item ${itemId} is not in the price catalog`);
    const { rows } = await this.d.pool.query<Row>(
      `INSERT INTO project_prices (project_id, item_id, price_paise, note, set_by) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (project_id, item_id) DO UPDATE SET price_paise = EXCLUDED.price_paise, note = EXCLUDED.note, set_by = EXCLUDED.set_by, set_at = now()
       RETURNING *`, [projectId, itemId, b.pricePaise, b.note ?? null, user.userId]);
    return toPrice(rows[0]);
  }

  async remove(token: string, projectId: string, itemId: string) {
    authorize(await this.d.membership.get(projectId, token), { roles: CAN_SET_PRICES, writable: true });
    await this.d.pool.query('DELETE FROM project_prices WHERE project_id = $1 AND item_id = $2', [projectId, itemId]);
  }
}
