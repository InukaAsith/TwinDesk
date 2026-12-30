// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Windows' test programs only: their stdin and stdout as they are, without \r.
#include <fcntl.h>
#include <io.h>
static const int binary = _setmode(0, _O_BINARY) + _setmode(1, _O_BINARY);
int binmode() { return binary; }
