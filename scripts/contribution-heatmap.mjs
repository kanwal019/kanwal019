import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

// Fixed thresholds rather than GitHub's relative contribution levels.
function level(count) {
  if (count === 0) return 0;
  if (count <= 4) return 1;
  if (count <= 9) return 2;
  if (count <= 15) return 3;
  return 4;
}

for (const [count, expected] of [[0,0],[1,1],[4,1],[5,2],[9,2],[10,3],[15,3],[16,4],[100,4]]) {
  assert.equal(level(count), expected);
}

const themes = {
  light: {
    text: '#24292f', muted: '#57606a',
    colors: ['#ebedf0', '#9be9a8', '#40c463', '#30a14e', '#216e39'],
    outline: '#d0d7de'
  },
  dark: {
    text: '#e6edf3', muted: '#8b949e',
    colors: ['#161b22', '#0e4429', '#006d32', '#26a641', '#39d353'],
    outline: '#30363d'
  }
};

const labels = ['0', '1–4', '5–9', '10–15', '16+'];
const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const escapeXml = value => String(value).replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;'
}[c]));

function render(calendar, theme) {
  const { weeks, totalContributions } = calendar;
  assert.ok(weeks.length > 0 && weeks.length <= 54);
  const left = 40, top = 58, step = 15, square = 12;
  const width = Math.max(480, left + weeks.length * step + 12);
  const height = 194;
  const lines = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-labelledby="heatmap-title heatmap-desc">',
    '<title id="heatmap-title">GitHub contribution activity</title>',
    '<desc id="heatmap-desc">Contribution calendar with fixed daily ranges: 0, 1–4, 5–9, 10–15 and 16 or more.</desc>',
    '<g font-family="system-ui, -apple-system, Segoe UI, sans-serif">',
    '<text x="8" y="19" font-size="14" font-weight="600" fill="' + theme.text + '">' + totalContributions.toLocaleString('en-US') + ' contributions in the last year</text>'
  ];

  let lastMonth = '', lastMonthCol = -4;
  for (const [col, week] of weeks.entries()) {
    const x = left + col * step;
    for (const day of week.contributionDays) {
      assert.ok(Number.isInteger(day.contributionCount) && day.contributionCount >= 0);
      assert.ok(Number.isInteger(day.weekday) && day.weekday >= 0 && day.weekday <= 6);
      const month = day.date.slice(0,7);
      if (month !== lastMonth && col - lastMonthCol >= 3) {
        const name = months[Number(day.date.slice(5,7)) - 1];
        lines.push('<text x="' + x + '" y="48" font-size="10" fill="' + theme.muted + '">' + name + '</text>');
        lastMonth = month;
        lastMonthCol = col;
      }
      const y = top + day.weekday * step;
      const count = day.contributionCount;
      const title = escapeXml(day.date + ': ' + count + (count === 1 ? ' contribution' : ' contributions'));
      lines.push('<rect x="' + x + '" y="' + y + '" width="' + square + '" height="' + square + '" rx="2" fill="' + theme.colors[level(count)] + '" stroke="' + theme.outline + '" stroke-width="0.4"><title>' + title + '</title></rect>');
    }
  }

  for (const [weekday, name] of [[1,'Mon'],[3,'Wed'],[5,'Fri']]) {
    lines.push('<text x="8" y="' + (top + weekday * step + 10) + '" font-size="10" fill="' + theme.muted + '">' + name + '</text>');
  }

  lines.push('<text x="8" y="181" font-size="11" fill="' + theme.muted + '">Daily contributions:</text>');
  for (let i = 0; i < labels.length; i++) {
    const x = 116 + i * 68;
    lines.push('<rect x="' + x + '" y="170" width="12" height="12" rx="2" fill="' + theme.colors[i] + '" stroke="' + theme.outline + '" stroke-width="0.5"/>');
    lines.push('<text x="' + (x + 18) + '" y="181" font-size="11" fill="' + theme.text + '">' + labels[i] + '</text>');
  }
  lines.push('</g></svg>');
  return lines.join('\n');
}

const username = process.env.USERNAME;
const token = process.env.GITHUB_TOKEN;
if (!username || !token) throw new Error('USERNAME and GITHUB_TOKEN must be set.');

const query = 'query($login: String!) { user(login: $login) { contributionsCollection { contributionCalendar { totalContributions weeks { contributionDays { date weekday contributionCount } } } } } }';
const response = await fetch('https://api.github.com/graphql', {
  method: 'POST',
  headers: {
    Authorization: 'Bearer ' + token,
    'Content-Type': 'application/json',
    'User-Agent': 'profile-contribution-heatmap'
  },
  body: JSON.stringify({ query, variables: { login: username } }),
  signal: AbortSignal.timeout(30000)
});

if (!response.ok) throw new Error('GitHub GraphQL returned HTTP ' + response.status);
const result = await response.json();
if (result.errors?.length) throw new Error(result.errors.map(e => e.message).join('; '));
const calendar = result.data?.user?.contributionsCollection?.contributionCalendar;
if (!calendar || !Number.isInteger(calendar.totalContributions)) throw new Error('Contribution calendar not found.');

await mkdir('dist', { recursive: true });
for (const [name, theme] of Object.entries(themes)) {
  await writeFile('dist/contribution-heatmap-' + name + '.svg', render(calendar, theme), 'utf8');
}
console.log('Generated light and dark heatmaps with fixed thresholds.');
