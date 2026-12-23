import { describe, it, expect } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../src/app/App';
import { useSession } from '../src/shared/api';
import { fakeGateway, tokens } from './fake-gateway';

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter></QueryClientProvider>);
}
const me = (roles: string[], twoFactor: object) => ({
  id: 'u', name: 'Asha', email: 'asha@example.test', emailVerified: true, accountType: 'homeowner', roles, createdAt: '2026-12-01T00:00:00Z',
  twoFactor: { enabled: false, required: roles.some(r => r !== 'user'), sessionVerified: false, recoveryCodesLeft: 0, ...twoFactor },
});
const codes = Array.from({ length: 10 }, (_, i) => `abcde-fgh${i}k`);

describe('two-factor sign-in (FR-IDN-21, FR-ADM-02)', () => {
  it('asks for the code after the password, and accepts a recovery code instead', async () => {
    useSession.getState().clear();
    let tries = 0;
    const gw = fakeGateway({
      'POST /v1/auth/refresh': () => ({ status: 401, body: { title: 'Unauthorized', status: 401 } }),
      'POST /v1/auth/login': () => ({ body: { twoFactorRequired: true, challenge: 'ch-1', expiresIn: 300 } }),
      'POST /v1/auth/login/two-factor': () => (++tries === 1
        ? { status: 401, body: { title: 'Authentication required', status: 401, detail: 'That code did not work' } }
        : { body: tokens(2) }),
      'GET /v1/users/me': () => ({ body: me(['user'], {}) }),
      'GET /v1/projects': () => ({ body: { items: [], nextCursor: null } }),
    });
    renderAt('/login');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Email'), 'asha@example.test');
    await user.type(screen.getByLabelText('Password'), 'correct horse battery');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Two-factor sign-in' })).toBeInTheDocument();
    expect(useSession.getState().accessToken).toBeNull();
    await user.type(screen.getByLabelText(/Code from your authenticator app/), '123456');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText(/That code did not work/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use a recovery code instead' }));
    await user.type(screen.getByLabelText(/Recovery code/), 'ABCDE-FGH1K');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(useSession.getState().accessToken).toBe('access-2'));
    expect(gw.calls.filter(c => c.path === '/v1/auth/login/two-factor').map(c => c.body)).toEqual([
      { challenge: 'ch-1', code: '123456' }, { challenge: 'ch-1', code: 'ABCDE-FGH1K' },
    ]);
  });

  it('turns on with the password, a scanned code and the first app code, then shows the recovery codes once', async () => {
    useSession.getState().setTokens(tokens(1));
    let enabled = false;
    const gw = fakeGateway({
      'GET /v1/users/me': () => ({ body: me(['user', 'content_admin'], enabled ? { enabled: true, sessionVerified: true, recoveryCodesLeft: 10 } : {}) }),
      'POST /v1/users/me/two-factor/setup': ({ body }) => (body.password === 'right password'
        ? { body: { secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', otpauthUrl: 'otpauth://totp/HouseVision%3Aasha?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=HouseVision' } }
        : { status: 422, body: { title: 'Validation failed', status: 422, errors: [{ path: '/password', message: 'is not correct' }] } }),
      'POST /v1/users/me/two-factor/enable': () => { enabled = true; return { body: { recoveryCodes: codes, tokens: tokens(3) } }; },
    });
    renderAt('/account');
    const user = userEvent.setup();
    expect(await screen.findByText('Needed for your admin roles')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Turn on two-factor sign-in' }));
    await user.type(screen.getByLabelText('Your password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('is not correct')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Your password'));
    await user.type(screen.getByLabelText('Your password'), 'right password');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('img', { name: 'QR code for your authenticator app' })).toBeInTheDocument();
    expect(screen.getByText('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Code from the app'), '492 039');
    await user.click(screen.getByRole('button', { name: 'Turn on' }));
    const list = await screen.findByRole('list', { name: 'Recovery codes' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(10);
    expect(useSession.getState().accessToken).toBe('access-3'); // this session now carries the admin roles
    expect(gw.calls.find(c => c.path.endsWith('/enable'))!.body).toEqual({ code: '492039' });
    await user.click(screen.getByRole('button', { name: 'I have saved them' }));
    expect(await screen.findByText(/10 recovery codes left/)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Recovery codes' })).not.toBeInTheDocument();
  });

  it('turns off with the password and a code, warning an admin first', async () => {
    useSession.getState().setTokens(tokens(1));
    let on = true;
    const gw = fakeGateway({
      'GET /v1/users/me': () => ({ body: me(['user', 'support'], on ? { enabled: true, sessionVerified: true, recoveryCodesLeft: 7 } : {}) }),
      'POST /v1/users/me/two-factor/disable': () => { on = false; return { status: 204 }; },
    });
    renderAt('/account');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Turn off' }));
    expect(screen.getByText('Your admin roles stop working when two-factor sign-in is off.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Your password'), 'pw');
    await user.type(screen.getByLabelText(/Code from the app, or a recovery code/), '123456');
    await user.click(screen.getByRole('button', { name: 'Turn off two-factor sign-in' }));
    expect(await screen.findByRole('button', { name: 'Turn on two-factor sign-in' })).toBeInTheDocument();
    expect(gw.calls.find(c => c.path.endsWith('/disable'))!.body).toEqual({ password: 'pw', code: '123456' });
  });

  it('keeps the admin console closed until the session has passed two-factor', async () => {
    useSession.getState().setTokens(tokens(1));
    fakeGateway({ 'GET /v1/users/me': () => ({ body: me(['user', 'super_admin'], {}) }) });
    renderAt('/admin');
    expect(await screen.findByText('Two-factor sign-in needed')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Turn on two-factor sign-in' })).toHaveAttribute('href', '/account');
    expect(screen.queryByRole('navigation', { name: 'Admin sections' })).not.toBeInTheDocument();
  });

  it('lets a Super Admin reset it for someone who lost their phone', async () => {
    useSession.getState().setTokens(tokens(1));
    const gw = fakeGateway({
      'GET /v1/users/me': () => ({ body: me(['user', 'super_admin'], { enabled: true, sessionVerified: true, recoveryCodesLeft: 10 }) }),
      'GET /v1/admin/users': () => ({ body: { items: [{ id: 'b', name: 'Bina', email: 'bina@example.test', accountType: 'architect', roles: ['user'], emailVerified: true, status: 'active', twoFactor: true, createdAt: '2026-12-01T00:00:00Z', lastActiveAt: null }] } }),
      'POST /v1/admin/users/b/two-factor/reset': () => ({ status: 204 }),
    });
    renderAt('/admin/users');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Name or email'), 'bina');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('Two-factor on')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reset two-factor' }));
    await user.type(screen.getByLabelText(/^Reason/), 'Lost phone; called back');
    await user.click(screen.getByRole('button', { name: 'Turn off two-factor for Bina' }));
    await waitFor(() => expect(gw.calls.find(c => c.path.endsWith('/two-factor/reset'))!.body).toEqual({ reason: 'Lost phone; called back' }));
  });
});
