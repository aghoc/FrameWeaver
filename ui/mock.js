// 맥이나 일반 브라우저에서 화면을 볼 때 쓰는 예시 데이터. 앱에는 넣지 않는다.
//
// 주소 뒤에 붙여 다른 상황을 볼 수 있다: ?scene=empty | single | error

const scene = new URLSearchParams(location.search).get('scene');

/** 언덕이 겹친 풍경을 그린다. 실제 앱에서는 파일에서 뽑은 미리보기가 들어온다. */
function landscape([top, bottom], hills, sun, seed) {
  const ridge = (base, height, shift) => {
    let path = `M0 360V${base}`;
    for (let x = 0; x <= 640; x += 16) {
      const y = base - height * (0.5 + 0.3 * Math.sin(x / 90 + shift) + 0.2 * Math.sin(x / 37 + shift * 2.3));
      path += `L${x} ${y.toFixed(1)}`;
    }
    return `${path}V360Z`;
  };
  const layers = hills.map((color, i) => `<path d="${ridge(230 + i * 45, 90 - i * 14, seed + i * 1.9)}" fill="${color}"/>`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" preserveAspectRatio="xMidYMid slice">
    <defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs>
    <rect width="640" height="360" fill="url(#g)"/><circle cx="${sun[0]}" cy="${sun[1]}" r="${sun[2]}" fill="${sun[3]}"/>${layers.join('')}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const wallpaper = (id, name, kind, detail, thumb, more = {}) => ({
  id, name, kind, detail, thumb, problem: null, fit: 'cover', volume: 0, fps: 30, keepAlive: false, ...more,
});

const state = {
  monitors: [
    { id: 'm1', name: '모니터 1', x: 0, y: 0, width: 2560, height: 1440, wallpaperId: 'w1' },
    { id: 'm2', name: '모니터 2', x: 2560, y: 240, width: 1920, height: 1080, wallpaperId: 'w3' },
  ],
  wallpapers: [
    wallpaper('w1', '새벽 능선', 'video', '2560×1440 · 60fps', landscape(['#27364f', '#d99a7c'], ['#5b5f7d', '#3c4663', '#222b42'], [450, 170, 30, '#ffe3bd'], 1)),
    wallpaper('w2', '비 오는 숲', 'video', '3840×2160 · 30fps', landscape(['#7d9a97', '#c9d6cd'], ['#7f9f8f', '#4f7565', '#28483f'], [150, 90, 0, '#fff'], 4)),
    wallpaper('w3', '별이 흐르는 밤', 'web', '로컬 폴더', landscape(['#0b1130', '#3b3f7a'], ['#262b5c', '#171b40', '#0c0f28'], [500, 80, 22, '#f3f0dc'], 2.6)),
    wallpaper('w4', '사막의 오후', 'image', '3840×2160', landscape(['#8cc3dd', '#f4dfba'], ['#dfa56b', '#c67f4b', '#8f5334'], [130, 90, 26, '#fffbe8'], 6)),
    wallpaper('w5', '겨울 호수', 'image', '2560×1440', landscape(['#b9d0e6', '#f3f6fa'], ['#a9bfd4', '#7e9ab7', '#54708f'], [330, 120, 24, '#ffffff'], 8)),
    wallpaper('w6', '파도 시뮬레이션', 'web', 'waves.example.com', landscape(['#0f6e84', '#8fd6cf'], ['#2f9ba0', '#1b7785', '#0f4f63'], [480, 100, 28, '#eafcf4'], 3.3)),
    wallpaper('w7', '노을 진 들판', 'video', '1920×1080 · 30fps', landscape(['#5a3a6e', '#f28f6b'], ['#a4536a', '#703a5c', '#3d2444'], [320, 200, 38, '#ffd59a'], 5), { problem: '파일을 찾을 수 없어요' }),
  ],
  settings: { autostart: true, pauseOnBattery: true, videoExitSeconds: 10, webExitSeconds: 60 },
  status: { playing: true, memoryMb: 187 },
};

if (scene === 'empty') {
  state.wallpapers = [];
  state.monitors.forEach(m => { m.wallpaperId = null; });
  state.status = { playing: false, memoryMb: 3 };
}
if (scene === 'single') state.monitors.length = 1;

const find = id => {
  const found = state.wallpapers.find(w => w.id === id);
  if (!found) throw new Error('배경을 찾을 수 없어요');
  return found;
};
let added = 0;
const add = (name, kind, detail) => {
  const hue = 40 + added * 70;
  state.wallpapers.unshift(wallpaper(`new${++added}`, name, kind, detail, landscape(
    [`hsl(${hue} 45% 45%)`, `hsl(${hue + 30} 60% 80%)`],
    [`hsl(${hue} 30% 55%)`, `hsl(${hue} 35% 40%)`, `hsl(${hue} 40% 25%)`], [420, 110, 26, '#fff8e6'], added * 1.7,
  )));
};

const methods = {
  getState() {},
  addFiles() { add(`추가한 영상 ${added + 1}`, 'video', '1920×1080 · 30fps'); },
  addFolder() { add(`추가한 웹 배경 ${added + 1}`, 'web', '로컬 폴더'); },
  addUrl({ url }) { add(new URL(url).hostname, 'web', new URL(url).hostname); },
  relocate({ id }) { find(id).problem = null; },
  remove({ id }) {
    state.wallpapers = state.wallpapers.filter(w => w.id !== id);
    state.monitors.forEach(m => { if (m.wallpaperId === id) m.wallpaperId = null; });
  },
  apply({ id, monitorIds }) {
    state.monitors.forEach(m => { if (monitorIds.includes(m.id)) m.wallpaperId = id; });
  },
  updateWallpaper({ id, changes }) { Object.assign(find(id), changes); },
  updateSettings({ changes }) { Object.assign(state.settings, changes); },
};

export async function call(method, params) {
  await new Promise(done => setTimeout(done, 120));
  if (scene === 'error') throw new Error('FrameWeaver가 응답하지 않아요');
  methods[method](params);
  const kinds = new Set(state.monitors.map(m => state.wallpapers.find(w => w.id === m.wallpaperId)?.kind));
  state.status = {
    playing: kinds.has('video') || kinds.has('web'),
    memoryMb: 3 + (kinds.has('video') ? 24 : 0) + (kinds.has('web') ? 160 : 0),
  };
  return structuredClone(state);
}
