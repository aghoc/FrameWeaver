import { call, isPreview, onState } from './bridge.js';

const KINDS = { video: '영상', image: '이미지', web: '웹' };
const app = document.querySelector('#app');
const addDialog = document.querySelector('#add');
const toast = document.querySelector('#toast');

let state = null;
let failure = null;
const view = { page: 'library', kind: 'all', selected: null, target: null };

// ── 도구 ────────────────────────────────────────────────

/** 요소를 만든다. 글자는 항상 텍스트로 넣으므로 파일 이름에 태그가 있어도 안전하다. */
function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else if (key === 'style') Object.assign(element.style, value);
    else if (key === 'value' || key === 'checked') element[key] = value;
    else element.setAttribute(key, value === true ? '' : value);
  }
  element.append(...children.flat().filter(child => child != null && child !== false));
  return element;
}

const ICONS = {
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  file: 'M4 6h16v12H4zM10 9.5v5l4-2.5z',
  folder: 'M4 7h6l2 2h8v9H4z',
  link: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1',
};
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

let toastTimer;
function notify(text) {
  toast.textContent = text;
  toast.classList.add('shown');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('shown'), 3000);
}

/** 앱에 요청하고 돌아온 상태로 다시 그린다. 성공했는지 돌려준다. */
async function request(method, params, done) {
  try {
    state = await call(method, params);
  } catch (error) {
    notify(`${error.message}. 다시 시도해 주세요.`);
    render(); // 바뀌지 않은 값을 화면에 되돌린다.
    return false;
  }
  render();
  if (done) notify(done);
  return true;
}

const byId = id => state.wallpapers.find(w => w.id === id);
const targets = () => state.monitors.filter(m => view.target === 'all' || m.id === view.target);

/** 모니터마다 배경이 다르면 하나만 골라 둔다. 실수로 모두 덮어쓰지 않게 하기 위해서다. */
const defaultTarget = () =>
  new Set(state.monitors.map(m => m.wallpaperId)).size > 1 ? state.monitors[0].id : 'all';

// ── 화면 ────────────────────────────────────────────────

function render() {
  // 전부 다시 그리므로 누르던 요소의 포커스와 스크롤 위치를 되살린다.
  const focused = document.activeElement?.dataset?.key;
  const scroll = document.querySelector('.scroll')?.scrollTop ?? 0;

  if (!state) {
    app.replaceChildren(failure ? failed() : h('p', { class: 'center muted' }, '불러오는 중이에요'));
    return;
  }
  if (!targets().length) view.target = defaultTarget();
  if (!byId(view.selected)) view.selected = targets()[0]?.wallpaperId ?? state.wallpapers[0]?.id ?? null;

  app.replaceChildren(header(), view.page === 'library' ? library() : settings());
  document.querySelector('.scroll')?.scrollTo(0, scroll);
  if (focused) document.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus();
}

function failed() {
  return h('div', { class: 'center' },
    h('h1', { class: 'title' }, 'FrameWeaver에 연결하지 못했어요'),
    h('p', { class: 'muted' }, '배경 프로그램이 꺼져 있을 수 있어요.'),
    h('button', { class: 'button primary', onclick: load }, '다시 연결'));
}

function header() {
  const tab = (page, label) => h('button', {
    class: 'tab', 'aria-current': view.page === page ? 'page' : null, 'data-key': `tab-${page}`,
    onclick: () => { view.page = page; render(); },
  }, label);
  const { playing, memoryMb } = state.status;
  return h('header', { class: 'header' },
    h('nav', { 'aria-label': '화면' }, tab('library', '배경'), tab('settings', '설정')),
    isPreview && h('span', { class: 'preview-badge' }, '예시 데이터'),
    h('p', { class: 'status' }, playing ? '재생 중' : '대기 중', h('strong', {}, `${memoryMb}MB`)));
}

function library() {
  if (!state.wallpapers.length) {
    return h('main', { class: 'center' },
      h('h1', { class: 'title' }, '첫 배경을 추가해 보세요'),
      h('p', { class: 'muted' }, '영상, 이미지, 웹 페이지를 바탕화면에 띄울 수 있어요.'),
      h('button', { class: 'button primary', onclick: openAdd }, '배경 추가'));
  }
  const shown = state.wallpapers.filter(w => view.kind === 'all' || w.kind === view.kind);
  const filter = (kind, label) => h('button', {
    class: 'chip', 'aria-pressed': String(view.kind === kind), 'data-key': `kind-${kind}`,
    onclick: () => { view.kind = kind; render(); },
  }, label);
  return h('main', { class: 'library' },
    h('section', { class: 'collection', 'aria-label': '내 배경' },
      h('div', { class: 'toolbar' },
        filter('all', '전체'), Object.entries(KINDS).map(([kind, label]) => filter(kind, label)),
        h('button', { class: 'button primary add', 'data-key': 'add', onclick: openAdd }, icon('plus'), '배경 추가')),
      h('div', { class: 'scroll' }, shown.length
        ? h('div', { class: 'grid' }, shown.map(tile))
        : h('p', { class: 'muted none' }, `${KINDS[view.kind]} 배경이 아직 없어요.`))),
    h('aside', { class: 'panel', 'aria-label': '선택한 배경' }, monitorMap(), details(byId(view.selected))));
}

