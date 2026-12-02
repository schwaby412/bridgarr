import { useState } from 'react';
import { loadCalendar } from '../data.js';
import { Badge, Empty, PageHeader, Poster, ServiceErrors, Spinner, useApp, useAsync } from '../components/ui.jsx';
import Icon from '../components/icons.jsx';

const DAY = 86400000;
const startOfWeek = (d) => {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - x.getDay());
  return x;
};
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

export default function Calendar() {
  const { has } = useApp();
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()));
  const [show, setShow] = useState('all');
  const weeks = 2;
  const end = new Date(weekStart.getTime() + weeks * 7 * DAY - 1);

  const { data, loading } = useAsync(() => loadCalendar(weekStart, end, has), [weekStart.getTime()]);

  const events = (data?.events || []).filter((e) => show === 'all' || e.kind === show);
  const byDay = new Map();
  for (const e of events) {
    const k = dayKey(e.date);
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(e);
  }
  const days = Array.from({ length: weeks * 7 }, (_, i) => new Date(weekStart.getTime() + i * DAY));
  const today = dayKey(new Date());

  return (
    <>
      <PageHeader
        title="Calendar"
        subtitle={`${weekStart.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${end.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`}
      >
        <select value={show} onChange={(e) => setShow(e.target.value)}>
          <option value="all">Everything</option>
          <option value="movie">Movies</option>
          <option value="episode">TV</option>
          <option value="album">Music</option>
        </select>
        <button className="btn ghost" onClick={() => setWeekStart(new Date(weekStart.getTime() - 7 * DAY))}>
          <Icon name="chevronLeft" size={16} /> Prev
        </button>
        <button className="btn ghost" onClick={() => setWeekStart(startOfWeek(new Date()))}>
          Today
        </button>
        <button className="btn ghost" onClick={() => setWeekStart(new Date(weekStart.getTime() + 7 * DAY))}>
          Next <Icon name="chevronRight" size={16} />
        </button>
      </PageHeader>
      <ServiceErrors errors={data?.errors} />
      {loading && !data ? (
        <Spinner />
      ) : !events.length ? (
        <Empty>Nothing scheduled in this range.</Empty>
      ) : (
        <div className="agenda">
          {days.map((d) => {
            const list = byDay.get(dayKey(d));
            if (!list) return null;
            return (
              <div key={d.toISOString()} className={`agenda-day${dayKey(d) === today ? ' today' : ''}`}>
                <div className="agenda-date">
                  <span className="dow">{d.toLocaleDateString(undefined, { weekday: 'short' })}</span>
                  <span className="dom">{d.getDate()}</span>
                  <span className="muted small">{d.toLocaleDateString(undefined, { month: 'short' })}</span>
                </div>
                <ul className="agenda-items">
                  {list.map((e) => (
                    <li key={e.key} className="agenda-item">
                      <Poster src={e.poster} alt={e.title} />
                      <div className="grow">
                        <div className="row-title">{e.title}</div>
                        <div className="muted small">{e.subtitle}</div>
                      </div>
                      <div className="right">
                        {!e.allDay && (
                          <div className="muted small">
                            {e.date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                          </div>
                        )}
                        {e.hasFile ? (
                          <Badge kind="ok">Downloaded</Badge>
                        ) : e.date < new Date() ? (
                          <Badge kind="err">Missing</Badge>
                        ) : (
                          <Badge kind={e.kind === 'movie' ? 'info' : 'neutral'}>{{ movie: 'Movie', episode: 'TV', album: 'Music' }[e.kind]}</Badge>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
