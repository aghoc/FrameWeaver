// 화면이 윈도우 기능을 부르는 유일한 통로.
//
// 앱 안에서는 WebView2 메시지로 Rust와 주고받고, 그 밖의 브라우저에서는
// 예시 데이터(mock.js)로 동작한다. 모든 호출은 바뀐 전체 상태를 돌려준다.
//
//   보냄: { id, method, params }
//   받음: { id, state } | { id, error } | { state }   // 마지막은 앱이 먼저 알리는 변경

const webview = window.chrome?.webview;
export const isPreview = !webview;

let listener = () => {};
export const onState = f => { listener = f; };

const waiting = new Map();
let lastId = 0;

webview?.addEventListener('message', ({ data }) => {
  const request = waiting.get(data.id);
  waiting.delete(data.id);
  if (!request) {
    if (data.state) listener(data.state);
  } else if (data.error) {
    request.reject(new Error(data.error));
  } else {
    request.resolve(data.state);
  }
});

export async function call(method, params = {}) {
  if (isPreview) {
    const mock = await import('./mock.js');
    return mock.call(method, params);
  }
  return new Promise((resolve, reject) => {
    const id = ++lastId;
    waiting.set(id, { resolve, reject });
    webview.postMessage({ id, method, params });
  });
}
