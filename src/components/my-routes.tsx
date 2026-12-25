import { useState } from 'react';

export type Account = { auth: boolean; email: string | null; days: number };
export type SavedRouteSummary = { id: string; t?: number; n?: number; first?: string; last?: string; mode?: string; mi?: number; min?: number; expires?: number | null };

const MODE_LABEL: Record<string, string> = { round: 'Round trip', open: 'Open route', fixed: 'Fixed end' };

function minutesLabel(total = 0) {
  const h = Math.floor(total / 60); const m = Math.round(total % 60);
  return h ? `${h} hr${m ? ` ${m} min` : ''}` : `${m} min`;
}
function whenLabel(t?: number) {
  if (!t) return '';
  return new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

type Props = {
  account: Account;
  routes: SavedRouteSummary[] | null;
  listError: string;
  onSignIn: (email: string) => Promise<string | null>;
  onSignOut: () => void;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
};

export function MyRoutes({ account, routes, listError, onSignIn, onSignOut, onOpen, onDelete }: Props) {
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState('');
  const [formError, setFormError] = useState('');

  if (!account.email) {
    return <section id="my-routes" className="my-routes" aria-label="My routes" data-testid="my-routes">
      <h2 className="section-title">My routes</h2>
      {sentTo ? <div className="statusline" role="status" data-testid="status-link-sent">Check your email ({sentTo}) for a sign-in link from RoutePilot. It works for 20 minutes. <button type="button" className="link-button" onClick={() => { setSentTo(''); }}>Use a different email</button></div> : <>
        <p className="microcopy">Sign in with your email to save every route you optimize and open it on any device. Saved routes are kept for {account.days} days.</p>
        <form className="signin-form" onSubmit={async (event) => {
          event.preventDefault(); setFormError(''); setSending(true);
          const problem = await onSignIn(email.trim());
          setSending(false);
          if (problem) setFormError(problem); else setSentTo(email.trim());
        }}>
          <label className="sr-only" htmlFor="signin-email">Email address</label>
          <input id="signin-email" className="signin-input" type="email" inputMode="email" autoComplete="email" required placeholder="you@example.com" value={email} onChange={(event) => setEmail(event.target.value)} data-testid="input-signin-email" />
          <button className="secondary" type="submit" disabled={sending} data-testid="button-signin">{sending ? 'Sending…' : 'Sign in'}</button>
        </form>
        {formError && <div className="alert" role="alert">{formError}</div>}
      </>}
    </section>;
  }

  return <section id="my-routes" className="my-routes" aria-label="My routes" data-testid="my-routes">
    <div className="result-head"><h2 className="section-title">My routes</h2><button type="button" className="small-action" onClick={onSignOut} data-testid="button-signout">Sign out</button></div>
    <p className="microcopy">Signed in as <strong>{account.email}</strong>. Every route you optimize is saved here for {account.days} days.</p>
    {listError && <div className="alert" role="alert">{listError}</div>}
    {routes === null && !listError && <p className="empty-results">Loading your routes…</p>}
    {routes && routes.length === 0 && <p className="empty-results">No saved routes yet. Optimize a route and it will show up here.</p>}
    {routes && routes.length > 0 && <ol className="saved-routes">{routes.map((route) => <li key={route.id} className="saved-route" data-testid={`saved-route-${route.id}`}>
      <div className="saved-route-text">
        <div className="saved-route-title">{whenLabel(route.t)} · {route.n ?? 0} stop{route.n === 1 ? '' : 's'} · {route.mi ?? 0} mi · {minutesLabel(route.min)}</div>
        <div className="stop-meta">{MODE_LABEL[route.mode || ''] || 'Route'} from {route.first}</div>
      </div>
      <div className="saved-route-actions">
        <button type="button" className="small-action" onClick={() => onOpen(route.id)}>Open</button>
        <button type="button" className="small-action" onClick={() => { if (window.confirm('Delete this saved route?')) onDelete(route.id); }}>Delete</button>
      </div>
    </li>)}</ol>}
  </section>;
}
