import { useMe } from '../entities/user';
import { describeError } from '../shared/api';
import { Alert, Spinner } from '../shared/ui';
import { TwoFactorSettings } from '../widgets/TwoFactorSettings';

/** Account security (UC-05): two-factor sign-in for now. */
export function AccountPage() {
  const me = useMe();
  return (
    <main id="main" className="page">
      <h1>Account security</h1>
      {me.isPending && <Spinner />}
      {me.error && <Alert>{describeError(me.error)}</Alert>}
      {me.data && <><p className="hint">Signed in as {me.data.email}</p><TwoFactorSettings me={me.data} /></>}
    </main>
  );
}
