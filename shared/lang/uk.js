// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE. Ukrainian.
// Split into ordered chunks to keep the browser's catalog scripts small.
if (typeof module === 'object' && module.exports) {
  module.exports = Object.assign({}, require('./uk-part1'), require('./uk-part2'), require('./uk-part3'), require('./uk-part4'));
} else {
  var base = document.currentScript.src.replace(/uk\.js([?#].*)?$/, '');
  document.write('<script src="' + base + 'uk-part1.js"></' + 'script>');
  document.write('<script src="' + base + 'uk-part2.js"></' + 'script>');
  document.write('<script src="' + base + 'uk-part3.js"></' + 'script>');
  document.write('<script src="' + base + 'uk-part4.js"></' + 'script>');
}
