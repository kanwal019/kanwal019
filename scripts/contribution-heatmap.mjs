import { mkdir, readFile, writeFile } from 'node:fs/promises';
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


// Recolour the SVG produced by Platane/snk without changing its snake path.
// Match the calendar's exact day positions and refuse to publish if they differ.
function recolorSnake(svg, calendar, theme) {
  const days = new Map();
  for (const [col, week] of calendar.weeks.entries()) {
    for (const day of week.contributionDays) days.set(col + ':' + day.weekday, day);
  }
  const levels = new Map();
  const seen = new Set();
  const cellPattern = /<rect class="c(?: (c[0-9a-z]+))?" x="(\d+)" y="(\d+)"[^>]*\/>/g;
  svg = svg.replace(cellPattern, (tag, id, x, y) => {
    const key = ((Number(x) - 2) / 16) + ':' + ((Number(y) - 2) / 16);
    const day = days.get(key);
    if (!day) {
      assert.ok(!id, 'Snake has a contribution outside the calendar: ' + key);
      return tag;
    }
    assert.ok(!seen.has(key), 'Duplicate snake cell: ' + key);
    seen.add(key);
    const bucket = level(day.contributionCount);
    assert.equal(Boolean(id), bucket > 0, 'Snake and calendar disagree at ' + day.date);
    if (id) levels.set(id, bucket);
    return tag.replace('/>', ' data-date="' + escapeXml(day.date) + '" data-count="' + day.contributionCount + '" data-level="' + bucket + '"><title>' + escapeXml(day.date + ': ' + day.contributionCount + ' contributions') + '</title></rect>');
  });
  assert.equal(seen.size, days.size, 'Snake and heatmap calendar dimensions differ.');

  // Match both the base fill and the eat animation for each nonempty cell.
  const eaten = [[], [], [], [], []];
  const updatedRules = new Set();
  svg = svg.replace(/@keyframes (c[0-9a-z]+)\{((?:[^{}]|\{[^{}]*\})*)\}\.c\.\1\{([^{}]*)\}/g, (rule, id, frames, css) => {
    const bucket = levels.get(id);
    assert.ok(bucket, 'Unexpected animated contribution cell: ' + id);
    const times = frames.match(/^([\d.]+)%\{fill:var\(--c[1-4]\)\}([\d.]+)%,100%\{fill:var\(--ce\)\}$/);
    assert.ok(times, 'Unexpected snake animation format for ' + id);
    eaten[bucket].push([Number(times[1]), Number(times[2])]);
    updatedRules.add(id);
    return rule.replace(/var\(--c[1-4]\)/g, 'var(--c' + bucket + ')');
  });
  assert.equal(updatedRules.size, levels.size, 'Some snake cells were not recoloured.');
  svg = svg.replace(/--c([0-4]):[^;}]+/g, (_, n) => '--c' + n + ':' + theme.colors[Number(n)]);
  svg = svg.replace(/--ce:[^;}]+/, '--ce:' + theme.colors[0]);

  // Rebuild the animated progress bar from the same fixed levels and eat times.
  const total = levels.size;
  const fullWidth = calendar.weeks.length * 16;
  let position = 0;
  const barRules = [], bars = [];
  for (let bucket = 1; bucket <= 4; bucket++) {
    const events = eaten[bucket].sort((a, b) => a[1] - b[1]);
    if (!events.length) continue;
    const width = fullWidth * events.length / total;
    const id = 'fixedbar' + bucket;
    const frames = ['0%{transform:scale(0,1)}'];
    for (const [i, [start, end]] of events.entries()) {
      frames.push(start + '%{transform:scale(' + (i / events.length).toFixed(5) + ',1)}',
        end + '%{transform:scale(' + ((i + 1) / events.length).toFixed(5) + ',1)}');
    }
    frames.push('100%{transform:scale(1,1)}');
    barRules.push('@keyframes ' + id + '{' + frames.join('') + '}.u.' + id + '{fill:var(--c' + bucket + ');animation-name:' + id + ';transform-origin:' + position.toFixed(3) + 'px 0}');
    bars.push('<rect class="u ' + id + '" height="12" width="' + width.toFixed(3) + '" x="' + position.toFixed(3) + '" y="144"/>');
    position += width;
  }
  svg = svg.replace(/@keyframes u[0-9a-z]+\{(?:[^{}]|\{[^{}]*\})*\}\.u\.u[0-9a-z]+\{[^{}]*\}/g, '');
  svg = svg.replace(/<rect class="u u[0-9a-z]+"[^>]*\/>/g, '');
  svg = svg.replace('</style>', barRules.join('') + '</style>');
  // Put the bars before the snake body, as in the original SVG.
  if (bars.length) {
    assert.ok(svg.includes('<rect class="s s0"'), 'Snake body not found.');
    svg = svg.replace('<rect class="s s0"', bars.join('') + '<rect class="s s0"');
  }
  return svg.replace('</desc>', '; fixed daily levels: 0, 1–4, 5–9, 10–15, 16+.</desc>');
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
  const snakePath = 'dist/github-snake' + (name === 'dark' ? '-dark' : '') + '.svg';
  const snake = await readFile(snakePath, 'utf8');
  await writeFile(snakePath, recolorSnake(snake, calendar, theme), 'utf8');
}
console.log('Generated light and dark heatmaps and recoloured snake animations with fixed thresholds.');