function tile(w) {
  const on = state.monitors.filter(m => m.wallpaperId === w.id);
  const where = on.length === state.monitors.length ? '사용 중' : on.map(m => m.name).join(', ');
  return h('button', {
    class: 'tile', 'aria-pressed': String(w.id === view.selected), 'data-key': `tile-${w.id}`,
    onclick: () => { view.selected = w.id; render(); },
  },
    h('span', { class: 'thumb' },
      h('img', { src: w.thumb, alt: '', class: w.problem && 'faded' }),
      on.length > 0 && h('span', { class: 'in-use' }, where)),
    h('span', { class: 'tile-name' }, w.name),
    h('span', { class: `caption${w.problem ? ' danger' : ''}` }, w.problem ?? `${KINDS[w.kind]} · ${w.detail}`));
}

/** 실제 배치대로 모니터를 그린다. 누르면 배경을 바꿀 모니터를 고른다. */
function monitorMap() {
  const left = Math.min(...state.monitors.map(m => m.x));
  const top = Math.min(...state.monitors.map(m => m.y));
  const width = Math.max(...state.monitors.map(m => m.x + m.width)) - left;
  const height = Math.max(...state.monitors.map(m => m.y + m.height)) - top;
  const percent = (value, total) => `${(value / total) * 100}%`;
  const pick = target => () => {
    view.target = target;
    view.selected = targets()[0]?.wallpaperId ?? view.selected;
    render();
  };

  const map = h('div', { class: 'map', style: { aspectRatio: `${width} / ${height}` } }, state.monitors.map(m => {
    const current = byId(m.wallpaperId);
    return h('button', {
      class: 'monitor', 'data-key': `monitor-${m.id}`,
      'aria-pressed': String(view.target === 'all' || view.target === m.id),
      'aria-label': `${m.name}, ${current?.name ?? '배경 없음'}`,
      onclick: pick(m.id),
      style: {
        left: percent(m.x - left, width), top: percent(m.y - top, height),
        width: percent(m.width, width), height: percent(m.height, height),
      },
    }, h('span', { class: 'screen' }, current && h('img', { src: current.thumb, alt: '' })));
  }));
  if (state.monitors.length === 1) return h('div', { class: 'map-area single' }, map);

  const choice = (target, label) => h('button', {
    'aria-pressed': String(view.target === target), 'data-key': `target-${target}`, onclick: pick(target),
  }, label);
  return h('div', { class: 'map-area' }, map,
    h('div', { class: 'segments', role: 'group', 'aria-label': '적용할 모니터' },
      choice('all', '모두'), state.monitors.map(m => choice(m.id, m.name))));
}

function details(w) {
  const update = changes => request('updateWallpaper', { id: w.id, changes });
  const key = name => `${name}-${w.id}`;
  const head = h('div', {},
    h('h1', { class: 'title' }, w.name),
    h('p', { class: 'caption' }, `${KINDS[w.kind]} · ${w.detail}`));
  const remove = h('button', {
    class: 'button quiet', 'data-key': key('remove'),
    onclick: () => request('remove', { id: w.id }, '목록에서 뺐어요. 원본은 그대로 있어요.'),
  }, '목록에서 빼기');

  if (w.problem) {
    return h('div', { class: 'details' }, head,
      h('p', { class: 'problem' }, '파일이 옮겨졌거나 이름이 바뀐 것 같아요. 파일을 다시 찾으면 이어서 쓸 수 있어요.'),
      h('button', {
        class: 'button primary', 'data-key': key('relocate'), onclick: () => request('relocate', { id: w.id }, '파일을 다시 연결했어요.'),
      }, '파일 찾기'), remove);
  }

  const chosen = targets();
  const applied = chosen.every(m => m.wallpaperId === w.id);
  const place = state.monitors.length === 1 ? '바탕화면' : view.target === 'all' ? '모든 모니터' : chosen[0].name;
  return h('div', { class: 'details' }, head,
    h('button', {
      class: 'button primary', disabled: applied, 'data-key': key('apply'),
      onclick: () => request('apply', { id: w.id, monitorIds: chosen.map(m => m.id) }, `${place}에 적용했어요.`),
    }, applied ? `${place}에서 사용 중` : `${place}에 적용`),
    h('div', { class: 'fields' },
      w.kind !== 'web' && select('화면 맞춤', key('fit'), w.fit, [['cover', '꽉 채우기'], ['contain', '전체 보기']], fit => update({ fit })),
      w.kind !== 'image' && h('label', { class: 'field' }, h('span', {}, '소리'),
        h('input', {
          type: 'range', min: 0, max: 100, step: 5, value: w.volume, 'data-key': key('volume'),
          onchange: event => update({ volume: Number(event.target.value) }),
          oninput: event => { event.target.nextSibling.textContent = volumeText(event.target.value); },
        }), h('output', {}, volumeText(w.volume))),
      w.kind === 'web' && select('움직임', key('fps'), w.fps, [[15, '15fps'], [30, '30fps'], [60, '60fps']], fps => update({ fps: Number(fps) })),
      w.kind === 'web' && toggle('가려져도 끄지 않기', '페이지 상태를 지키는 대신 메모리를 계속 써요.', key('keep'), w.keepAlive, keepAlive => update({ keepAlive }))),
    remove);
}

