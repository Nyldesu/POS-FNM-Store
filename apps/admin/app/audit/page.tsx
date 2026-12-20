'use client';

import { useState } from 'react';
import { api, dt } from '@/lib/api';
import { Err, Shell, useLoad } from '@/lib/ui';

const ACTIONS = ['', 'REFUND', 'SALE_APPROVED', 'DRAWER_OPENED_NO_SALE', 'PRICE_CHANGED', 'POINTS_ADJUSTED', 'STAFF_ROLE_CHANGED', 'STAFF_CREATED', 'STOCK_ADJUSTED', 'SHIFT_CLOSED', 'MEMBER_ANONYMISED', 'LOGIN_PASSWORD'];

export default function Audit() {
  const [action, setAction] = useState('');
  const list = useLoad(() => api('GET', `/audit${action ? `?action=${action}` : ''}`), [action]);
  return (
    <Shell title="Audit log">
      <label className="inline">Show
        <select id="audit-action" value={action} onChange={(e) => setAction(e.target.value)}>
          {ACTIONS.map((a) => <option key={a} value={a}>{a ? a.replace(/_/g, ' ').toLowerCase() : 'Everything'}</option>)}
        </select>
      </label>
      <Err msg={list.error} />
      <div className="scroll">
        <table className="table">
          <thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr></thead>
          <tbody>
            {list.data?.map((a: any) => (
              <tr key={a.id}>
                <td className="nowrap">{dt(a.createdAt)}</td>
                <td>{a.user ?? a.actorKind}</td>
                <td>{a.action.replace(/_/g, ' ').toLowerCase()}</td>
                <td className="small mono">{a.details ? JSON.stringify(a.details) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
