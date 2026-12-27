import { Link, Navigate, NavLink, Route, Routes } from 'react-router-dom';
import { adminAccess, useOverview, type Overview } from '../entities/admin';
import { useMe } from '../entities/user';
import { describeError } from '../shared/api';
import { Alert, Card, Spinner } from '../shared/ui';
import { AuditLog, Entry } from '../widgets/admin/AuditLog';
import { Revision } from '../widgets/admin/common';
import { PricesAdmin } from '../widgets/admin/PricesAdmin';
import { RulesAdmin } from '../widgets/admin/RulesAdmin';
import { UsersAdmin } from '../widgets/admin/UsersAdmin';
import { BillingAdmin } from '../widgets/admin/BillingAdmin';

/**
 * The admin console (FR-ADM, ADR-023). Each admin sees the sections of their duty (ROLES Matrix 4); the services
 * enforce the same rules, so a hidden link is convenience, not protection.
 */
export function AdminPage() {
  const me = useMe();
  if (me.isPending) return <main id="main" className="page"><Spinner /></main>;
  const can = adminAccess(me.data?.roles);
  if (!can.any) return (
    <main id="main" className="page"><h1>Admin</h1><Alert tone="info">This area is for platform admins.</Alert></main>
  );
  const tf = me.data?.twoFactor;
  if (tf && !tf.sessionVerified) return (
    <main id="main" className="page"><h1>Admin</h1>
      <Alert tone="warning" title="Two-factor sign-in needed">
        {tf.enabled
          ? 'This session was signed in without your second step. Sign out and sign in again with a code from your app to use your admin roles.'
          : 'Admin roles work only with two-factor sign-in (FR-ADM-02). Turn it on, and your admin roles apply at once.'}
      </Alert>
      {!tf.enabled && <p><Link to="/account">Turn on two-factor sign-in</Link></p>}
    </main>
  );
  const roles = me.data?.roles ?? [];
  const areas = [...(can.content ? ['content' as const] : []), ...(can.users ? ['users' as const] : []), ...(roles.some(r => r === 'finance' || r === 'super_admin') ? ['billing' as const] : [])];
  return (
    <main id="main" className="page page-wide">
      <h1>Admin</h1>
      <nav className="tabs" aria-label="Admin sections">
        <NavLink to="/admin" end>Overview</NavLink>
        {can.content && <NavLink to="/admin/rules">Rules</NavLink>}
        {can.content && <NavLink to="/admin/prices">Prices</NavLink>}
        {can.users && <NavLink to="/admin/users">Accounts</NavLink>}
        {can.billing && <NavLink to="/admin/billing">Billing</NavLink>}
        {can.audit && <NavLink to="/admin/audit">Audit log</NavLink>}
      </nav>
      <Routes>
        <Route index element={<AdminOverview />} />
        <Route path="rules" element={can.content ? <RulesAdmin /> : <Navigate to="/admin" replace />} />
        <Route path="prices" element={can.content ? <PricesAdmin /> : <Navigate to="/admin" replace />} />
        <Route path="users" element={can.users ? <UsersAdmin canManageRoles={can.roles} /> : <Navigate to="/admin" replace />} />
        <Route path="billing" element={can.billing
          ? <BillingAdmin canRefund={roles.some(r => r === 'finance' || r === 'super_admin')} canGrant={roles.includes('super_admin')} canEditPlans={roles.includes('super_admin')} />
          : <Navigate to="/admin" replace />} />
        <Route path="audit" element={can.audit ? <AuditLog areas={areas} /> : <Navigate to="/admin" replace />} />
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Routes>
    </main>
  );
}

function Unavailable() { return <p className="hint">Not available right now.</p>; }

function AdminOverview() {
  const o = useOverview();
  if (o.isPending) return <Spinner label="Loading" />;
  if (!o.data) return <Alert>{describeError(o.error)}</Alert>;
  const { ruleSets, catalogs, recent } = o.data as Overview;
  return (
    <div className="admin-overview">
      {ruleSets && (
        <Card>
          <h2>Rules in use</h2>
          {'unavailable' in ruleSets ? <Unavailable /> : <ul className="plain">{ruleSets.items.map(r => (
            <li key={r.version}><Revision placeholder={r.placeholder}>{r.version}</Revision> <span className="hint">{r.revisions} {r.revisions === 1 ? 'revision' : 'revisions'} · {r.source}</span></li>))}</ul>}
          <Link to="/admin/rules">Manage rules</Link>
        </Card>
      )}
      {catalogs && (
        <Card>
          <h2>Prices in use</h2>
          {'unavailable' in catalogs ? <Unavailable /> : <ul className="plain">{catalogs.items.map(c => (
            <li key={c.version}><Revision placeholder={c.placeholder}>{c.version}</Revision> <span className="hint">prices of {c.priceDate}</span></li>))}</ul>}
          <Link to="/admin/prices">Manage prices</Link>
        </Card>
      )}
      {recent && (
        <Card>
          <h2>Recent admin actions</h2>
          {'unavailable' in recent ? <Unavailable /> : recent.items.length === 0 ? <p className="hint">None yet.</p>
            : <ol className="audit">{recent.items.map(e => <Entry key={e.id} e={e} compact />)}</ol>}
          <Link to="/admin/audit">Open the audit log</Link>
        </Card>
      )}
      {!ruleSets && !catalogs && !recent && <Card><p>Nothing in this console is for your role yet. Finance tools come with billing.</p></Card>}
    </div>
  );
}
