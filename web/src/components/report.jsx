// "Report a problem" (Overseerr issues).
import { useState } from 'react';
import { svc } from '../api.js';
import { Modal, useAction } from './ui.jsx';

export const ISSUE_TYPES = { 1: 'Video', 2: 'Audio', 3: 'Subtitles', 4: 'Other' };

export function ReportModal({ title, mediaId, seasons, onClose, onDone }) {
  const [type, setType] = useState(1);
  const [message, setMessage] = useState('');
  const [season, setSeason] = useState(0);
  const [episode, setEpisode] = useState(0);
  const [busy, run] = useAction();
  const submit = () =>
    run(
      'r',
      () =>
        svc('overseerr', '/issue', {
          method: 'POST',
          body: { issueType: Number(type), message: message.trim(), mediaId, problemSeason: Number(season), problemEpisode: Number(season) ? Number(episode) : 0 },
        }),
      'Thanks — your report was sent',
    ).then((r) => r && (onDone?.(), onClose()));

  return (
    <Modal
      title={`Report a problem: ${title}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!message.trim() || !!busy} onClick={submit}>
            {busy ? 'Sending…' : 'Send report'}
          </button>
        </>
      }
    >
      <div className="form-col">
        <label>
          What's wrong?
          <div className="row gap wrap">
            {Object.entries(ISSUE_TYPES).map(([id, label]) => (
              <label key={id} className={`chip${Number(type) === Number(id) ? ' on' : ''}`}>
                <input type="radio" name="itype" checked={Number(type) === Number(id)} onChange={() => setType(id)} />
                {label}
              </label>
            ))}
          </div>
        </label>
        {seasons?.length > 0 && (
          <div className="row gap">
            <label className="grow">
              Season
              <select value={season} onChange={(e) => setSeason(e.target.value)}>
                <option value={0}>All seasons</option>
                {seasons.map((s) => (
                  <option key={s.seasonNumber} value={s.seasonNumber}>
                    Season {s.seasonNumber}
                  </option>
                ))}
              </select>
            </label>
            {Number(season) > 0 && (
              <label className="grow">
                Episode
                <select value={episode} onChange={(e) => setEpisode(e.target.value)}>
                  <option value={0}>All episodes</option>
                  {Array.from({ length: seasons.find((s) => s.seasonNumber === Number(season))?.episodeCount || 0 }, (_, i) => (
                    <option key={i + 1} value={i + 1}>
                      Episode {i + 1}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}
        <label>
          Details
          <textarea rows={4} value={message} placeholder="e.g. audio is out of sync from about 20 minutes in" onChange={(e) => setMessage(e.target.value)} />
        </label>
      </div>
    </Modal>
  );
}
