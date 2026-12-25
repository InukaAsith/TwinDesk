// SPDX-License-Identifier: GPL-3.0-only
'use strict';
const path = require('path');
const fs = require('fs');

module.exports = function stageKWin(root, stage, copy) {
  // Keep the CMake source layout intact. Never stage a developer's build tree.
  const kde = 'linux/kde';
  const put = f => copy(path.join(root, f), path.join(stage, f));
  if (!fs.existsSync(path.join(root, kde, 'kde-capture'))) throw new Error('Run sh linux/kde/build.sh before packaging Full KVM');
  put(kde + '/kde-capture');
  for (const name of fs.readdirSync(path.join(root, kde))) {
    if (/\.(js|py)$/.test(name)) put(kde + '/' + name);
  }
  for (const name of ['CMakeLists.txt', 'input.cpp', 'input.json']) put(kde + '/input/' + name);
  for (const name of ['keys.c', 'helper.h']) put('linux-helper/src/' + name);
};
