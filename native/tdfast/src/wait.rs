// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The next packet, or none within a time. Elsewhere that's the socket's own timeout. On Windows a receive that times out
// can lose the packet that comes just then, and its millisecond is up to 16: there it's the socket's event and a
// high-resolution timer, and the receive never waits.

use std::net::{SocketAddr, UdpSocket};
use std::time::Duration;

#[cfg(windows)]
mod handles {
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    pub struct Handle(pub HANDLE);
    impl Drop for Handle {
        fn drop(&mut self) {
            if !self.0.is_null() {
                // SAFETY: ours, closed once.
                unsafe { CloseHandle(self.0) };
            }
        }
    }
}

pub struct Wait {
    #[cfg(windows)]
    ways: Option<(handles::Handle, handles::Handle)>, // a packet's event, the timer; none: the socket's timeout
    #[cfg(windows)]
    socket: usize,
    cur: Duration, // the socket's timeout now
}

impl Wait {
    #[cfg(not(windows))]
    pub fn new(_sock: &UdpSocket, first: Duration) -> Wait {
        Wait { cur: first }
    }

    #[cfg(not(windows))]
    pub fn packet(&mut self, sock: &UdpSocket, buf: &mut [u8], most: Duration) -> Option<(usize, SocketAddr)> {
        self.timed(sock, buf, most)
    }

    fn timed(&mut self, sock: &UdpSocket, buf: &mut [u8], most: Duration) -> Option<(usize, SocketAddr)> {
        if most != self.cur && sock.set_read_timeout(Some(most)).is_ok() {
            self.cur = most;
        }
        sock.recv_from(buf).ok()
    }

    #[cfg(windows)]
    pub fn new(sock: &UdpSocket, first: Duration) -> Wait {
        use std::os::windows::io::AsRawSocket;
        use windows_sys::Win32::Networking::WinSock::{WSAEventSelect, FD_READ};
        use windows_sys::Win32::System::Threading::*;
        let socket = sock.as_raw_socket() as usize;
        // SAFETY: plain calls; both handles are closed by Handle, and the event leaves the socket in Drop before that.
        let ways = unsafe {
            let event = handles::Handle(CreateEventW(std::ptr::null(), 0, 0, std::ptr::null()));
            let mut timer = CreateWaitableTimerExW(std::ptr::null(), std::ptr::null(), CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, TIMER_ALL_ACCESS);
            if timer.is_null() { // before Windows 10 1803
                timer = CreateWaitableTimerExW(std::ptr::null(), std::ptr::null(), 0, TIMER_ALL_ACCESS);
            }
            let timer = handles::Handle(timer);
            let ok = !event.0.is_null() && !timer.0.is_null() && WSAEventSelect(socket as _, event.0 as _, FD_READ as i32) == 0;
            if ok { Some((event, timer)) } else { None }
        };
        Wait { ways, socket, cur: first }
    }

    #[cfg(windows)]
    pub fn packet(&mut self, sock: &UdpSocket, buf: &mut [u8], most: Duration) -> Option<(usize, SocketAddr)> {
        use windows_sys::Win32::System::Threading::*;
        let Some((event, timer)) = &self.ways else { return self.timed(sock, buf, most) };
        let due = -((most.as_nanos() / 100).max(1) as i64); // from now, in 100 ns
        // SAFETY: two handles of ours, and a time that outlives the call.
        unsafe {
            if SetWaitableTimer(timer.0, &due, 0, None, std::ptr::null(), 0) == 0 {
                std::thread::sleep(most.min(Duration::from_millis(1)));
            } else {
                WaitForMultipleObjects(2, [event.0, timer.0].as_ptr(), 0, INFINITE);
            }
        }
        sock.recv_from(buf).ok() // more of them: the event is set again by this
    }
}

#[cfg(windows)]
impl Drop for Wait {
    fn drop(&mut self) {
        if self.ways.is_some() {
            // SAFETY: the socket is still open: the lane's thread holds it.
            unsafe { windows_sys::Win32::Networking::WinSock::WSAEventSelect(self.socket as _, 0, 0) };
        }
    }
}
