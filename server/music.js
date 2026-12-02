// Music requests. Overseerr doesn't do music, so Bridgarr keeps its own small request queue
// and adds approved artists to Lidarr.
import { HttpError } from './users.js';

const poster = (a) => {
  const img = a.images?.find((i) => i.coverType === 'poster') || a.images?.[0];
  return img?.remoteUrl || img?.url || null;
};

export function createMusic({ store, users, notifier, lidarr }) {
  const d = () => {
    store.data.musicRequests ||= [];
    return store.data.musicRequests;
  };

  async function search(term) {
    if (!term?.trim()) return [];
    const [results, library] = await Promise.all([lidarr(`/artist/lookup?term=${encodeURIComponent(term.trim())}`), lidarr('/artist')]);
    const have = new Set(library.map((a) => a.foreignArtistId));
    return results.slice(0, 30).map((a) => {
      const req = d().find((r) => r.foreignArtistId === a.foreignArtistId && r.status !== 'declined');
      return {
        foreignArtistId: a.foreignArtistId,
        artistName: a.artistName,
        overview: a.overview,
        disambiguation: a.disambiguation,
        genres: a.genres || [],
        image: poster(a),
        inLibrary: have.has(a.foreignArtistId),
        requestStatus: req?.status || null,
      };
    });
  }

  async function addToLidarr(r, opts = {}) {
    const [profiles, metaProfiles, roots] = await Promise.all([lidarr('/qualityprofile'), lidarr('/metadataprofile'), lidarr('/rootfolder')]);
    const qp = profiles.find((p) => p.id === Number(opts.qualityProfileId)) || profiles[0];
    const mp = metaProfiles.find((p) => p.id === Number(opts.metadataProfileId)) || metaProfiles[0];
    const rf = roots.find((x) => x.path === opts.rootFolderPath) || roots[0];
    if (!qp || !mp || !rf) throw new HttpError(400, 'Lidarr needs at least one quality profile, metadata profile and root folder');
    return lidarr('/artist', {
      method: 'POST',
      body: {
        artistName: r.artistName,
        foreignArtistId: r.foreignArtistId,
        qualityProfileId: qp.id,
        metadataProfileId: mp.id,
        rootFolderPath: rf.path,
        monitored: true,
        monitorNewItems: 'all',
        addOptions: { monitor: 'all', searchForMissingAlbums: true },
      },
    });
  }

  async function request(user, { foreignArtistId }) {
    if (!/^[0-9a-f-]{36}$/i.test(String(foreignArtistId || ''))) throw new HttpError(400, 'Pick an artist');
    const found = (await lidarr(`/artist/lookup?term=${encodeURIComponent(`lidarr:${foreignArtistId}`)}`)).find((a) => a.foreignArtistId === foreignArtistId);
    if (!found) throw new HttpError(404, 'Lidarr could not find that artist');
    const artistName = found.artistName;
    const image = poster(found);
    if (!user.role || user.role !== 'admin') {
      if (d().filter((r) => r.userId === user.id && r.status === 'pending').length >= 20) throw new HttpError(400, 'You have 20 pending music requests already');
    }
    if (d().some((r) => r.foreignArtistId === foreignArtistId && r.status === 'pending')) throw new HttpError(409, 'Already requested');
    const r = { id: store.newId(), foreignArtistId, artistName, image: image || null, userId: user.id, userName: user.username, status: 'pending', createdAt: new Date().toISOString() };
    if (user.role === 'admin') {
      await addToLidarr(r);
      r.status = 'approved';
      r.decidedBy = user.username;
      r.decidedAt = r.createdAt;
    }
    d().unshift(r);
    store.save();
    if (r.status === 'pending')
      notifier.dispatch({ type: 'request.pending', title: `New music request: ${artistName}`, body: `Requested by ${user.username}`, image: r.image, source: 'Bridgarr' });
    return r;
  }

  const list = (user) => (user.role === 'admin' ? d() : d().filter((r) => r.userId === user.id));

  function get(id) {
    const r = d().find((x) => x.id === id);
    if (!r) throw new HttpError(404, 'Request not found');
    return r;
  }

  async function approve(id, admin, opts) {
    const r = get(id);
    if (r.status !== 'pending') throw new HttpError(400, 'Only pending requests can be approved');
    await addToLidarr(r, opts);
    Object.assign(r, { status: 'approved', decidedBy: admin.username, decidedAt: new Date().toISOString() });
    store.save();
    notifier.dispatch({ type: 'request.approved', title: `Request approved: ${r.artistName}`, body: 'Lidarr is searching for the albums now.', image: r.image, userId: r.userId, source: 'Bridgarr' });
    return r;
  }

  function decline(id, admin, reason) {
    const r = get(id);
    if (r.status !== 'pending') throw new HttpError(400, 'Only pending requests can be declined');
    Object.assign(r, { status: 'declined', reason: (reason || '').slice(0, 500), decidedBy: admin.username, decidedAt: new Date().toISOString() });
    store.save();
    notifier.dispatch({ type: 'request.declined', title: `Request declined: ${r.artistName}`, body: r.reason ? `Reason: ${r.reason}` : '', level: 'warning', image: r.image, userId: r.userId, source: 'Bridgarr' });
    return r;
  }

  function remove(id, user) {
    const r = get(id);
    if (user.role !== 'admin' && (r.userId !== user.id || r.status !== 'pending')) throw new HttpError(403, 'You can only cancel your own pending requests');
    store.data.musicRequests = d().filter((x) => x.id !== id);
    store.save();
  }

  return { search, request, list, approve, decline, remove };
}
