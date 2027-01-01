// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The names scripts know the computer by (fs, http, child_process, …), over plugsys.h: the plugins of TwinDesk 3 were written for
// Node.js, which isn't here. Each file in plugnode/ is one of them, in JavaScript, and evaluated when it's first asked for.
// Microsoft's compiler takes 16 KB of text in a piece.
#pragma once

namespace td::plug {

inline const char *const kBoot =
#include "plugnode/boot.inc"
    ;
struct NodeModule {
  const char *name, *text;
};
inline const NodeModule kModules[] = {
    {"assert",
#include "plugnode/assert.inc"
    },
    {"buffer",
#include "plugnode/buffer.inc"
    },
    {"child_process",
#include "plugnode/child_process.inc"
    },
    {"crypto",
#include "plugnode/crypto.inc"
    },
    {"dgram",
#include "plugnode/dgram.inc"
    },
    {"events",
#include "plugnode/events.inc"
    },
    {"fs",
#include "plugnode/fs.inc"
    },
    {"http",
#include "plugnode/http.inc"
    },
    {"https",
#include "plugnode/https.inc"
    },
    {"intl",
#include "plugnode/intl.inc"
    },
    {"net",
#include "plugnode/net.inc"
    },
    {"os",
#include "plugnode/os.inc"
    },
    {"path",
#include "plugnode/path.inc"
    },
    {"process",
#include "plugnode/process.inc"
    },
    {"querystring",
#include "plugnode/querystring.inc"
    },
    {"sqlite",
#include "plugnode/sqlite.inc"
    },
    {"stream",
#include "plugnode/stream.inc"
    },
    {"string_decoder",
#include "plugnode/string_decoder.inc"
    },
    {"test",
#include "plugnode/test.inc"
    },
    {"tls",
#include "plugnode/tls.inc"
    },
    {"url",
#include "plugnode/url.inc"
    },
    {"util",
#include "plugnode/util.inc"
    },
    {"web",
#include "plugnode/web.inc"
    },
    {"worker_threads",
#include "plugnode/worker_threads.inc"
    },
    {"zlib",
#include "plugnode/zlib.inc"
    },
};

inline const char *const kHost =
#include "plugnode/host.inc"
    ;

} // namespace td::plug

#include "plugnode/app.h"
