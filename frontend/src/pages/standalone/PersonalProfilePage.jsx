import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSession } from '../../useSession.js';
import { request } from '../CoreBusinessShared.jsx';
import { PageStyles } from '../AnalyticsSettingsShared.jsx';

export function PersonalProfilePage() {
  const [profile, setProfile] = useState(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const { signOut } = useSession();
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    request('/profile')
      .then((result) => {
        if (!active) return;
        setProfile(result);
        setName(result.name);
        setEmail(result.email);
      })
      .catch((cause) => {
        if (active) setError(cause.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const saveProfile = async (event) => {
    event.preventDefault();
    setError('');
    setMessage('');
    setSaving(true);
    const passwordChanged = Boolean(newPassword);

    try {
      const updated = await request('/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          name,
          email,
          ...(passwordChanged ? { currentPassword, newPassword } : {}),
        }),
      });
      if (passwordChanged) {
        signOut();
        navigate('/login', { replace: true, state: { message: 'Password changed. Sign in again with your new password.' } });
        return;
      }
      setProfile(updated);
      setMessage('Your profile was saved.');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="im-page settings-page"><PageStyles /><style>{`
      .personal-profile-form{display:grid;gap:18px}
      .personal-profile-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
      .personal-profile-grid label{display:grid;gap:7px;color:#47574b;font-size:.82rem;font-weight:700}
      .personal-profile-grid input{width:100%;min-height:43px;padding:10px 12px;border:1px solid #dfe6df;border-radius:7px;background:#fff;color:#17211b}
      .personal-profile-actions{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
      .personal-profile-save{min-height:42px;padding:0 16px;border:0;border-radius:7px;background:#16803c;color:#fff;font-weight:700}
      .personal-profile-save:disabled{opacity:.6;cursor:not-allowed}
      .personal-profile-message{margin:0;color:#286542;font-size:.84rem}
      .personal-profile-error{margin:0;color:#913b31;font-size:.84rem}
      @media(max-width:640px){.personal-profile-grid{grid-template-columns:1fr}}
    `}</style><div className="im-wrap im-flow">
      <header className="im-head"><div><div className="im-eyebrow">Account / Personal</div><h1>Your personal profile</h1><p className="im-lede">Manage the account identity and credentials attached to your workspace access.</p></div><span className="im-tag">{profile?.role || 'Loading account'}</span></header>
      {loading ? <div className="im-status im-status-loading" role="status"><span className="im-spinner" /> Loading your profile…</div> : error && !profile
        ? <p className="im-status im-status-error" role="alert">{error}</p>
        : <section className="im-panel">
          <div className="im-panel-top"><div><div className="im-kicker">Account identity</div><h2>Personal details</h2><p>Changes are saved to your account.</p></div></div>
          <form className="personal-profile-form" onSubmit={saveProfile}>
            <div className="personal-profile-grid">
              <label>Name<input autoComplete="name" required minLength={2} maxLength={160} value={name} onChange={(event) => setName(event.target.value)} /></label>
              <label>Email address<input autoComplete="email" required type="email" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
              <label>Current password<input autoComplete="current-password" type="password" minLength={8} required={Boolean(newPassword)} value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /></label>
              <label>New password<input autoComplete="new-password" type="password" minLength={8} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /></label>
            </div>
            {error && <p className="personal-profile-error" role="alert">{error}</p>}
            {message && <p className="personal-profile-message" role="status">{message}</p>}
            <div className="personal-profile-actions"><button className="personal-profile-save" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save profile'}</button>{newPassword && <span className="im-muted">Changing your password will sign out this session.</span>}</div>
          </form>
        </section>}
    </div></main>
  );
}

export default PersonalProfilePage;
