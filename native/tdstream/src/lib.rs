// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TdStream: TwinDesk's own protocol for screens (docs/tdstream.md). No sockets and no clock in the
// protocol: the caller gives the time and the packets, so the same code runs in the apps and in the
// simulated network of the tests. ffi.rs puts it on a real socket, for C++ (include/tdstream.h).
mod came;
pub mod fec;
pub mod ffi;
pub mod lane;
pub mod paths;
pub mod recv;
pub mod send;
pub mod sim;
pub mod wire;
