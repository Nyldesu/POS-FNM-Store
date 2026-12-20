'use client';

import { api, dt, money } from '@/lib/api';
import { Err, Shell, useLoad } from '@/lib/ui';

export default function Shifts() {
  const list = useLoad(() => api('GET', '/shifts'));
  return (
    <Shell title="Shifts and cash">
      <Err msg={list.error} />
      <div className="scroll">
        <table className="table">
          <thead><tr><th>Opened</th><th>Closed</th><th>Opened by</th><th className="r">Float</th><th className="r">Expected</th><th className="r">Counted</th><th className="r">Over / short</th></tr></thead>
          <tbody>
            {list.data?.map((s: any) => (
              <tr key={s.id}>
                <td>{dt(s.openedAt)}</td><td>{s.closedAt ? dt(s.closedAt) : <span className="tag">open</span>}</td><td>{s.openedBy}</td>
                <td className="r">{money(s.openingFloatCents)}</td><td className="r">{money(s.expectedCashCents)}</td><td className="r">{money(s.countedCashCents)}</td>
                <td className={'r' + (s.differenceCents ? ' bad' : '')}><strong>{s.differenceCents === null ? '—' : money(s.differenceCents)}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
