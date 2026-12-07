const Match = require('../models/Match');
const MapGame = require('../models/MapGame');
const PlayerStat = require('../models/PlayerStat');
const Season = require('../models/Season');
const Team = require('../models/Team');
const Map = require('../models/Map');
const Player = require('../models/Player');
const Hero = require('../models/Hero');
const PlayerHeroStat = require('../models/PlayerHeroStat');
const MapGameTimeline = require('../models/MapGameTimeline');
const sequelize = require('../config/database');
const matchExport = require('../services/MatchExportService');
const { createIncrementalMatchSyncService } = require('../services/IncrementalMatchSyncService');
const { createExternalMatchSyncClient } = require('../services/ExternalMatchSyncClient');
const { getUpcomingMatches } = require('../services/UpcomingMatchesService');
const { buildMatchDataDetail } = require('../services/MatchDataDetailService');

const EXTERNAL_MATCH_API_HEADERS = {
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  'Cache-Control': 'no-cache',
  Origin: 'https://match.owmini.xyz',
  Pragma: 'no-cache',
  Referer: 'https://match.owmini.xyz/',
  'Sec-CH-UA': '"Chromium";v="135", "Not:A-Brand";v="8"',
  'Sec-CH-UA-Mobile': '?0',
  'Sec-CH-UA-Platform': '"Windows"',
  'Sec-Fetch-Dest': 'empty',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Site': 'same-origin',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36'
};

let syncInProgress = false;
const incrementalMatchSyncService = createIncrementalMatchSyncService({
  client: createExternalMatchSyncClient({ headers: EXTERNAL_MATCH_API_HEADERS })
});

const runExternalMatchSync = async ({ source = 'manual' } = {}) => {
  if (syncInProgress) {
    return {
      message: '同步进行中，已跳过本次请求',
      data: { skipped: true, source, errors: [] }
    };
  }
  syncInProgress = true;
  try {
    const result = await incrementalMatchSyncService.run({ source });
    try { await require('../services/MatchPollService').reconcilePolls(); }
    catch (error) { console.error('[match-polls] 关联暂未完成，将在下次读取时重试:', error.message); }
    return result;
  } finally {
    syncInProgress = false;
  }
};

