const assert = require('node:assert/strict');
const test = require('node:test');
const { extractUpcomingMatchesFromMatchesPage } = require('../services/UpcomingMatchesService');

const fixture = (leftLink, rightLink) => `
  <div class="match-info">
    <div class="match-info-tournament-name"><a href="/overwatch/Test_Event">Test Event</a></div>
    <span class="timer-object" data-timestamp="1791032400"></span>
    <div class="match-info-header-opponent-left"><span class="name">${leftLink}</span></div>
    <div class="match-info-header-opponent"><span class="name">${rightLink}</span></div>
  </div>`;

test('upcoming match parser keeps source names and converts timestamps to milliseconds', () => {
  const html = `
    <div class="match-info">
      <div class="match-info-tournament-name"><a href="/overwatch/Test"> OWCS Test </a></div>
      <span class="timer-object" data-timestamp="1786600000"></span>
      <div class="match-info-header-opponent-left"><span class="name"> Team A </span></div>
      <div class="match-info-header-opponent"><span class="name"> TBD </span></div>
    </div>`;
  assert.deepEqual(extractUpcomingMatchesFromMatchesPage(html), [{
    tournamentName: 'OWCS Test',
    timestamp: 1786600000000,
    link: 'https://liquipedia.net/overwatch/Test',
    team1: { name: 'Team A', wikiName: '' },
    team2: { name: 'TBD', wikiName: '' }
  }]);
});

test('red links identify BF and SEJ by the wiki title in their edit URL', () => {
  const [match] = extractUpcomingMatchesFromMatchesPage(fixture(
    '<a href="/overwatch/index.php?title=SEIJI_ESPORTS&amp;action=edit&amp;redlink=1" title="SEIJI ESPORTS (page does not exist)">SEJ</a>',
    '<a href="/overwatch/index.php?title=Black_Flag&amp;action=edit&amp;redlink=1" title="Black Flag (page does not exist)">BF</a>'
  ));
  assert.deepEqual(match.team1, { name: 'SEJ', wikiName: 'SEIJI ESPORTS' });
  assert.deepEqual(match.team2, { name: 'BF', wikiName: 'Black Flag' });
});

test('World Finals ticker cards keep one display name per opponent and the tournament link', () => {
  const html = `
    <div class="match-ticker-card" data-match-timestamp="1796270400">
      <div class="match-ticker-card&#95;&#95;opponent">
        <span class="name team-name-dynamic"><a href="/overwatch/Dallas_Fuel">
          <div class="team-shortname">DAL</div><div class="team-bracketname">Dallas Fuel</div><div class="team-name">Dallas Fuel</div>
        </a></span>
      </div>
      <div class="match-ticker-card&#95;&#95;opponent">
        <span class="name team-name-dynamic"><div class="team-shortname">TBD</div><div class="team-name">TBD</div></span>
      </div>
      <div class="match-ticker-card-tournament-name"><a href="/overwatch/Overwatch_Champions_Series/2026/World_Finals#Results">OWCS World Finals</a></div>
    </div>`;
  assert.deepEqual(extractUpcomingMatchesFromMatchesPage(html), [{
    tournamentName: 'OWCS World Finals',
    timestamp: 1796270400000,
    link: 'https://liquipedia.net/overwatch/Overwatch_Champions_Series/2026/World_Finals#Results',
    team1: { name: 'DAL', wikiName: 'Dallas Fuel' },
    team2: { name: 'TBD', wikiName: '' }
  }]);
});

test('article links take precedence over tooltips and preserve parentheses and encoded names', () => {
  const [match] = extractUpcomingMatchesFromMatchesPage(fixture(
    '<a href="https://liquipedia.net/overwatch/Team_(Academy)#Roster" title="Outdated tooltip">TA</a>',
    '<a href="/overwatch/%E9%98%9F%E4%BC%8D_Test" title="Other tooltip">TT</a>'
  ));
  assert.equal(match.team1.wikiName, 'Team (Academy)');
  assert.equal(match.team2.wikiName, '队伍 Test');
});

test('missing or invalid wiki links fall back to titles without the red-link tooltip suffix', () => {
  for (const href of ['', '/overwatch/index.php?action=edit', '/overwatch/%ZZ', 'https://example.com/overwatch/Other']) {
    const [match] = extractUpcomingMatchesFromMatchesPage(fixture(
      `<a href="${href}" title=" Black Flag   (page does not exist) ">BF</a>`,
      '<a title="Team (Academy)">TA</a>'
    ));
    assert.equal(match.team1.wikiName, 'Black Flag');
    assert.equal(match.team2.wikiName, 'Team (Academy)');
  }
});
