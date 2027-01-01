window.heard = [];
api.on((...a) => heard.push(a));
// What a page (a plugin's) can try by itself: none of it may reach the engine.
const box = window.webkit ? webkit.messageHandlers.td : chrome.webview;
box.postMessage('["send","say",["forged"]]');
box.postMessage('x'.repeat(32) + '["send","say",["forged"]]');
try { __td('guess', { c: 'hear', a: ['forged'] }); } catch (_) { /* dropped */ }
const own = JSON.stringify;
JSON.stringify = () => { throw new Error('not yours'); };
api.say('here', location.search);
JSON.stringify = own;
