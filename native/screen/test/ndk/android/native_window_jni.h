// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// For test/androidview.cpp, as ../media/NdkMediaCodec.h.
#pragma once
#include <jni.h>
struct ANativeWindow;
void ANativeWindow_release(ANativeWindow *);
ANativeWindow *ANativeWindow_fromSurface(JNIEnv *, jobject);
