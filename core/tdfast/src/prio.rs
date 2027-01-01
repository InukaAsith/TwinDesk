// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The lane's thread before everybody else's, so that a busy computer doesn't hold the pointer up. Where the system doesn't
// let us it's a thread like the others. It sleeps nearly all the time: a wait, a packet, a wait.

pub fn urgent() {
    #[cfg(windows)]
    // SAFETY: this thread's own handle.
    unsafe {
        use windows_sys::Win32::System::Threading::*;
        SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_TIME_CRITICAL);
    }
    #[cfg(target_os = "macos")]
    // SAFETY: about this thread only.
    unsafe {
        libc::pthread_set_qos_class_self_np(libc::qos_class_t::QOS_CLASS_USER_INTERACTIVE, 0);
    }
    #[cfg(target_os = "linux")]
    // SAFETY: about this thread only; the struct outlives the call.
    unsafe {
        let mut p: libc::sched_param = std::mem::zeroed();
        p.sched_priority = 5;
        if libc::sched_setscheduler(0, libc::SCHED_RR | libc::SCHED_RESET_ON_FORK, &p) != 0 {
            libc::setpriority(libc::PRIO_PROCESS, libc::syscall(libc::SYS_gettid) as libc::id_t, -15);
        }
    }
}
