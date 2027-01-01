// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Packets off a socket, with when they came to this device and not when we got round to reading them: a busy phone reads
// late, and by our own clock that looks like a line with a queue in it, which everyone then goes slower for.
use std::net::{SocketAddr, UdpSocket};

/// Has the system note when each comes, where it can.
pub fn noted(sock: &UdpSocket) {
    #[cfg(unix)]
    unix::noted(sock);
    #[cfg(not(unix))]
    let _ = sock;
}

/// One packet: its length, who sent it, and for how long it lay here already (µs; 0 where the system doesn't say).
pub fn recv(sock: &UdpSocket, buf: &mut [u8]) -> std::io::Result<(usize, SocketAddr, u64)> {
    #[cfg(unix)]
    return unix::recv(sock, buf);
    #[cfg(not(unix))]
    sock.recv_from(buf).map(|(n, from)| (n, from, 0))
}

/// Is there one that nobody read yet?
pub fn more(sock: &UdpSocket) -> bool {
    #[cfg(unix)]
    {
        use std::os::fd::AsRawFd;
        let mut n: libc::c_int = 0;
        // SAFETY: an open socket, and room for the number.
        unsafe { libc::ioctl(sock.as_raw_fd(), libc::FIONREAD as _, &mut n) == 0 && n > 0 }
    }
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawSocket;
        #[link(name = "ws2_32")]
        extern "system" {
            fn ioctlsocket(s: usize, cmd: i32, arg: *mut u32) -> i32;
        }
        let mut n = 0u32;
        // SAFETY: as above; 0x4004667f is FIONREAD.
        unsafe { ioctlsocket(sock.as_raw_socket() as usize, 0x4004_667f, &mut n) == 0 && n > 0 }
    }
}

#[cfg(unix)]
mod unix {
    use super::*;
    use std::mem::{size_of, zeroed};
    use std::os::fd::AsRawFd;

    #[cfg(any(target_os = "linux", target_os = "android"))]
    const WISH: libc::c_int = libc::SO_TIMESTAMPNS;
    #[cfg(not(any(target_os = "linux", target_os = "android")))]
    const WISH: libc::c_int = libc::SO_TIMESTAMP;

    pub fn noted(sock: &UdpSocket) {
        let on: libc::c_int = 1;
        // SAFETY: an open socket and an int. Refused, there's no time with the packets, and 0 is said.
        unsafe { libc::setsockopt(sock.as_raw_fd(), libc::SOL_SOCKET, WISH, &on as *const _ as _, size_of::<libc::c_int>() as _) };
    }

    pub fn recv(sock: &UdpSocket, buf: &mut [u8]) -> std::io::Result<(usize, SocketAddr, u64)> {
        // SAFETY: every pointer is to what lives here until recvmsg is back; the lengths are theirs.
        unsafe {
            let mut room = [0u64; 16];
            let mut iov = libc::iovec { iov_base: buf.as_mut_ptr() as _, iov_len: buf.len() };
            let mut n = 0;
            let ((), from) = socket2::SockAddr::try_init(|addr, len| {
                let mut m: libc::msghdr = zeroed();
                m.msg_name = addr as _;
                m.msg_namelen = *len;
                m.msg_iov = &mut iov;
                m.msg_iovlen = 1;
                m.msg_control = room.as_mut_ptr() as _;
                m.msg_controllen = std::mem::size_of_val(&room) as _;
                let got = libc::recvmsg(sock.as_raw_fd(), &mut m, 0);
                if got < 0 {
                    return Err(std::io::Error::last_os_error());
                }
                *len = m.msg_namelen;
                n = got as usize;
                room[15] = lay(&m);
                Ok(())
            })?;
            let from = from.as_socket().ok_or(std::io::ErrorKind::InvalidData)?;
            Ok((n, from, room[15]))
        }
    }

    /// How long ago it came. Both times are the wall clock's; one that was set meanwhile says nothing.
    unsafe fn lay(m: &libc::msghdr) -> u64 {
        let mut c = libc::CMSG_FIRSTHDR(m);
        while !c.is_null() {
            if (*c).cmsg_level == libc::SOL_SOCKET {
                #[cfg(any(target_os = "linux", target_os = "android"))]
                let at = ((*c).cmsg_type == libc::SCM_TIMESTAMPNS).then(|| {
                    let t: libc::timespec = std::ptr::read_unaligned(libc::CMSG_DATA(c) as _);
                    t.tv_sec as i64 * 1_000_000 + t.tv_nsec as i64 / 1_000
                });
                #[cfg(not(any(target_os = "linux", target_os = "android")))]
                let at = ((*c).cmsg_type == libc::SCM_TIMESTAMP).then(|| {
                    let t: libc::timeval = std::ptr::read_unaligned(libc::CMSG_DATA(c) as _);
                    t.tv_sec as i64 * 1_000_000 + t.tv_usec as i64
                });
                if let Some(at) = at {
                    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_micros() as i64);
                    return if (0..2_000_000).contains(&(now - at)) { (now - at) as u64 } else { 0 };
                }
            }
            c = libc::CMSG_NXTHDR(m, c);
        }
        0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn it_says_how_long_a_packet_lay() {
        let (a, b) = (UdpSocket::bind("127.0.0.1:0").unwrap(), UdpSocket::bind("127.0.0.1:0").unwrap());
        noted(&b);
        std::thread::sleep(Duration::from_millis(50)); // Linux begins with it a moment later
        b.set_read_timeout(Some(Duration::from_millis(20))).unwrap();
        assert!(!more(&b));
        a.send_to(b"abc", b.local_addr().unwrap()).unwrap();
        std::thread::sleep(Duration::from_millis(60));
        assert!(more(&b));
        let mut buf = [0u8; 9];
        let (n, from, lay) = recv(&b, &mut buf).unwrap();
        assert_eq!((&buf[..n], from), (&b"abc"[..], a.local_addr().unwrap()));
        assert!(!cfg!(unix) || (55_000..1_000_000).contains(&lay), "{lay}");
        assert!(!more(&b));
        let e = recv(&b, &mut buf).unwrap_err().kind();
        assert!(matches!(e, std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut), "{e:?}");
    }
}