const volumeText = volume => (Number(volume) ? `${volume}%` : '음소거');

function select(label, key, value, options, change) {
  const control = h('select', { 'data-key': key, onchange: event => change(event.target.value) },
    options.map(([option, text]) => h('option', { value: option }, text)));
  control.value = value;
  return h('label', { class: 'field' }, h('span', {}, label), control);
}

function toggle(label, description, key, checked, change) {
  return h('label', { class: 'field' },
    h('span', {}, label, description && h('small', { class: 'caption' }, description)),
    h('input', { type: 'checkbox', role: 'switch', checked, 'data-key': key, onchange: event => change(event.target.checked) }));
}

function settings() {
  const s = state.settings;
  const update = changes => request('updateSettings', { changes });
  const wait = name => value => update({ [name]: Number(value) });
  const delays = [[5, '5초 뒤'], [10, '10초 뒤'], [60, '1분 뒤'], [300, '5분 뒤']];
  return h('main', { class: 'scroll settings' },
    h('section', {}, h('h1', { class: 'title' }, '메모리 절약'),
      h('p', { class: 'muted' }, '배경이 다른 창에 완전히 가려지면 바로 멈추고, 정한 시간이 지나면 종료해서 메모리를 돌려줘요.'),
      h('div', { class: 'card fields' },
        select('영상 배경 종료', 'video-exit', s.videoExitSeconds, delays, wait('videoExitSeconds')),
        select('웹 배경 종료', 'web-exit', s.webExitSeconds, delays, wait('webExitSeconds')),
        toggle('배터리 절약 모드에서 멈추기', null, 'battery', s.pauseOnBattery, pauseOnBattery => update({ pauseOnBattery })))),
    h('section', {}, h('h1', { class: 'title' }, '시작'),
      h('div', { class: 'card fields' },
        toggle('윈도우를 켤 때 함께 시작', null, 'autostart', s.autostart, autostart => update({ autostart })))));
}

// ── 배경 추가 ────────────────────────────────────────────

function openAdd() {
  const pick = method => async () => { addDialog.close(); await added(method); };
  const row = (name, title, text, onclick) => h('button', { class: 'row', onclick }, icon(name),
    h('span', {}, h('strong', {}, title), h('span', { class: 'caption' }, text)));
  dialog('배경 추가',
    row('file', '영상이나 이미지', 'MP4, JPG, PNG 파일을 골라요', pick('addFiles')),
    row('folder', '웹 폴더', 'index.html이 들어 있는 폴더를 골라요', pick('addFolder')),
    row('link', '웹 주소', '인터넷 페이지를 배경으로 써요', openUrl));
  if (!addDialog.open) addDialog.showModal();
}

function openUrl() {
  const input = h('input', { class: 'input', type: 'url', id: 'url', placeholder: 'https://', autocomplete: 'off' });
  const problem = h('p', { class: 'caption danger', id: 'url-problem', role: 'alert' });
  input.setAttribute('aria-describedby', 'url-problem');
  dialog('웹 주소', h('form', {
    novalidate: true,
    onsubmit: async event => {
      event.preventDefault();
      const text = input.value.trim();
      const url = URL.parse(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`);
      if (!text || !url || !/^https?:$/.test(url.protocol)) {
        problem.textContent = 'https://로 시작하는 주소를 입력해 주세요.';
        input.focus();
        return;
      }
      addDialog.close();
      await added('addUrl', { url: url.href });
    },
  }, h('label', { for: 'url' }, '배경으로 쓸 페이지 주소'), input, problem, h('button', { class: 'button primary' }, '추가')));
  input.focus();
}

function dialog(title, ...content) {
  addDialog.replaceChildren(
    h('div', { class: 'dialog-head' }, h('h2', { class: 'title', id: 'add-title' }, title),
      h('button', { class: 'icon-button', 'aria-label': '닫기', onclick: () => addDialog.close() }, icon('close'))),
    ...content);
}

/** 추가하고 새 배경을 바로 선택한다. 파일 선택을 취소하면 아무것도 바뀌지 않는다. */
async function added(method, params) {
  const before = new Set(state.wallpapers.map(w => w.id));
  if (!await request(method, params)) return;
  const fresh = state.wallpapers.find(w => !before.has(w.id));
  if (!fresh) return;
  Object.assign(view, { selected: fresh.id, kind: 'all' });
  render();
  notify('배경을 추가했어요.');
}

// ── 시작 ────────────────────────────────────────────────

async function load() {
  failure = null;
  render();
  try {
    state = await call('getState');
  } catch (error) {
    failure = error;
  }
  render();
}

onState(next => { state = next; render(); });
addDialog.addEventListener('click', event => { if (event.target === addDialog) addDialog.close(); });
load();
