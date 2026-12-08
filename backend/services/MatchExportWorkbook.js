const context = [
  ['level', '统计层级', 17],
  ['season', '赛事', 27],
  ['date', '比赛日期', 15],
  ['matchName', '对阵', 27]
];
const map = [
  ['mapNo', '图序', 8],
  ['mapName', '地图', 22]
];
const player = [
  ['teamName', '战队'],
  ['playerName', '选手', 18],
  ['role', '职责']
];
const basic = [
  ['kills', '消灭'],
  ['assists', '助攻'],
  ['deaths', '死亡'],
  ['damage', '伤害'],
  ['healing', '治疗'],
  ['mitigation', '抵挡']
];
const percent = (key, label) => [key, label, 15, '0.0%'];
const decimal = (key, label) => [key, label, Math.max(14, label.length * 2 + 2), '0.00'];

const levelColors = {
  赛事汇总: 'FFBFD9EE',
  赛事分地图: 'FFE2EFF9',
  单场汇总: 'FFF5D6AE',
  单场分地图: 'FFFAECD9',
  逐图明细: 'FFFFFFFF'
};

const definitions = {
  比赛与地图: [
    ...context,
    ...map,
    ['format', '赛制'],
    ['mode', '地图模式'],
    ['team1', '队伍一'],
    ['score1', '队一比分'],
    ['score2', '队二比分'],
    ['team2', '队伍二'],
    ['winner', '胜者'],
    ['matchCount', '比赛场数'],
    ['played', '地图局数'],
    decimal('minutes', '时长（分）'),
    ['ban1', '队一禁用'],
    ['ban2', '队二禁用']
  ],
  战队: [
    ...context,
    ['teamName', '战队'],
    ['mapName', '地图', 22],
    ['wins', '大比分胜'],
    ['losses', '大比分负'],
    ['matchDiff', '净胜大比分'],
    ['played', '地图局数'],
    ['mapWins', '地图胜'],
    ['mapLosses', '地图负'],
    ['mapDiff', '净胜图'],
    ['fb', '最后一击'],
    ['fbMaps', '最后一击统计图数']
  ],
  选手: [
    ...context,
    ...player,
    ...map,
    ['mapCount', '出场图数'],
    decimal('minutes', '出场时长（分）'),
    ['firstKills', '团战首杀次数'],
    percent('firstKillRate', '团战首杀率'),
    ['firstDeaths', '团战首死次数'],
    percent('firstDeathRate', '团战首死率'),
    ...basic,
    decimal('kd', 'K/D'),
    decimal('kad', 'KA/D'),
    ['fb', '最后一击'],
    ['teamFb', '在场战队最后一击'],
    percent('fleta', 'Fleta 指数'),
    ['fbMaps', '最后一击统计图数'],
    ...basic.map(([key, label]) => decimal(key + 'Per10', label + ' / 10 分钟'))
  ],
  英雄: [
    ...context,
    ...player,
    ['heroName', '英雄', 18],
    ...map,
    ['mapCount', '使用图数'],
    ['usage', '使用秒数'],
    percent('usageRate', '使用占比'),
    ['heroFb', '最后一击'],
    ['heroDeaths', '被击杀'],
    ['ready', '普通大招就绪'],
    ['used', '普通大招释放'],
    decimal('ultPer10', '释放 / 10 分钟')
  ]
};

function createWorkbook(filename) {
  const ExcelJS = require('exceljs');
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ filename, useStyles: true });
  workbook.creator = 'OWCS Stats';
  const sheets = new Map();
  const add = (name, cols) => {
    const section = { name, cols, part: 0, count: 0 };
    sheets.set(name, section);
    open(section);
  };
  function open(section) {
    section.part++;
    const name = section.name + (section.part > 1 ? ' ' + section.part : '');
    const ws = workbook.addWorksheet(name, { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });
    ws.columns = section.cols.map(([key, header, width, numFmt]) => ({
      key,
      header,
      width: width || Math.max(12, header.length * 2 + 3),
      style: numFmt ? { numFmt } : {}
    }));
    const header = ws.getRow(1);
    header.height = 25;
    header.eachCell((cell) => {
      cell.font = { name: 'Microsoft YaHei', bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF28313D' } };
      cell.alignment = { vertical: 'middle' };
    });
    header.commit();
    section.ws = ws;
    section.count = 1;
  }
  function finish(section) {
    section.ws.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: section.count, column: section.cols.length }
    };
    section.ws.commit();
  }
  for (const [name, columns] of Object.entries(definitions)) add(name, columns);
  return {
    write(name, values) {
      const section = sheets.get(name);
      if (section.count === 1048576) {
        finish(section);
        open(section);
      }
      const row = section.ws.addRow(values);
      const fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: levelColors[values.level] } };
      for (let column = 1; column <= section.cols.length; column++) row.getCell(column).fill = fill;
      if (values.level === '赛事汇总' || values.level === '单场汇总') {
        row.getCell(1).font = { bold: true, color: { argb: 'FF253444' } };
      }
      row.commit();
      section.count++;
    },
    async close() {
      for (const sheet of sheets.values()) finish(sheet);
      await workbook.commit();
    },
    abort() {
      workbook.stream.destroy();
    }
  };
}
module.exports = { createWorkbook };
