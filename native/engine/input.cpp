// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "input.h"
#include <future>
#ifdef __APPLE__
#include <pthread/qos.h>
#elif defined(_WIN32)
#include "net.h"
#elif defined(__linux__)
#include <sys/resource.h>
#include <sys/syscall.h>
#include <unistd.h>
#endif

namespace td {
namespace {

void urgent() { // where the system lets us; without it, a thread like the others
#ifdef __APPLE__
  pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0);
#elif defined(_WIN32)
  SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_HIGHEST);
#elif defined(__linux__)
  (void)setpriority(PRIO_PROCESS, id_t(syscall(SYS_gettid)), -10);
#endif
}

} // namespace

Input::Input(Loop &main) : main_(main) {
  std::promise<void> up;
  thread_ = std::thread([&up, loop = loop_] {
    urgent();
    up.set_value();
    loop->run();
  });
  up.get_future().wait();
}
Input::~Input() {
  loop_->stop();
  thread_.join();
}

void Input::ask(const std::function<void()> &fn) {
  if (here()) return fn();
  std::promise<void> done;
  loop_->post([&] { fn(), done.set_value(); });
  done.get_future().wait();
}

LanePtr Input::lane() {
  return LanePtr(new Lane(*loop_), [loop = loop_](Lane *l) { loop->post([own = std::shared_ptr<Lane>(l)] {}); });
}

} // namespace td
