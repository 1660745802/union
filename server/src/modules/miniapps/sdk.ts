/**
 * window.union SDK v1 —— 运行在小应用 iframe 内，只与宿主（父页面 / Android WebView）通信。
 * 应用本身不持有令牌、不直连 API：所有能力都经宿主鉴权后代理。
 */
export const SDK_JS = `/* union miniapp SDK v1 */
(function () {
  var seq = 0;
  var pending = {};
  var host = null; // 'web' | 'android'
  var realtimeHandlers = [];
  var presenceHandlers = [];
  // 宿主（Web 端 iframe 或 Android WebView）在页面 URL 的 hash 里放一个会话号：
  // 每条消息带上它，宿主只认这个号，其它窗口往页面里投的 message 一律丢弃。
  var session = null;
  try {
    var m = /[#&]union-session=([0-9a-zA-Z_-]+)/.exec(window.location.hash || '');
    if (m) session = m[1];
  } catch (e) { /* 忽略 */ }

  function post(msg) {
    if (session) msg.session = session;
    if (window.UnionNative && window.UnionNative.postMessage) {
      host = 'android';
      window.UnionNative.postMessage(JSON.stringify(msg));
    } else if (window.parent && window.parent !== window) {
      host = 'web';
      window.parent.postMessage(msg, '*');
    }
  }

  window.addEventListener('message', function (ev) {
    // Web iframe 内只接受来自父窗口（宿主）的消息；Android 原生通过 evaluateJavascript 派发事件（ev.source 为 null）
    if (!window.UnionNative && window.parent && window.parent !== window && ev.source !== window.parent) return;
    var msg = ev.data;
    if (typeof msg === 'string') {
      try { msg = JSON.parse(msg); } catch (e) { return; }
    }
    if (!msg || !msg.__union) return;
    if (session && msg.session !== session) return;
    if (msg.type === 'response' && pending[msg.id]) {
      var cb = pending[msg.id];
      delete pending[msg.id];
      if (msg.error) cb.reject(new Error(msg.error));
      else cb.resolve(msg.data);
    } else if (msg.type === 'event') {
      var handlers = msg.event === 'presence' ? presenceHandlers : realtimeHandlers;
      for (var i = 0; i < handlers.length; i++) {
        try { handlers[i](msg.payload); } catch (e) { /* 应用内错误不影响宿主 */ }
      }
    }
  });

  function call(method, params) {
    return new Promise(function (resolve, reject) {
      var id = ++seq;
      pending[id] = { resolve: resolve, reject: reject };
      post({ __union: 1, type: 'request', id: id, method: method, params: params || {} });
      setTimeout(function () {
        if (pending[id]) {
          delete pending[id];
          reject(new Error('宿主无响应'));
        }
      }, 15000);
    });
  }

  var union = {
    version: '1.0.0',
    host: function () { return host; },
    ready: function () { return call('ready'); },
    request: function (capability) { return call('grant', { capability: capability }); },
    storage: {
      get: function () { return call('state.get'); },
      set: function (key, value, expectedRev) {
        return call('state.set', { key: String(key), value: String(value), expected_rev: expectedRev == null ? null : expectedRev });
      },
      clear: function () { return call('state.clear'); }
    },
    scores: {
      submit: function (score, meta) { return call('scores.submit', { score: Number(score), meta: meta || null }); },
      list: function (limit) { return call('scores.list', { limit: limit || 20 }); }
    },
    photos: {
      random: function (count) { return call('photos.random', { count: count || 1 }); }
    },
    timeline: {
      post: function (content, attachmentUids) {
        return call('timeline.post', { content: String(content), attachment_uids: attachmentUids || [] });
      }
    },
    realtime: {
      on: function (fn) { realtimeHandlers.push(fn); return union.realtime; },
      onPresence: function (fn) { presenceHandlers.push(fn); return union.realtime; },
      send: function (payload) { return call('realtime.send', { payload: payload }); },
      presence: function () { return call('realtime.presence'); },
      connect: function () { return call('realtime.connect'); }
    },
    notify: function (text) { return call('notify', { text: String(text).slice(0, 120) }); },
    haptic: function (style) { return call('haptic', { style: style || 'light' }); },
    setTitle: function (title) { return call('title', { title: String(title).slice(0, 40) }); },
    close: function (result) { return call('close', { result: result || null }); }
  };

  window.union = union;
  if (typeof window.UnionNative !== 'undefined') host = 'android';
  window.addEventListener('load', function () { post({ __union: 1, type: 'ready' }); });
})();
`;