const MatchController = {
  // 从 Liquipedia 获取 Upcoming 的 S/A 级赛事（带服务器级缓存）
  getUpcomingMatches: async (req, res) => {
    try {
      const result = await getUpcomingMatches();
      res.status(200).json(result);
    } catch (error) {
      console.error('Failed to fetch upcoming matches from Liquipedia:Matches:', error);
      res.status(500).json({ error: error.message });
    }
  },

  // 获取所有比赛
  getAll: async (req, res) => {
    try {
      const { page = 1, pageSize = 10, seasonId, mapId, startDate, endDate } = req.query;
      const where = await matchExport.matchWhere({ seasonId, teamId: req.query.teamId, startDate, endDate });

      // 如果有 mapId 过滤条件，则需要连表过滤 MapGame
      let includeMapGame = null;
      if (mapId) {
        includeMapGame = {
          model: MapGame,
          as: 'mapGames',
          where: { mapId },
          required: true,
          attributes: []
        };
      }

      const limit = parseInt(pageSize, 10);
      const offset = (parseInt(page, 10) - 1) * limit;

      const includeArr = [
        { model: Season },
        { model: Team, as: 'team1' },
        { model: Team, as: 'team2' },
        { model: Team, as: 'winner' }
      ];
      if (includeMapGame) includeArr.push(includeMapGame);

      const { count, rows } = await Match.findAndCountAll({
        where,
        include: includeArr,
        limit,
        offset,
        order: [['matchDate', 'DESC'], ['createdAt', 'DESC'], ['id', 'DESC']],
        distinct: true
      });

      // 手动计算没有分页时的真实 total (如果带 mapId 等多表条件，findAndCountAll 可能受影响，这里用 distinct: true 通常可以解决，但是我们可以确保前端收到正确分页信息)
      res.status(200).json({
        total: count,
        list: rows
      });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  },

  // 获取单个比赛
  getById: async (req, res) => {
    try {
      const { id } = req.params;
      const match = await Match.findByPk(id, {
        include: [
          { model: Season },
          { model: Team, as: 'team1' },
          { model: Team, as: 'team2' },
          { model: Team, as: 'winner' }
        ]
      });
      if (!match) {
        return res.status(404).json({ error: 'Match not found' });
      }
      res.status(200).json(match);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  },

  // 后台比赛列表使用的完整只读检查数据
  getData: async (req, res) => {
    try {
      const { id } = req.params;
      const match = await Match.findByPk(id, {
        include: [
          { model: Season },
          { model: Team, as: 'team1' },
          { model: Team, as: 'team2' },
          { model: Team, as: 'winner' }
        ]
      });
      if (!match) return res.status(404).json({ error: 'Match not found' });

      const mapGames = await MapGame.findAll({
        where: { matchId: id },
        include: [
          { model: Team, as: 'winner' },
          { model: Map },
          { model: Hero, as: 'team1BanHero' },
          { model: Hero, as: 'team2BanHero' },
          { model: MapGameTimeline, as: 'timeline' }
        ],
        order: [['externalRoundIndex', 'ASC'], ['id', 'ASC']]
      });
      const mapGameIds = mapGames.map(mapGame => mapGame.id);
      const playerStats = mapGameIds.length === 0 ? [] : await PlayerStat.findAll({
        where: { mapGameId: mapGameIds },
        include: [
          { model: Player, as: 'player' },
          { model: Hero, as: 'hero' },
          { model: Team, as: 'team' },
          {
            model: PlayerHeroStat,
            as: 'heroStats',
            include: [{ model: Hero, as: 'hero' }]
          }
        ],
        order: [['teamId', 'ASC'], ['playerId', 'ASC']]
      });
      res.status(200).json(buildMatchDataDetail({ match, mapGames, playerStats }));
    } catch (error) {
      console.error('获取比赛检查数据失败:', error);
      res.status(500).json({ error: error.message });
    }
  },

  // 创建比赛
  create: async (req, res) => {
    try {
      // 提取地图局数据
      const { mapGames, ...matchData } = req.body;
      
      // 创建比赛
      const match = await Match.create(matchData);
      
      // 如果有地图局数据，创建地图局和选手统计数据
      if (mapGames && mapGames.length > 0) {
        for (const mapGameData of mapGames) {
          // 提取选手统计数据
          const { playerStats, ...mapGameInfo } = mapGameData;
          
          // 设置地图局的比赛ID
          mapGameInfo.matchId = match.id;
          
          // 创建地图局
          const mapGame = await MapGame.create(mapGameInfo);
          
          // 如果有选手统计数据，创建选手统计数据
          if (playerStats && playerStats.length > 0) {
            for (const playerStatData of playerStats) {
              // 设置选手统计数据的地图局ID
              playerStatData.mapGameId = mapGame.id;
              
              // 创建选手统计数据
              await PlayerStat.create(playerStatData);
            }
          }
        }
      }
      
      // 重新获取比赛数据，包含关联数据
      const createdMatch = await Match.findByPk(match.id, {
        include: [
          { model: Season },
          { model: Team, as: 'team1' },
          { model: Team, as: 'team2' },
          { model: Team, as: 'winner' }
        ]
      });
      
      res.status(201).json(createdMatch);
    } catch (error) {
      console.error('创建比赛失败:', error);
      res.status(400).json({ error: error.message });
    }
  },

  // 更新比赛
  update: async (req, res) => {
    try {
      const { id } = req.params;
      const match = await Match.findByPk(id);
      if (!match) {
        return res.status(404).json({ error: 'Match not found' });
      }
      await match.update(req.body);
      res.status(200).json(match);
    } catch (error) {
      res.status(400).json({ error: error.message });
    }
  },

  // 删除比赛
  delete: async (req, res) => {
    try {
      const { id } = req.params;
      const match = await Match.findByPk(id);
      if (!match) {
        return res.status(404).json({ error: 'Match not found' });
      }
      
      // 获取所有关联的地图局ID
      const mapGames = await MapGame.findAll({ where: { matchId: id } });
      const mapGameIds = mapGames.map(mg => mg.id);
      
      // 在事务中级联删除
      await sequelize.transaction(async (t) => {
        if (mapGameIds.length > 0) {
          // 1. 删除地图局下的选手统计数据
          await PlayerStat.destroy({ 
            where: { mapGameId: mapGameIds },
            transaction: t
          });
          
          // 2. 删除关联的地图局
          await MapGame.destroy({ 
            where: { matchId: id },
            transaction: t
          });
        }
        
        // 3. 删除比赛
        await match.destroy({ transaction: t });
      });
      
      res.status(200).json({ message: 'Match deleted successfully' });
    } catch (error) {
      console.error('Delete match error:', error);
      res.status(500).json({ error: error.message });
    }
  },

  // 获取比赛的地图局
  getMapGames: async (req, res) => {
    try {
      const { id } = req.params;
      const match = await Match.findByPk(id);
      if (!match) {
        return res.status(404).json({ error: 'Match not found' });
      }
      const mapGames = await MapGame.findAll({
        where: { matchId: id },
        include: [
          { model: Team, as: 'winner' },
          { model: Map },
          { model: Hero, as: 'team1BanHero' },
          { model: Hero, as: 'team2BanHero' },
          {
            model: MapGameTimeline,
            as: 'timeline',
            attributes: { exclude: ['payload'] }
          }
        ]
      });
      res.status(200).json(mapGames);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  },

  // 从外部API同步比赛数据
  syncExternalMatches: async (req, res) => {
    try {
      const result = await runExternalMatchSync({ source: 'manual' });
      res.status(200).json(result);
    } catch (error) {
      console.error('同步外部API失败:', error);
      res.status(400).json({ error: error.message });
    }
  },

  previewExport: async (req, res) => {
    try {
      res.json(await matchExport.preview(req.body));
    } catch (error) {
      res.status(error.status || 500).json({ error: error.message });
    }
  },

  exportMatches: async (req, res) => {
    try {
      const file = await matchExport.exportFile(req.body);
      res.download(file.filename, 'matches_export.xlsx', error => {
        file.cleanup().catch(err => console.error('清理导出文件失败', err.message));
        if (error && !res.headersSent && !res.destroyed) res.status(500).end();
      });
    } catch (error) {
      res.status(error.status || 500).json({ error: error.message });
    }
  }
};

MatchController.runExternalMatchSync = runExternalMatchSync;

module.exports = MatchController;
