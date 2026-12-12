// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files (docs/plugins-proposal.md, 2.1, Wave 4): the File Sharing page's features, switched on and off as a plugin:
// Send files, drags across the screen edge, copy and paste files with shortcuts, the File Shelf, the shared folder
// and TwinDesk Drive with its shared folders. The engines stay the app's (each system's filedrop/filesend,
// filerecv/drop, dragrecv/dragin, fclip, smb, shared/outbox.js, shared/drive-host.js and Multi-device's sets of
// them), because ReZume, Phone Files, Photos, Photo backup and Camera's phone photos send and take files through
// them too. They read their switches through shared/files-gate.js: while the plugin is off, nothing is sent or
// taken unasked, the shortcuts and the File Shelf are off, the shared folder isn't offered or connected (the share
// itself stays) and Drive pauses; the other devices hear so, and the settings are kept. Turned on, the plugin tells
// the app (ctx.app 'files' running(v)); the File Sharing page (linux/, windows/ and mac/ui-files.js) is there while
// it runs.
'use strict';

// General › Modules' Files switched off before it was a plugin: it stays off.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('files') ? { $enabled: false } : {});

exports.activate = async (ctx) => {
  const files = await ctx.app.ready('files');
  ctx.onStop(() => files.running(false));
  files.running(true);
};
