import axios from 'axios';
/* global globalThis */
import { captureAnalyticsContext, trackError } from '@/utils/analytics';
import createStaticApi from './staticApi';
import { resolveRuntimeApiBaseUrl, routeRuntimeApiRequest } from './apiBaseUrl.mjs';
import { isApiPackage, isDisplayPackage } from './packageMode.mjs';
import { siteApi } from './siteRuntime';
import { interactionBase } from './interactionEndpoints.mjs';
import { getLiveUpcomingMatches } from './matchPolls';

// 创建axios实例
const isStaticExport = import.meta.env.MODE === 'static';
const api = isStaticExport ? createStaticApi() : isApiPackage ? siteApi : axios.create({
  baseURL: resolveRuntimeApiBaseUrl(globalThis.location?.pathname),
  timeout: 60000, // 增加到 60 秒以支持耗时的同步和 AI 操作
  headers: {
    'Content-Type': 'application/json'
  }
});

// 请求拦截器
if (!isDisplayPackage) api.interceptors.request.use(
  config => {
    // The SPA can move between public visualization and protected admin routes
    // without reloading this module, so choose the boundary per request.
    config.analyticsContext = captureAnalyticsContext();
    return routeRuntimeApiRequest(config, globalThis.location?.pathname);
  },
  error => {
    return Promise.reject(error);
  }
);

// 响应拦截器
if (!isDisplayPackage) api.interceptors.response.use(
  response => {
    return response.data;
  },
  error => {
    console.error('API Error:', error);
    trackError('API 请求', error, {}, error.config?.analyticsContext);
    return Promise.reject(error);
  }
);

