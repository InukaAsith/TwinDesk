// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Full KVM (docs/full-kvm.md), shared/fullkvm/route.js: our helper, with the service in front of it. With the service there and this user's, the
// mouse-and-keyboard commands go to its helper (root on Linux, the agent as SYSTEM on Windows) and its events come from there; everything else stays
// with ours. Ours lets go of the mouse and keyboard while the service has them, and takes them back when it goes. No native lane through the service.
//
// Windows: the file-drag strip at the edge is ours, not the service's: Explorer can't drop onto a window of SYSTEM's. Ours is told what the
// service's capture does (dragStrip), and a drag it catches goes to the service (dragCross, dragHold), whose capture crosses.
#pragma once
#include "helper.h"
#include "svclink.h"

namespace td {

class FullKvmHelper : public Helper {
public:
  // svc: null with Full KVM's module off (General › Modules): our own helper only. windows: else Linux.
  FullKvmHelper(Loop &loop, Options o, std::unique_ptr<SvcLink> svc, bool windows, std::string where = SvcLink::where());

  bool viaService() const { return svc_ && svc_->connected(); }
  bool running() const override { return viaService() || ownRunning(); }
  bool send(const std::string &cmd, Json args = Json()) override;
  void request(const std::string &cmd, Json args, Reply done, int ms = kRequestMs) override;
  Child::Quick quick() const override { return svc_ ? nullptr : Helper::quick(); } // the service may come and take the mouse over
  void serviceLog(const std::string &file, const Json &from, const Json &len, Reply done); // Debug › Logs › Full KVM service: {size, from, data}
  SvcLink *service() { return svc_.get(); }
  std::function<void(bool on, const std::string &version)> onService; // the service came, went or said its version. May be missing

protected:
  void ready() override;                                       // ours
  void event(const std::string &name, const Json &m) override;
  virtual bool ownRunning() const { return Helper::running(); }
  virtual bool own(const std::string &cmd, Json args) { return Helper::send(cmd, std::move(args)); }
  virtual void ownRequest(const std::string &cmd, Json args, Reply done, int ms) { Helper::request(cmd, std::move(args), std::move(done), ms); }

private:
  void exit();
  void tell() { if (onService) onService(viaService(), svc_->version()); }
  void quiet();
  void strip(const std::function<void(Json &)> &change);
  void follow(const std::string &cmd, const Json &args);
  const std::function<void(const std::string &)> log_;
  const std::unique_ptr<SvcLink> svc_;
  const bool windows_;
  Json strip_;
};

} // namespace td
