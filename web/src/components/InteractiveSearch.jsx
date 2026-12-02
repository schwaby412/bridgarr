// Interactive search: every release Radarr/Sonarr/Lidarr found, in the app's own order of preference,
// with the reasons each one was rejected. Grab any of them.
import { useState } from 'react';
import { svc, formatBytes } from '../api.js';
import { Badge, Empty, ErrorBox, Modal, Spinner, Toggle, useAction, useAsync } from './ui.jsx';

const reasons = (r) => (r.rejections || []).map((x) => (typeof x === 'string' ? x : x.reason || x.message || JSON.stringify(x)));
const age = (r) => {
  const h = r.ageHours ?? (r.age != null ? r.age * 24 : null);
  if (h == null) return '—';
  if (h < 48) return `${Math.round(h)} h`;
  return `${Math.round(h / 24)} d`;
};

export default function InteractiveSearch({ service, item, onClose }) {
  const seasons = service === 'sonarr' ? (item.seasons || []).filter((s) => s.seasonNumber > 0).map((s) => s.seasonNumber) : [];
  const [season, setSeason] = useState(seasons[seasons.length - 1] ?? null);
  const [showRejected, setShowRejected] = useState(true);
  const [busy, run] = useAction();
  const [grabbed, setGrabbed] = useState(new Set());

  const query =
    service === 'radarr' ? { movieId: item.id } : service === 'sonarr' ? { seriesId: item.id, seasonNumber: season } : { artistId: item.id };
  const { data, error, loading } = useAsync(() => svc(service, '/release', { query }), [service, item.id, season]);

  const list = (data || []).map((r, i) => ({ ...r, rank: i + 1, why: reasons(r) }));
  const accepted = list.filter((r) => !r.rejected && !r.why.length);
  const shown = showRejected ? list : accepted;

  const grab = (r) =>
    run(r.guid, () => svc(service, '/release', { method: 'POST', body: { guid: r.guid, indexerId: r.indexerId } }), 'Sent to the download client').then(
      (ok) => ok && setGrabbed(new Set([...grabbed, r.guid])),
    );

  return (
    <Modal title={`Interactive search: ${item.title || item.artistName}`} onClose={onClose} wide>
      <div className="row gap wrap">
        {seasons.length > 0 && (
          <select value={season ?? ''} onChange={(e) => setSeason(Number(e.target.value))}>
            {seasons.map((n) => (
              <option key={n} value={n}>
                Season {n}
              </option>
            ))}
          </select>
        )}
        <Toggle checked={showRejected} onChange={setShowRejected} label="Show rejected releases" />
        <span className="muted small grow right">
          {data ? `${accepted.length} acceptable of ${list.length} found · listed in ${service[0].toUpperCase() + service.slice(1)}'s order of preference` : ''}
        </span>
      </div>
      {loading && <Spinner label="Searching every indexer… this can take a minute" />}
      <ErrorBox error={error} />
      {data && !shown.length && <Empty>No releases found.</Empty>}
      {shown.length > 0 && (
        <div className="table-wrap">
          <table className="table releases">
            <thead>
              <tr>
                <th>#</th>
                <th>Release</th>
                <th>Quality</th>
                <th>Score</th>
                <th>Size</th>
                <th>Age</th>
                <th>Peers</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const ok = !r.rejected && !r.why.length;
                return (
                  <tr key={r.guid} className={ok ? (r.rank === accepted[0]?.rank ? 'best' : '') : 'rejected'}>
                    <td className="muted">{r.rank}</td>
                    <td>
                      <div className="row-title wrap-text">{r.title}</div>
                      <div className="muted small">
                        {r.indexer} · {r.protocol}
                        {r.languages?.length ? ` · ${r.languages.map((l) => l.name).join(', ')}` : ''}
                        {r.customFormats?.length ? ` · ${r.customFormats.map((c) => c.name).join(', ')}` : ''}
                      </div>
                      {ok ? (
                        r.rank === accepted[0]?.rank && <div className="ok-text small">✓ Top pick: this is what an automatic search would grab</div>
                      ) : (
                        <ul className="why">
                          {r.why.map((w, i) => (
                            <li key={i}>{w}</li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className="nowrap">{r.quality?.quality?.name || '—'}</td>
                    <td>{r.customFormatScore ?? '—'}</td>
                    <td className="nowrap">{formatBytes(r.size)}</td>
                    <td className="nowrap">{age(r)}</td>
                    <td className="nowrap">{r.protocol === 'torrent' ? `${r.seeders ?? '?'} / ${r.leechers ?? '?'}` : '—'}</td>
                    <td>
                      {grabbed.has(r.guid) ? (
                        <Badge kind="ok">Grabbed</Badge>
                      ) : (
                        <button className={`btn small ${ok ? 'primary' : ''}`} disabled={!!busy} onClick={() => grab(r)} title={ok ? '' : 'Grab anyway, overriding the rejection'}>
                          {busy === r.guid ? '…' : 'Grab'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
