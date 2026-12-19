import { useCallback, useEffect, useState } from 'react';

const API_BASE = import.meta.env.VITE_API_BASE || '';

export default function App() {
  const [previews, setPreviews] = useState([]);
  const [showDestroyed, setShowDestroyed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');
  const [adminToken, setAdminToken] = useState(() => sessionStorage.getItem('prview-admin-token') || '');

  const requestHeaders = adminToken ? { Authorization: `Bearer ${adminToken}` } : {};

  const fetchPreviews = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/previews?all=${showDestroyed}`, { headers: requestHeaders });
      if (!res.ok) throw new Error(`API returned HTTP ${res.status}`);
      const data = await res.json();
      setPreviews(data.previews || []);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [showDestroyed, adminToken]);

  useEffect(() => {
    fetchPreviews();
    const timer = setInterval(fetchPreviews, 10_000);
    return () => clearInterval(timer);
  }, [fetchPreviews]);

  async function handleWake(id) {
    setBusyId(id);
    try {
      const res = await fetch(`${API_BASE}/api/previews/${id}/wake`, { method: 'POST', headers: requestHeaders });
      if (!res.ok) throw new Error(`Wake failed (${res.status})`);
      await fetchPreviews();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  async function handleDestroy(id) {
    setBusyId(id);
    try {
      const res = await fetch(`${API_BASE}/api/previews/${id}`, { method: 'DELETE', headers: requestHeaders });
      if (!res.ok) throw new Error(`Destroy failed (${res.status})`);
      await fetchPreviews();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  const runningCount = previews.filter((p) => p.status === 'RUNNING').length;
  const sleepingCount = previews.filter((p) => p.status === 'SLEEPING').length;
  const totalRamMb = previews
    .filter((p) => p.status === 'RUNNING')
    .reduce((sum, p) => sum + (p.ramUsageMb || 0), 0);

  return (
    <div className="container">
      <header className="header">
        <div>
          <h1>PRView Status Board</h1>
          <div className="subtitle">Self-hosted ephemeral Pull-Request environments</div>
        </div>
        <div className="controls">
          <label>
            Admin token{' '}
            <input
              type="password"
              value={adminToken}
              onChange={(e) => {
                setAdminToken(e.target.value);
                sessionStorage.setItem('prview-admin-token', e.target.value);
              }}
              placeholder="PRVIEW_ADMIN_TOKEN"
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={showDestroyed}
              onChange={(e) => setShowDestroyed(e.target.checked)}
            />{' '}
            Show Destroyed
          </label>
          <button onClick={fetchPreviews}>Refresh</button>
        </div>
      </header>

      {error && <div className="error-banner">{error}</div>}

      <section className="stats">
        <div className="stat-card">
          <div className="stat-label">Running</div>
          <div className="stat-value">{runningCount}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Sleeping</div>
          <div className="stat-value">{sleepingCount}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Active RAM</div>
          <div className="stat-value">{totalRamMb.toFixed(1)} MiB</div>
        </div>
      </section>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>PR</th>
              <th>Project</th>
              <th>Status</th>
              <th>Preview URL</th>
              <th>Commit</th>
              <th>RAM</th>
              <th>Last Accessed</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan="8">Loading previews...</td>
              </tr>
            ) : previews.length === 0 ? (
              <tr>
                <td colSpan="8">No preview environments found.</td>
              </tr>
            ) : (
              previews.map((p) => (
                <tr key={p._id}>
                  <td>#{p.prNumber}</td>
                  <td>{p.project}</td>
                  <td>
                    <span className={`badge badge-${p.status}`}>{p.status}</span>
                  </td>
                  <td>
                    {p.url && p.status !== 'DESTROYED' ? (
                      <a href={p.url} target="_blank" rel="noreferrer">
                        {p.url}
                      </a>
                    ) : (
                      p.url || '-'
                    )}
                  </td>
                  <td>
                    <code>{p.commitSha ? p.commitSha.slice(0, 7) : '-'}</code>
                  </td>
                  <td>{p.ramUsageMb ? `${p.ramUsageMb} MiB` : '-'}</td>
                  <td>{p.lastAccessedAt ? new Date(p.lastAccessedAt).toLocaleString() : '-'}</td>
                  <td>
                    {p.status === 'SLEEPING' && (
                      <button
                        className="btn-wake"
                        disabled={busyId === p._id}
                        onClick={() => handleWake(p._id)}
                      >
                        Wake
                      </button>
                    )}
                    {p.status !== 'DESTROYED' && (
                      <button
                        className="btn-destroy"
                        disabled={busyId === p._id}
                        onClick={() => handleDestroy(p._id)}
                      >
                        Destroy
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
