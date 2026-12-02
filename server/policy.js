// What a signed-in, non-admin user may do through the proxy.
// Everything not listed here is admin-only. Paths are relative to each service's API base.
const RULES = {
  overseerr: [
    ['GET', /^\/(search|status)$/],
    ['GET', /^\/discover\/[a-z0-9/]+$/],
    ['GET', /^\/genres\/(movie|tv)$/],
    ['GET', /^\/(movie|tv)\/\d+$/],
    ['GET', /^\/(movie|tv)\/\d+\/(recommendations|similar)$/],
    ['GET', /^\/tv\/\d+\/season\/\d+$/],
    ['GET', /^\/person\/\d+(\/combined_credits)?$/],
    ['GET', /^\/collection\/\d+$/],
    ['GET', /^\/request(\/count)?$/],
    ['POST', /^\/request$/],
    // Issues ("Reports"): list/read your own, create, comment on your own
    ['GET', /^\/issue$/],
    ['GET', /^\/issue\/\d+$/],
    ['POST', /^\/issue$/],
    ['POST', /^\/issue\/\d+\/comment$/],
  ],
  radarr: [['GET', /^\/(calendar|queue|movie|qualityprofile)$/]],
  sonarr: [['GET', /^\/(calendar|queue|series|qualityprofile)$/]],
  lidarr: [['GET', /^\/(calendar|queue|artist|qualityprofile)$/]],
  prowlarr: [],
  bazarr: [],
};

export function isAllowedForUser(service, method, subPath) {
  return (RULES[service] || []).some(([m, re]) => m === method && re.test(subPath));
}
