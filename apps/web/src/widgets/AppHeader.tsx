import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useMe } from '../entities/user';
import { adminAccess } from '../entities/admin';
import { UNREAD_KEY, useUnreadCount } from '../entities/notification';
import { logout } from '../features/auth/api';
import { useUserLive } from '../features/live/useLive';
import { Button } from '../shared/ui';

export function AppHeader() {
  const me = useMe();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const unread = useUnreadCount(!!me.data).data ?? 0;
  // The count arrives over the socket as soon as it changes; lists refetch when next looked at.
  useUserLive(!!me.data, n => {
    qc.setQueryData(UNREAD_KEY, { unread: n });
    void qc.invalidateQueries({ queryKey: ['notifications', 'list'] });
  });
  return (
    <header className="app-header">
      <a href="#main" className="skip-link">Skip to content</a>
      <Link to="/projects" className="brand">House<span>Vision</span></Link>
      <nav aria-label="Main" className="pill-nav">
        <NavLink to="/projects">Projects</NavLink>
        <NavLink to="/billing">Plan</NavLink>
        {adminAccess(me.data?.roles).any && <NavLink to="/admin">Admin</NavLink>}
      </nav>
      <div className="header-user">
        {/* The name is the visible text plus a hidden word, so speech input can say what is shown (WCAG 2.5.3). */}
        <NavLink to="/notifications" className="bell">
          Notifications{unread > 0 && <>{' '}<span className="badge">{unread > 99 ? '99+' : unread}{' '}<span className="visually-hidden">unread</span></span></>}
        </NavLink>
        {me.data && <Link to="/account" title="Account security">{me.data.name}</Link>}
        <Button variant="ghost" onClick={async () => { await logout(); qc.clear(); void navigate('/login'); }}>Sign out</Button>
      </div>
    </header>
  );
}
