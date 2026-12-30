// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk for Android as adb names it. TwinDesk 4's preview on a computer goes with the preview on the phone, an app of its
// own beside the ordinary one (android/app/build.gradle.kts, -Ppreview). Its classes keep their names.
'use strict';
const CODE = 'com.twindesk.android';
const APP_ID = process.env.TWINDESK_PREVIEW ? `${CODE}.preview` : CODE;
module.exports = { APP_ID, part: (name) => `${APP_ID}/${CODE}.${name}` };
