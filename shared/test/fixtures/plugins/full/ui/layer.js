/* global layer */
const dot = document.createElement('div');
dot.className = 'full-dot';
layer.root.append(dot);
layer.send({ up: true, size: layer.size, page: typeof window.phoneview });
layer.capture((e) => {
  if ((e.type === 'mousedown' || e.type === 'mouseup') && e.button > 0) { layer.send({ mouse: `${e.type} ${e.button}` }); return true; }
  if (e.code !== layer.data.key) return false;
  if (e.type === 'keydown' && !e.repeat) layer.touch('down', 3, 0.25, 0.5);
  if (e.type === 'keyup') layer.touch('up', 3, 0.25, 0.5);
  return true;
});
layer.on('message', (m) => layer.send({ back: m }));