// API服务
const apiService = {
  previewEntityMerge: (kind, sourceId, targetId) => api.post(`/${kind === 'team' ? 'teams' : 'players'}/${sourceId}/merge/preview`, { targetId }),
  applyEntityMerge: (kind, sourceId, targetId, fingerprint) => api.post(`/${kind === 'team' ? 'teams' : 'players'}/${sourceId}/merge`, { targetId, fingerprint }),
  // 赛季相关
  getSeasons: () => api.get('/seasons'),
  getSeasonById: (id) => api.get(`/seasons/${id}`),
  getSeasonTournament: (id) => api.get(`/seasons/${id}/tournament`),
  createSeason: (data) => api.post('/seasons', data),
  updateSeason: (id, data) => api.put(`/seasons/${id}`, data),
  deleteSeason: (id) => api.delete(`/seasons/${id}`),
  getSeasonDeletePreview: (id) => api.get(`/seasons/${id}/pre-delete-check`),
  previewLiquipediaRoster: (id) => api.post(`/seasons/${id}/liquipedia-roster/preview`, {}, { timeout: 120000 }),
  applyLiquipediaRoster: (id, previewToken, excludedTeamLinks = [], excludedPlayers = []) => api.post(`/seasons/${id}/liquipedia-roster/apply`, { previewToken, ...(excludedTeamLinks.length ? { excludedTeamLinks } : {}), ...(excludedPlayers.length ? { excludedPlayers } : {}) }, { timeout: 120000 }),
  previewLiquipediaTeams: id => api.post(`/seasons/${id}/liquipedia-teams/preview`, {}, { timeout: 120000 }),
  applyLiquipediaTeams: (id, previewToken, excludedTeamLinks = []) => api.post(`/seasons/${id}/liquipedia-teams/apply`, { previewToken, excludedTeamLinks }, { timeout: 120000 }),
  saveManualSeasonRoster: (id, data) => api.post(`/seasons/${id}/manual-roster`, data),

  // 队伍相关
  getTeams: () => api.get('/teams'),
  getTeamById: (id) => api.get(`/teams/${id}`),
  getTeamAdminContext: (id) => api.get(`/teams/${id}/admin-context`),
  createTeam: (data) => api.post('/teams', data),
  updateTeam: (id, data) => api.put(`/teams/${id}`, data),
  deleteTeam: (id) => api.delete(`/teams/${id}`),
  getTeamPlayers: (teamId) => api.get(`/teams/${teamId}/players`),

  // 选手相关
  getPlayers: () => api.get('/players'),
  getPlayerById: (id) => api.get(`/players/${id}`),
  getPlayerAdminContext: (id) => api.get(`/players/${id}/admin-context`),
  createPlayer: (data) => api.post('/players', data),
  updatePlayer: (id, data) => api.put(`/players/${id}`, data),
  deletePlayer: (id) => api.delete(`/players/${id}`),

  // 地图相关
  getMaps: () => api.get('/maps'),
  getMapById: (id) => api.get(`/maps/${id}`),
  createMap: (data) => api.post('/maps', data),
  updateMap: (id, data) => api.put(`/maps/${id}`, data),
  deleteMap: (id) => api.delete(`/maps/${id}`),

  // 英雄相关
  getHeroes: () => api.get('/heroes'),
  getHeroById: (id) => api.get(`/heroes/${id}`),
  createHero: (data) => api.post('/heroes', data),
  updateHero: (id, data) => api.put(`/heroes/${id}`, data),
  deleteHero: (id) => api.delete(`/heroes/${id}`),

  // 媒体资源（上传后由后端直接关联到对应实体）
  uploadMedia: (category, id, file) => {
    const form = new FormData();
    form.append('file', file);
    return api.post(`/media/${category}/${id}`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 120000
    });
  },
  clearMedia: (category, id) => api.delete(`/media/${category}/${id}`),

  // 比赛相关
  getUpcomingMatches: async () => isApiPackage && await interactionBase('voting')
    ? getLiveUpcomingMatches() : api.get('/matches/upcoming'),
  getMatches: (filters) => api.get('/matches', { params: filters }),
  getMatchById: (id) => api.get(`/matches/${id}`),
  getMatchData: (id) => api.get(`/matches/${id}/data`),
  createMatch: (data) => api.post('/matches', data),
  updateMatch: (id, data) => api.put(`/matches/${id}`, data),
  deleteMatch: (id) => api.delete(`/matches/${id}`),
  getMatchMapGames: (matchId) => api.get(`/matches/${matchId}/map-games`),
  syncExternalMatches: () => api.post('/matches/sync-external'),
  previewMatchExport: scope => api.post('/matches/export/preview', scope),
  exportMatches: scope => api.post('/matches/export', Array.isArray(scope) ? { matchIds: scope } : scope, { responseType: 'blob', timeout: 0 }),

  // 地图局相关
  getMapGames: (filters) => api.get('/map-games', { params: filters }),
  getMapGameById: (id) => api.get(`/map-games/${id}`),
  getMapGameEditContext: (id) => api.get(`/map-games/${id}/edit-context`),
  updateMapGame: (id, data) => api.put(`/map-games/${id}`, data),
  deleteMapGame: (id) => api.delete(`/map-games/${id}`),
  getMapGamePlayerStats: (mapGameId) => api.get(`/map-games/${mapGameId}/player-stats`),
  importMapData: (data) => api.post('/map-games/import', data),
  previewMapData: (data) => api.post('/map-games/preview', data),

  // 选手统计数据相关
  getPlayerStats: () => api.get('/player-stats'),
  getPlayerStatById: (id) => api.get(`/player-stats/${id}`),
  createPlayerStat: (data) => api.post('/player-stats', data),
  updatePlayerStat: (id, data) => api.put(`/player-stats/${id}`, data),
  deletePlayerStat: (id) => api.delete(`/player-stats/${id}`),

  // 统计数据相关
  getPlayerStatsData: (params) => api.get('/stats/player', { params }),
  getPlayerProfile: (playerId, params) => api.get(`/stats/player/${playerId}/profile`, { params }),
  getTeamStatsData: (params) => api.get('/stats/team', { params }),
  getSeasonStatsData: (params) => api.get('/stats/season', { params }),
  getHeroStatsData: (params) => api.get('/stats/hero', { params }),
  getHeroBanStatsData: (params) => api.get('/stats/hero/ban', { params }),
  getMapPickStatsData: (params) => api.get('/stats/map/pick', { params }),
  getHeroOverviewData: (params) => api.get('/stats/hero/overview', { params }),
  getHeroPlayersData: (params) => api.get('/stats/hero/players', { params }),
  getPlayerHeroesData: (params) => api.get('/stats/player/heroes', { params }),
  comparePlayers: (playerIds) => api.get('/stats/player/compare', { params: { playerIds } }),
  compareTeams: (teamIds) => api.get('/stats/team/compare', { params: { teamIds } }),
  
  // SeasonTeam相关
  getAllSeasonTeams: () => api.get('/season-teams'),
  getSeasonTeams: (seasonId) => api.get(`/seasons/${seasonId}/teams`),
  createSeasonTeam: (data) => api.post('/season-teams', data),
  bulkCreateSeasonTeams: (data) => api.post('/season-teams/bulk', data),
  updateSeasonTeam: (id, data) => api.put(`/season-teams/${id}`, data),
  deleteSeasonTeam: (id) => api.delete(`/season-teams/${id}`),
  
  // SeasonTeamPlayer相关
  getAllSeasonTeamPlayers: () => api.get('/season-team-players'),
  getSeasonTeamPlayers: (seasonTeamId) => api.get(`/season-teams/${seasonTeamId}/players`),
  createSeasonTeamPlayer: (data) => api.post('/season-team-players', data),
  bulkCreateSeasonTeamPlayers: (data) => api.post('/season-team-players/bulk', data),
  updateSeasonTeamPlayer: (id, data) => api.put(`/season-team-players/${id}`, data),
  deleteSeasonTeamPlayer: (id) => api.delete(`/season-team-players/${id}`),

  // Season Stats (New)
  getSeasonPlayerStats: (seasonId, params) => api.get(`/season-stats/${seasonId}`, params ? { params } : undefined),
  getSeasonTeamScoreStats: (seasonId, params) => api.get(`/season-stats/${seasonId}/team-score`, params ? { params } : undefined),
  getSeasonMapPickStats: (seasonId, params) => api.get(`/season-stats/${seasonId}/map-picks`, params ? { params } : undefined),
  getSeasonTeamCompositions: (seasonId, teamId, params) => api.get(`/season-stats/${seasonId}/teams/${teamId}/compositions`, params ? { params } : undefined),
  getSeasonTeamHeroStats: (seasonId, teamId, params) => api.get(`/season-stats/${seasonId}/teams/${teamId}/hero-stats`, params ? { params } : undefined),
  getSeasonFeatures: (seasonId) => api.get(`/season-stats/${seasonId}/features`),
  getSeasonStages: (seasonId) => api.get(`/season-stats/${seasonId}/stages`),
  createSeasonStage: (seasonId, data) => api.post(`/season-stats/${seasonId}/stages`, data),
  updateSeasonStage: (stageId, data) => api.put(`/season-stats/stages/${stageId}`, data),
  deleteSeasonStage: (stageId) => api.delete(`/season-stats/stages/${stageId}`),
  // Config (New)
  getAllConfigs: () => api.get('/config'),
  getConfig: (key) => api.get(`/config/${key}`),
  getSeasonVisualConfig: async seasonId => {
    try {
      return await api.get(`/config/visualize_season_${seasonId}`);
    } catch (error) {
      if (error.response?.status === 404) return {};
      throw error;
    }
  },
  updateConfig: (data) => api.post('/config', data),

};

export default apiService;
